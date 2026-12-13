"use client";

import { useEffect, useMemo, useRef } from "react";
import { buildSegments, type Span } from "@/lib/essay/feedback-anchors";

export type MarkTone = "amber" | "rose" | "violet" | "sky" | "orange" | "purple";

/** 印の面。左だけの色帯は使わず、文字の後ろをベタで塗る */
const TONE: Record<MarkTone, { idle: string; active: string; no: string }> = {
  amber: {
    idle: "bg-amber-100 dark:bg-amber-900/40",
    active: "bg-amber-300 dark:bg-amber-700/70",
    no: "text-amber-700 dark:text-amber-300",
  },
  rose: {
    idle: "bg-rose-100 dark:bg-rose-900/40",
    active: "bg-rose-300 dark:bg-rose-700/70",
    no: "text-rose-700 dark:text-rose-300",
  },
  violet: {
    idle: "bg-violet-100 dark:bg-violet-900/40",
    active: "bg-violet-300 dark:bg-violet-700/70",
    no: "text-violet-700 dark:text-violet-300",
  },
  sky: {
    idle: "bg-sky-100 dark:bg-sky-900/40",
    active: "bg-sky-300 dark:bg-sky-700/70",
    no: "text-sky-700 dark:text-sky-300",
  },
  orange: {
    idle: "bg-orange-100 dark:bg-orange-900/40",
    active: "bg-orange-300 dark:bg-orange-700/70",
    no: "text-orange-700 dark:text-orange-300",
  },
  purple: {
    idle: "bg-purple-100 dark:bg-purple-900/40",
    active: "bg-purple-300 dark:bg-purple-700/70",
    no: "text-purple-700 dark:text-purple-300",
  },
};

export interface TextMark {
  key: string;
  spans: Span[];
  tone: MarkTone;
  /** 最初の箇所の頭に付ける番号（右の一覧の番号と同じ） */
  no?: number;
}

/**
 * 印付きの本文（読むだけ）。印を押すと onSelect、選んだ印（active）が変わると
 * その印まで送る。送り先は自分の中だけを探す（隠したタブの本文に当たらないように）。
 */
export function MarkedText({
  text,
  marks,
  active,
  onSelect,
}: {
  text: string;
  marks: TextMark[];
  active?: string[] | null;
  onSelect?: (keys: string[]) => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const byKey = useMemo(() => new Map(marks.map((m) => [m.key, m])), [marks]);
  const segments = useMemo(
    () => buildSegments(text.length, marks.filter((m) => m.spans.length > 0)),
    [text, marks]
  );
  const firstStart = useMemo(() => {
    const out = new Map<number, TextMark[]>();
    for (const m of marks) {
      if (m.no === undefined || m.spans.length === 0) continue;
      const start = Math.min(...m.spans.map((s) => s.start));
      out.set(start, [...(out.get(start) ?? []), m]);
    }
    return out;
  }, [marks]);

  const activeKey = active?.[0];
  useEffect(() => {
    if (!activeKey) return;
    rootRef.current
      ?.querySelector(`[data-mark-keys~="${CSS.escape(activeKey)}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeKey]);

  return (
    <div ref={rootRef} className="text-[15px] leading-8 whitespace-pre-wrap">
      {segments.map((s) => {
        const body = text.slice(s.start, s.end);
        const numbered = (firstStart.get(s.start) ?? []).map((m) => (
          <sup
            key={m.key}
            className={`mr-0.5 text-[11px] font-bold tabular-nums ${TONE[m.tone].no}`}
          >
            {m.no}
          </sup>
        ));
        if (s.keys.length === 0)
          return (
            <span key={s.start}>
              {numbered}
              {body}
            </span>
          );
        const tone = byKey.get(s.keys[0])?.tone ?? "amber";
        const on = !!active?.some((k) => s.keys.includes(k));
        return (
          <span
            key={s.start}
            role={onSelect ? "button" : undefined}
            tabIndex={onSelect ? 0 : undefined}
            data-mark-keys={s.keys.join(" ")}
            onClick={onSelect ? () => onSelect(s.keys) : undefined}
            onKeyDown={
              onSelect
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelect(s.keys);
                    }
                  }
                : undefined
            }
            className={`rounded-sm transition-colors ${onSelect ? "cursor-pointer" : ""} ${
              on ? TONE[tone].active : TONE[tone].idle
            }`}
          >
            {numbered}
            {body}
          </span>
        );
      })}
    </div>
  );
}
