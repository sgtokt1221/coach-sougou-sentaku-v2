import { createAnthropic, type AiCaller } from "@/lib/ai/usage";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { buildEssayReviewPrompt } from "@/lib/ai/prompts/essay";
import { EssayReviewOutputSchema } from "@/lib/ai/schemas/essay-review";
import { ESSAY_SCORE_MAX, calculateEssayTotal } from "@/lib/types/essay";
import {
  calculateEssayMetrics,
  calculateFillRate,
} from "@/lib/essay/review-metrics";
import { AI_MODEL_ESSAY_REVIEW, AI_PROMPT_VERSIONS } from "@/lib/ai/prompt-versions";
import { sourceEngagementCaps } from "@/lib/essay/source-engagement";
import { judgeSourceEngagement } from "@/lib/essay/source-engagement-judge";
import { fixedTaskRequirements } from "@/lib/essay/task-requirements";
import { judgeKnowledgeAccuracy } from "@/lib/essay/knowledge-judge";
import { judgeOralExamSubQuestions } from "@/lib/essay/oral-exam-subquestion-judge";
import {
  judgeSentences,
  splitSentences,
  type SentenceCheckResult,
} from "@/lib/essay/sentence-check-judge";
import {
  judgeNaturalness,
  mergeNaturalness,
} from "@/lib/japanese/naturalness-judge";
import {
  deriveWeaknessIssues,
  effectiveSubjectMatch,
  type DerivableFeedback,
  type DeriveOptions,
} from "@/lib/essay/derive-weakness-issues";
import {
  summarizeUsage,
  sumUsage,
  type AiCallRecord,
} from "@/lib/ai/call-record";
import type {
  EssayScoreAxis,
  EssayScores,
  EssayFeedback,
  TaskFulfillment,
  ClaimCheck,
  ReportInsights,
  PreviousFocusCheck,
  LanguageCorrection,
} from "@/lib/types/essay";

/**
 * 小論文添削 AI 呼び出しのコア機能。
 *
 * 役割:
 * - Anthropic API を叩いてスコアとフィードバックを得る
 * - Anthropic structured outputs と Zod で応答を検証する
 * - 合計点・文字数等の決定的な値をサーバー側で計算する
 *
 * 役割外 (呼び出し側で扱うこと):
 * - Firestore I/O (essay ドキュメントの作成・更新、弱点 DB の更新)
 * - BigQuery ログ
 * - 認証・認可
 *
 * これにより `/api/essay/review` と宿題提出フロー (`POST /api/student/homework/[id]/submit`)
 * の双方が同じ AI 添削ロジックを共有できる。
 */

export interface EssayReviewCoreInput {
  ocrText: string;
  topic?: string;
  questionType?: string;
  sourceText?: string;
  chartDataSummary?: string;
  lectureInfo?: string | null;
  wordLimit?: number;
  admissionPolicy?: string;
  weaknessList: string;
  /** 講座のブロック課題（1ブロックだけ書く）。字数不足・要求の欠落を弱点にしない */
  partial?: boolean;
  previousAttempt?: {
    essayText: string;
    /** 前回の「今回の課題」。これが直ったかを previousFocusCheck で判定する */
    focus: string;
    /**
     * 前回の軸ごとの点。渡さないと、前回の欠点を直しても同じ点のまま据え置かれ、
     * 書き直しの伸びが点に出ない（v37）
     */
    scores?: Partial<Record<EssayScoreAxis, number>>;
  };
}

export interface EssayReviewCoreOutput {
  scores: EssayScores;
  feedback: EssayFeedback;
  rawText: string;
  /**
   * 1文ずつの点検の結果（取れなかったら null）。答案に保存する
   * （sentenceCheckFields）。保存しないと、表示・作り直し・集計で点検由来の
   * 弱点（ねじれ・助詞・誤字・矛盾）を作り直せない
   */
  sentenceCheck: SentenceCheckResult | null;
  /** 検証・費用集計用。保存はしない（使用量の合計だけ aiMetadata に載せる） */
  telemetry: EssayReviewTelemetry;
}

