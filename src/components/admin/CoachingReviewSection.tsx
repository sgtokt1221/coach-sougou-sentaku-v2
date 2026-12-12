"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useSWRConfig } from "swr";
import {
  Check,
  ChevronDown,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { useVersionedField } from "@/hooks/useVersionedField";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import {
  coachingProposalKey,
  coachingSummaryKey,
  lineDiff,
  requestCoachingProposal,
} from "@/lib/coaching/client";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";
import {
  COACHING_FIELD_LABELS,
  COACHING_PROPOSED_FIELDS,
  type CoachingProposal,
  type CoachingProposedField,
  type CoachingSummary,
  type CoachingTextField,
  type CoachingVersion,
} from "@/lib/types/coaching-summary";
import type { LessonDebrief } from "@/lib/types/session";
import { cn } from "@/lib/utils";

/** 見本の並び（できていること → 教え方の良し悪し → 次にやること） */
const ROW_ORDER: CoachingTextField[] = [
  "canDo",
  "workedWell",
  "didNotWork",
  "nextSteps",
];

const isProposed = (f: CoachingTextField): f is CoachingProposedField =>
  (COACHING_PROPOSED_FIELDS as readonly string[]).includes(f);

const textarea =
  "placeholder:text-muted-foreground focus-visible:ring-ring w-full [field-sizing:content] rounded-lg border bg-white px-3 py-2 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none";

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

// ---- 授業の振り返り（sessions.debrief）----

interface DebriefForm {
  notes: string;
  newWeaknessAreas: string[];
  nextAgendaSeed: string;
  /** 1行1件。打っている途中の空行も残す（保存のときに落とす） */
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

/** 書き換え案の直しかけ（端末に残す） */
interface ProposalDraft {
  fields: Record<CoachingProposedField, string>;
  history: string;
}

/**
 * 振り返りタブの「指導のまとめ」。生徒の指導のまとめ（4つの欄）と、
 * 授業のあと AI が文字起こしから作った書き換え案・授業の振り返りを1か所にまとめる。
 * 案は「確定する」まで、まとめには入らない。
 */
export function CoachingReviewSection({
  sessionId,
  studentId,
  debrief,
  debriefVersion,
}: {
  sessionId: string;
  studentId?: string;
  debrief?: LessonDebrief;
  /** sessions.fieldVersions.debrief */
  debriefVersion?: string;
}) {
  const summaryKey = studentId ? coachingSummaryKey(studentId) : null;
  const proposalKey = studentId
    ? coachingProposalKey(studentId, sessionId)
    : null;
  const summarySWR = useAuthSWR<{ summary: CoachingSummary }>(summaryKey);
  const proposalSWR = useAuthSWR<{ proposal: CoachingProposal | null }>(
    proposalKey
  );
  const summary = summarySWR.data?.summary;
  const proposal = proposalSWR.data?.proposal ?? null;

  // 弱点DBへ入れた課題
  const [synced, setSynced] = useState<string[]>(
    debrief?.syncedWeaknessAreas ?? []
  );

  // 授業の振り返り。版付きの1つの欄なので、ここに1つだけ置く
  const saveDebrief = useCallback(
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
  const reloadDebrief = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    setSynced(s.debrief?.syncedWeaknessAreas ?? []);
    return { value: toForm(s.debrief), version: s.fieldVersions?.debrief };
  }, [sessionId]);
  const {
    value: form,
    setValue: setForm,
    autosave: debriefSave,
    reload: reloadDebriefFromServer,
  } = useVersionedField(
    toForm(debrief),
    debriefVersion,
    saveDebrief,
    reloadDebrief,
    {
      saveKey: toPayload,
    }
  );

  const [syncing, setSyncing] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const commitWeakness = useCallback(
    async (raw: string) => {
      const area = raw.trim();
      if (!area || synced.includes(area)) return true;
      setSyncing(area);
      setSyncError(null);
      try {
        // 文字の保存を先に済ませる（課題の一覧と弱点DBがずれないように）
        await debriefSave.flush();
        const res = await authFetch(
          `/api/admin/sessions/${sessionId}/debrief/weakness`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ area }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok)
          throw new Error(data.error ?? "課題を入れられませんでした");
        setSynced((prev) => (prev.includes(area) ? prev : [...prev, area]));
        return true;
      } catch (err) {
        setSyncError(
          err instanceof Error ? err.message : "課題を入れられませんでした"
        );
        return false;
      } finally {
        setSyncing(null);
      }
    },
    [debriefSave, sessionId, synced]
  );

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const create = async () => {
    if (!studentId) return;
    setCreating(true);
    setCreateError(null);
    try {
      const next = await requestCoachingProposal(studentId, sessionId);
      await proposalSWR.mutate({ proposal: next }, { revalidate: false });
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "書き換え案を作れませんでした"
      );
    } finally {
      setCreating(false);
    }
  };

  const [showVersions, setShowVersions] = useState(false);
  const pending = proposal?.status === "pending" ? proposal : null;

  return (
    <section
      aria-labelledby={`coaching-review-${sessionId}`}
      className="bg-card overflow-hidden rounded-2xl border"
    >
      <div className="flex flex-wrap items-center gap-2 bg-slate-900 px-5 py-3 text-white">
        <h2
          id={`coaching-review-${sessionId}`}
          className="mr-auto text-base font-bold"
        >
          指導のまとめ
        </h2>
        {proposal?.status === "pending" && (
          <span className="rounded-full bg-white px-3 py-0.5 text-sm font-bold text-slate-900">
            今日の分 未確定
          </span>
        )}
        {proposal?.status === "applied" && (
          <span className="flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-0.5 text-sm font-bold">
            <Check className="size-3.5" />
            確定済み
          </span>
        )}
        {studentId && (
          <>
            <Button
              size="sm"
              variant="ghost"
              className="text-white hover:bg-white/15 hover:text-white"
              aria-expanded={showVersions}
              onClick={() => setShowVersions((v) => !v)}
              disabled={!summary}
            >
              <History className="size-4" />
              前の版
            </Button>
            {proposalSWR.data && (
              <Button
                size="sm"
                variant="ghost"
                className="text-white hover:bg-white/15 hover:text-white"
                disabled={creating}
                onClick={() => void create()}
              >
                {creating ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : proposal ? (
                  <RefreshCw className="size-4" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                {proposal ? "案を作り直す" : "案を作る"}
              </Button>
            )}
          </>
        )}
      </div>

      <div className="space-y-3 p-5">
        {createError && <p className="text-sm text-rose-600">{createError}</p>}
        {pending?.truncated && (
          <p className="w-fit rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
            文字起こしが長いため途中まで読んで作成
          </p>
        )}
        {studentId && showVersions && summary && (
          <VersionPanel
            studentId={studentId}
            summary={summary}
            onRestored={async () => {
              await summarySWR.mutate();
              setShowVersions(false);
            }}
          />
        )}

        <ReviewBody
          key={pending?.createdAt ?? "none"}
          sessionId={sessionId}
          studentId={studentId}
          summary={summary}
          summaryLoading={!!studentId && !summary && !summarySWR.error}
          summaryError={!!studentId && !summary && !!summarySWR.error}
          onRetrySummary={() => void summarySWR.mutate()}
          pending={pending}
          onProposalDone={async (next) => {
            await proposalSWR.mutate({ proposal: next }, { revalidate: false });
            await summarySWR.mutate();
          }}
          onRecreate={() => void create()}
          form={form}
          setForm={setForm}
          flushDebrief={debriefSave.flush}
          debriefStatus={
            debriefSave.status !== "idle" &&
            debriefSave.status !== "saved" && (
              <DraftSaveIndicator
                variant="record"
                status={debriefSave.status}
                lastSavedAt={debriefSave.lastSavedAt}
                onRetry={() => void debriefSave.retry()}
                onReload={() => void reloadDebriefFromServer()}
              />
            )
          }
          synced={synced}
          syncing={syncing}
          syncError={syncError}
          commitWeakness={commitWeakness}
        />
      </div>
    </section>
  );
}

function ReviewBody({
  sessionId,
  studentId,
  summary,
  summaryLoading,
  summaryError,
  onRetrySummary,
  pending,
  onProposalDone,
  onRecreate,
  form,
  setForm,
  flushDebrief,
  debriefStatus,
  synced,
  syncing,
  syncError,
  commitWeakness,
}: {
  sessionId: string;
  studentId?: string;
  summary?: CoachingSummary;
  summaryLoading: boolean;
  summaryError: boolean;
  onRetrySummary: () => void;
  pending: CoachingProposal | null;
  onProposalDone: (next: CoachingProposal) => Promise<void>;
  onRecreate: () => void;
  form: DebriefForm;
  setForm: (f: DebriefForm | ((prev: DebriefForm) => DebriefForm)) => void;
  flushDebrief: () => Promise<void>;
  debriefStatus: ReactNode;
  synced: string[];
  syncing: string | null;
  syncError: string | null;
  commitWeakness: (area: string) => Promise<boolean>;
}) {
  const { mutate: globalMutate } = useSWRConfig();
  const initial: ProposalDraft = {
    fields: {
      canDo: pending?.proposed.canDo ?? "",
      nextSteps: pending?.proposed.nextSteps ?? "",
    },
    history: pending?.historyEntry ?? "",
  };
  const [draft, setDraft] = useState<ProposalDraft>(initial);
  // 直しかけの案は端末に残す（画面を離れても消さない）
  const persisted = usePersistentDraft({
    key: `coaching-proposal:${studentId}:${sessionId}:${pending?.createdAt ?? "none"}`,
    value: draft,
    enabled: !!pending && !!studentId,
    onRestore: (v: ProposalDraft) => setDraft(v),
    hasContent: (v: ProposalDraft) =>
      JSON.stringify(v) !== JSON.stringify(initial),
  });

  const [busy, setBusy] = useState<"apply" | "dismiss" | null>(null);
  const [failed, setFailed] = useState<{
    message: string;
    conflict: boolean;
  } | null>(null);

  // 案を作ったあとにまとめが直されていたら、確定は断られる（作り直してもらう）
  const stale =
    !!pending &&
    !!summary &&
    COACHING_PROPOSED_FIELDS.some((f) => {
      const now = summary.fieldVersions[f] ?? null;
      const base = pending.basedOn[f] ?? null;
      return (
        now !== base && draft.fields[f].trim() !== pending.before[f].trim()
      );
    });

  const changedFields = pending
    ? COACHING_PROPOSED_FIELDS.filter(
        (f) => draft.fields[f].trim() !== pending.before[f].trim()
      )
    : [];
  const nothingToApply = changedFields.length === 0 && !draft.history.trim();

  const apply = async () => {
    if (!pending || !studentId) return;
    setBusy("apply");
    setFailed(null);
    try {
      await flushDebrief();
      const res = await authFetch(coachingProposalKey(studentId, sessionId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fields: Object.fromEntries(
            changedFields.map((f) => [f, draft.fields[f]])
          ),
          historyEntry: draft.history.trim() ? draft.history : null,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFailed({
          message: d.error ?? "確定できませんでした",
          conflict: res.status === 409,
        });
        return;
      }
      // 今日見つかった課題も生徒の課題に入れる（入れられなかったものはチップに残る）
      for (const area of form.newWeaknessAreas) {
        if (area.trim() && !synced.includes(area.trim()))
          await commitWeakness(area);
      }
      await persisted.clearDraft();
      await onProposalDone({
        ...pending,
        status: "applied",
        appliedAt: new Date().toISOString(),
      });
    } catch {
      setFailed({ message: "確定できませんでした", conflict: false });
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    if (!pending || !studentId) return;
    setBusy("dismiss");
    setFailed(null);
    try {
      const res = await authFetch(coachingProposalKey(studentId, sessionId), {
        method: "DELETE",
      });
      if (!res.ok) throw new Error();
      await persisted.clearDraft();
      await onProposalDone({ ...pending, status: "dismissed" });
    } catch {
      setFailed({ message: "外せませんでした", conflict: false });
    } finally {
      setBusy(null);
    }
  };

  const reloadSummaryField = useCallback(
    async (field: CoachingTextField) => {
      const fresh = (await globalMutate(
        coachingSummaryKey(studentId ?? "")
      )) as { summary: CoachingSummary } | undefined;
      return {
        value: fresh?.summary[field] ?? "",
        version: fresh?.summary.fieldVersions[field],
      };
    },
    [globalMutate, studentId]
  );

  return (
    <>
      {studentId &&
        (summaryError ? (
          <div className="flex items-center gap-2 text-sm text-rose-600">
            読み込めませんでした
            <Button size="sm" variant="outline" onClick={onRetrySummary}>
              もう一度
            </Button>
          </div>
        ) : summaryLoading || !summary ? (
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        ) : (
          ROW_ORDER.map((f) =>
            pending && isProposed(f) ? (
              <ProposalRow
                key={f}
                field={f}
                before={pending.before[f]}
                value={draft.fields[f]}
                onChange={(v) =>
                  setDraft((d) => ({ ...d, fields: { ...d.fields, [f]: v } }))
                }
              />
            ) : (
              <SummaryRow
                key={f}
                studentId={studentId}
                field={f}
                value={summary[f]}
                version={summary.fieldVersions[f]}
                reload={reloadSummaryField}
              />
            )
          )
        ))}

      <WeaknessRow
        areas={form.newWeaknessAreas}
        synced={synced}
        syncing={syncing}
        error={syncError}
        onRemove={(area) =>
          setForm((s) => ({
            ...s,
            newWeaknessAreas: s.newWeaknessAreas.filter((a) => a !== area),
          }))
        }
        onCommit={(area) => void commitWeakness(area)}
        onAdd={(area) => {
          setForm((s) =>
            s.newWeaknessAreas.includes(area)
              ? s
              : { ...s, newWeaknessAreas: [...s.newWeaknessAreas, area] }
          );
          void commitWeakness(area);
        }}
      />

      <HandoffRow
        sessionId={sessionId}
        form={form}
        setForm={setForm}
        history={pending ? draft.history : null}
        onHistoryChange={(v) => setDraft((d) => ({ ...d, history: v }))}
      />

      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={`teacher-memo-${sessionId}`}
            className="text-sm font-bold"
          >
            先生だけのメモ
          </label>
          {debriefStatus}
        </div>
        <textarea
          id={`teacher-memo-${sessionId}`}
          className={cn(textarea, "min-h-20")}
          value={form.notes}
          maxLength={3000}
          onChange={(e) => setForm((s) => ({ ...s, notes: e.target.value }))}
          onBlur={() => void flushDebrief()}
        />
      </div>

      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-rose-600">
          {failed.message}
          {failed.conflict && (
            <Button size="sm" variant="outline" onClick={onRecreate}>
              <RefreshCw className="size-4" />
              案を作り直す
            </Button>
          )}
        </div>
      )}

      {pending && (
        <div className="flex flex-wrap justify-end gap-3 border-t pt-4">
          <Button
            variant="outline"
            className="h-11"
            disabled={busy !== null}
            onClick={() => void dismiss()}
          >
            {busy === "dismiss" && <Loader2 className="size-4 animate-spin" />}
            今日の分を外す
          </Button>
          {stale ? (
            <Button className="h-11" onClick={onRecreate}>
              <RefreshCw className="size-4" />
              案を作り直す
            </Button>
          ) : (
            <Button
              className="h-11 bg-slate-900 px-6 font-bold hover:bg-slate-800"
              disabled={busy !== null || nothingToApply}
              onClick={() => void apply()}
            >
              {busy === "apply" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
              確定する
            </Button>
          )}
        </div>
      )}
    </>
  );
}

/** 1行の器（見出し・中身・右端のボタン） */
function Row({
  label,
  labelFor,
  action,
  children,
}: {
  label: string;
  labelFor?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 rounded-xl bg-slate-50 px-4 py-3.5 sm:grid-cols-[10.5rem_minmax(0,1fr)_auto] dark:bg-slate-900/40">
      {labelFor ? (
        <label
          htmlFor={labelFor}
          className="pt-0.5 text-sm font-bold text-slate-700 dark:text-slate-300"
        >
          {label}
        </label>
      ) : (
        <span className="pt-0.5 text-sm font-bold text-slate-700 dark:text-slate-300">
          {label}
        </span>
      )}
      <div className="col-span-2 row-start-2 min-w-0 sm:col-span-1 sm:col-start-2 sm:row-start-1">
        {children}
      </div>
      <div className="col-start-2 row-start-1 sm:col-start-3">{action}</div>
    </div>
  );
}

function EditButton({
  label,
  editing,
  onClick,
}: {
  label: string;
  editing: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="icon"
      variant="outline"
      className="size-10 bg-white"
      aria-label={editing ? `${label}を閉じる` : `${label}を直す`}
      aria-pressed={editing}
      onClick={onClick}
    >
      {editing ? <Check className="size-4" /> : <Pencil className="size-4" />}
    </Button>
  );
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** 今のまとめの欄。直すと打ち終わりでまとめへ保存する */
function SummaryRow({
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
  reload: (
    f: CoachingTextField
  ) => Promise<{ value: string; version?: string }>;
}) {
  const save = useCallback(
    async (text: string, v: VersionRef) => {
      await versionedSave(
        coachingSummaryKey(studentId),
        { field, value: text },
        v
      );
    },
    [studentId, field]
  );
  const reloadThis = useCallback(() => reload(field), [reload, field]);
  const {
    value,
    setValue,
    autosave,
    reload: reloadFromServer,
  } = useVersionedField(serverValue, version, save, reloadThis);
  const [editing, setEditing] = useState(false);
  const id = `coaching-${field}`;
  const label = COACHING_FIELD_LABELS[field];
  return (
    <Row
      label={label}
      labelFor={editing ? id : undefined}
      action={
        <EditButton
          label={label}
          editing={editing}
          onClick={() => {
            if (editing) void autosave.flush();
            setEditing(!editing);
          }}
        />
      }
    >
      {editing ? (
        <textarea
          id={id}
          autoFocus
          className={cn(textarea, "min-h-24")}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void autosave.flush()}
        />
      ) : lines(value).length === 0 ? (
        <span className="text-muted-foreground text-sm">なし</span>
      ) : (
        <ul className="space-y-1 text-[15px] leading-relaxed">
          {lines(value).map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
      {autosave.status !== "idle" && autosave.status !== "saved" && (
        <div className="mt-1.5">
          <DraftSaveIndicator
            variant="record"
            status={autosave.status}
            lastSavedAt={autosave.lastSavedAt}
            onRetry={() => void autosave.retry()}
            onReload={() => void reloadFromServer()}
          />
        </div>
      )}
    </Row>
  );
}

/** AI の書き換え案がある欄。消える行に打ち消し線、足す行に＋。直すのは案の方 */
function ProposalRow({
  field,
  before,
  value,
  onChange,
}: {
  field: CoachingProposedField;
  before: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const id = `coaching-proposal-${field}`;
  const label = COACHING_FIELD_LABELS[field];
  const diff = lineDiff(before, value);
  return (
    <Row
      label={label}
      labelFor={editing ? id : undefined}
      action={
        <EditButton
          label={label}
          editing={editing}
          onClick={() => setEditing(!editing)}
        />
      }
    >
      {editing ? (
        <textarea
          id={id}
          autoFocus
          className={cn(textarea, "min-h-24")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : diff.length === 0 ? (
        <span className="text-muted-foreground text-sm">なし</span>
      ) : (
        <ul className="flex flex-col gap-1.5 text-[15px] leading-relaxed">
          {diff.map((l, i) => (
            <li
              key={i}
              className={cn(
                l.kind === "del" && "text-muted-foreground line-through",
                l.kind === "add" &&
                  "rounded-lg bg-emerald-100 px-2.5 py-1.5 font-medium text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
              )}
            >
              {l.kind === "add" ? "＋ " : ""}
              {l.text}
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

/** 今日見つかった課題。押すと生徒の課題に入れる（確定でもまとめて入る） */
function WeaknessRow({
  areas,
  synced,
  syncing,
  error,
  onRemove,
  onCommit,
  onAdd,
}: {
  areas: string[];
  synced: string[];
  syncing: string | null;
  error: string | null;
  onRemove: (area: string) => void;
  onCommit: (area: string) => void;
  onAdd: (area: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const shown = areas.map((a) => a.trim()).filter(Boolean);
  const submit = () => {
    const v = text.trim();
    if (v) onAdd(v);
    setText("");
    setAdding(false);
  };
  return (
    <Row
      label="新しい課題"
      action={
        <Button
          size="icon"
          variant="outline"
          className="size-10 bg-white"
          aria-label="課題を足す"
          aria-pressed={adding}
          onClick={() => setAdding((v) => !v)}
        >
          <Plus className="size-4" />
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {shown.length === 0 && !adding && (
          <span className="text-muted-foreground text-sm">なし</span>
        )}
        {shown.map((a) =>
          synced.includes(a) ? (
            <span
              key={a}
              className="flex items-center gap-1 rounded-full bg-rose-700 px-3.5 py-1 text-sm font-medium text-white"
            >
              <Check className="size-3.5" />
              {a}
            </span>
          ) : (
            <span
              key={a}
              className="flex items-center rounded-full bg-rose-100 text-sm font-medium text-rose-900 dark:bg-rose-950/50 dark:text-rose-200"
            >
              <button
                type="button"
                className="flex items-center gap-1 rounded-l-full py-1 pr-1 pl-3.5"
                disabled={syncing !== null}
                aria-label={`${a}を課題に入れる`}
                onClick={() => onCommit(a)}
              >
                {syncing === a ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  "＋"
                )}{" "}
                {a}
              </button>
              <button
                type="button"
                className="rounded-r-full py-1 pr-2.5 pl-1"
                aria-label={`${a}を外す`}
                onClick={() => onRemove(a)}
              >
                <X className="size-3.5" />
              </button>
            </span>
          )
        )}
        {adding && (
          <input
            autoFocus
            aria-label="新しい課題"
            className="h-9 min-w-48 flex-1 rounded-lg border bg-white px-3 text-sm"
            value={text}
            maxLength={100}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
              if (e.key === "Escape") {
                setText("");
                setAdding(false);
              }
            }}
            onBlur={submit}
          />
        )}
      </div>
      {error && <p className="mt-1.5 text-sm text-rose-600">{error}</p>}
    </Row>
  );
}

/** 次の授業への引き継ぎ（反省点・課題／次回やること／今回の授業の1行）。開け閉めする */
function HandoffRow({
  sessionId,
  form,
  setForm,
  history,
  onHistoryChange,
}: {
  sessionId: string;
  form: DebriefForm;
  setForm: (f: DebriefForm | ((prev: DebriefForm) => DebriefForm)) => void;
  /** 確定で「これまでの授業」に積む1行。案が無ければ null */
  history: string | null;
  onHistoryChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = `handoff-${sessionId}`;
  return (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-900/40">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-12 w-full items-center gap-2 px-4 py-3 text-left"
      >
        <span className="flex-1 text-sm font-bold text-slate-700 dark:text-slate-300">
          次の授業への引き継ぎ
        </span>
        <ChevronDown
          className={cn("size-4 transition-transform", open && "rotate-180")}
        />
      </button>
      <div id={panelId} hidden={!open} className="space-y-3 px-4 pb-4">
        <div className="space-y-1.5">
          <label
            htmlFor={`${panelId}-reflection`}
            className="text-sm font-bold"
          >
            反省点・課題
          </label>
          <textarea
            id={`${panelId}-reflection`}
            className={cn(textarea, "min-h-20")}
            value={form.reflectionPoints.join("\n")}
            onChange={(e) =>
              setForm((s) => ({
                ...s,
                reflectionPoints: e.target.value.split("\n"),
              }))
            }
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${panelId}-next`} className="text-sm font-bold">
            次回やること
          </label>
          <textarea
            id={`${panelId}-next`}
            className={cn(textarea, "min-h-20")}
            value={form.nextAgendaSeed}
            maxLength={1000}
            onChange={(e) =>
              setForm((s) => ({ ...s, nextAgendaSeed: e.target.value }))
            }
          />
        </div>
        {history !== null && (
          <div className="space-y-1.5">
            <label htmlFor={`${panelId}-history`} className="text-sm font-bold">
              これまでの授業に足す1行
            </label>
            <textarea
              id={`${panelId}-history`}
              className={cn(textarea, "min-h-12")}
              value={history}
              onChange={(e) => onHistoryChange(e.target.value)}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** 前の版とこれまでの授業 */
function VersionPanel({
  studentId,
  summary,
  onRestored,
}: {
  studentId: string;
  summary: CoachingSummary;
  onRestored: () => Promise<void>;
}) {
  const { data, error, isLoading } = useAuthSWR<{
    versions: CoachingVersion[];
  }>(`${coachingSummaryKey(studentId)}/versions`);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const history = summary.lessonHistory;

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
    <div className="grid gap-3 md:grid-cols-2">
      <div className="space-y-2 rounded-xl bg-slate-100 p-3 dark:bg-slate-900/60">
        <p className="text-sm font-bold">これまでの授業</p>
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
            onClick={() => setShowAllHistory((v) => !v)}
          >
            {showAllHistory ? "閉じる" : `すべて見る（${history.length}回）`}
          </Button>
        )}
      </div>
      <div className="space-y-2 rounded-xl bg-slate-100 p-3 dark:bg-slate-900/60">
        <p className="text-sm font-bold">前の版</p>
        {error ? (
          <p className="text-sm text-rose-600">読み込めませんでした</p>
        ) : isLoading || !data ? (
          <Loader2 className="text-muted-foreground size-4 animate-spin" />
        ) : data.versions.length === 0 ? (
          <p className="text-muted-foreground text-sm">まだありません</p>
        ) : (
          <ul className="space-y-2">
            {data.versions.map((v) => (
              <li
                key={v.id}
                className="dark:bg-card flex items-start gap-3 rounded-lg bg-white p-2.5"
              >
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium">
                    {fmtDateTime(v.savedAt)}
                    <span className="text-muted-foreground ml-2 text-xs">
                      {v.reason === "restore" ? "戻す前" : "確定の前"}
                    </span>
                  </p>
                  <p className="text-muted-foreground line-clamp-2">
                    {v.snapshot.canDo
                      .split("\n")
                      .filter(Boolean)
                      .slice(0, 2)
                      .join(" / ") || "（今できていること なし）"}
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
    </div>
  );
}
