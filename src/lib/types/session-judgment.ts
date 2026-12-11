/**
 * 授業の判定（ゴールと台本の問いかけごとに ○△×）。
 *
 * 保存先: sessions/{id}/teacherOnly/judgment（Admin SDK だけが読み書きする。ルールに許可が無い）
 * - ai: AI の判定。作り直すとここだけ置き換わる
 * - edits: 講師の直し。作り直しても消えない（問いかけは文が同じときだけ効く）
 * 生徒に届けるのは判定の印・生徒の発言・生徒へのひとことだけ（理由と時刻は講師用）。
 */

export type JudgmentVerdict = "ok" | "partial" | "ng" | "not_asked" | "unknown";

export const JUDGMENT_VERDICTS: JudgmentVerdict[] = [
  "ok",
  "partial",
  "ng",
  "not_asked",
  "unknown",
];

export const JUDGMENT_MARK: Record<JudgmentVerdict, string> = {
  ok: "○",
  partial: "△",
  ng: "×",
  not_asked: "―",
  unknown: "？",
};

export const JUDGMENT_LABEL: Record<JudgmentVerdict, string> = {
  ok: "できた",
  partial: "半分できた",
  ng: "まだ",
  not_asked: "聞いていない",
  unknown: "分からない",
};

export interface JudgmentGoalElement {
  label: string;
  verdict: JudgmentVerdict;
  note: string;
}

export interface JudgmentItemAi {
  verdict: JudgmentVerdict;
  /** 生徒の発言（文字起こしから写したもの） */
  studentQuote: string;
  /** 生徒の発言が文字起こし（または板に書いた本文）に本当にあるか */
  quoteVerified: boolean;
  /** "written": 授業の板に書いた本文から写した言葉。無ければ話した言葉 */
  quoteSource?: "written";
  /** 講師向けの理由 */
  reason: string;
  /** 生徒へのひとこと（次にどうすればよいか） */
  advice: string;
  /** 録音の何秒目か。分からなければ null */
  atSec: number | null;
}

export interface JudgmentQuestionAi extends JudgmentItemAi {
  index: number;
  /** 判定したときの問いかけの文（台本が直されたら、直しを当てない） */
  text: string;
}

export interface JudgmentGoalAi {
  text: string;
  verdict: JudgmentVerdict;
  elements: JudgmentGoalElement[];
  reason: string;
  advice: string;
}

export interface SessionJudgmentAi {
  goal: JudgmentGoalAi | null;
  questions: JudgmentQuestionAi[];
  generatedAt: string;
  /** 文字起こしを途中で切ったか */
  truncated: boolean;
  /** 講師と生徒の声が分かれているか（片側録音は分かれない） */
  speakerSeparated: boolean;
  model: string;
}

export interface JudgmentEdit {
  verdict?: JudgmentVerdict;
  advice?: string;
  /** 問いかけの直しは、この文の問いにだけ当てる */
  questionText?: string;
  editedAt: string;
  editedBy: string;
}

export interface SessionJudgment {
  ai: SessionJudgmentAi | null;
  /** "goal" または "q{番号}" */
  edits: Record<string, JudgmentEdit>;
  updatedAt?: string;
}

export const judgmentEditKey = (target: "goal" | number) =>
  target === "goal" ? "goal" : `q${target}`;

/** 講師の直しを重ねた判定（画面・生徒への報告で使う） */
export function effectiveJudgment(j: SessionJudgment) {
  const ai = j.ai;
  if (!ai) return null;
  const goalEdit = j.edits.goal;
  return {
    ...ai,
    goal: ai.goal
      ? {
          ...ai.goal,
          verdict: goalEdit?.verdict ?? ai.goal.verdict,
          advice: goalEdit?.advice ?? ai.goal.advice,
          edited: !!goalEdit,
        }
      : null,
    questions: ai.questions.map((q) => {
      const e = j.edits[judgmentEditKey(q.index)];
      const applies = !!e && (!e.questionText || e.questionText === q.text);
      return {
        ...q,
        verdict: applies && e?.verdict ? e.verdict : q.verdict,
        advice: applies && e?.advice !== undefined ? e.advice : q.advice,
        edited: applies,
      };
    }),
  };
}