export interface EssayReviewTelemetry {
  /** 本体と別呼び出しの記録（呼んだものだけ） */
  calls: AiCallRecord[];
  /** 3呼び出しを並列に投げてから揃うまでの時間 */
  durationMs: number;
  /**
   * 本文に実在しない等の理由で捨てた赤ペンの件数。
   * 保存される赤ペンは実在するものだけなので、AI が本文に無い文を作った回数は
   * ここでしか数えられない。
   */
  droppedLanguageCorrections: number;
  /**
   * サーバーの上限をかける前にモデルが付けた点と、軸ごとの上限。保存はしない（評価で、
   * 点が上限で決まったのかモデルの判断なのかを分けるため。2026-11-26）
   */
  rawScores: Record<EssayScoreAxis, number>;
  caps: Record<EssayScoreAxis, number>;
  /** 表現力の上限を決めた数（別の上限の案を、AI を呼ばずに試算するため） */
  expressionInputs: { grammarErrors: number; typos: number; over80: number; over100: boolean };
  /** 設問の要求の固定リスト（無ければ null）と、本体がその件数どおりに返したか */
  fixedRequirements: string[] | null;
  requirementsFixed: boolean | null;
}

export class EssayReviewParseError extends Error {
  constructor(
    message: string,
    public readonly rawText: string,
    public readonly parseError?: string,
    public readonly repairError?: string
  ) {
    super(message);
    this.name = "EssayReviewParseError";
  }
}

