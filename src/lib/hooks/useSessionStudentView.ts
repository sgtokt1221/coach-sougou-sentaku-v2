"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase/config";
import type { SessionStudentView } from "@/lib/sessions/student-view";

/**
 * 生徒の画面から、セッションの録音の状態をリアルタイムに読む。
 * sessions/{id} そのものは生徒には読めない（講師のメモ等が入っているため）。
 * 読むのは写し sessions/{id}/studentView/live だけ。
 */
export function useSessionStudentView(sessionId: string | null | undefined) {
  const [view, setView] = useState<SessionStudentView | null>(null);

  useEffect(() => {
    if (!sessionId || !db) return;
    const firestore = db;
    const ref = doc(firestore, "sessions", sessionId, "studentView", "live");
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let attempt = 0;
    // 購読がエラーで切れたら、間を空けて張り直す（切れたままだと録音の案内が二度と届かない）
    const subscribe = () => {
      unsub = onSnapshot(
        ref,
        (snap) => {
          attempt = 0;
          setView(snap.exists() ? (snap.data() as SessionStudentView) : null);
        },
        (err) => {
          console.error("[useSessionStudentView] error:", err);
          if (stopped) return;
          const wait = Math.min(60_000, 2_000 * 2 ** attempt++);
          timer = setTimeout(subscribe, wait);
        }
      );
    };
    subscribe();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      unsub?.();
    };
  }, [sessionId]);

  return view;
}
