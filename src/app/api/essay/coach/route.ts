import { NextRequest, NextResponse } from "next/server";
import { withTeacherEdits } from "@/lib/essay/teacher-edits";
import {
  resolveQuestionSource,
  type QuestionSourceIds,
} from "@/lib/essay/lecture-info";
import { requireRole } from "@/lib/api/auth";
import {
  COACH_PAUSED_MESSAGE,
  coachPausedForStudent,
} from "@/lib/sessions/board-coach-store";
import { recordAiTrace } from "@/lib/ai/trace";
import { stripMarkdown } from "@/lib/ai/plain-text";
import {
  buildEssayCoachSystemPrompt,
  type CoachContext,
  type CoachSelfAnalysis,
} from "@/lib/ai/prompts/essay-coach";
import { pickFocus } from "@/lib/essay/result-focus";
import type { EssayFeedback } from "@/lib/types/essay";

type CoachContextPreviousAttempt = NonNullable<CoachContext["previousAttempt"]>;
import type {
  CoachMessage,
  CoachRequestBody,
  CoachResponseBody,
  CoachThread,
  CoachReviewContext,
  CoachOralExamContext,
} from "@/lib/types/essay-coach";
import type { Activity } from "@/lib/types/activity";
import { AI_MODEL_SONNET } from "@/lib/ai/prompt-versions";

export const maxDuration = 60;

const MAX_DRAFT_CHARS = 8000;
const MAX_HISTORY_TURNS = 10;
const MAX_ACTIVITIES = 5;
const MAX_ORAL_SUBQUESTIONS = 10;
const MAX_ORAL_PROMPT_CHARS = 1500;
const MAX_ORAL_ANSWER_CHARS = 4000;

/**
 * 口頭試問の文脈を検査して丸める。形が崩れていれば渡さない（通常の小論文として扱う）。
 * 本文と同じく生徒の入力なので、件数と長さに上限を設ける。
 */
function sanitizeOralExam(o: unknown): CoachOralExamContext | undefined {
  if (!o || typeof o !== "object") return undefined;
  const x = o as Partial<CoachOralExamContext>;
  if (!Array.isArray(x.subQuestions) || x.subQuestions.length === 0)
    return undefined;
  const subQuestions = x.subQuestions
    .slice(0, MAX_ORAL_SUBQUESTIONS)
    .filter(
      (q) =>
        q &&
        typeof q.no === "number" &&
        typeof q.prompt === "string" &&
        typeof q.wordLimit === "number"
    )
    .map((q) => ({
      no: q.no,
      prompt: q.prompt.slice(0, MAX_ORAL_PROMPT_CHARS),
      wordLimit: q.wordLimit,
      aim:
        typeof q.aim === "string" ? q.aim.slice(0, MAX_ORAL_PROMPT_CHARS) : "",
    }));
  if (subQuestions.length === 0) return undefined;
  const answers = subQuestions.map((_, i) => {
    const a = Array.isArray(x.answers) ? x.answers[i] : "";
    return typeof a === "string" ? a.slice(0, MAX_ORAL_ANSWER_CHARS) : "";
  });
  return {
    theme: typeof x.theme === "string" ? x.theme.slice(0, 200) : "",
    subQuestions,
    answers,
    ...(typeof x.focusNo === "number" ? { focusNo: x.focusNo } : {}),
  };
}
/**
 * コーチの応答モデル。
 *
 * 背景知識を聞かれたら正確に答える必要があるため haiku から上げた。
 * 同じ質問（個人情報保護の制度と事件）で haiku は2点間違えた:
 *   - 行政機関個人情報保護法が現存すると説明（2022年に個人情報保護法へ統合済み）
 *   - 罰則を「6月以下の懲役または100万円以下の罰金」と説明（法人は1億円以下）
 * sonnet は同じ質問で罰金1億円を正しく答え、廃止済みの法律にも触れなかった。
 * 1通あたりの費用は上がる。戻すならここを haiku に差し替える。
 */
const COACH_MODEL = AI_MODEL_SONNET;

function truncateDraft(s: string): string {
  if (!s) return "";
  return s.length > MAX_DRAFT_CHARS ? s.slice(0, MAX_DRAFT_CHARS) : s;
}

/**
 * 講評は生徒の画面に出ている分だけで足りる。全部入れるとプロンプトが膨らみ、
 * 肝心の答案と質問が薄まるので、件数と長さで絞る。
 */
