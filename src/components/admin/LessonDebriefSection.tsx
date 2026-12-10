"use client";

import { useCallback, useState } from "react";
import {
  ClipboardList,
  Check,
  Loader2,
  Lightbulb,
  Target,
  AlertTriangle,
  NotebookPen,
  Trash2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { authFetch } from "@/lib/api/client";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";
import type { LessonDebrief } from "@/lib/types/session";

/**
 * 配列(string[])項目の共通エディタ。番号付き入力欄 + 削除 + 手動追加。
 * 反省点・課題 / 新発見の弱点 で同一UIを使う。
 */
function StringListEditor({
  items,
  onChange,
  placeholder,
  maxLength = 300,
  onCommit,
  renderAfter,
}: {
  items: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  maxLength?: number;
  /** 1行を打ち終えた（Enter・欄を離れた） */
  onCommit?: (value: string) => void;
  /** 行の右に置くもの（確定の状態など） */
  renderAfter?: (value: string) => React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      {items.map((v, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">
            {i + 1}.
          </span>
          <Input
            value={v}
            onChange={(e) => {
              const next = [...items];
              next[i] = e.target.value;
              onChange(next);
            }}
            maxLength={maxLength}
            className="flex-1"
            placeholder={placeholder}
            onBlur={() => onCommit?.(v)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onCommit?.(v);
              }
            }}
          />
          {renderAfter?.(v)}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            aria-label="削除"
            className="size-7 shrink-0 text-muted-foreground cursor-pointer"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ))}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onChange([...items, ""])}
        className="h-7 px-2 text-xs text-muted-foreground cursor-pointer"
      >
        ＋ 手動で追加
      </Button>
    </div>
  );
}

interface Props {
  sessionId: string;
  debrief?: LessonDebrief;
  /** sessions.fieldVersions.debrief */
  version?: string;
  /** 既存の弱点 area 候補 (オートコンプリート用) */
  existingWeaknessAreas?: string[];
}

interface DebriefForm {
  notes: string;
  newWeaknessAreas: string[];
  nextAgendaSeed: string;
  reflectionPoints: string[];
}

function toForm(d?: LessonDebrief): DebriefForm {
  return {
    notes: d?.notes ?? "",
    newWeaknessAreas: d?.newWeaknessAreas ?? [],
    nextAgendaSeed: d?.nextAgendaSeed ?? "",
    reflectionPoints: d?.reflectionPoints ?? [],
  };
}

/** 保存する中身。空行・前後の空白だけの違いは同じとみなす */
function toPayload(f: DebriefForm) {
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    notes: f.notes,
    newWeaknessAreas: clean(f.newWeaknessAreas),
    nextAgendaSeed: f.nextAgendaSeed,
    reflectionPoints: clean(f.reflectionPoints),
  };
}

/**
 * 授業後の振り返り。打ち終わりで自動保存する。
 * 「新しく見つかった課題」は、1件を打ち終えたとき（Enter・欄を離れる・候補を押す）に
 * 生徒の弱点DBへ1回だけ入れる。AI の下書きはボタンで確定するまで入れない。
 */
