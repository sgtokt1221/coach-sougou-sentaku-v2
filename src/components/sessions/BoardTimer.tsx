"use client";

import { useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BoardTimer as BoardTimerValue } from "@/lib/sessions/board";

function mmss(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 先生が決めた制限時間のカウントダウン（先生・生徒の両方の画面）。
 * 時間が過ぎても書けるので、過ぎた分を「+1:23」で数え続ける。
 */
export function BoardTimer({ timer }: { timer: BoardTimerValue }) {
  const end = new Date(timer.startedAt).getTime() + timer.minutes * 60_000;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (Number.isNaN(end)) return null;
  const left = end - now;
  const over = left <= 0;
  return (
    <span
      role="timer"
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm font-bold tabular-nums",
        over
          ? "bg-amber-100 text-amber-900"
          : left <= 60_000
            ? "bg-rose-100 text-rose-800"
            : "bg-teal-100 text-teal-900"
      )}
    >
      <Timer className="size-3.5" />
      {over ? `時間です +${mmss(-left)}` : `残り ${mmss(left)}`}
    </span>
  );
}