function trimReviewContext(
  r: CoachReviewContext | undefined
): CoachReviewContext | undefined {
  if (!r) return undefined;
  const text = (v: string) => String(v ?? "").slice(0, 400);
  return {
    total: r.total,
    maximum: r.maximum,
    goodPoints: (r.goodPoints ?? []).slice(0, 5).map(text),
    improvements: (r.improvements ?? []).slice(0, 5).map(text),
    priorityImprovement: r.priorityImprovement
      ? text(r.priorityImprovement)
      : undefined,
    corrections: (r.corrections ?? []).slice(0, 12).map((c) => ({
      original: text(c.original),
      suggestion: text(c.suggestion),
      reason: c.reason ? text(c.reason) : undefined,
    })),
    repeatedIssues: (r.repeatedIssues ?? []).slice(0, 5).map((i) => ({
      area: text(i.area),
      ...(typeof i.count === "number" ? { count: i.count } : {}),
    })),
  };
}

function buildDraftSnapshot(s: string): string {
  if (!s) return "";
  if (s.length <= 1100) return s;
  return `${s.slice(0, 500)}\n\n……\n\n${s.slice(-500)}`;
}

function activitySummary(a: Activity): string {
  if (a.structuredData) {
    const sd = a.structuredData;
    const parts: string[] = [];
    if (sd.motivation) parts.push(`動機: ${sd.motivation}`);
    if (sd.actions?.length) parts.push(`行動: ${sd.actions.join("、")}`);
    if (sd.results?.length) parts.push(`結果: ${sd.results.join("、")}`);
    if (sd.learnings?.length) parts.push(`学び: ${sd.learnings.join("、")}`);
    return parts.join(" / ");
  }
  return a.description ?? "";
}

/**
 * GET /api/essay/coach?topic=...
 *
 * そのお題で最後に話した会話を返す。
 *
 * 会話は端末のキャッシュから戻していたため、キャッシュが無い端末や、
 * 下書きから開き直したときに履歴が空になっていた。サーバーには
 * essayCoachThreads として残っているので、お題が一致するものを引く。
 */