export async function reviewEssayCore(
  input: EssayReviewCoreInput & { ai: AiCaller }
): Promise<EssayReviewCoreOutput> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY が設定されていません");
  }

  const client = createAnthropic(input.ai);
  const calls: AiCallRecord[] = [];
  const onCall = (record: AiCallRecord) => calls.push(record);
  const startedAt = Date.now();
  const isReport = input.questionType === "report";
  /** 口頭試問型（小問集合）。小問の数だけ指摘が増えるので report と同じ余裕を取る */
  const isOralExam = input.questionType === "oral_exam";
  const admissionPolicy = input.admissionPolicy?.trim() ?? "";
  const hasAdmissionPolicy = admissionPolicy.length > 0;
  // 充足率はプロンプトにも渡す。モデルに字数を数えさせると server 側の集計と
  // ずれ、「7割未満なら減点」の判定が安定しない。
  const fillRate = calculateFillRate(input.ocrText, input.wordLimit);
  const systemPrompt = buildEssayReviewPrompt({
    questionType: input.questionType,
    hasAdmissionPolicy,
    hasPreviousAttempt: Boolean(input.previousAttempt),
    wordLimit: input.wordLimit,
    fillRate,
  });

  /**
   * 設問の要求の固定リスト（設問ごとに1回だけ作って保存する。2回目からは読むだけ）。
   * 本体に毎回分けさせると要求の件数が回ごとに変わり、同じ答案の点が割れた（v41 の評価）
   */
  const fixedRequirements = await fixedTaskRequirements({
    client,
    topic: input.topic,
    questionType: input.questionType,
    onCall,
  });

  const referenceData = {
    topic: input.topic ?? null,
    fixedRequirements,
    questionType: input.questionType ?? "essay",
    wordLimit: input.wordLimit ?? null,
    admissionPolicy: hasAdmissionPolicy ? admissionPolicy : null,
    priorWeaknesses: input.weaknessList || null,
    // 自己分析（志望・価値観）は渡さない。渡すと「志望と答案がつながっていない」
    // という主観を求める指摘が出る。小論文は答案の論だけで採点する。
    sourceText: input.sourceText ?? null,
    chartDataSummary: input.chartDataSummary ?? null,
    lectureInfo: input.lectureInfo ?? null,
  };
  const previousAttempt = input.previousAttempt ?? null;
  const userMessage = `<reference_data>
${JSON.stringify(referenceData)}
</reference_data>
<previous_attempt>
${JSON.stringify(previousAttempt)}
</previous_attempt>
<essay_under_review>
${input.ocrText}
</essay_under_review>`;

  /**
   * 課題文型のときだけ、「課題文を読んで書いたか」を別呼び出しで判定する。
   * 添削と同時に走らせるので待ち時間は増えない。判定が取れなければ減点しない。
   */
  const engagementPromise =
    input.questionType === "report" &&
    (input.sourceText?.trim().length ?? 0) > 0
      ? judgeSourceEngagement({
          client,
          essayText: input.ocrText,
          sourceText: input.sourceText as string,
          topic: input.topic,
          onCall,
        })
      : Promise.resolve(null);

  /**
   * 口頭試問型のときだけ、専門知識の正確性を別呼び出しで判定する。
   * 添削のスキーマには項目を足せない（文法サイズ上限で全添削が落ちる）。
   */
  const knowledgePromise = isOralExam
    ? judgeKnowledgeAccuracy({
        client,
        essayText: input.ocrText,
        question: input.topic ?? "",
        onCall,
      })
    : Promise.resolve(null);

  /**
   * 口頭試問型のときだけ、小問ごとに答えているかを別呼び出しで判定する。
   * 画面の問ごとの判定と、回答力の上限（答えていない問の数）に使う。
   */
  const subQuestionPromise = isOralExam
    ? judgeOralExamSubQuestions({
        client,
        essayText: input.ocrText,
        question: input.topic ?? "",
        onCall,
      })
    : Promise.resolve(null);

  /**
   * 1文ずつの点検（主述のねじれ・助詞・意味の通らない文と、答案内の矛盾）。
   * 本体は採点と講評に手を取られて文の崩れを取りこぼす（N6 で 3回中2回）。
   */
  const sentenceCheckPromise = judgeSentences({
    client,
    essayText: input.ocrText,
    onCall,
  });

  /**
   * 日本語の自然さ（話し言葉・重言・ら抜き・決まり文句・語の組み合わせ）。
   * 1文ずつの点検は誤りだけを見るので、誤りでない不自然さが素通りしていた。
   */
  const naturalnessPromise = judgeNaturalness({
    client,
    text: input.ocrText,
    writer: "essay",
    onCall,
  });

  const [
    response,
    engagement,
    knowledge,
    sentenceCheck,
    subQuestions,
    naturalness,
  ] = await Promise.all([
      client.messages.parse({
        model: AI_MODEL_ESSAY_REVIEW,
        // messages.parse は max_tokens を thinking と本文で共有する。旧値の 4096 では
        // 長い構造化出力(languageCorrections + 各種フィードバック)に食われ、
        // 採点を吟味する余地が残らずルーブリックの既定値へ丸まっていた。
        max_tokens: isReport || isOralExam ? 16000 : 12000,
        system: systemPrompt,
        messages: [{ role: "user", content: userMessage }],
        output_config: {
          format: zodOutputFormat(EssayReviewOutputSchema),
          // 既定値と同じ high だが、採点水準に直結するため明示して固定する
          effort: "high",
        },
      }),
      engagementPromise,
      knowledgePromise,
      sentenceCheckPromise,
      subQuestionPromise,
      naturalnessPromise,
    ]);

  const durationMs = Date.now() - startedAt;
  calls.unshift({
    name: "review",
    model: response.model,
    stopReason: response.stop_reason,
    usage: summarizeUsage(response.usage),
    ok:
      response.stop_reason !== "max_tokens" && Boolean(response.parsed_output),
  });

  // Sonnet 5 以降は先頭に thinking ブロックが来るので、本文のブロックを探す
  const textBlock = response.content.find((b) => b.type === "text");
  const rawText = textBlock?.type === "text" ? textBlock.text : "";
  if (response.stop_reason === "max_tokens") {
    throw new EssayReviewParseError(
      "AI 添削結果が最大トークン数で途中終了しました",
      rawText
    );
  }
  const parsed = response.parsed_output;
  if (!parsed) {
    throw new EssayReviewParseError(
      "AI 添削結果が構造化出力スキーマを満たしませんでした",
      rawText
    );
  }

  /**
   * 合計はAPを含まない5軸（構成・論理性・表現力・回答力・議論の成熟度）。
   * APの有無で満点が変わらなくなったので、常に50点満点で比較できる。
   */
  /**
   * 設問への適合を点に反映する（監査 P1-12）。
   *
   * 上限が構成と表現だけだと、中身の軸（論理性・回答力・成熟度）が残るため
   * 主題を外した答案でも22〜28点の中位に居座った。設問に答えていない以上、
   * その論・具体・考察は「別の問いへの答え」なので、内容側をまとめて抑える。
   *
   *   ずれている（answersQuestion=false）: 内容4軸を3点以下、表現は6点以下
   *     → 上限18点/50（36%）。文章力は事実として観測できるので表現は残す
   *   要求の欠落（答えてはいるが一部欠け）: 設問対応に関わる3軸を6点以下
   *     → 上限は概ね30点台前半
   */
  const task = parsed.feedback?.taskFulfillment;
  /**
   * 固定リストどおりの件数で返ったら、要求の文言を固定側で上書きする（言い換えで揺れないように）。
   * 件数が合わなければモデルの出力をそのまま使い、テレメトリに残す
   */
  const requirementsFixed =
    fixedRequirements && task?.requirements
      ? task.requirements.length === fixedRequirements.length
      : null;
  if (requirementsFixed && task?.requirements && fixedRequirements) {
    task.requirements = task.requirements.map((r, i) => ({
      ...r,
      requirement: fixedRequirements[i],
    }));
  }
  const missingRequired =
    task?.requirements?.some((r) => r.status === "missing") ?? false;
  /**
   * 上限は subjectMatch（3択）で決める。ブール1つだと実行ごとに揺れ、
   * 同じ答案が 17点 と 25点 の間で動いた。
   *   different = 別の話題が中心 → 内容4軸 3点以下
   *   narrower  = 主題の一部に限定 → 6点以下
   *   same      = 要求の欠落があれば6点以下、無ければ上限なし
   */
  const subjectMatch = effectiveSubjectMatch(task);
  const offTopic = subjectMatch === "different";
  const narrowed = subjectMatch === "narrower";
  const capBy = (v: number, cap: number) => Math.min(v, cap);

  // 資料と食い違う主張は、資料の取り違えとして logic を抑える
  const contradicted = (parsed.feedback?.claimChecks ?? []).some(
    (c) => c.status === "contradicted"
  );

  /**
   * 課題文型で、答案が課題文に触れたか。
   *
   * 監査前は「矛盾したとき」しか減点が無く、課題文を無視した答案は無傷だった
   * （読まないほうが安全ですらあった）。触れていない答案は主題ずれと同じ重さで
   * 抑える。report 以外には一切かからない。
   */
  const sourceCaps = sourceEngagementCaps({
    questionType: input.questionType,
    level: engagement?.level ?? null,
    misreadings: parsed.feedback?.reportInsights?.misreadings ?? null,
  });

  const baseContentCap = offTopic ? 3 : narrowed || missingRequired ? 6 : 10;
  const contentCap = Math.min(baseContentCap, sourceCaps.content);
  /**
   * 字数。プロンプトだけで指示していたため、モデルが従わないと素通りしていた。
   *   50%未満: 論として成立していない → 内容の4軸（構成・論理・回答力・成熟度）を3点以下。
   *            v36 までは30%で区切っており、800字に323字（40%）の答案が27点と、
   *            8割書いた答案より高くなっていた。主題の判定だけに任せると、白紙同然の
   *            答案が「主題どおり」と判定された回に回答力4点になっていた（v27 の検証 N1）
   *   70%未満: 構成・論理を5点以下 / 80%未満: 構成・論理を6点以下
   *   100%超: 制限字数の超過。本番では採点対象外や大幅減点になることが多い → 構成4点以下
   * 口頭試問型は小問ごとに字数があり、合計の字数で判定できないので外す。
   */
  const lengthApplies = input.questionType !== "oral_exam";
  // 25%未満は論として読める分量が無い。表現力も含めて全軸を2点以下にする。1文だけの答案に
  // 表現力7点が付き、白紙同然の答案が19点になっていた（v40 の検証 N1、2026-11-26）
  const nearBlank = lengthApplies && fillRate != null && fillRate < 25;
  const blankCap = nearBlank ? 2 : lengthApplies && fillRate != null && fillRate < 50 ? 3 : 10;
  const shortCap = Math.min(
    blankCap,
    !lengthApplies || fillRate == null ? 10 : fillRate < 70 ? 5 : fillRate < 80 ? 6 : 10
  );
  const overCap = lengthApplies && fillRate != null && fillRate > 100 ? 4 : 10;
  const structureCap = Math.min(contentCap, shortCap, overCap);
  const maturityCap = Math.min(contentCap, blankCap);
  /**
   * 回答力は taskFulfillment の結論そのものなので、他の軸より強く縛る。
   * 主題がずれている・主題の一部しか論じていない（answersQuestion=false）なら
   * 3点以下、要求が欠けているなら5点以下。ルーブリックの段と一致させている。
   */
  /**
   * 口頭試問型は、答えていない問の数で回答力を抑える（1問で5点以下、2問以上で3点以下）。
   * 以前はプロンプトの依頼だけで、本体が見落とすと、問を飛ばした答案の回答力が残った。
   */
  const unansweredCount =
    subQuestions?.subQuestions.filter((q) => q.verdict === "unanswered")
      .length ?? 0;
  const oralCap = unansweredCount >= 2 ? 3 : unansweredCount === 1 ? 5 : 10;
  const responsivenessCap = Math.min(
    offTopic || narrowed ? 3 : missingRequired ? 5 : 10,
    sourceCaps.content,
    blankCap,
    oralCap
  );
  /**
   * 1文ずつの点検の結果を点に反映する。ルーブリックの段と一致させている
   * （表現力4点 = 助詞の誤りや主述のねじれが3か所以上、5点 = 2か所）。本体は崩れた文を
   * 見落としたまま 7点を付けることがあった。
   */
  const grammarErrorCount = countGrammarErrors(sentenceCheck);
  const selfContradicted = (sentenceCheck?.contradictions.length ?? 0) > 0;
  const logicCap = Math.min(
    contentCap,
    shortCap,
    contradicted ? 4 : 10,
    // 自分の主張どうしが食い違う答案は、主張と根拠が揃っている(6点)とは言えない
    selfContradicted ? 5 : 10,
    sourceCaps.logic
  );
  /**
   * 表現は減点方式の欠点のうち、数えられるものをサーバーで確定する（v31）。
   * 崩れた文の数は1文ずつの点検、文の長さは本文から数える。プロンプトの依頼だけだと
   * 80字超の文が並ぶ答案に7点が付いていた。
   */
  const sentenceLengths = splitSentences(input.ocrText).map((x) => x.text.length);
  const over100 = sentenceLengths.some((n) => n > 100);
  const over80 = sentenceLengths.filter((n) => n > 80).length;
  const typoCount = (sentenceCheck?.brokenSentences ?? []).length - grammarErrorCount;
  // 表現は「何を書いたか」に依らず読める。ずれていても6点までは認める
  const expressionCap = Math.min(
    offTopic ? 6 : 10,
    // 1文違うだけで2段動かないよう、1段ずつ下げる（v41）。崩れた文の数は回によって1文ほど揺れ、
    // 「1文なら6・2文なら4」の段差が同じ答案の合計を動かしていた
    grammarErrorCount >= 5
      ? 3
      : grammarErrorCount >= 3
        ? 4
        : grammarErrorCount === 2
          ? 5
          : grammarErrorCount === 1
            ? 6
            : 10,
    over100 ? 4 : over80 >= 2 ? 5 : 10,
    typoCount >= 3 ? 5 : 10,
    nearBlank ? 2 : 10
  );

  /**
   * 合計の満点。通常は50点。
   * 口頭試問型で知識判定が取れたときだけ、専門知識の正確性(0-10)を合計に入れて60点にする。
   * 知識を問う出題なので合計外だと「答えられていないのに点が高い」結果になる。
   * 判定が取れなければ50点満点のまま（判定不能を理由に点を下げない）。
   */
  const scoreMaximum = knowledge ? ESSAY_SCORE_MAX + 10 : ESSAY_SCORE_MAX;
  /**
   * 軸ごとの点は 0-10 のまま保存し、合計を出すときだけ配点で重み付けする。
   * 軸を 0-12 のように伸ばすとルーブリックも過去データも作り直しになるため、
   * 換算は合計の計算だけに閉じ込める。
   */
  const capped: Record<EssayScoreAxis, number> = {
    structure: capBy(parsed.scores.structure, structureCap),
    logic: capBy(parsed.scores.logic, logicCap),
    expression: capBy(parsed.scores.expression, expressionCap),
    responsiveness: capBy(parsed.scores.responsiveness, responsivenessCap),
    reasoningMaturity: capBy(parsed.scores.reasoningMaturity, maturityCap),
  };
  const total = calculateEssayTotal(capped) + (knowledge?.score ?? 0);
  const scores: EssayScores = {
    ...capped,
    apAlignment: hasAdmissionPolicy ? parsed.scores.apAlignment : null,
    ...(knowledge ? { knowledgeAccuracy: knowledge.score } : {}),
    total,
  };

  /**
   * 事実主張の確認状態（監査 P1-11）。資料と食い違う主張があれば、
   * 資料の取り違えと同じ扱いで logic を抑える（プロンプト任せにしない）。
   */
  // v28 から資料と食い違う主張だけを書かせている。それ以外が混じっても印にしない
  const claimChecks: ClaimCheck[] = (parsed.feedback?.claimChecks ?? [])
    .filter((c) => c.status === "contradicted")
    .map((c) => ({
      claim: c.claim,
      type: c.type,
      status: c.status,
      evidence: c.evidence ?? "",
    })
  );

  const taskFulfillment: TaskFulfillment | undefined = task
    ? {
        answersQuestion: task.answersQuestion,
        subjectMatch: task.subjectMatch,
        requirements: (task.requirements ?? []).map((r) => ({
          requirement: r.requirement,
          status: r.status,
          evidence: r.evidence ?? "",
        })),
        note: task.note ?? "",
      }
    : undefined;

  const reportInsights: ReportInsights | undefined = parsed.feedback
    .reportInsights
    ? {
        // 添削とは別呼び出しの判定（添削のスキーマに項目を足せないため）
        ...(engagement
          ? {
              engagementLevel: engagement.level,
              engagementBasis: engagement.basis,
            }
          : {}),
        misreadings: parsed.feedback.reportInsights.misreadings ?? [],
      }
    : undefined;

  const prevCheck = parsed.feedback.previousFocusCheck;
  const previousFocusCheck: PreviousFocusCheck | undefined =
    input.previousAttempt && prevCheck
      ? {
          focus: input.previousAttempt.focus,
          status: prevCheck.status,
          evidence: input.ocrText.includes(prevCheck.evidence)
            ? prevCheck.evidence
            : "",
          comment: prevCheck.comment,
        }
      : undefined;

  const reviewCorrections = parsed.feedback.languageCorrections.filter(
    (correction) =>
      correction.original.length > 0 &&
      input.ocrText.includes(correction.original) &&
      correction.original !== correction.suggestion &&
      isRewrite(correction.suggestion, correction.original)
  );
  const languageCorrections = mergeNaturalness(
    mergeSentenceCorrections(reviewCorrections, sentenceCheck),
    naturalness,
    input.ocrText,
    MAX_LANGUAGE_CORRECTIONS
  );
  const appTargetScore = hasAdmissionPolicy ? 35 : 28;

  // Firestore は undefined を許可しないため、optional フィールドは値があるときだけ含める。
  const feedback: EssayFeedback = {
    // スキーマ側の上限は緩く取ってあるので、生徒が読める量にここで絞る。
    goodPoints: parsed.feedback.goodPoints.slice(0, 1),
    priorityImprovement: parsed.feedback.priorityImprovement,
    // 1件目は最優先の改善点の詳しい版なので、点検で見つけた矛盾はその後ろに置く
    improvements: [
      ...parsed.feedback.improvements.slice(0, 1),
      ...contradictionImprovements(sentenceCheck),
      ...parsed.feedback.improvements.slice(1),
    ].slice(0, 3),
    repeatedIssues: parsed.feedback.repeatedIssues.filter(
      (issue) => hasAdmissionPolicy || issue.category !== "apAlignment"
    ),
    ...(previousFocusCheck ? { previousFocusCheck } : {}),
    ...(taskFulfillment ? { taskFulfillment } : {}),
    ...(claimChecks.length > 0 ? { claimChecks } : {}),
    ...(reportInsights ? { reportInsights } : {}),
    languageCorrections,
    quantitativeAnalysis: calculateEssayMetrics(
      input.ocrText,
      input.wordLimit,
      total,
      appTargetScore
    ),
    priorityTarget: detectPriorityTarget(
      parsed.feedback.priorityImprovement,
      languageCorrections,
      [...parsed.feedback.goodPoints, ...parsed.feedback.improvements]
    ),
    apAlignmentAssessable: hasAdmissionPolicy,
    scoreMaximum,
    ...(knowledge
      ? {
          knowledgeInsights: {
            basis: knowledge.basis,
            errors: knowledge.errors,
          },
        }
      : {}),
    ...(subQuestions ? { oralExamInsights: subQuestions } : {}),
    aiMetadata: {
      ...AI_PROMPT_VERSIONS.essayReview,
      model: AI_MODEL_ESSAY_REVIEW,
      // 1件の費用を後から出せるように、呼び出し全部の合計を残す
      usage: sumUsage(calls),
    },
  };

  // 判定欄（文の点検・設問の充足・読み違い・知識・字数）から弱点を足す。
  // 作り直し・集計・表示と同じ関数（derive-weakness-issues.ts）
  feedback.repeatedIssues = deriveWeaknessIssues(feedback, sentenceCheck, {
    partial: input.partial,
  });

  return {
    scores,
    feedback,
    rawText,
    sentenceCheck,
    telemetry: {
      calls,
      durationMs,
      droppedLanguageCorrections:
        parsed.feedback.languageCorrections.length - reviewCorrections.length,
      rawScores: {
        structure: parsed.scores.structure,
        logic: parsed.scores.logic,
        expression: parsed.scores.expression,
        responsiveness: parsed.scores.responsiveness,
        reasoningMaturity: parsed.scores.reasoningMaturity,
      },
      caps: {
        structure: structureCap,
        logic: logicCap,
        expression: expressionCap,
        responsiveness: responsivenessCap,
        reasoningMaturity: maturityCap,
      },
      fixedRequirements,
      requirementsFixed,
      expressionInputs: {
        grammarErrors: grammarErrorCount,
        typos: typoCount,
        over80,
        over100,
      },
    },
  };
}