export function LessonDebriefSection({
  sessionId,
  debrief,
  version,
  existingWeaknessAreas = [],
}: Props) {
  const save = useCallback(
    async (f: DebriefForm, v: VersionRef) => {
      await versionedSave(
        `/api/admin/sessions/${sessionId}/debrief`,
        toPayload(f),
        v,
        "POST"
      );
    },
    [sessionId]
  );
  const reload = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    setSynced(s.debrief?.syncedWeaknessAreas ?? []);
    return { value: toForm(s.debrief), version: s.fieldVersions?.debrief };
  }, [sessionId]);
  const { value: state, setValue: setState, autosave, reload: reloadFromServer } =
    useVersionedField(toForm(debrief), version, save, reload, {
      saveKey: toPayload,
    });

  // 弱点DBへ入れた課題
  const [synced, setSynced] = useState<string[]>(
    debrief?.syncedWeaknessAreas ?? []
  );
  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const commitWeakness = async (raw: string) => {
    const area = raw.trim();
    if (!area || synced.includes(area) || syncing) return;
    setSyncing(area);
    setSyncError(null);
    try {
      // 文字の保存を先に済ませる（課題の一覧と弱点DBがずれないように）
      await autosave.flush();
      const res = await authFetch(
        `/api/admin/sessions/${sessionId}/debrief/weakness`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ area }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "課題を保存できませんでした");
      setSynced((prev) => (prev.includes(area) ? prev : [...prev, area]));
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : "課題を保存できませんでした"
      );
    } finally {
      setSyncing(null);
    }
  };

  const reflectionPoints = state.reflectionPoints ?? [];
  const suggestions = existingWeaknessAreas.filter(
    (a) => !state.newWeaknessAreas.includes(a),
  );

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <ClipboardList className="size-4" />
          振り返り
        </CardTitle>
        <DraftSaveIndicator
          variant="record"
          status={autosave.status}
          lastSavedAt={autosave.lastSavedAt}
          onRetry={() => void autosave.retry()}
          onReload={() => void reloadFromServer()}
        />
      </CardHeader>
      <CardContent className="space-y-5">
        {/* 反省点・課題 */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Lightbulb className="size-4 text-amber-600" />
            <span className="text-sm font-medium">反省点・課題</span>
          </div>
          <StringListEditor
            items={reflectionPoints}
            onChange={(next) =>
              setState((s) => ({ ...s, reflectionPoints: next }))
            }
            placeholder="反省点・課題"
            maxLength={300}
          />
        </div>

        <Separator />

        {/* 次回やること */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <Target className="size-4 text-sky-600" />
            <span className="text-sm font-medium">次回やること</span>
          </div>
          <Textarea
            value={state.nextAgendaSeed}
            onChange={(e) =>
              setState((s) => ({ ...s, nextAgendaSeed: e.target.value }))
            }
            rows={3}
            maxLength={1000}
            placeholder="次回やること"
          />
        </div>

        <Separator />

        {/* 新発見の弱点 */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5">
            <AlertTriangle className="size-4 text-rose-600" />
            <span className="text-sm font-medium">新発見の弱点</span>
          </div>
          <StringListEditor
            items={state.newWeaknessAreas}
            onChange={(next) =>
              setState((s) => ({ ...s, newWeaknessAreas: next }))
            }
            placeholder="弱点"
            maxLength={100}
            onCommit={(v) => void commitWeakness(v)}
            renderAfter={(v) =>
              !v.trim() ? null : synced.includes(v.trim()) ? (
                <span className="flex shrink-0 items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                  <Check className="size-3.5" />
                  課題に入れた
                </span>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void commitWeakness(v)}
                  disabled={syncing !== null}
                  className="h-7 shrink-0 px-2 text-xs"
                >
                  {syncing === v.trim() ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    "課題に入れる"
                  )}
                </Button>
              )
            }
          />
          {syncError && (
            <p className="text-sm text-rose-600">{syncError}</p>
          )}
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1">
              <span className="text-[10px] text-muted-foreground mr-1 self-center">
                候補:
              </span>
              {suggestions.slice(0, 6).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => {
                    setState((s) => ({
                      ...s,
                      newWeaknessAreas: [...s.newWeaknessAreas, a],
                    }));
                    void commitWeakness(a);
                  }}
                  className="text-[11px] rounded-full border px-2 py-0.5 hover:bg-muted cursor-pointer"
                >
                  + {a}
                </button>
              ))}
            </div>
          )}
        </div>

        <Separator />

        {/* 気づきメモ */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5">
            <NotebookPen className="size-4 text-muted-foreground" />
            <span className="text-sm font-medium">気づきメモ</span>
          </div>
          <Textarea
            value={state.notes}
            onChange={(e) => setState((s) => ({ ...s, notes: e.target.value }))}
            onBlur={() => void autosave.flush()}
            rows={5}
            maxLength={3000}
            placeholder="今日の授業で印象的だったこと、生徒の反応、気づいたこと..."
          />
        </div>

      </CardContent>
    </Card>
  );
}