export async function GET(request: NextRequest) {
  const authResult = await requireRole(request, ["student"]);
  if (authResult instanceof NextResponse) return authResult;
  const { uid } = authResult;

  const topic = (new URL(request.url).searchParams.get("topic") ?? "").trim();
  if (!topic) return NextResponse.json({ thread: null });

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  try {
    const snap = await adminDb
      .collection(`users/${uid}/essayCoachThreads`)
      .where("topic", "==", topic)
      .get();
    // 授業中の AI コーチの会話（sessionId 付き）は、ふつうのコーチの続きにしない
    const docs = snap.docs.filter((d) => !d.data().sessionId);
    if (docs.length === 0) return NextResponse.json({ thread: null });

    // updatedAt は ISO 文字列で入っている（CLAUDE.md の日付形式）
    const latest = docs
      .map((d) => ({ id: d.id, data: d.data() as CoachThread }))
      .sort((a, b) =>
        String(b.data.updatedAt ?? "").localeCompare(
          String(a.data.updatedAt ?? "")
        )
      )[0];

    return NextResponse.json({
      thread: {
        id: latest.id,
        messages: latest.data.messages ?? [],
        updatedAt: latest.data.updatedAt ?? null,
      },
    });
  } catch (error) {
    console.error("essay coach GET error:", error);
    return NextResponse.json({ thread: null });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(request, ["student"]);
  if (auth instanceof NextResponse) return auth;
  const { uid } = auth;

  const body = (await request
    .json()
    .catch(() => null)) as CoachRequestBody | null;
  if (
    !body ||
    typeof body.userMessage !== "string" ||
    body.userMessage.trim().length === 0
  ) {
    return NextResponse.json(
      { error: "userMessage は必須です" },
      { status: 400 }
    );
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "AI 機能は現在利用できません", available: false },
      { status: 503 }
    );
  }

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  // 授業中に先生が AI コーチを止めていたら、ふつうのコーチも止める
  if (await coachPausedForStudent(adminDb, uid)) {
    return NextResponse.json({ error: COACH_PAUSED_MESSAGE }, { status: 403 });
  }

  const draft = truncateDraft(body.draft ?? "");
  const topic = (body.topic ?? "").trim();
  const universityId = body.universityId?.trim();
  const facultyId = body.facultyId?.trim();
  const oralExam = sanitizeOralExam(body.oralExam);
  // 口頭試問は小問ごとの字数を progress で渡すので、全体の字数は渡さない
  const wordLimit =
    !oralExam &&
    typeof body.wordLimit === "number" &&
    Number.isInteger(body.wordLimit) &&
    body.wordLimit > 0 &&
    body.wordLimit <= 20000
      ? body.wordLimit
      : undefined;
  // 口頭試問の文脈があるときは出題形式を確定させる（画面側の渡し忘れで小論文扱いにしない）
  const questionType = oralExam ? "oral_exam" : body.questionType;
  const sourceText = body.sourceText?.trim();
  /**
   * 出題元から TED の書き起こしとグラフを引く。書き直しで出題元が画面に無いときは、
   * 元の答案に保存した出題元を使う（本人の答案だけ）
   */
  let sourceIds: QuestionSourceIds = {
    themeId: body.themeId,
    pastQuestionId: body.pastQuestionId,
  };
  /**
   * 書き直しなら、元の答案の添削で示した課題も渡す。採点側は前回の課題が直ったかを
   * 見ているのに、コーチは知らずに別の論点を勧めていた
   */
  let previousAttempt: CoachContextPreviousAttempt | undefined;
  const parentData = body.parentEssayId
    ? (await adminDb.doc(`essays/${body.parentEssayId}`).get()).data()
    : undefined;
  if (parentData && parentData.userId === uid && parentData.feedback) {
    // 先生が外した指摘は前回の課題にしない
    const fb = withTeacherEdits(
      parentData.feedback as Partial<EssayFeedback>,
      parentData.teacherEdits
    );
    previousAttempt = {
      total: typeof parentData.scores?.total === "number" ? parentData.scores.total : 0,
      maximum: typeof fb.scoreMaximum === "number" ? fb.scoreMaximum : 50,
      focus: pickFocus(fb)?.text.slice(0, 600) ?? null,
      improvements: (fb.improvements ?? []).slice(0, 2).map((t) => String(t).slice(0, 400)),
    };
  }
  if (!sourceIds.themeId && !sourceIds.pastQuestionId && body.parentEssayId) {
    const p = parentData;
    if (p && p.userId === uid) {
      sourceIds = {
        themeId: p.questionContext?.themeId ?? null,
        pastQuestionId: p.questionContext?.pastQuestionId ?? null,
      };
    }
  }
  const questionSource = resolveQuestionSource(sourceIds);
  const chartData = body.chartData ?? questionSource.chartData;
  const lectureInfo = questionSource.lectureInfo;
  // 講座の課題を書いている場合の文脈（何のブロックを何字で書かせているか）
  const lecture = body.lectureContext;
  // 添削結果を見ながら相談している場合の文脈（生徒が読んでいる講評そのもの）
  const review = trimReviewContext(body.reviewContext);

  // スレッド取得 or 新規作成
  const threadsCol = adminDb.collection(`users/${uid}/essayCoachThreads`);
  let threadDocRef = body.threadId
    ? threadsCol.doc(body.threadId)
    : threadsCol.doc();
  let existing: CoachThread | null = null;
  if (body.threadId) {
    const snap = await threadDocRef.get();
    if (snap.exists) {
      existing = snap.data() as CoachThread;
      // 他生徒のスレッドに干渉できないよう ownership 確認
      if (existing.studentId && existing.studentId !== uid) {
        return NextResponse.json(
          { error: "権限がありません" },
          { status: 403 }
        );
      }
    } else {
      // 指定 id が無ければ新規採番 (クライアントに同じ id を返す)
      threadDocRef = threadsCol.doc();
      existing = null;
    }
  }

  // 大学 AP 取得
  let admissionPolicy: string | undefined;
  let universityName: string | undefined;
  let facultyName: string | undefined;
  if (universityId) {
    try {
      const uniSnap = await adminDb.doc(`universities/${universityId}`).get();
      if (uniSnap.exists) {
        const uni = uniSnap.data() as {
          name?: string;
          faculties?: Array<{
            id: string;
            name?: string;
            admissionPolicy?: string;
          }>;
        };
        universityName = uni.name;
        const fac = uni.faculties?.find((f) => f.id === facultyId);
        if (fac) {
          facultyName = fac.name;
          admissionPolicy = fac.admissionPolicy;
        }
      }
    } catch (err) {
      console.warn("[essay/coach] university fetch failed:", err);
    }
  }

  /**
   * 活動実績取得 (最大 5 件、structuredData あり優先)
   *
   * 口頭試問型は知識の説明を書く形式なので、活動実績・自己分析は渡さない。
   * 渡すと「なぜ薬学を学ぶのかで締めくくる」のように志望や体験へ話を寄せる。
   */
  let activities: Array<{ title: string; category?: string; summary: string }> =
    [];
  if (!oralExam) {
    try {
      const snap = await adminDb.collection(`users/${uid}/activities`).get();
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Activity);
      all.sort((a, b) => {
        const ha = a.structuredData ? 0 : 1;
        const hb = b.structuredData ? 0 : 1;
        return ha - hb;
      });
      activities = all.slice(0, MAX_ACTIVITIES).map((a) => ({
        title: a.title,
        category: a.category,
        summary: activitySummary(a),
      }));
    } catch (err) {
      console.warn("[essay/coach] activities fetch failed:", err);
    }
  }

  // 自己分析取得 (matching/chat と同じパターン)
  let selfAnalysis: CoachSelfAnalysis | undefined;
  if (!oralExam) {
    try {
      const saSnap = await adminDb.doc(`selfAnalysis/${uid}`).get();
      if (saSnap.exists) {
        const sa = saSnap.data() as {
          values?: { coreValues?: string[]; valueOrigins?: string[] };
          strengths?: { strengths?: string[] };
          interests?: { fields?: string[] };
          vision?: { longTermVision?: string };
          identity?: { selfStatement?: string };
        };
        selfAnalysis = {
          coreValues: sa.values?.coreValues,
          valueOrigins: sa.values?.valueOrigins,
          strengths: sa.strengths?.strengths,
          interests: sa.interests?.fields,
          longTermVision: sa.vision?.longTermVision,
          selfStatement: sa.identity?.selfStatement,
        };
      }
    } catch (err) {
      console.warn("[essay/coach] selfAnalysis fetch failed:", err);
    }
  }

  // 履歴 + 新規 user メッセージ
  const now = new Date().toISOString();
  const historyMessages: CoachMessage[] = existing?.messages ?? [];
  const trimmedHistory = historyMessages.slice(-MAX_HISTORY_TURNS * 2);
  const userMsg: CoachMessage = {
    role: "user",
    content: body.userMessage.trim(),
    at: now,
  };
  const turnCount = Math.floor(trimmedHistory.length / 2) + 1;

  const systemPrompt = buildEssayCoachSystemPrompt({
    topic,
    admissionPolicy,
    lecture,
    universityName,
    facultyName,
    activities,
    selfAnalysis,
    draft,
    wordLimit,
    answerForm:
      typeof body.answerForm === "string" && body.answerForm.trim()
        ? body.answerForm.slice(0, 1000)
        : undefined,
    previousAttempt,
    turnCount,
    questionType,
    sourceText,
    chartData,
    lectureInfo,
    review,
    oralExam,
  });

  // Claude 呼び出し (LLMOps: レイテンシ・トークン・コストをトレース記録)
  let reply = "";
  const traceStart = Date.now();
  try {
    const Anthropic = (await import("@anthropic-ai/sdk")).default;
    const client = new Anthropic();
    const response = await client.messages.create({
      model: COACH_MODEL,
      // 背景知識を聞かれたときは長めに答えるため、600 では途中で切れる
      // 背景知識や見本（全文の参考例）を書くため長めに取る
      max_tokens: 2500,
      system: systemPrompt,
      messages: [
        ...trimmedHistory.map((m) => ({
          role: m.role,
          content: m.content,
        })),
        { role: "user" as const, content: userMsg.content },
      ],
    });
    reply = stripMarkdown(
      response.content[0]?.type === "text" ? response.content[0].text : ""
    );
    void recordAiTrace({
      feature: "essay-coach",
      model: COACH_MODEL,
      startedAt: traceStart,
      usage: response.usage,
      uid,
      ok: true,
      meta: { turnCount },
    });
  } catch (err) {
    console.error("[essay/coach] Claude call failed:", err);
    void recordAiTrace({
      feature: "essay-coach",
      model: COACH_MODEL,
      startedAt: traceStart,
      uid,
      ok: false,
      errorMessage: err instanceof Error ? err.message : String(err),
      meta: { turnCount },
    });
    return NextResponse.json(
      { error: "AI 応答に失敗しました" },
      { status: 500 }
    );
  }

  if (!reply.trim()) {
    return NextResponse.json(
      { error: "AI が応答を生成できませんでした" },
      { status: 500 }
    );
  }

  const assistantMsg: CoachMessage = {
    role: "assistant",
    content: reply.trim(),
    at: new Date().toISOString(),
  };

  // スレッド upsert
  const nextMessages = [...historyMessages, userMsg, assistantMsg];
  const threadDoc: CoachThread = {
    id: threadDocRef.id,
    studentId: uid,
    topic,
    universityId: universityId || undefined,
    facultyId: facultyId || undefined,
    universityName,
    facultyName,
    messages: nextMessages,
    draftLength: draft.length,
    draftSnapshot: buildDraftSnapshot(draft),
    createdAt: existing?.createdAt ?? now,
    updatedAt: new Date().toISOString(),
  };
  // undefined フィールドを削除 (Firestore は undefined を拒否)
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(threadDoc)) {
    if (v !== undefined) clean[k] = v;
  }
  await threadDocRef.set(clean);

  const resBody: CoachResponseBody = {
    threadId: threadDocRef.id,
    reply: assistantMsg.content,
  };
  return NextResponse.json(resBody);
}