/**
 * 答案に保存する点検結果（essays/{id}.sentenceCheck）。
 * scripts/backfill-sentence-check.ts と同じ形（結果＋checkedAt＋source）で、
 * 読み出し側（data.sentenceCheck）はどちらも SentenceCheckResult として読む。
 * 点検が取れなかったときは何も書かない（Firestore は undefined を拒否する）
 */
export function sentenceCheckFields(
  check: SentenceCheckResult | null,
  source: "review" | "rescore",
  /**
   * 点検が取れなかったとき、既存の sentenceCheck を消すための値
   * （FieldValue.delete()）。再採点は feedback を上書きするので、前回の点検が
   * 新しい feedback と食い違って残らないように渡す。新規答案では渡さない
   */
  deleteValue?: unknown
): {
  sentenceCheck?: unknown;
} {
  if (!check)
    return deleteValue === undefined ? {} : { sentenceCheck: deleteValue };
  return {
    sentenceCheck: {
      brokenSentences: check.brokenSentences,
      contradictions: check.contradictions,
      checkedAt: new Date().toISOString(),
      source,
    },
  };
}

/**
 * 前回の答案の軸ごとの点（previousAttempt.scores に渡す）。今の5軸だけを取り出す。
 * 旧軸（独自性）で採点された答案は軸が揃わないので渡さない
 */
