"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { authFetch } from "@/lib/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { useCallDock } from "@/components/call/CallDock";
import type { CallView } from "@/lib/types/call";
import { LogoLoader } from "@/components/shared/StartupLoader";

/**
 * 通話の入口（通知・前からのリンク用）。通話そのものはアプリの中の小窓（CallDock）で持つので、
 * ここでは小窓を開いて、通話に合う画面へ移るだけにする。
 * 授業の通話は授業の画面へ、それ以外は各自のホームへ。
 */
export default function CallPage({
  params,
}: {
  params: Promise<{ callId: string }>;
}) {
  const { callId } = use(params);
  const { user, userProfile, loading } = useAuth();
  const { openCall } = useCallDock();
  const router = useRouter();
  const [error, setError] = useState("");

  useEffect(() => {
    if (loading || !user || !userProfile) return;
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
        const call = data.call as CallView;
        if (call.status === "ended") {
          setError("この通話は終わりました");
          return;
        }
        const role = userProfile.role;
        const sid = call.sessionId;
        const to =
          role === "student"
            ? sid
              ? `/student/sessions/${sid}`
              : "/student/dashboard"
            : role === "superadmin"
              ? "/superadmin/dashboard"
              : sid
                ? `/admin/sessions/${sid}`
                : role === "teacher"
                  ? "/teacher/dashboard"
                  : "/admin/dashboard";
        openCall(callId, { mode: sid ? "mini" : "full" });
        router.replace(to);
      } catch {
        if (!cancelled) setError("通話を開けませんでした");
      }
    })();
    return () => {
      cancelled = true;
    };
    // openCall は通話ごとに作り直されるため、入口では一度だけ呼ぶ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId, user, userProfile, loading]);

  if (error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 p-6">
        <p className="text-sm font-medium">{error}</p>
        <button
          type="button"
          onClick={() => router.replace("/")}
          className="rounded-md border px-3 py-1.5 text-sm"
        >
          ホームへ
        </button>
      </div>
    );
  }
  return <LogoLoader mode="area" className="h-dvh" />;
}
