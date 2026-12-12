"use client";

import { useRef } from "react";
import { StudentBoardCoach } from "@/components/sessions/BoardCoach";
import { SharedBoardTextEditor } from "@/components/sessions/SharedBoardTextEditor";
import { useSessionBoard } from "@/lib/hooks/useSessionBoard";
import {
  activeBoardItem,
  boardItemLabel,
  isCoachPaused,
  isWritableItem,
} from "@/lib/sessions/board";

/** 授業中に先生が出した問題と答案。出していないときは何も出さない */
export function StudentBoardCard({ sessionId }: { sessionId: string }) {
  const board = useSessionBoard(sessionId);
  return <StudentBoardView sessionId={sessionId} board={board} />;
}

/** 読み込み済みの板を出す（出しているかどうかを呼ぶ側でも使うとき） */
export function StudentBoardView({
  sessionId,
  board,
}: {
  sessionId: string;
  board: ReturnType<typeof useSessionBoard>;
}) {
  const item = activeBoardItem(board);
  const flushRef = useRef<(() => Promise<void>) | null>(null);
  if (!item) return null;
  return (
    <section className="space-y-4 rounded-xl bg-slate-100 px-5 py-4 dark:bg-slate-800">
      <div aria-live="polite">
        <div className="text-muted-foreground text-sm font-semibold">
          {boardItemLabel(item)}
        </div>
        <p className="mt-1 text-lg leading-relaxed font-bold whitespace-pre-wrap">
          {item.prompt}
        </p>
      </div>
      {isWritableItem(item) && (
        <SharedBoardTextEditor
          key={item.id}
          sessionId={sessionId}
          item={item}
          url={`/api/student/sessions/${sessionId}/board/items/${item.id}/text`}
          commentsUrl={`/api/student/sessions/${sessionId}/board/items/${item.id}/comments`}
          role="student"
          label={item.kind === "document" ? "本文" : "あなたの答案"}
          flushRef={flushRef}
        />
      )}
      {isWritableItem(item) && (
        <StudentBoardCoach
          key={`coach-${item.id}`}
          sessionId={sessionId}
          itemId={item.id}
          paused={isCoachPaused(board)}
          flushRef={flushRef}
        />
      )}
    </section>
  );
}
