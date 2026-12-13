"use client";

import { Video } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useSessionCall } from "@/lib/hooks/useSessionCall";
import { useCallDock } from "@/components/call/CallDock";

/**
 * そのセッションで通話が始まっていたら「参加」を出す。
 *
 * 生徒は通話を発信できない（管理者・講師だけ）。着信モーダルは出るが、
 * あとから画面を開いた場合は消えているので、ここからも入れるようにする。
 * 通話は小窓で開くので、授業の画面はそのまま使える。通話が無いときは何も出さない。
 */
export function JoinSessionCallButton({ sessionId }: { sessionId: string }) {
  const { user } = useAuth();
  const call = useSessionCall(user?.uid, sessionId);
  const dock = useCallDock();

  if (!call || dock.callId === call.id) return null;

  return (
    <button
      type="button"
      onClick={() => dock.openCall(call.id, { mode: "mini" })}
      className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium hover:opacity-90"
    >
      <Video className="size-4" />
      通話に参加
    </button>
  );
}
