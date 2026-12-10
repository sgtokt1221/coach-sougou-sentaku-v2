"use client";

import { NotebookPen } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LessonPrepPlan } from "@/lib/types/session";

/** 授業中に見る台本。直すのは「準備」の台本で行い、ここは読むだけ */
export function SessionClassScript({ plan }: { plan?: LessonPrepPlan }) {
  if (!plan) {
    return (
      <Card>
        <CardContent className="text-muted-foreground py-8 text-center text-sm">
          台本はまだありません。「準備」で作れます
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <NotebookPen className="size-4" />
          {plan.theme || "今日の台本"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {plan.goal && (
          <div className="rounded-lg bg-emerald-700 px-4 py-3 text-white dark:bg-emerald-800">
            <div className="text-xs font-medium opacity-80">今日のゴール</div>
            <p className="mt-1 text-base font-semibold">{plan.goal}</p>
          </div>
        )}
        {plan.questions.length > 0 && (
          <div>
            <div className="text-muted-foreground mb-2 text-xs font-medium">
              問いかけ
            </div>
            <ol className="space-y-3">
              {plan.questions.map((q, i) => (
                <li key={i} className="flex gap-3 text-lg leading-snug">
                  <span className="text-muted-foreground w-6 shrink-0 text-right tabular-nums">
                    {i + 1}
                  </span>
                  <span>{q}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        {plan.cautions.length > 0 && (
          <div className="rounded-lg bg-amber-100 px-4 py-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="mb-1 text-xs font-medium">注意ポイント</div>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {plan.cautions.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
