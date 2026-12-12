"use client";

import { use, useEffect, useState } from "react";
import { CallRoom } from "@/components/call/CallRoom";
import { CallLessonRecorder } from "@/components/call/CallLessonRecorder";
import { authFetch } from "@/lib/api/client";
import { useAuth } from "@/contexts/AuthContext";
import type { CallView } from "@/lib/types/call";
import { LogoLoader } from "@/components/shared/StartupLoader";
import { StudentBoardCard } from "@/components/student/StudentBoardCard";
import { useSessionBoard } from "@/lib/hooks/useSessionBoard";
import { useLessonPresenceBeat } from "@/lib/hooks/useLessonPresence";
import { activeBoardItem } from "@/lib/sessions/board";
import { cn } from "@/lib/utils";

/**
 * 通話ページ。役割を問わず同じ URL を開く。
 *
 * /student/ 配下に置かないのは、管理者と講師も同じページに来るため。
 * 認可はサーバ側の participantUids で行うので、パスでは分けない。
 */
export default function CallPage({
  params,
}: {
  params: Promise<{ callId: string }>;
}) {
  const { callId } = use(params);
  const { user, loading: authLoading } = useAuth();
  const [call, setCall] = useState<CallView | null>(null);
  const [error, setError] = useState<string>("");
  const isStudentViewer = !!call?.participants.some(
    (p) => p.uid === user?.uid && p.role === "student"
  );
  // 生徒には、先生が授業の板に出した問題を通話の横に出す（先生は授業のページで出す）
  const board = useSessionBoard(
    isStudentViewer ? (call?.sessionId ?? null) : null
  );
  // 授業の通話に入っている間は、相手に「入った」を知らせる
  useLessonPresenceBeat(call && call.status !== "ended" ? (call.sessionId ?? null) : null);

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`/api/calls/${callId}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error ?? "通話を開けませんでした");
          return;
        }
        setCall(data.call as CallView);
      } catch (err) {
        console.warn("[CallPage] load failed", err);
        if (!cancelled) setError("通話を開けませんでした");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [callId, user, authLoading]);

  if (authLoading || (!call && !error)) {
    return <LogoLoader mode="area" className="h-dvh" />;
  }

  if (error || !call) {
    return (
      <div className="flex h-dvh items-center justify-center p-6">
        <p className="text-sm font-medium">{error || "通話が見つかりません"}</p>
      </div>
    );
  }

  const isHost = call.hostUid === user?.uid;
  const isStudent = call.participants.some(
    (p) => p.uid === user?.uid && p.role === "student"
  );

  const showBoard =
    isStudent && !!call.sessionId && activeBoardItem(board) !== null;

  // 板は通話の兄弟に置く（通話が切れても、書いている答案は消えない）。
  // 広い画面では右、スマホでは映像の下
  return (
    <div className="flex h-dvh flex-col bg-black lg:flex-row">
      <div
        className={cn(
          "relative min-h-0",
          showBoard
            ? // スマホでは LiveKit が「Start Audio」を画面の真ん中に固定で出し、板の答案に重なる。
              // 映像の枠の真ん中に出す。操作バーは折り返さず1行のまま横に送る
              "h-[38dvh] shrink-0 overflow-hidden lg:h-auto lg:flex-1 max-lg:[&_.lk-control-bar]:flex-nowrap max-lg:[&_.lk-control-bar]:justify-start max-lg:[&_.lk-control-bar]:overflow-x-auto max-lg:[&_.lk-start-audio-button]:!absolute"
            : "flex-1"
        )}
      >
        <CallRoom call={call} isHost={isHost} viewerUid={user?.uid} />
        {call.sessionId && (isHost || isStudent) && (
          <CallLessonRecorder
            sessionId={call.sessionId}
            role={isHost ? "teacher" : "student"}
          />
        )}
      </div>
      {showBoard && call.sessionId && (
        <aside className="bg-background min-h-0 flex-1 overflow-y-auto p-3 lg:w-[32rem] lg:flex-none">
          <StudentBoardCard sessionId={call.sessionId} />
        </aside>
      )}
    </div>
  );
}
