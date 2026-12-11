"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authFetch } from "@/lib/api/client";
import type { ReportVerdict, SharedSessionReport } from "@/lib/types/session-report";
import { cn } from "@/lib/utils";

const MARK: Record<ReportVerdict, string> = { ok: "○", partial: "△", ng: "×" };
const LABEL: Record<ReportVerdict, string> = { ok: "できた", partial: "半分できた", ng: "まだ" };
const MARK_TONE: Record<ReportVerdict, string> = {
  ok: "bg-emerald-600 text-white",
  partial: "bg-amber-500 text-white",
  ng: "bg-rose-600 text-white",
};
const TONE: Record<ReportVerdict, string> = {
  ok: "bg-emerald-50",
  partial: "bg-amber-50",
  ng: "bg-rose-50",
};

function Mark({ v, size = "md" }: { v: ReportVerdict; size?: "md" | "lg" }) {
  return (
    <span
      aria-label={LABEL[v]}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-bold",
        size === "lg" ? "size-10 text-xl" : "size-7 text-base",
        MARK_TONE[v]
      )}
    >
      {MARK[v]}
    </span>
  );
}

/** 生徒に届く授業のふりかえり（講師が送った時点の写し） */
export function StudentSessionReport({
  sessionId,
  report,
  checks: initialChecks,
}: {
  sessionId: string;
  report: SharedSessionReport;
  checks: Record<string, string>;
}) {
  const [checks, setChecks] = useState(initialChecks);
  const [failed, setFailed] = useState<string | null>(null);

  const toggle = async (todoId: string, done: boolean) => {
    setFailed(null);
    const prev = checks;
    setChecks((c) => {
      const next = { ...c };
      if (done) next[todoId] = new Date().toISOString();
      else delete next[todoId];
      return next;
    });
    try {
      const res = await authFetch(`/api/student/sessions/${sessionId}/todos/${todoId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ done }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setChecks(prev);
      setFailed("チェックを保存できませんでした。もう一度押してください");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">今日の授業のふりかえり</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {report.overview && (
          <p className="rounded-xl bg-slate-50 p-3 text-sm leading-relaxed">{report.overview}</p>
        )}

        {report.goal && (
          <section className={cn("rounded-xl p-3", TONE[report.goal.verdict])}>
            <p className="text-muted-foreground text-xs font-semibold">今日のゴール</p>
            <div className="mt-1 flex items-start gap-3">
              <Mark v={report.goal.verdict} size="lg" />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{report.goal.text}</p>
                <p className="text-sm font-bold">{LABEL[report.goal.verdict]}</p>
              </div>
            </div>
            {report.goal.elements.length > 1 && (
              <ul className="mt-2 flex flex-wrap gap-2">
                {report.goal.elements.map((e, i) => (
                  <li key={i} className="flex items-center gap-1.5 rounded-full bg-white/80 py-0.5 pr-3 pl-0.5 text-sm">
                    <Mark v={e.verdict} />
                    {e.label}
                  </li>
                ))}
              </ul>
            )}
            {report.goal.advice && (
              <p className="mt-2 rounded-lg bg-white/80 p-2.5 text-sm">{report.goal.advice}</p>
            )}
          </section>
        )}

        {report.answers.length > 0 && (
          <section className="space-y-2">
            <p className="text-sm font-semibold">先生の質問への答え</p>
            <ol className="space-y-2">
              {report.answers.map((a, i) => (
                <li key={i} className={cn("rounded-xl p-3", TONE[a.verdict])}>
                  <div className="flex items-start gap-3">
                    <Mark v={a.verdict} />
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-semibold">{a.question}</p>
                      {a.studentQuote && (
                        <p className="text-muted-foreground text-sm">あなた「{a.studentQuote}」</p>
                      )}
                      {a.advice && <p className="rounded-lg bg-white/80 p-2 text-sm">{a.advice}</p>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {(report.strengths.length > 0 || report.improvements.length > 0) && (
          <div className="grid gap-3 sm:grid-cols-2">
            {report.strengths.length > 0 && (
              <section className="rounded-xl bg-emerald-50 p-3">
                <p className="mb-1 text-sm font-semibold">良かったところ</p>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {report.strengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </section>
            )}
            {report.improvements.length > 0 && (
              <section className="rounded-xl bg-amber-50 p-3">
                <p className="mb-1 text-sm font-semibold">直すところ</p>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {report.improvements.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {(report.boardWork?.length ?? 0) > 0 && (
          <section className="space-y-2">
            <p className="text-sm font-semibold">授業で書いたもの</p>
            {report.boardWork!.map((w, i) => (
              <details key={i} className="rounded-xl bg-slate-50 p-3">
                <summary className="cursor-pointer text-sm">
                  <span className="text-muted-foreground mr-2 text-xs">{w.label}</span>
                  {w.prompt.split("\n")[0]}
                </summary>
                <p className="mt-2 rounded-lg bg-white p-2.5 text-sm leading-relaxed whitespace-pre-wrap">
                  {w.text}
                </p>
                {w.comments.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {w.comments.map((c, j) => (
                      <li key={j} className="rounded-lg bg-amber-50 p-2.5 text-sm">
                        <span className="text-muted-foreground block text-xs">「{c.quote}」</span>
                        {c.body}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            ))}
          </section>
        )}

        {report.todos.length > 0 && (
          <section className="rounded-xl bg-sky-50 p-3">
            <p className="mb-2 text-sm font-semibold">次の授業までにやること</p>
            <ul className="space-y-1.5">
              {report.todos.map((t) => {
                const done = !!checks[t.id];
                return (
                  <li key={t.id}>
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-white/80 p-2.5 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 size-5 shrink-0"
                        checked={done}
                        onChange={(e) => void toggle(t.id, e.target.checked)}
                      />
                      <span className={cn(done && "text-muted-foreground line-through")}>
                        {t.task}
                        {t.deadline && (
                          <span className="text-muted-foreground ml-2 text-xs">期限 {t.deadline}</span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {failed && <p className="text-sm text-rose-600">{failed}</p>}
      </CardContent>
    </Card>
  );
}
