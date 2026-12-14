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

/** result: 添削・面接の結果を見せるだけ（書く欄は無い） */
export type BoardItemKind = "essay" | "interview" | "document" | "result";

/** 書類の出し方。edit: 本物の書類を一緒に直す / rewrite: 下書きに白紙から書き、最後に新しい書類として保存する（元の書類は変えない） */
export type DocumentBoardMode = "edit" | "rewrite";

export type BoardItemSource =
  | { type: "practice"; questionId: string }
  | { type: "document"; documentId: string; mode: DocumentBoardMode }
  /** 結果は id だけを置き、中身は生徒側が持ち主の確認をする結果 API で読む（板には写さない） */
  | { type: "essayResult"; essayId: string }
  | { type: "interviewResult"; interviewId: string };

export interface BoardItem {
  /**
   * 出題ごとに新しく振る。類題の id（pq_p_1 等）は台本を作り直すと別の問題に
   * 使い回されるので、答案を結び付ける鍵にはしない。
   */
  id: string;
  /** 面接は質問だけを出す（答えは口頭） */
  kind: BoardItemKind;
  /** 出した時点の問題文の写し。出している間に類題を直すとそろえる（syncShownPracticePrompt）。下げた後は変わらない */
  prompt: string;
  source: BoardItemSource;
  /** 字数の目安（書類の目標字数）。無ければ問題文の「600字」などから取る */
  charLimit?: number;
  /** 先生が決めた制限時間。生徒の画面でカウントダウンする。時間が過ぎても書ける */
  timer?: BoardTimer;
  createdAt: string;
}

export interface BoardTimer {
  minutes: number;
  /** 測り始めた時刻（ISO） */
  startedAt: string;
}

/** 先生が選べる制限時間（分） */
export const BOARD_TIMER_MINUTES = [5, 10, 15, 20, 30, 45, 60] as const;

export interface SessionBoardState {
  studentId: string;
  teacherId: string;
  /** 生徒の画面にいま出している問題。null なら何も出していない */
  activeItemId: string | null;
  items: BoardItem[];
  updatedAt: string;
  /** 先生が AI コーチを止めた時刻。無ければ動いている。止め忘れても COACH_PAUSE_TTL_MS で動き出す */
  coachPausedAt?: string;
}

/** 止め忘れても、ふつうの小論文コーチ・書類コーチがいつまでも使えなくならないように */
export const COACH_PAUSE_TTL_MS = 3 * 60 * 60 * 1000;

export function isCoachPaused(
  state: Pick<SessionBoardState, "coachPausedAt"> | null,
  now = Date.now()
) {
  const at = state?.coachPausedAt ? Date.parse(state.coachPausedAt) : NaN;
  return Number.isFinite(at) && now - at < COACH_PAUSE_TTL_MS;
}

/** 授業中の AI コーチとのやりとり（生徒の質問と AI の返事）。sessions/{id}/boardCoach/{itemId} */
export interface BoardCoachMessage {
  role: "user" | "assistant";
  content: string;
  at: string;
}

export const BOARD_COACH_QUESTION_MAX = 500;
/** 1つの問題で聞ける回数（費用の歯止め） */
export const BOARD_COACH_TURNS_MAX = 30;

export function readBoardCoach(data: unknown): BoardCoachMessage[] {
  const raw = (data as { messages?: unknown } | undefined)?.messages;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m) =>
    m &&
    typeof m === "object" &&
    (m.role === "user" || m.role === "assistant") &&
    typeof m.content === "string"
      ? [
          {
            role: m.role as BoardCoachMessage["role"],
            content: m.content,
            at: typeof m.at === "string" ? m.at : "",
          },
        ]
      : []
  );
}

/** 答案を書ける問題か（面接の質問は口頭で答える） */
export const isWritableItem = (item: BoardItem) =>
  item.kind !== "interview" && item.kind !== "result";

/**
 * 書類から生徒に見せてよい項目（名前・大学と学部・設問・目標字数）だけを写す。
 * 本文・添削・講師のコメントは写さない。
 */
