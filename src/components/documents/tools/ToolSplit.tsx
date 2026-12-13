"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SplitPane {
  key: string;
  /** スマホの下の切り替えに出す名前 */
  label: string;
  node: ReactNode;
}

/**
 * 道具の窓の中身。PC は欄を横に並べ、窓そのものは送らない（送るのは欄の中だけ）。
 * スマホは1つずつ見せ、下の切り替えで行き来する。隠した欄も付けたままにする。
 */
export function ToolSplit({
  panes,
  columns,
  footer,
  pane,
  onPane,
}: {
  panes: SplitPane[];
  /** PC の欄の幅（grid-template-columns） */
  columns: string;
  /** 下の帯（案の操作など） */
  footer?: ReactNode;
  /** スマホでいま見せる欄。渡さなければ中で持つ（最後の欄から） */
  pane?: string;
  onPane?: (key: string) => void;
}) {
  const [own, setOwn] = useState(panes[panes.length - 1]?.key);
  const current = pane ?? own;
  const select = (k: string) => (onPane ? onPane(k) : setOwn(k));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="grid min-h-0 flex-1 gap-3 p-3 lg:gap-4 lg:p-4 lg:[grid-template-columns:var(--tool-cols)]"
        style={{ "--tool-cols": columns } as React.CSSProperties}
      >
        {panes.map((p) => (
          <div
            key={p.key}
            className={cn(
              "min-h-0 min-w-0 flex-col lg:flex",
              current === p.key ? "flex" : "hidden"
            )}
          >
            {p.node}
          </div>
        ))}
      </div>
      {footer}
      {panes.length > 1 && (
        <div
          className="bg-card grid gap-2 border-t p-2 pb-[calc(0.5rem+var(--app-safe-bottom,0px))] lg:hidden"
          style={{ gridTemplateColumns: `repeat(${panes.length}, minmax(0, 1fr))` }}
          role="tablist"
        >
          {panes.map((p) => (
            <button
              key={p.key}
              type="button"
              role="tab"
              aria-selected={current === p.key}
              onClick={() => select(p.key)}
              className={cn(
                "min-h-11 rounded-lg text-sm font-bold transition-colors",
                current === p.key
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-foreground"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 欄。見出しの帯と、中だけ送れる本文 */
export function ToolPane({
  title,
  meta,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("bg-card flex min-h-0 flex-1 flex-col rounded-xl", className)}>
      <header className="flex min-h-11 shrink-0 items-center justify-between gap-3 border-b px-4 lg:px-5">
        <h3 className="text-muted-foreground text-sm font-bold">{title}</h3>
        {meta && (
          <span className="text-muted-foreground min-w-0 truncate text-xs tabular-nums">
            {meta}
          </span>
        )}
      </header>
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 [isolation:isolate] lg:px-7",
          bodyClassName
        )}
      >
        {children}
      </div>
    </section>
  );
}

/** 右の欄（道具）。上は固定、下の一覧だけ送る */
export function ToolSide({ top, children }: { top?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {top}
      {children && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain [isolation:isolate]">
          {children}
        </div>
      )}
    </div>
  );
}
