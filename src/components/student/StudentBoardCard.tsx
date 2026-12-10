"use client";

import { useSessionBoard } from "@/lib/hooks/useSessionBoard";
import { activeBoardItem, BOARD_KIND_LABELS } from "@/lib/sessions/board";

/** 授業中に先生が出した問題。出していないときは何も出さない */
export function StudentBoardCard({ sessionId }: { sessionId: string }) {
  const item = activeBoardItem(useSessionBoard(sessionId));
  if (!item) return null;
  return (
    <section
      aria-live="polite"
      className="rounded-xl bg-slate-100 px-5 py-4 dark:bg-slate-800"
    >
      <div className="text-muted-foreground text-sm font-semibold">
        {BOARD_KIND_LABELS[item.kind]}
      </div>
      <p className="mt-1 text-lg leading-relaxed font-bold whitespace-pre-wrap">
        {item.prompt}
      </p>
    </section>
  );
}
