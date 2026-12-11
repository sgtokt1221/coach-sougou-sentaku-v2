import type { JudgmentVerdict } from "@/lib/types/session-judgment";

/**
 * 生徒に届く授業の報告（講師が「生徒に送る」を押した時点の写し）。
 * サーバーだけが組み立てる（buildSharedReport）。講師用の理由・時刻・聞いていない問いは載せない。
 */
export type ReportVerdict = Extract<JudgmentVerdict, "ok" | "partial" | "ng">;

export interface SharedSessionReport {
  sharedAt: string;
  /** ひとこと（報告書の概要） */
  overview: string;
  goal: {
    text: string;
    verdict: ReportVerdict;
    elements: { label: string; verdict: ReportVerdict }[];
    advice: string;
  } | null;
  /** 先生の質問への答え（授業で聞いた問いだけ） */
  answers: {
    question: string;
    verdict: ReportVerdict;
    /** 生徒が言った言葉（文字起こしで確かめられたものだけ） */
    studentQuote: string;
    advice: string;
  }[];
  /** 判定が無い回（録音しなかった回）だけ使う */
  strengths: string[];
  improvements: string[];
  /** 次の授業までにやること（生徒の分だけ）。id は文から作るので、送り直してもチェックが残る */
  todos: { id: string; task: string; deadline?: string }[];
  /** 授業の板で書いたもの（答案と先生のコメント）。板を使わなかった回・旧い写しには無い */
  boardWork?: {
    label: string;
    prompt: string;
    text: string;
    comments: { quote: string; body: string }[];
  }[];
}
