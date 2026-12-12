"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/api/client";
import { auth } from "@/lib/firebase/config";
import { useAuthSWR } from "@/lib/api/swr";
import {
  livePresence,
  PRESENCE_BEAT_MS,
  type LessonPresenceEntry,
} from "@/lib/sessions/presence";

/**
 * その回の授業の画面を開いている間、「入っている」を相手へ知らせ続ける。
 * 画面を離れたら取り下げる。取り下げが届かなくても（閉じた・凍結した）知らせが止まって消える。
 */
export function useLessonPresenceBeat(sessionId: string | null | undefined) {
  useEffect(() => {
    if (!sessionId) return;
    const url = `/api/sessions/${sessionId}/presence`;
    // 閉じる・読み直すときは待てないので、知らせのたびに鍵を控えておき、その場で送る
    let token: string | null = null;
    const beat = () => {
      authFetch(url, { method: "POST" }).catch(() => {
        // 次の知らせで取り直す
      });
      auth?.currentUser
        ?.getIdToken()
        .then((t) => (token = t))
        .catch(() => {});
    };
    const leave = () => {
      if (!token) return;
      fetch(url, {
        method: "DELETE",
        keepalive: true,
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    };
    beat();
    const timer = window.setInterval(beat, PRESENCE_BEAT_MS);
    // 裏に回って間引かれたあと戻ったら、すぐ知らせ直す
    const onVisible = () => {
      if (document.visibilityState === "visible") beat();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [sessionId]);
}

const POLL_MS = 20_000;

/** いま自分の授業に入っている相手。どの画面でも同じものを読む */
export function useLessonPresence(): LessonPresenceEntry[] {
  const { data } = useAuthSWR<{ entries?: LessonPresenceEntry[] }>("/api/lesson-presence", {
    refreshInterval: POLL_MS,
  });
  // 端末に残った前回の答えを出さないよう、時刻でもう一度ふるう
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const t = window.setInterval(tick, POLL_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [data]);
  if (!now) return [];
  const map = Object.fromEntries((data?.entries ?? []).map((e) => [e.sessionId, e]));
  return livePresence(map, now);
}
