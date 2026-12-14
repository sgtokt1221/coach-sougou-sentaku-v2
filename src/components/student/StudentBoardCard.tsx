"use client";

import { useRef, type MutableRefObject } from "react";
import { StudentBoardCoach } from "@/components/sessions/BoardCoach";
import { SharedBoardTextEditor } from "@/components/sessions/SharedBoardTextEditor";
import { EssayResultView } from "@/components/essay/result/EssayResultView";
import { InterviewResultView } from "@/components/interview/InterviewResultView";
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
  flushRef: outerFlushRef,
  hideCoach = false,
}: {
  sessionId: string;
  board: ReturnType<typeof useSessionBoard>;
  /** AI コーチを別の場所に出すとき、答案の書きかけを送り切る口を共有する */
  flushRef?: MutableRefObject<(() => Promise<void>) | null>;
  hideCoach?: boolean;
}) {
  const item = activeBoardItem(board);
  const ownFlushRef = useRef<(() => Promise<void>) | null>(null);
  const flushRef = outerFlushRef ?? ownFlushRef;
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
      {item.source.type === "essayResult" && (
        <EssayResultView key={item.id} id={item.source.essayId} embedded />
      )}
      {item.source.type === "interviewResult" && (
        <InterviewResultView
          key={item.id}
          id={item.source.interviewId}
          embedded
        />
      )}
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
      {isWritableItem(item) && !hideCoach && (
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
