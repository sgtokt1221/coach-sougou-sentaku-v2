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
    const ref = doc(db, "sessions", sessionId, "studentView", "live");
    return onSnapshot(
      ref,
      (snap) => setView(snap.exists() ? (snap.data() as SessionStudentView) : null),
      (err) => console.error("[useSessionStudentView] error:", err)
    );
  }, [sessionId]);

  return view;
}
