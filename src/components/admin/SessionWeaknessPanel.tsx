"use client";

import { useCallback, useState } from "react";
import { Check, EyeOff, Loader2, Pencil, Plus, RotateCcw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useAuthSWR } from "@/lib/api/swr";
import { authFetch } from "@/lib/api/client";
import { versionedSave } from "@/lib/api/versioned-save";
import { useVersionedField } from "@/hooks/useVersionedField";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import {
  WEAKNESS_STAGE_LABELS,
  type WeaknessReminderLevel,
} from "@/lib/types/growth";
import type { TeacherWeaknessItem } from "@/lib/growth/teacher-weakness-view";
import { cn } from "@/lib/utils";

type StageKey = WeaknessReminderLevel | "none";

/** 段階ごとの面の色（ベタ塗り）。札は濃く、カードは淡く */
const STAGE_STYLE: Record<StageKey, { card: string; chip: string; dot: string }> = {
  critical: {
    card: "bg-rose-100 text-rose-950 dark:bg-rose-950/50 dark:text-rose-50",
    chip: "bg-rose-600 text-white",
    dot: "bg-rose-600 border-rose-600",
  },
  warning: {
    card: "bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-50",
    chip: "bg-amber-500 text-white",
    dot: "bg-amber-500 border-amber-500",
  },
  improving: {
    card: "bg-sky-100 text-sky-950 dark:bg-sky-950/50 dark:text-sky-50",
    chip: "bg-sky-600 text-white",
    dot: "bg-sky-600 border-sky-600",
  },
  resolved: {
    card: "bg-emerald-100 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-50",
    chip: "bg-emerald-600 text-white",
    dot: "bg-emerald-600 border-emerald-600",
  },
  none: {
    card: "bg-muted text-foreground",
    chip: "bg-slate-500 text-white",
    dot: "bg-slate-500 border-slate-500",
  },
};

const STAGE_ORDER: WeaknessReminderLevel[] = [
  "critical",
  "warning",
  "improving",
  "resolved",
];

function stageLabel(s: WeaknessReminderLevel | null) {
  return s ? WEAKNESS_STAGE_LABELS[s] : "段階なし";
}

interface ListResponse {
  items: TeacherWeaknessItem[];
}

/**
 * 生徒の課題（弱点DB）。準備タブでは全部を直せる形、授業タブでは compact で上位だけ。
 * 呼び名・段階・非表示は講師の項目として保存し、数え方（area）は変えない。
 */