export function toDocumentBoardItem(
  doc: {
    id: string;
    label: string;
    universityName?: string;
    facultyName?: string;
    question?: string;
    targetWordCount?: number;
  },
  mode: DocumentBoardMode,
  id: string,
  now: string
): BoardItem {
  const where = [doc.universityName, doc.facultyName].filter(Boolean).join(" ");
  const head = where ? `${doc.label}（${where}）` : doc.label;
  const question = doc.question?.trim();
  return {
    id,
    kind: "document",
    prompt: question ? `${head}\n${question}` : head,
    source: { type: "document", documentId: doc.id, mode },
    ...(doc.targetWordCount && doc.targetWordCount > 0
      ? { charLimit: Math.round(doc.targetWordCount) }
      : {}),
    createdAt: now,
  };
}

/** 添削・面接の結果を見せる項目。題名と id だけを置く */
export function toResultBoardItem(
  source: Extract<BoardItemSource, { type: "essayResult" | "interviewResult" }>,
  title: string,
  id: string,
  now: string
): BoardItem {
  return { id, kind: "result", prompt: title, source, createdAt: now };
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

function readSource(raw: unknown): BoardItemSource | null {
  const s = raw as Record<string, unknown> | undefined;
  if (s?.type === "document") {
    if (typeof s.documentId !== "string") return null;
    return {
      type: "document",
      documentId: s.documentId,
      mode: s.mode === "rewrite" ? "rewrite" : "edit",
    };
  }
  if (s?.type === "essayResult") {
    return typeof s.essayId === "string"
      ? { type: "essayResult", essayId: s.essayId }
      : null;
  }
  if (s?.type === "interviewResult") {
    return typeof s.interviewId === "string"
      ? { type: "interviewResult", interviewId: s.interviewId }
      : null;
  }
  if (typeof s?.questionId !== "string") return null;
  return { type: "practice", questionId: s.questionId };
}

function readItem(raw: unknown): BoardItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const source = readSource(r.source);
  if (
    typeof r.id !== "string" ||
    typeof r.prompt !== "string" ||
    typeof r.createdAt !== "string" ||
    !source
  ) {
    return null;
  }
  return {
    id: r.id,
    kind:
      source.type === "document"
        ? "document"
        : source.type === "essayResult" || source.type === "interviewResult"
          ? "result"
          : r.kind === "interview"
            ? "interview"
            : "essay",
    prompt: r.prompt,
    source,
    ...(typeof r.charLimit === "number" && r.charLimit > 0
      ? { charLimit: r.charLimit }
      : {}),
    ...(readTimer(r.timer) ? { timer: readTimer(r.timer)! } : {}),
    createdAt: r.createdAt,
  };
}

function readTimer(raw: unknown): BoardTimer | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  return typeof t.minutes === "number" &&
    t.minutes > 0 &&
    typeof t.startedAt === "string"
    ? { minutes: t.minutes, startedAt: t.startedAt }
    : null;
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
    ...(typeof d.coachPausedAt === "string"
      ? { coachPausedAt: d.coachPausedAt }
      : {}),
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
  document: "出願書類",
  result: "結果",
};

export const DOCUMENT_MODE_LABELS: Record<DocumentBoardMode, string> = {
  edit: "一緒に直す",
  rewrite: "新しい書類で書く",
};

/** 生徒・講師の画面に出す問題の種類 */
export function boardItemLabel(item: BoardItem): string {
  if (item.source.type === "essayResult") return "添削の結果";
  if (item.source.type === "interviewResult") return "面接の結果";
  return item.source.type === "document"
    ? `${BOARD_KIND_LABELS.document}・${DOCUMENT_MODE_LABELS[item.source.mode]}`
    : BOARD_KIND_LABELS[item.kind];
}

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

/** 字数の目安。書類は目標字数、類題は問題文の「600字」などから取る。無ければ null */
export function boardCharLimit(
  item: Pick<BoardItem, "prompt" | "charLimit">
): number | null {
  if (item.charLimit) return item.charLimit;
  // 「１,２００字」のような全角・桁区切りも読む
  const prompt = item.prompt
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/(\d)[,，](?=\d{3})/g, "$1");
  const m = prompt.match(/(\d{2,5})\s*字/);
  return m ? Number(m[1]) : null;
}
