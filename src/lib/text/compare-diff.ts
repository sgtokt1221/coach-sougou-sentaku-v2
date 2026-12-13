import diff from "fast-diff";

/**
 * 今の本文と書き換え案（または昔の版）を左右に並べるための差分。
 *
 * 文で揃えてから、変わった文の中だけを文字で比べる。文字だけで全体を比べると、
 * かな1字の一致で印が細切れになり、どこが変わったのか読めなくなる。
 * 本文全体の文字単位の差分（char-diff）は長さの積で打ち切るので、800字どうしには使えない。
 */
export type ComparePart = { type: "same" | "del" | "add"; text: string };

export interface CompareResult {
  /** 左（前）。same と del */
  left: ComparePart[];
  /** 右（後）。same と add */
  right: ComparePart[];
  /** ほぼ全部が変わった。印を付けず、2つを並べるだけにする */
  mostlyNew: boolean;
}

/** 変わった塊の中で一致がこれ未満なら、文字で比べず塊ごと差し替えとして出す */
const BLOCK_MIN_SAME = 0.4;
/** 変わらない字が全体のこれ未満なら「ほぼ作り直し」 */
const MOSTLY_NEW_BELOW = 0.3;
/** 変化に挟まれたこの字数以下の一致は変化に含める */
const TINY_SAME = 2;

function units(text: string): string[] {
  return text.match(/[^。！？!?\n]*[。！？!?]+[」』）)]*|[^。！？!?\n]+|\n+/g) ?? [];
}

function push(parts: ComparePart[], type: ComparePart["type"], text: string) {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last && last.type === type) last.text += text;
  else parts.push({ type, text });
}

/** 文の並びの最長共通部分列で、同じ文・消えた文・足した文に分ける */
function alignUnits(a: string[], b: string[]): { op: -1 | 0 | 1; text: string }[] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { op: -1 | 0 | 1; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: 0, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ op: -1, text: a[i++] });
    } else {
      out.push({ op: 1, text: b[j++] });
    }
  }
  while (i < n) out.push({ op: -1, text: a[i++] });
  while (j < m) out.push({ op: 1, text: b[j++] });
  return out;
}

export function compareDiff(before: string, after: string): CompareResult {
  const left: ComparePart[] = [];
  const right: ComparePart[] = [];
  let sameChars = 0;

  const flush = (del: string, add: string) => {
    if (!del && !add) return;
    if (!del || !add) {
      push(left, "del", del);
      push(right, "add", add);
      return;
    }
    const d = diff(del, add);
    const sameLen = d.reduce((s, [op, t]) => (op === diff.EQUAL ? s + t.length : s), 0);
    if (sameLen / Math.max(del.length, add.length) < BLOCK_MIN_SAME) {
      push(left, "del", del);
      push(right, "add", add);
      return;
    }
    d.forEach(([op, t], k) => {
      if (op === diff.EQUAL) {
        const tiny = t.length <= TINY_SAME && k > 0 && k < d.length - 1;
        if (tiny) {
          push(left, "del", t);
          push(right, "add", t);
        } else {
          sameChars += t.length;
          push(left, "same", t);
          push(right, "same", t);
        }
      } else if (op === diff.DELETE) {
        push(left, "del", t);
      } else {
        push(right, "add", t);
      }
    });
  };

  let del = "";
  let add = "";
  for (const u of alignUnits(units(before), units(after))) {
    if (u.op === -1) del += u.text;
    else if (u.op === 1) add += u.text;
    else {
      flush(del, add);
      del = "";
      add = "";
      sameChars += u.text.length;
      push(left, "same", u.text);
      push(right, "same", u.text);
    }
  }
  flush(del, add);

  const longer = Math.max(before.length, after.length);
  return {
    left,
    right,
    mostlyNew: longer > 0 && sameChars / longer < MOSTLY_NEW_BELOW,
  };
}
