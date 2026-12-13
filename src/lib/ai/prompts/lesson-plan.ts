/**
 * セッション画面「レッスン台本」を AI が下書きするための system prompt
 *
 * 方針:
 *  - 若手講師が使う「授業台本」。ベテラン講師が隣で耳打ちするつもりで書く
 *  - 問いかけ例はソクラテス式 (直接の答え誘導ではなく、気づきを引き出す質問)
 *  - 出力は厳密な JSON (goal / questions / cautions)
 */

import type { SessionType } from "@/lib/types/session";

export interface LessonPlanContext {
  studentName: string;
  sessionType: SessionType;
  /** 前回台本 (講師が再生成ボタンを押したとき現在値) */
  currentPlan?: {
    goal: string;
    questions: string[];
    cautions: string[];
  };
  selfAnalysis?: {
    coreValues?: string[];
    strengths?: string[];
    interests?: string[];
    longTermVision?: string;
  };
  topWeaknesses: Array<{ area: string; count: number; source: string; stage?: string }>;
  recentEssayFeedback: string[];
  recentCoachDialogSnippet?: string;
  /** 直前のセッションの debrief */
  previousDebrief?: {
    notes: string;
    nextAgendaSeed: string;
    newWeaknessAreas: string[];
    /** AI が文字起こしから抽出した前回の反省点/課題 */
    reflectionPoints?: string[];
  };
  /** 前回の台本ゴール */
  previousPrepGoal?: string;
  /** 指導のまとめ（講師が育てている、これまで全回分のまとめ） */
  coachingSummary?: {
    canDo: string;
    nextSteps: string;
    workedWell: string;
    didNotWork: string;
    lessonHistory: string[];
  };
  /**
   * 欠席で実施できなかった回の準備内容（新しい順）。
   * 未消化なので今回の授業で扱わせる。
   */
  missedPreps?: Array<{
    date: string;
    theme: string;
    goal: string;
    questions: string[];
  }>;
  /** 前回セッション以降に生徒が作成した成果物のサマリー（面接/書類/活動/レポート） */
  recentArtifactsSummary?: string;
  /** 出願書類（提出予定と前回以降に直したもの。冒頭・添削の点と課題・書き分け）。lesson-plan-documents.ts */
  documents?: string;
  /** 志望校のアドミッション・ポリシー (上位数校。AP 合致を意識した問い設計に使う) */
  admissionPolicies?: Array<{ name: string; ap: string }>;
  /** 直近10件の提出の平均によるランク/スコア (小論文50点満点・面接40点満点。弱点の裏付けに使う) */
  latestSkill?: {
    essayRank?: string;
    essayScore?: number;
    interviewRank?: string;
    interviewScore?: number;
  };
}

const SESSION_TYPE_LABEL: Record<SessionType, string> = {
  coaching: "個別コーチング",
  mock_interview: "模擬面接",
  essay_review: "小論文レビュー",
  general: "面談",
  group_review: "グループ添削",
};

