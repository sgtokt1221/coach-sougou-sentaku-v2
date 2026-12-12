"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { authFetch } from "@/lib/api/client";
import type { ReportVerdict } from "@/lib/types/session-report";
import { parseScheduledAt } from "@/lib/types/session";
import { cn } from "@/lib/utils";

interface Item {
  id: string;
  at?: string;
  label: string;
  score?: number | null;
  rank?: string | null;
}
interface PreviousLesson {
  id: string;
  scheduledAt: string;
  overview: string;
  verdict: ReportVerdict | null;
  todos: { id: string; task: string; deadline?: string }[];
  checks: Record<string, string>;
}
interface Data {
  artifacts: { essays: Item[]; interviews: Item[]; documents: Item[] };
  previousLesson: PreviousLesson | null;
}

const VERDICT: Record<ReportVerdict, { text: string; tone: string }> = {
  ok: { text: "○ できた", tone: "bg-emerald-50 text-emerald-800" },
  partial: { text: "△ 半分できた", tone: "bg-amber-50 text-amber-800" },
  ng: { text: "× まだ", tone: "bg-rose-50 text-rose-700" },
};

function md(iso?: string): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** 今日のゴール（先生が準備で書いたもの）の帯 */
export function LessonGoalBand({ goal }: { goal?: string }) {
  if (!goal) return null;
  return (
    <div className="flex flex-col gap-0.5 bg-teal-700 px-4 py-2.5 text-white sm:flex-row sm:items-baseline sm:gap-3 sm:px-5">
      <span className="shrink-0 text-sm font-bold opacity-90">
        今日のゴール
      </span>
      <span className="font-bold">{goal}</span>
    </div>
  );
}

/** 授業前の中身（前回の授業でやること・前回から書いたもの・前回の授業のひとこと）を読む */
export function useLessonPrep(sessionId: string | null) {
  const [data, setData] = useState<Data | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let alive = true;
    (async () => {
      try {
        const res = await authFetch(
          `/api/student/sessions/${sessionId}/artifacts`
        );
        if (res.ok && alive) setData(await res.json());
      } catch {
        /* 取れなければ出さない */
      }
    })();
    return () => {
      alive = false;
    };
  }, [sessionId]);
  return data;
}

export function PreviousTodos({ lesson }: { lesson: PreviousLesson }) {
  const [checks, setChecks] = useState(lesson.checks);
  const [failed, setFailed] = useState(false);
  if (lesson.todos.length === 0) return null;

  const toggle = async (todoId: string, done: boolean) => {
    setFailed(false);
    const prev = checks;
    setChecks((c) => {
      const next = { ...c };
      if (done) next[todoId] = new Date().toISOString();
      else delete next[todoId];
      return next;
    });
    try {
      const res = await authFetch(
        `/api/student/sessions/${lesson.id}/todos/${todoId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ done }),
        }
      );
      if (!res.ok) throw new Error();
    } catch {
      setChecks(prev);
      setFailed(true);
    }
  };

  return (
    <section className="px-4 pt-4 sm:px-5">
      <h2 className="mb-1 text-base font-bold">前回の授業でやること</h2>
      <ul>
        {lesson.todos.map((t) => {
          const done = !!checks[t.id];
          return (
            <li key={t.id} className="border-b last:border-b-0">
              <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-teal-700"
                  checked={done}
                  onChange={(e) => void toggle(t.id, e.target.checked)}
                />
                <span
                  className={cn(
                    "flex-1",
                    done && "text-muted-foreground line-through"
                  )}
                >
                  {t.task}
                </span>
                {t.deadline && (
                  <span className="text-muted-foreground text-sm">
                    {t.deadline}まで
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {failed && (
        <p className="text-destructive text-sm">
          チェックを保存できませんでした。もう一度押してください
        </p>
      )}
    </section>
  );
}

export function WrittenSincePrevious({ data }: { data: Data }) {
  const rows = [
    ...data.artifacts.essays.map((it) => ({
      it,
      href: `/student/essay/${it.id}`,
    })),
    ...data.artifacts.documents.map((it) => ({
      it,
      href: `/student/documents/${it.id}`,
    })),
    ...data.artifacts.interviews.map((it) => ({
      it,
      href: `/student/interview/${it.id}/result`,
    })),
  ].sort((a, b) => (b.it.at ?? "").localeCompare(a.it.at ?? ""));
  if (rows.length === 0) return null;
  return (
    <section className="px-4 pt-4 sm:px-5">
      <h2 className="mb-2 text-base font-bold">
        {data.previousLesson ? "前回から書いたもの" : "最近書いたもの"}
      </h2>
      <div className="space-y-2">
        {rows.map(({ it, href }) => (
          <Link
            key={href}
            href={href}
            className="bg-muted/60 hover:bg-muted flex items-center gap-3 rounded-xl px-3.5 py-3"
          >
            <span className="min-w-0 flex-1 truncate font-bold">
              {it.label}
            </span>
            <span className="text-muted-foreground text-sm">{md(it.at)}</span>
            {it.score != null && (
              <span className="rounded-lg bg-teal-50 px-2.5 py-0.5 font-bold text-teal-800">
                {it.rank ? `${it.rank} ` : ""}
                {it.score}点
              </span>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}

export function PreviousLessonCard({ lesson }: { lesson: PreviousLesson }) {
  if (!lesson.overview && !lesson.verdict) return null;
  const v = lesson.verdict ? VERDICT[lesson.verdict] : null;
  return (
    <section className="bg-muted/60 space-y-2.5 rounded-2xl p-4">
      <div className="flex items-baseline gap-2">
        <h2 className="flex-1 text-base font-bold">前回の授業</h2>
        <span className="text-muted-foreground text-sm">
          {md(new Date(parseScheduledAt(lesson.scheduledAt)).toISOString())}
        </span>
      </div>
      {v && (
        <span
          className={cn(
            "inline-block rounded-full px-2.5 py-0.5 text-sm font-bold",
            v.tone
          )}
        >
          {v.text}
        </span>
      )}
      {lesson.overview && (
        <p className="text-sm leading-relaxed">{lesson.overview}</p>
      )}
      <Link
        href={`/student/sessions/${lesson.id}`}
        className="bg-card hover:bg-card/70 flex h-11 items-center justify-center gap-1 rounded-xl text-sm font-bold"
      >
        報告を見る
        <ChevronRight className="size-4" />
      </Link>
    </section>
  );
}
