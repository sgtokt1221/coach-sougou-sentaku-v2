"use client";

import { SharedBoardTextEditor } from "@/components/sessions/SharedBoardTextEditor";
import { useSessionBoard } from "@/lib/hooks/useSessionBoard";
import { activeBoardItem, BOARD_KIND_LABELS } from "@/lib/sessions/board";

/** 授業中に先生が出した問題と答案。出していないときは何も出さない */
export function StudentBoardCard({ sessionId }: { sessionId: string }) {
  const item = activeBoardItem(useSessionBoard(sessionId));
  if (!item) return null;
  return (
    <section className="space-y-4 rounded-xl bg-slate-100 px-5 py-4 dark:bg-slate-800">
      <div aria-live="polite">
        <div className="text-muted-foreground text-sm font-semibold">
          {BOARD_KIND_LABELS[item.kind]}
        </div>
        <p className="mt-1 text-lg leading-relaxed font-bold whitespace-pre-wrap">
          {item.prompt}
        </p>
      </div>
      {item.kind === "essay" && (
        <SharedBoardTextEditor
          key={item.id}
          sessionId={sessionId}
          item={item}
          url={`/api/student/sessions/${sessionId}/board/items/${item.id}/text`}
          commentsUrl={`/api/student/sessions/${sessionId}/board/items/${item.id}/comments`}
          role="student"
          label="あなたの答案"
        />
      )}
    </section>
  );
}