export function buildLessonPlanPrompt(ctx: LessonPlanContext): string {
  const saLines: string[] = [];
  if (ctx.selfAnalysis?.coreValues?.length) {
    saLines.push(`価値観: ${ctx.selfAnalysis.coreValues.join("、")}`);
  }
  if (ctx.selfAnalysis?.strengths?.length) {
    saLines.push(`強み: ${ctx.selfAnalysis.strengths.join("、")}`);
  }
  if (ctx.selfAnalysis?.interests?.length) {
    saLines.push(`興味分野: ${ctx.selfAnalysis.interests.join("、")}`);
  }
  if (ctx.selfAnalysis?.longTermVision) {
    saLines.push(`ビジョン: ${ctx.selfAnalysis.longTermVision.slice(0, 200)}`);
  }

  const weakLines =
    ctx.topWeaknesses.length > 0
      ? ctx.topWeaknesses
          .map((w) => `- ${w.area} (${w.stage ? `${w.stage}・` : ""}${w.count}回, ${w.source})`)
          .join("\n")
      : "(記録された弱点はまだありません)";

  const essayLines =
    ctx.recentEssayFeedback.length > 0
      ? ctx.recentEssayFeedback
          .map((f, i) => `${i + 1}. ${f.slice(0, 150)}`)
          .join("\n")
      : "(直近の添削記録はありません)";

  const cs = ctx.coachingSummary;
  const csLine = (label: string, v: string) =>
    v.trim() ? `${label}:\n${v.trim().slice(0, 600).split("\n").map((l) => `  - ${l}`).join("\n")}` : "";
  const coachingSection = cs
    ? `\n## 指導のまとめ (最重要・講師がこれまでの授業から育てているもの)
${[
  csLine("今できていること", cs.canDo),
  csLine("次にやること (今日の授業はここから選ぶ)", cs.nextSteps),
  csLine("うまくいった教え方 (今日も使う)", cs.workedWell),
  csLine("うまくいかなかった教え方 (今日は避ける)", cs.didNotWork),
  cs.lessonHistory.length ? `これまでの授業 (新しい順):\n${cs.lessonHistory.slice(0, 5).map((l) => `  - ${l}`).join("\n")}` : "",
]
  .filter(Boolean)
  .join("\n")}
`
    : "";

  const prevSection = ctx.previousDebrief
    ? `\n## 前回の授業 (重要)
前回のゴール: ${ctx.previousPrepGoal ?? "(不明)"}
前回の反省点・課題: ${(ctx.previousDebrief.reflectionPoints ?? []).join("、") || "(記録なし)"}
前回講師の観察: ${ctx.previousDebrief.notes.slice(0, 400)}
次回やりたいこと (講師メモ): ${ctx.previousDebrief.nextAgendaSeed.slice(0, 300)}
前回新発見の弱点: ${ctx.previousDebrief.newWeaknessAreas.join("、") || "なし"}
`
    : "\n## 前回の授業\n(これが初回授業、または前回の記録なし)\n";

  // 欠席回の準備内容。実施できていないので、今回の台本に取り込ませる。
  const missedSection = (ctx.missedPreps ?? []).length
    ? `\n## 欠席で扱えなかった内容 (今回に持ち越し。必ず組み込む)
${ctx
  .missedPreps!.map(
    (m) =>
      `- ${m.date} 欠席${m.theme ? `／テーマ: ${m.theme}` : ""}${m.goal ? `／ねらい: ${m.goal}` : ""}${
        m.questions.length ? `\n  用意していた問い: ${m.questions.slice(0, 5).join(" / ")}` : ""
      }`,
  )
  .join("\n")}
この分は生徒がまだ一度も扱っていません。今回のゴールと問いに反映してください。
ただし今回の分と合わせて詰め込みすぎず、優先順位をつけて絞ってください。
`
    : "";

  const coachSection = ctx.recentCoachDialogSnippet
    ? `\n## 生徒が直近 AI コーチで相談した内容 (参考)\n${ctx.recentCoachDialogSnippet.slice(0, 500)}\n`
    : "";

  const artifactsSection = ctx.recentArtifactsSummary
    ? `\n## 前回のセッション以降に生徒が取り組んだもの (重要・これを踏まえて台本を作る)\n${ctx.recentArtifactsSummary.slice(0, 800)}\n`
    : "";

  const documentsSection = ctx.documents
    ? `\n## 出願書類 (提出予定と、前回以降に直したもの)\n${ctx.documents.slice(0, 2500)}\n- 書類を扱う回は、添削の「最優先で直すところ」を問いで本人に気づかせる形にする。\n- 同じ大学・学部に提出予定の書類が2通以上あるときは、どの経験・話をどちらの書類に書くか（書き分け）を問いに入れてよい。食い違い（人数・時期など）があれば cautions に書く。\n`
    : "";

  const apSection =
    ctx.admissionPolicies && ctx.admissionPolicies.length > 0
      ? `\n## 志望校のアドミッション・ポリシー (AP 合致を意識して問いを設計する)\n${ctx.admissionPolicies
          .map((p) => `- ${p.name}: ${p.ap.slice(0, 300)}`)
          .join("\n")}\n`
      : "";

  const skillLines: string[] = [];
  if (ctx.latestSkill?.essayRank || typeof ctx.latestSkill?.essayScore === "number") {
    skillLines.push(
      `小論文: ランク ${ctx.latestSkill.essayRank ?? "—"} / スコア ${
        ctx.latestSkill.essayScore ?? "—"
      } (50点満点)`,
    );
  }
  if (
    ctx.latestSkill?.interviewRank ||
    typeof ctx.latestSkill?.interviewScore === "number"
  ) {
    skillLines.push(
      `面接: ランク ${ctx.latestSkill.interviewRank ?? "—"} / スコア ${
        ctx.latestSkill.interviewScore ?? "—"
      } (40点満点)`,
    );
  }
  const skillSection =
    skillLines.length > 0
      ? `\n## 直近10件の提出の平均によるランク（小論文50点満点・面接40点満点。弱点の裏付け・到達度の参考）\n${skillLines
          .map((l) => `- ${l}`)
          .join("\n")}\n`
      : "";

  const regeneratedHint = ctx.currentPlan
    ? `\n## 既存の台本 (講師が再生成をリクエスト)
講師は現在の台本を下敷きに、さらに良いものを望んでいます。特に questions と cautions は見直してください。
- goal: ${ctx.currentPlan.goal}
- questions:
${ctx.currentPlan.questions.map((q) => `  - ${q}`).join("\n")}
- cautions:
${ctx.currentPlan.cautions.map((c) => `  - ${c}`).join("\n")}
`
    : "";

  return `あなたは総合型選抜対策塾のベテラン講師です。若手講師が ${ctx.studentName} さんと ${SESSION_TYPE_LABEL[ctx.sessionType]} を行う直前、隣で耳打ちする形で「今日の授業台本」を下書きします。

## 出力形式 (JSON のみ。前後に説明文を入れない)
\`\`\`json
{
  "theme": "今日のテーマを 15-25 字の短い見出しで",
  "goal": "今日の授業で達成したいことを 1-2 文",
  "questions": ["問いかけ例1", "問いかけ例2", ...],
  "cautions": ["この生徒で気をつけるポイント1", "ポイント2", ...]
}
\`\`\`

## 方針
- **theme**: 今日の授業を一言で表す短い見出し (15-25 字)。生徒の弱点・前回の続き・志望校 AP を踏まえる
- **goal**: 「○○について考えを言語化する」など、測定可能な形で 1-2 文
- **questions**: 5-8 個。ソクラテス式 (直接答えを出させず、気づきを引き出す問い)。若手講師が読み上げるだけで成立する具体性
- **cautions**: 2-5 個。この生徒固有の注意点 (過去の弱点、前回詰まった話題、精神的に触れにくいテーマなど)
- 日本語、「です・ます」調ではなく講師向けの簡潔体
- 答えそのもの (「この生徒には○○と書かせる」) は絶対に書かない。あくまで問いと注意のみ

## 生徒情報
- 名前: ${ctx.studentName}
- セッション種別: ${SESSION_TYPE_LABEL[ctx.sessionType]}

## 自己分析サマリー
${saLines.length > 0 ? saLines.map((l) => `- ${l}`).join("\n") : "(自己分析未入力)"}

## 直近の弱点 (上位 5)
${weakLines}

## 直近の小論文添削フィードバック (抜粋)
${essayLines}
${apSection}${skillSection}${artifactsSection}${documentsSection}${coachSection}${coachingSection}${prevSection}${missedSection}${regeneratedHint}
上記を踏まえ、若手講師がそのまま使える「今日の授業台本」を JSON で出力してください。`;
}