export function previousAxisScores(
  raw: object | null | undefined
): Partial<Record<EssayScoreAxis, number>> | undefined {
  const scores = raw as Record<string, unknown> | null | undefined;
  if (!scores || typeof scores.responsiveness !== "number") return undefined;
  const axes: EssayScoreAxis[] = ["structure", "logic", "expression", "responsiveness", "reasoningMaturity"];
  return Object.fromEntries(
    axes.filter((k) => typeof scores[k] === "number").map((k) => [k, scores[k] as number])
  );
}

/** 赤ペンに並べる上限。本体の5件に、1文ずつの点検の崩れと自然さの点検を足す */
const MAX_LANGUAGE_CORRECTIONS = 16;

/** 文として崩れている（表現力の減点に数える）もの。誤字は数えない */
function countGrammarErrors(check: SentenceCheckResult | null): number {
  return (check?.brokenSentences ?? []).filter((b) => b.kind !== "typo").length;
}

const SENTENCE_KIND_TYPE = {
  twist: "grammar",
  particle: "grammar",
  collocation: "grammar",
  unreadable: "grammar",
  typo: "typo",
} as const;

/**
 * 1文ずつの点検で見つけた崩れを赤ペンに合流させる。
 *
 * 崩れた文は直さないと意味が通らないので先に並べる。本体が同じ文を挙げて
 * いれば本体の方を残す（1つの文に2つの直しを並べない）。
 */
