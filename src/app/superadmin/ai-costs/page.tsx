"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthSWR } from "@/lib/api/swr";
import type { AiFeatureGroup } from "@/lib/ai/features";
import type { AiCostFeatureRow, AiCostsResponse } from "@/lib/types/ai-costs";

const PLAN_PRICES = [
  { label: "AI練習プラン", jpy: 2000 },
  { label: "授業込みプラン", jpy: 4000 },
];

const GROUPS: { id: AiFeatureGroup; label: string }[] = [
  { id: "practice", label: "AI練習" },
  { id: "lesson", label: "授業" },
  { id: "system", label: "全体" },
];

function yen(v: number): string {
  if (v > 0 && v < 10) return `${v.toFixed(1)}円`;
  return `${Math.round(v).toLocaleString("ja-JP")}円`;
}

function currentMonth(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

function FeatureTable({ rows }: { rows: AiCostFeatureRow[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          <th className="py-2 font-medium">機能</th>
          <th className="py-2 text-right font-medium">回数</th>
          <th className="py-2 text-right font-medium">1回あたり</th>
          <th className="py-2 text-right font-medium">合計</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const priced = r.count - r.unpriced;
          return (
            <tr key={r.key} className="border-b last:border-0">
              <td className="py-2">
                {r.label}
                {r.unpriced > 0 && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
                    値段の分からない呼び出し {r.unpriced}件
                  </span>
                )}
              </td>
              <td className="py-2 text-right tabular-nums">{r.count.toLocaleString("ja-JP")}</td>
              <td className="py-2 text-right tabular-nums">
                {priced > 0 ? yen(r.jpy / priced) : "—"}
              </td>
              <td className="py-2 text-right tabular-nums">{yen(r.jpy)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function SuperadminAiCostsPage() {
  const [month, setMonth] = useState(currentMonth);
  const { data, isLoading } = useAuthSWR<AiCostsResponse>(
    `/api/superadmin/ai-costs?month=${month}`
  );
  const [y, m] = month.split("-").map(Number);
  const studentCount = data?.students.length ?? 0;
  const average = studentCount ? (data?.studentJpy ?? 0) / studentCount : 0;
  const top = data?.students[0];

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-2">
        <h1 className="mr-auto text-2xl font-bold">AIの費用</h1>
        <Button variant="ghost" size="icon" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="前の月">
          <ChevronLeft className="size-4" />
        </Button>
        <span className="min-w-24 text-center font-medium tabular-nums">
          {y}年{m}月
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= currentMonth()}
          aria-label="次の月"
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>

      {isLoading || !data ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            {GROUPS.map((g) => {
              const rows = data.features.filter((f) => f.group === g.id);
              const total = rows.reduce((s, r) => s + r.jpy, 0);
              return (
                <section key={g.id} className="rounded-lg bg-muted/50 p-4">
                  <div className="mb-2 flex items-baseline justify-between">
                    <h2 className="font-semibold">{g.label}</h2>
                    <span className="text-sm tabular-nums">{yen(total)}</span>
                  </div>
                  {rows.length ? (
                    <FeatureTable rows={rows} />
                  ) : (
                    <p className="py-4 text-center text-sm text-muted-foreground">なし</p>
                  )}
                </section>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="text-xs text-muted-foreground">生徒の分</div>
              <div className="text-2xl font-bold tabular-nums">{yen(data.studentJpy)}</div>
              <div className="text-xs text-muted-foreground">{studentCount}人</div>
            </div>
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="text-xs text-muted-foreground">全体の分</div>
              <div className="text-2xl font-bold tabular-nums">{yen(data.systemJpy)}</div>
              {data.unpriced > 0 && (
                <div className="text-xs text-amber-700">値段の分からない呼び出し {data.unpriced}件</div>
              )}
            </div>
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="text-xs text-muted-foreground">生徒1人あたり</div>
              <div className="text-2xl font-bold tabular-nums">{yen(average)}</div>
              {PLAN_PRICES.map((p) => (
                <div key={p.label} className="text-xs text-muted-foreground tabular-nums">
                  {p.label} {p.jpy.toLocaleString("ja-JP")}円の{Math.round((average / p.jpy) * 100)}%
                </div>
              ))}
            </div>
            <div className="rounded-lg bg-muted/50 p-4">
              <div className="text-xs text-muted-foreground">一番使った生徒</div>
              <div className="text-2xl font-bold tabular-nums">{top ? yen(top.jpy) : "—"}</div>
              <div className="truncate text-xs text-muted-foreground">{top?.name ?? ""}</div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className="rounded-lg bg-muted/50 p-4 lg:col-span-2">
              <h2 className="mb-2 font-semibold">生徒ごと</h2>
              {data.students.length ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 font-medium">生徒</th>
                      <th className="py-2 font-medium">塾</th>
                      <th className="py-2 text-right font-medium">回数</th>
                      <th className="py-2 text-right font-medium">合計</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.students.map((s) => (
                      <tr key={s.uid} className="border-b last:border-0">
                        <td className="py-2">{s.name}</td>
                        <td className="py-2 text-muted-foreground">{s.orgName}</td>
                        <td className="py-2 text-right tabular-nums">{s.count.toLocaleString("ja-JP")}</td>
                        <td className="py-2 text-right tabular-nums">{yen(s.jpy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="py-4 text-center text-sm text-muted-foreground">なし</p>
              )}
            </section>
            <section className="rounded-lg bg-muted/50 p-4">
              <h2 className="mb-2 font-semibold">塾ごと</h2>
              {data.orgs.length ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 font-medium">塾</th>
                      <th className="py-2 text-right font-medium">生徒</th>
                      <th className="py-2 text-right font-medium">合計</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.orgs.map((o) => (
                      <tr key={o.name} className="border-b last:border-0">
                        <td className="py-2">{o.name}</td>
                        <td className="py-2 text-right tabular-nums">{o.students}人</td>
                        <td className="py-2 text-right tabular-nums">{yen(o.jpy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="py-4 text-center text-sm text-muted-foreground">なし</p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
