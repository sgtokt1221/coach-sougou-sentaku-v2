/**
 * 授業の板の答案の途中の文へのコメント（sessions/{id}/boardComments/{commentId}）。
 * 講師が書き、生徒と講師の画面が読む。答案は直され続けるので、位置は保存せず
 * 引用と前後の文から表示のたびに探す（locateAnchor）。見つからなければ
 * 「この文は消されました」と出し、コメント自体は残す。
 */

export const ANCHOR_QUOTE_MAX = 80;
export const ANCHOR_CONTEXT = 24;
export const BOARD_COMMENT_MAX = 1000;
/** 1つの問題に付けられるコメントの数 */
export const BOARD_COMMENTS_PER_ITEM_MAX = 100;

export interface CommentAnchor {
  /** 選んだ文（長ければ頭から80字） */
  quote: string;
  /** 選んだ文の前の24字 */
  prefix: string;
  /** 選んだ文の後ろの24字 */
  suffix: string;
  /** 付けたときの位置と答案の版（同じ文が何度も出てくるときの手がかり） */
  start: number;
  rev: number;
}

export interface BoardComment {
  id: string;
  itemId: string;
  body: string;
  anchor: CommentAnchor;
  createdAt: string;
}

/** 選んだ範囲から引用を作る */
export function makeAnchor(
  text: string,
  start: number,
  end: number,
  rev: number
): CommentAnchor | null {
  const s = Math.max(0, Math.min(start, end));
  const e = Math.min(text.length, Math.max(start, end));
  const quote = text.slice(s, Math.min(e, s + ANCHOR_QUOTE_MAX));
  if (!quote.trim()) return null;
  return {
    quote,
    prefix: text.slice(Math.max(0, s - ANCHOR_CONTEXT), s),
    suffix: text.slice(s + quote.length, s + quote.length + ANCHOR_CONTEXT),
    start: s,
    rev,
  };
}

const str = (v: unknown, max: number) =>
  typeof v === "string" ? v.slice(0, max) : "";

export function readAnchor(raw: unknown): CommentAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const quote = str(r.quote, ANCHOR_QUOTE_MAX);
  if (!quote.trim()) return null;
  return {
    quote,
    prefix: str(r.prefix, ANCHOR_CONTEXT),
    suffix: str(r.suffix, ANCHOR_CONTEXT),
    start:
      typeof r.start === "number" && Number.isInteger(r.start) && r.start >= 0
        ? r.start
        : 0,
    rev:
      typeof r.rev === "number" && Number.isInteger(r.rev) && r.rev >= 0
        ? r.rev
        : 0,
  };
}

export function readBoardComment(
  id: string,
  data: unknown
): BoardComment | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const anchor = readAnchor(d.anchor);
  if (!anchor || typeof d.itemId !== "string" || typeof d.body !== "string") {
    return null;
  }
  return {
    id,
    itemId: d.itemId,
    body: d.body.slice(0, BOARD_COMMENT_MAX),
    anchor,
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
  };
}

/** 引用の前後がどれだけ合っているか（後ろから・前から数えた一致の字数） */
function contextScore(text: string, at: number, len: number, a: CommentAnchor) {
  let score = 0;
  for (let i = 1; i <= a.prefix.length && at - i >= 0; i++) {
    if (text[at - i] !== a.prefix[a.prefix.length - i]) break;
    score++;
  }
  for (let i = 0; i < a.suffix.length && at + len + i < text.length; i++) {
    if (text[at + len + i] !== a.suffix[i]) break;
    score++;
  }
  return score;
}

function allIndexes(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    out.push(i);
  }
  return out;
}

/** 候補のうち、前後の文が一番合い、元の位置に一番近いもの */
function best(
  text: string,
  cands: { start: number; end: number }[],
  a: CommentAnchor
) {
  let pick: { start: number; end: number } | null = null;
  let pickScore = -1;
  let pickDist = Infinity;
  for (const c of cands) {
    const score = contextScore(text, c.start, c.end - c.start, a);
    const dist = Math.abs(c.start - a.start);
    if (score > pickScore || (score === pickScore && dist < pickDist)) {
      pick = c;
      pickScore = score;
      pickDist = dist;
    }
  }
  return pick;
}

const isSpace = (ch: string) => /\s/.test(ch);

/**
 * いまの答案の中で、コメントを付けた文を探す。見つからなければ null。
 * 1) そのまま一致 2) 空白（改行）を無視して一致 3) 前後の文に挟まれた所
 */
export function locateAnchor(
  text: string,
  a: CommentAnchor
): { start: number; end: number } | null {
  const exact = allIndexes(text, a.quote).map((s) => ({
    start: s,
    end: s + a.quote.length,
  }));
  if (exact.length) return best(text, exact, a);

  // 空白を除いた文で探し、元の位置に戻す
  const map: number[] = [];
  let squeezed = "";
  for (let i = 0; i < text.length; i++) {
    if (isSpace(text[i])) continue;
    map.push(i);
    squeezed += text[i];
  }
  const q = [...a.quote].filter((ch) => !isSpace(ch)).join("");
  if (q) {
    const loose = allIndexes(squeezed, q).map((s) => ({
      start: map[s],
      end: map[s + q.length - 1] + 1,
    }));
    if (loose.length) return best(text, loose, a);
  }

  // 文が直されていても、前後の文が残っていればその間
  if (a.prefix.length >= 4 && a.suffix.length >= 4) {
    const cands: { start: number; end: number }[] = [];
    for (const p of allIndexes(text, a.prefix)) {
      const from = p + a.prefix.length;
      const s = text.indexOf(a.suffix, from);
      if (s !== -1 && s - from <= a.quote.length * 2 + 20) {
        cands.push({ start: from, end: s });
      }
    }
    const pick = best(text, cands, a);
    if (pick && pick.end > pick.start) return pick;
  }
  return null;
}