export function mergeSentenceCorrections(
  reviewCorrections: LanguageCorrection[],
  check: SentenceCheckResult | null
): LanguageCorrection[] {
  const overlaps = (a: string, b: string) => a.includes(b) || b.includes(a);
  const fromCheck: LanguageCorrection[] = (check?.brokenSentences ?? [])
    .filter(
      (b) =>
        isRewrite(b.rewrite, b.original) &&
        !reviewCorrections.some((c) => overlaps(c.original, b.original))
    )
    .map((b) => ({
      location: b.location,
      original: b.original,
      suggestion: b.rewrite,
      type: SENTENCE_KIND_TYPE[b.kind],
      reason: b.problem,
    }));
  return [...fromCheck, ...reviewCorrections].slice(
    0,
    MAX_LANGUAGE_CORRECTIONS
  );
}

function contradictionImprovements(
  check: SentenceCheckResult | null
): string[] {
  return (check?.contradictions ?? []).map(
    (c) =>
      `「${c.first}」と「${c.second}」が食い違っています。${c.explanation} どちらの立場で書くかを決め、もう一方を書き直してください。`
  );
}

/**
 * 表示時に、後から付けた1文ずつの点検と判定欄の弱点を添削結果へ合流させる。
 * 弱点DBと添削結果で弱点が食い違わないように、書き込みと同じ derive を通す。
 * 点数は採点当時のまま変えない。
 */
