/**
 * 指導のまとめ（生徒1人に1枚。講師どうしで共有する）。
 *
 * 保存先: users/{uid}/coachingSummary/current（Admin SDK だけが読み書きする。ルールに許可が無い）
 * - 4つの欄は講師がいつでも直せる（欄ごとの版 fieldVersions で古い画面の上書きを断る）
 * - 授業のあと AI が「今できていること」「次にやること」の書き換え案と、今回の授業の1行を出す
 *   （proposals/{sessionId}）。講師が「反映する」まで、まとめは変わらない
 * - 「うまくいった / うまくいかなかった教え方」は AI に書かせない。AI は今日試した教え方の候補を出すだけ
 * - 反映・前の版に戻すのたびに、直前の内容を versions に残す
 */

export const COACHING_TEXT_FIELDS = [
  "canDo",
  "nextSteps",
  "workedWell",
  "didNotWork",
] as const;
export type CoachingTextField = (typeof COACHING_TEXT_FIELDS)[number];

export const COACHING_FIELD_LABELS: Record<CoachingTextField, string> = {
  canDo: "今できていること",
  nextSteps: "次にやること",
  workedWell: "うまくいった教え方",
  didNotWork: "うまくいかなかった教え方",
};

/** AI が書き換え案を出す欄 */
export const COACHING_PROPOSED_FIELDS = ["canDo", "nextSteps"] as const;
export type CoachingProposedField = (typeof COACHING_PROPOSED_FIELDS)[number];

export interface CoachingHistoryEntry {
  sessionId: string;
  /** 授業の日（ISO） */
  date: string;
  text: string;
}

export type CoachingVersionedField = CoachingTextField | "lessonHistory";

export interface CoachingSummary {
  canDo: string;
  nextSteps: string;
  workedWell: string;
  didNotWork: string;
  /** これまでの授業（新しい順） */
  lessonHistory: CoachingHistoryEntry[];
  fieldVersions: Partial<Record<CoachingVersionedField, string>>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface CoachingTriedMove {
  /** 講師が試した教え方（例: 場面を1つ思い出させた） */
  move: string;
  /** その直後の生徒の答え（文字起こしからそのまま。無ければ空） */
  reaction: string;
}

export interface CoachingProposal {
  sessionId: string;
  createdAt: string;
  status: "pending" | "applied" | "dismissed";
  /** 案を作ったときの欄の版。反映のとき、これより新しく直されていたら断る */
  basedOn: Partial<Record<CoachingProposedField, string | null>>;
  /** 案を作ったときの欄の中身（差分を見せるため） */
  before: Record<CoachingProposedField, string>;
  proposed: Record<CoachingProposedField, string>;
  historyEntry: string;
  triedMoves: CoachingTriedMove[];
  changeReasons: string[];
  /** 文字起こしを途中で切ったか */
  truncated: boolean;
  appliedAt?: string;
}

export interface CoachingVersion {
  id: string;
  savedAt: string;
  savedBy: string;
  reason: "apply" | "restore";
  snapshot: Omit<CoachingSummary, "fieldVersions" | "updatedAt" | "updatedBy">;
}

export function emptyCoachingSummary(): CoachingSummary {
  return {
    canDo: "",
    nextSteps: "",
    workedWell: "",
    didNotWork: "",
    lessonHistory: [],
    fieldVersions: {},
  };
}
