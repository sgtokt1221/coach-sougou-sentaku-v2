"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { BoardTextEditor } from "@/lib/sessions/board";

/** 相手のカーソル。位置は相手の画面の文での位置と、その直前の数文字 */
export interface RemoteCursor {
  pos: number;
  before: string;
}

/** これより古い位置は出さない（閉じた画面のカーソルが残り続けないように） */
const STALE_MS = 2 * 60 * 1000;

/** 答案の写しの文書から、相手（role でない方）のカーソルを読む */
export function readRemoteCursor(
  data: unknown,
  me: BoardTextEditor
): RemoteCursor | null {
  const other: BoardTextEditor = me === "student" ? "teacher" : "student";
  const c = (data as { cursors?: Record<string, unknown> } | undefined)
    ?.cursors?.[other] as
    | { pos?: unknown; before?: unknown; at?: unknown }
    | undefined;
  if (!c || typeof c.pos !== "number" || c.pos < 0) return null;
  const at = typeof c.at === "string" ? Date.parse(c.at) : NaN;
  if (!Number.isFinite(at) || Date.now() - at > STALE_MS) return null;
  return { pos: c.pos, before: typeof c.before === "string" ? c.before : "" };
}

/**
 * 相手の文と自分の文がずれていても、直前の文字を目印に近い位置へ合わせる。
 * 見つからなければ位置をそのまま（文の長さに収めて）使う。
 */
export function locateCursor(text: string, cursor: RemoteCursor): number {
  const p = Math.min(Math.max(cursor.pos, 0), text.length);
  const before = cursor.before;
  if (!before || text.slice(p - before.length, p) === before) return p;
  let best = -1;
  let i = text.indexOf(before);
  while (i !== -1) {
    const end = i + before.length;
    if (best < 0 || Math.abs(end - p) < Math.abs(best - p)) best = end;
    i = text.indexOf(before, i + 1);
  }
  return best >= 0 ? best : p;
}

/**
 * 答案の欄の上に、相手のカーソルを重ねて描く（Google ドキュメントのように）。
 * 欄と同じ大きさ・余白・文字の透明な写しを重ね、その位置に縦線と名前を置く。
 * 呼ぶ側は欄を relative の箱に入れる。
 */
export function BoardRemoteCaret({
  areaRef,
  text,
  cursor,
  label,
}: {
  areaRef: RefObject<HTMLTextAreaElement | null>;
  text: string;
  cursor: RemoteCursor | null;
  label: string;
}) {
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(
    null
  );

  // 欄の大きさ（スクロールバーを除いた幅）とスクロールに合わせる
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const sync = () => {
      setBox({ width: el.clientWidth, height: el.clientHeight });
      if (mirrorRef.current) mirrorRef.current.scrollTop = el.scrollTop;
    };
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    el.addEventListener("scroll", sync);
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", sync);
    };
  }, [areaRef]);

  useLayoutEffect(() => {
    const el = areaRef.current;
    if (el && mirrorRef.current) mirrorRef.current.scrollTop = el.scrollTop;
  });

  if (!cursor || !box) return null;
  const p = locateCursor(text, cursor);
  return (
    <div
      ref={mirrorRef}
      aria-hidden
      className="pointer-events-none absolute top-0 left-0 overflow-hidden rounded-lg border-2 border-transparent px-4 py-3 text-base leading-loose break-words whitespace-pre-wrap text-transparent"
      style={{ width: box.width + 4, height: box.height + 4 }}
    >
      {text.slice(0, p)}
      <span className="relative inline-block h-[1.4em] w-0 align-text-bottom">
        <span className="absolute inset-y-0 -left-px w-0.5 bg-amber-500" />
        <span className="absolute bottom-full -left-px rounded bg-amber-500 px-1 text-[11px] leading-4 font-bold whitespace-nowrap text-white">
          {label}
        </span>
      </span>
      {text.slice(p)}
      {"\n"}
    </div>
  );
}