export function feedbackWithDerivedIssues<
  F extends DerivableFeedback & {
    languageCorrections?: LanguageCorrection[] | null;
    improvements?: string[] | null;
  },
>(
  feedback: F,
  check: (SentenceCheckResult & { source?: unknown }) | null | undefined,
  opts: DeriveOptions = {}
): F {
  // 添削・再採点の保存時に合流済みの答案（source が review / rescore）は、赤ペンと
  // 矛盾の改善文を合流し直さない。保存時に上限10件で切った点検分が先頭へ戻り、
  // AI の赤ペンを押し出すため。合流し直すのは後付けの点検（backfill）と source の無い旧データだけ
  const mergedAtWrite =
    check?.source === "review" || check?.source === "rescore";
  const mergeCheck = mergedAtWrite ? null : check;
  const improvements = feedback.improvements ?? [];
  const extra = mergeCheck
    ? contradictionImprovements(mergeCheck).filter(
        (t) => !improvements.some((i) => i.includes(t.slice(1, 20)))
      )
    : [];
  return {
    ...feedback,
    languageCorrections: mergeCheck
      ? mergeSentenceCorrections(feedback.languageCorrections ?? [], mergeCheck)
      : feedback.languageCorrections,
    // 弱点は合流済みかどうかに関係なく、常に同じ derive で作り直す
    repeatedIssues: deriveWeaknessIssues(feedback, check, opts),
    improvements: [...extra, ...improvements],
  };
}

