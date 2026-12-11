import diff from "fast-diff";

/**
 * 授業の板の答案を、生徒と講師が同時に直したときの3方向マージ。
 *
 * 元の文（base）から、手元の直し（local）と相手の直し（remote）をそれぞれ塊に分け、
 * 両方を base に当てる。離れた所の直しはどちらも残る。
 * 同じ所を別々に直した（塊が重なった）ときは、手元の直しを当てたうえで相手が書き足した文を
 * 後ろに残す（打った文字は消さない。相手が消した文字は戻る）。両側が同じ直しなら1回だけ当てる。
 */

interface Edit {
  /** base の中の位置 [start, end) を text に置き換える */
  start: number;
  end: number;
  text: string;
  side: "local" | "remote";
}

function editsOf(base: string, other: string, side: Edit["side"]): Edit[] {
  const out: Edit[] = [];
  let pos = 0;
  let cur: Edit | null = null;
  for (const [op, s] of diff(base, other)) {
    if (op === diff.EQUAL) {
      if (cur) out.push(cur);
      cur = null;
      pos += s.length;
      continue;
    }
    cur ??= { start: pos, end: pos, text: "", side };
    if (op === diff.DELETE) {
      cur.end += s.length;
      pos += s.length;
    } else {
      cur.text += s;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** 2つの直しが同じ所に当たるか。隣り合う・同じ位置への書き足し同士は重ならない */
function overlaps(a: Edit, b: Edit): boolean {
  if (a.start < b.end && b.start < a.end) return true;
  if (a.start === a.end && b.start < a.start && a.start < b.end) return true;
  if (b.start === b.end && a.start < b.start && b.start < a.end) return true;
  return false;
}

function applyWithin(base: string, from: number, to: number, edits: Edit[]) {
  let s = "";
  let p = from;
  for (const e of edits) {
    s += base.slice(p, e.start) + e.text;
    p = e.end;
  }
  return s + base.slice(p, to);
}

const sameEdits = (a: Edit[], b: Edit[]) =>
  a.length === b.length &&
  a.every(
    (e, i) =>
      e.start === b[i].start && e.end === b[i].end && e.text === b[i].text
  );

export interface MergeResult {
  text: string;
  /** 同じ所を別々に直していた */
  conflict: boolean;
}

export function merge3(
  base: string,
  local: string,
  remote: string
): MergeResult {
  if (local === base || local === remote)
    return { text: remote, conflict: false };
  if (remote === base) return { text: local, conflict: false };

  // 同じ位置では相手の書き足しを先に、範囲より書き足しを先に並べる
  const all = [
    ...editsOf(base, remote, "remote"),
    ...editsOf(base, local, "local"),
  ].sort(
    (a, b) =>
      a.start - b.start ||
      a.end - b.end ||
      (a.side === b.side ? 0 : a.side === "remote" ? -1 : 1)
  );

  const groups: Edit[][] = [];
  for (const e of all) {
    const last = groups[groups.length - 1];
    if (last && last.some((m) => overlaps(m, e))) last.push(e);
    else groups.push([e]);
  }

  let out = "";
  let pos = 0;
  let conflict = false;
  for (const g of groups) {
    const from = Math.min(...g.map((e) => e.start));
    const to = Math.max(...g.map((e) => e.end));
    out += base.slice(pos, from);
    const mine = g.filter((e) => e.side === "local");
    const theirs = g.filter((e) => e.side === "remote");
    if (mine.length === 0 || theirs.length === 0 || sameEdits(mine, theirs)) {
      out += applyWithin(base, from, to, mine.length ? mine : theirs);
    } else {
      conflict = true;
      out +=
        applyWithin(base, from, to, mine) + theirs.map((e) => e.text).join("");
    }
    pos = to;
  }
  return { text: out + base.slice(pos), conflict };
}

/**
 * 文を差し替えたとき、カーソルの位置を中身に合わせて動かす。
 * 前の方で増えた・減った分だけずらす。カーソルの位置ちょうどへの書き足しは後ろに置く。
 */
export function mapCaret(before: string, after: string, caret: number): number {
  let oldPos = 0;
  let newPos = 0;
  for (const [op, s] of diff(before, after)) {
    if (op === diff.EQUAL) {
      if (caret <= oldPos + s.length) return newPos + (caret - oldPos);
      oldPos += s.length;
      newPos += s.length;
    } else if (op === diff.DELETE) {
      // 消された所にカーソルがあれば、消えた所の頭へ
      if (caret <= oldPos + s.length) return newPos;
      oldPos += s.length;
    } else if (oldPos < caret) {
      newPos += s.length;
    }
  }
  return newPos;
}
