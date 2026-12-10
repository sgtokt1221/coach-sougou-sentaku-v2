"use client";

import { useCallback, useState } from "react";
import { History, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import {
  COACHING_FIELD_LABELS,
  COACHING_TEXT_FIELDS,
  type CoachingSummary,
  type CoachingTextField,
  type CoachingVersion,
} from "@/lib/types/coaching-summary";
import { cn } from "@/lib/utils";

export const coachingSummaryKey = (studentId: string) =>
  `/api/admin/students/${studentId}/coaching-summary`;

const FIELD_TONE: Record<CoachingTextField, string> = {
  canDo: "bg-emerald-50",
  nextSteps: "bg-sky-50",
  workedWell: "bg-amber-50",
  didNotWork: "bg-slate-100",
};

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso.slice(0, 10)
    : d.toLocaleDateString("ja-JP", { month: "numeric", day: "numeric" });
};
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("ja-JP", {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

/** 指導のまとめ（準備タブ）。4つの欄は打ち終わりで自動保存する */
export function CoachingSummaryCard({ studentId }: { studentId: string }) {
  const key = coachingSummaryKey(studentId);
  const { data, error, isLoading, mutate } = useAuthSWR<{ summary: CoachingSummary }>(key);
  const [showVersions, setShowVersions] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const reloadField = useCallback(
    async (field: CoachingTextField) => {
      const fresh = await mutate();
      return {
        value: fresh?.summary[field] ?? "",
        version: fresh?.summary.fieldVersions[field],
      };
    },
    [mutate]
  );

  const summary = data?.summary;
  const history = summary?.lessonHistory ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">指導のまとめ</CardTitle>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShowVersions((v) => !v)}
          disabled={!summary}
        >
          <History className="size-4" />
          前の版
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && !summary ? (
          <div className="flex items-center gap-2 text-sm text-rose-600">
            読み込めませんでした
            <Button size="sm" variant="outline" onClick={() => void mutate()}>
              もう一度
            </Button>
          </div>
        ) : isLoading || !summary ? (
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        ) : (
          <>
            {showVersions && (
              <VersionList
                studentId={studentId}
                onRestored={async () => {
                  await mutate();
                  setShowVersions(false);
                }}
              />
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {COACHING_TEXT_FIELDS.map((f) => (
                <SummaryField
                  key={f}
                  studentId={studentId}
                  field={f}
                  value={summary[f]}
                  version={summary.fieldVersions[f]}
                  reload={reloadField}
                />
              ))}
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <p className="mb-2 text-sm font-semibold">これまでの授業</p>
              {history.length === 0 ? (
                <p className="text-muted-foreground text-sm">まだありません</p>
              ) : (
                <ol className="space-y-1.5">
                  {(showAllHistory ? history : history.slice(0, 5)).map((e) => (
                    <li key={e.sessionId + e.date} className="flex gap-3 text-sm">
                      <span className="text-muted-foreground w-12 shrink-0 tabular-nums">
                        {fmtDate(e.date)}
                      </span>
                      <span>{e.text}</span>
                    </li>
                  ))}
                </ol>
              )}
              {history.length > 5 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-1"
                  onClick={() => setShowAllHistory((v) => !v)}
                >
                  {showAllHistory ? "閉じる" : `すべて見る（${history.length}回）`}
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SummaryField({
  studentId,
  field,
  value: serverValue,
  version,
  reload,
}: {
  studentId: string;
  field: CoachingTextField;
  value: string;
  version?: string;
  reload: (f: CoachingTextField) => Promise<{ value: string; version?: string }>;
}) {
  const save = useCallback(
    async (text: string, v: VersionRef) => {
      await versionedSave(coachingSummaryKey(studentId), { field, value: text }, v);
    },
    [studentId, field]
  );
  const reloadThis = useCallback(() => reload(field), [reload, field]);
  const { value, setValue, autosave, reload: reloadFromServer } = useVersionedField(
    serverValue,
    version,
    save,
    reloadThis
  );
  const id = `coaching-${field}`;
  return (
    <div className={cn("rounded-xl p-3", FIELD_TONE[field])}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {COACHING_FIELD_LABELS[field]}
        </label>
        {autosave.status !== "idle" && (
          <DraftSaveIndicator
            variant="record"
            status={autosave.status}
            lastSavedAt={autosave.lastSavedAt}
            onRetry={() => void autosave.retry()}
            onReload={() => void reloadFromServer()}
          />
        )}
      </div>
      <textarea
        id={id}
        className="placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-24 w-full [field-sizing:content] rounded-md border border-white/0 bg-white/70 px-3 py-2 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void autosave.flush()}
      />
    </div>
  );
}

function VersionList({
  studentId,
  onRestored,
}: {
  studentId: string;
  onRestored: () => Promise<void>;
}) {
  const { data, error, isLoading } = useAuthSWR<{ versions: CoachingVersion[] }>(
    `${coachingSummaryKey(studentId)}/versions`
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const restore = async (versionId: string) => {
    setBusy(versionId);
    setFailed(null);
    try {
      const res = await authFetch(`${coachingSummaryKey(studentId)}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(d.error ?? "戻せませんでした");
      await onRestored();
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "戻せませんでした");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 rounded-xl bg-slate-100 p-3">
      <p className="text-sm font-semibold">前の版</p>
      {error ? (
        <p className="text-sm text-rose-600">読み込めませんでした</p>
      ) : isLoading || !data ? (
        <Loader2 className="text-muted-foreground size-4 animate-spin" />
      ) : data.versions.length === 0 ? (
        <p className="text-muted-foreground text-sm">まだありません</p>
      ) : (
        <ul className="space-y-2">
          {data.versions.map((v) => (
            <li key={v.id} className="flex items-start gap-3 rounded-lg bg-white p-2.5">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium">
                  {fmtDateTime(v.savedAt)}
                  <span className="text-muted-foreground ml-2 text-xs">
                    {v.reason === "restore" ? "戻す前" : "反映の前"}
                  </span>
                </p>
                <p className="text-muted-foreground line-clamp-2">
                  {v.snapshot.canDo.split("\n").filter(Boolean).slice(0, 2).join(" / ") ||
                    "（今できていること なし）"}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void restore(v.id)}
              >
                {busy === v.id ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <RotateCcw className="size-4" />
                )}
                この版に戻す
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failed && <p className="text-sm text-rose-600">{failed}</p>}
    </div>
  );
}