/**
 * suggestion が「書き換えた文」になっているか。
 *
 * 赤ペンの suggestion は画面で置き換え候補として出す欄なので、解説や指示が入ると
 * 表示が壊れる。実データで「この文自体の語彙・文法は問題ありません。ただし設問の…」
 * という解説がそのまま入っていた。プロンプトでも禁じたが、保存前にも落とす。
 */
function isRewrite(suggestion: string, original: string): boolean {
  const s = suggestion.trim();
  if (s.length === 0) return false;
  // 指示・説明の言い回しが入っているものは書き換え文ではない
  if (
    /(してください|しましょう|問題ありません|ただし|以下のように|次のように)/.test(
      s
    )
  ) {
    return false;
  }
  // 元の文に対して極端に長いものは、直しではなく説明になっている
  if (s.length > original.length * 2.5 + 20) return false;
  return true;
}

/**
 * 最優先の改善点が、赤ペンと改善点のどちらを指しているかを判定する。
 *
 * モデルに宣言させるのが確実だが、採点スキーマにこれ以上フィールドを足すと
 * 構造化出力の文法が大きくなりすぎて API が 400 を返す。そのため
 * 「最優先の文が、赤ペンで挙げた文を引用しているか」で判定する。
 * プロンプト側で、赤ペンを指すときは「」で引用するよう指示している。
 */
export function detectPriorityTarget(
  priorityImprovement: string,
  corrections: { original: string }[],
  /** 良いところと改善点の文。ここにも出てくる引用は、赤ペンを指す根拠にしない */
  otherFeedback: string[] = []
): "improvement" | "language" {
  const quotes = priorityImprovement.match(/「([^」]{6,})」/g) ?? [];
  for (const raw of quotes) {
    const quote = raw.slice(1, -1);
    // 「今回は『◯◯』を理由の中心に据えて」と良いところを引くと、その文がたまたま
    // 赤ペンの対象でも課題が赤ペン扱いになり、印が良い文の上に赤で付いた（2026-10-23）
    if (otherFeedback.some((t) => t.includes(quote))) continue;
    if (corrections.some((c) => c.original.includes(quote))) return "language";
  }
  return "improvement";
}
