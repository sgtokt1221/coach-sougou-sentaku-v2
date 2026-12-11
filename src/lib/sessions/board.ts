import type { PracticeQuestion } from "@/lib/types/growth-report";

/**
 * 授業中に講師が生徒の画面へ出す問題（共有の板）。
 *
 * 写しは sessions/{id}/board/state に1枚だけ置き、生徒の画面が直接購読する。
 * 生徒が読む文書なので、講師だけの情報（解答例・関連する弱点・講師メモ・
 * 採点の観点・深掘り質問）は1項目も置かない。写すときは toBoardItem の
 * 許可リストだけを通す（類題をスプレッドすると解答例まで生徒に届く）。
 *
 * 日付は ISO 文字列（sessions 系と同じ）。書くのはサーバー（Admin SDK）だけ。
 */
export const BOARD_STATE_DOC = "state";

/** 1回の授業で出せる問題の数の上限（文書の大きさを抑える） */
export const BOARD_ITEMS_MAX = 30;

export type BoardItemKind = "essay" | "interview";

export interface BoardItem {
  /**
   * 出題ごとに新しく振る。類題の id（pq_p_1 等）は台本を作り直すと別の問題に
   * 使い回されるので、答案を結び付ける鍵にはしない。
   */
  id: string;
  /** 面接は質問だけを出す（答えは口頭） */
  kind: BoardItemKind;
  /** 出した時点の問題文の写し。あとで類題を直しても変わらない */
  prompt: string;
  source: { type: "practice"; questionId: string };
  createdAt: string;
}

export interface SessionBoardState {
  studentId: string;
  teacherId: string;
  /** 生徒の画面にいま出している問題。null なら何も出していない */
  activeItemId: string | null;
  items: BoardItem[];
  updatedAt: string;
}

/** 類題から生徒に見せてよい項目だけを写す */
export function toBoardItem(
  q: Pick<PracticeQuestion, "id" | "type" | "title">,
  id: string,
  now: string
): BoardItem {
  return {
    id,
    kind: q.type === "interview" ? "interview" : "essay",
    prompt: q.title.trim(),
    source: { type: "practice", questionId: q.id },
    createdAt: now,
  };
}

function readItem(raw: unknown): BoardItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const source = r.source as Record<string, unknown> | undefined;
  if (
    typeof r.id !== "string" ||
    typeof r.prompt !== "string" ||
    typeof r.createdAt !== "string" ||
    typeof source?.questionId !== "string"
  ) {
    return null;
  }
  return {
    id: r.id,
    kind: r.kind === "interview" ? "interview" : "essay",
    prompt: r.prompt,
    source: { type: "practice", questionId: source.questionId },
    createdAt: r.createdAt,
  };
}

/** 文書を読む。壊れた項目は落とし、出している問題が無ければ null にする */
export function readBoardState(data: unknown): SessionBoardState | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const items = Array.isArray(d.items)
    ? d.items.map(readItem).filter((x): x is BoardItem => x !== null)
    : [];
  const active =
    typeof d.activeItemId === "string" &&
    items.some((i) => i.id === d.activeItemId)
      ? d.activeItemId
      : null;
  return {
    studentId: typeof d.studentId === "string" ? d.studentId : "",
    teacherId: typeof d.teacherId === "string" ? d.teacherId : "",
    activeItemId: active,
    items,
    updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : "",
  };
}

export function activeBoardItem(
  state: SessionBoardState | null
): BoardItem | null {
  if (!state?.activeItemId) return null;
  return state.items.find((i) => i.id === state.activeItemId) ?? null;
}

export const BOARD_KIND_LABELS: Record<BoardItemKind, string> = {
  essay: "小論文",
  interview: "面接の質問",
};

/**
 * 生徒が板の問題に書いている答案の写し（sessions/{id}/boardTexts/{itemId}）。
 * 正本は users/{uid}/essayDrafts/{boardDraftId}。両方を同じトランザクションで書く。
 * rev は保存のたびに 1 ずつ増える整数。古い版からの保存は断る（409）。
 */
export type BoardTextEditor = "student" | "teacher";

export interface BoardText {
  text: string;
  rev: number;
  /** ISO 文字列。まだ何も書いていなければ空 */
  updatedAt: string;
  /** 最後に保存した側（役割だけ。誰かは置かない） */
  editor?: BoardTextEditor;
}

/** 答案1件の長さの上限（ふつうの下書きと同じ） */
export const BOARD_TEXT_MAX = 20000;

/** 板の答案の正本の下書き id。普通の下書きの id（draft_…）と重ならない */
export const BOARD_DRAFT_PREFIX = "sb_";
export const boardDraftId = (sessionId: string, itemId: string) =>
  `${BOARD_DRAFT_PREFIX}${sessionId}_${itemId}`;

export function readBoardText(data: unknown): BoardText {
  const d = (data ?? {}) as Record<string, unknown>;
  return {
    text: typeof d.text === "string" ? d.text : "",
    rev: typeof d.rev === "number" && Number.isInteger(d.rev) ? d.rev : 0,
    updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : "",
    ...(d.editor === "student" || d.editor === "teacher"
      ? { editor: d.editor }
      : {}),
  };
}

/** 問題文の「600字」などから字数の目安を取る。無ければ null */
export function boardCharLimit(prompt: string): number | null {
  const m = prompt.match(/(\d{2,5})\s*字/);
  return m ? Number(m[1]) : null;
}
