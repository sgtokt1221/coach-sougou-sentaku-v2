"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase/config";
import {
  BOARD_STATE_DOC,
  readBoardState,
  type SessionBoardState,
} from "@/lib/sessions/board";

/**
 * 生徒の画面から、講師が出した問題をリアルタイムに読む（sessions/{id}/board/state）。
 * 授業の前から画面を開いていても、出した瞬間に届くよう購読し続ける。
 */
export function useSessionBoard(sessionId: string | null | undefined) {
  const [board, setBoard] = useState<SessionBoardState | null>(null);

  useEffect(() => {
    if (!sessionId || !db) return;
    const ref = doc(db, "sessions", sessionId, "board", BOARD_STATE_DOC);
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let attempt = 0;
    // 購読がエラーで切れたら、間を空けて張り直す（切れたままだと問題が二度と届かない）
    const subscribe = () => {
      unsub = onSnapshot(
        ref,
        (snap) => {
          attempt = 0;
          setBoard(readBoardState(snap.data()));
        },
        (err) => {
          console.error("[useSessionBoard] error:", err);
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

  return board;
}
