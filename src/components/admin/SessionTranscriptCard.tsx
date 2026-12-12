"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { LessonTranscriptRecord } from "@/lib/types/session";

function formatTimestamp(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * 授業記録 (話者分離した録音文字起こし) を表示する折り畳みカード。
 * 講師=emerald / 生徒=sky のラベルと相対時刻を付ける。
 */
export function SessionTranscriptCard({
  transcript,
}: {
  transcript?: LessonTranscriptRecord;
}) {
  const [open, setOpen] = useState(false);

  if (!transcript || transcript.segments.length === 0) return null;

  const segs = transcript.segments;
  const minutes = Math.max(1, Math.round((segs[segs.length - 1]?.start ?? 0) / 60));

  return (
    <section className="bg-card overflow-hidden rounded-2xl border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left"
      >
        <h2 className="flex-1 text-base font-bold">授業の文字起こし</h2>
        <span className="text-muted-foreground text-sm">
          {minutes}分・{segs.length}発言
        </span>
        <ChevronDown
          className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="max-h-[480px] space-y-1.5 overflow-y-auto border-t px-5 py-4">
          {transcript.segments.map((seg, i) => (
            <div key={i} className="flex gap-2 text-sm">
              <span className="w-12 shrink-0 pt-0.5 font-mono text-xs text-muted-foreground">
                {formatTimestamp(seg.start)}
              </span>
              <div className="flex-1">
                <span
                  className={`mr-1 text-xs font-medium ${
                    seg.speaker === "teacher"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-sky-600 dark:text-sky-400"
                  }`}
                >
                  [{seg.speaker === "teacher" ? "講師" : "生徒"}]
                </span>
                <span>{seg.text}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