export function SessionWeaknessPanel({
  studentId,
  compact = false,
}: {
  studentId: string;
  compact?: boolean;
}) {
  const url = `/api/admin/students/${studentId}/weaknesses`;
  const { data, error, isLoading, mutate } = useAuthSWR<ListResponse>(url);
  const reload = useCallback(async () => {
    await mutate();
  }, [mutate]);
  const [showHidden, setShowHidden] = useState(false);

  const items = data?.items ?? [];
  const visible = items.filter((w) => !w.hidden);
  const hidden = items.filter((w) => w.hidden);
  const counts = STAGE_ORDER.map((s) => ({
    stage: s,
    n: visible.filter((w) => w.stage === s).length,
  })).filter((c) => c.n > 0);

  if (compact) {
    const top = visible.filter((w) => w.stage !== "resolved").slice(0, 4);
    if (!data || top.length === 0) return null;
    return (
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">この生徒の課題</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
          {top.map((w) => (
            <div
              key={w.id}
              className={cn("rounded-lg px-3 py-2", STAGE_STYLE[w.stage ?? "none"].card)}
            >
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                    STAGE_STYLE[w.stage ?? "none"].chip
                  )}
                >
                  {stageLabel(w.stage)}
                </span>
                <span className="text-sm font-semibold">{w.name}</span>
              </div>
              {w.studentQuote && (
                <p className="mt-1 line-clamp-2 text-sm">「{w.studentQuote.text}」</p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center gap-2 space-y-0">
        <CardTitle className="text-base">課題</CardTitle>
        <div className="flex flex-wrap gap-1.5">
          {counts.map((c) => (
            <span
              key={c.stage}
              className={cn(
                "rounded-md px-2 py-0.5 text-xs font-semibold",
                STAGE_STYLE[c.stage].chip
              )}
            >
              {WEAKNESS_STAGE_LABELS[c.stage]} {c.n}
            </span>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <div className="flex items-center gap-3 text-sm text-rose-600">
            課題を読み込めませんでした
            <Button size="sm" variant="outline" onClick={() => void reload()}>
              もう一度
            </Button>
          </div>
        ) : isLoading && !data ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            読み込み中
          </div>
        ) : (
          <>
            {visible.length === 0 && (
              <p className="text-muted-foreground text-sm">まだ課題はありません</p>
            )}
            <div className="grid gap-3">
              {visible.map((w) => (
                <WeaknessCard
                  key={w.id}
                  studentId={studentId}
                  item={w}
                  onChanged={reload}
                />
              ))}
            </div>
            <AddWeaknessForm studentId={studentId} onAdded={reload} />
            {hidden.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  className="text-muted-foreground text-sm underline-offset-2 hover:underline"
                  onClick={() => setShowHidden((v) => !v)}
                >
                  隠した課題 {hidden.length}件
                </button>
                {showHidden && (
                  <div className="mt-2 grid gap-2">
                    {hidden.map((w) => (
                      <WeaknessCard
                        key={w.id}
                        studentId={studentId}
                        item={w}
                        onChanged={reload}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function HitDots({ hits }: { hits: number[] | null }) {
  if (!hits) {
    return <span className="text-xs opacity-70">提出の記録なし</span>;
  }
  return (
    <span className="flex items-center gap-1" aria-label={`直近${hits.length}回のうち${hits.filter(Boolean).length}回指摘`}>
      {hits.map((h, i) => (
        <span
          key={i}
          className={cn(
            "size-2.5 rounded-full border-2",
            h ? "border-current bg-current" : "border-current bg-transparent opacity-50"
          )}
        />
      ))}
    </span>
  );
}

function WeaknessCard({
  studentId,
  item,
  onChanged,
}: {
  studentId: string;
  item: TeacherWeaknessItem;
  onChanged: () => Promise<void>;
}) {
  const url = `/api/admin/students/${studentId}/weaknesses/${encodeURIComponent(item.id)}`;
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const saveName = useCallback(
    async (name: string, version: { current: string | null }) => {
      await versionedSave(url, { displayName: name.trim() || null }, version);
    },
    [url]
  );
  const reloadName = useCallback(async () => {
    await onChanged();
    const res = await authFetch(`/api/admin/students/${studentId}/weaknesses`);
    const fresh = ((await res.json()) as ListResponse).items.find(
      (w) => w.id === item.id
    );
    return { value: fresh?.displayName ?? "", version: fresh?.version ?? undefined };
  }, [onChanged, studentId, item.id]);
  const name = useVersionedField(
    item.displayName ?? "",
    item.version ?? undefined,
    saveName,
    reloadName,
    { saveKey: (v: string) => v.trim() }
  );

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setMessage(null);
    try {
      // 呼び名の書きかけを先に保存する（版がずれて段階の変更が断られないように）
      await name.autosave.flush();
      await versionedSave(url, body, name.getVersion());
      await onChanged();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "保存できませんでした");
    } finally {
      setBusy(false);
    }
  };

  const stageKey: StageKey = item.stage ?? "none";
  const style = STAGE_STYLE[stageKey];

  return (
    <div className={cn("rounded-xl px-4 py-3", style.card, item.hidden && "opacity-70")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md px-2 py-0.5 text-xs font-semibold", style.chip)}>
          {stageLabel(item.stage)}
        </span>
        {renaming ? (
          <Input
            value={name.value}
            onChange={(e) => name.setValue(e.target.value)}
            onBlur={() => void name.autosave.flush()}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void name.autosave.flush();
                setRenaming(false);
              }
            }}
            placeholder={item.area}
            maxLength={100}
            className="h-8 max-w-xs bg-white/80 text-sm dark:bg-black/30"
            autoFocus
          />
        ) : (
          <span className="text-base font-semibold">{name.value.trim() || item.area}</span>
        )}
        {item.overridden && (
          <span className="rounded border border-current px-1.5 text-[11px] opacity-80">
            講師が変更
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          <HitDots hits={item.recentHits} />
        </span>
      </div>

      <p className="mt-2 text-sm leading-relaxed">
        {item.studentQuote ? (
          <>「{item.studentQuote.text}」</>
        ) : (
          <span className="opacity-70">本人の文はまだありません</span>
        )}
      </p>
      {item.lastExample && (
        <p className="mt-1 line-clamp-2 text-xs opacity-75">{item.lastExample}</p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          onClick={() => {
            if (renaming) void name.autosave.flush();
            setRenaming((v) => !v);
          }}
        >
          {renaming ? <Check className="mr-1 size-3.5" /> : <Pencil className="mr-1 size-3.5" />}
          {renaming ? "閉じる" : "名前を直す"}
        </Button>
        {/* 段階は提出から決まる。講師が触るのは「解決」だけ（取り消すと提出から決める段階に戻る） */}
        {item.stage === "resolved" ? (
          item.overridden && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={busy}
              onClick={() => void send({ stage: null })}
            >
              <RotateCcw className="mr-1 size-3.5" />
              解決を取り消す
            </Button>
          )
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-7 bg-white/80 px-2 text-xs dark:bg-black/30"
            disabled={busy}
            onClick={() => void send({ stage: "resolved" })}
          >
            <Check className="mr-1 size-3.5" />
            解決
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-xs"
          disabled={busy}
          onClick={() => void send({ hidden: !item.hidden })}
        >
          {item.hidden ? (
            <RotateCcw className="mr-1 size-3.5" />
          ) : (
            <EyeOff className="mr-1 size-3.5" />
          )}
          {item.hidden ? "戻す" : "隠す"}
        </Button>
        {busy && <Loader2 className="size-3.5 animate-spin" />}
        {(renaming || name.autosave.status !== "idle") && (
          <DraftSaveIndicator
            variant="record"
            status={name.autosave.status}
            lastSavedAt={name.autosave.lastSavedAt}
            onRetry={() => void name.autosave.retry()}
            onReload={() => void name.reload()}
            className="ml-auto"
          />
        )}
      </div>
      {message && (
        <div className="mt-2 flex items-center gap-2 text-sm text-rose-700">
          {message}
          <Button size="sm" variant="outline" className="h-7" onClick={() => void onChanged()}>
            読み込み直す
          </Button>
        </div>
      )}
    </div>
  );
}

/** 課題を1件足す。打ちかけは端末に残し、Enter か「追加」で確定する */
function AddWeaknessForm({
  studentId,
  onAdded,
}: {
  studentId: string;
  onAdded: () => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = usePersistentDraft({
    key: `weakness-add:${studentId}`,
    value: text,
    onRestore: (v: string) => setText(v),
    hasContent: (v: string) => v.trim().length > 0,
  });

  const add = async () => {
    const area = text.trim();
    if (!area || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch(`/api/admin/students/${studentId}/weaknesses`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ area }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "追加できませんでした");
      setText("");
      await draft.clearDraft();
      await onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "追加できませんでした");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void add();
            }
          }}
          placeholder="課題を追加（例: 結論が最後まで出てこない）"
          maxLength={100}
          className="h-9"
        />
        <Button size="sm" onClick={() => void add()} disabled={busy || !text.trim()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          追加
        </Button>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
    </div>
  );
}
