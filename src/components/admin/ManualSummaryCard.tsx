"use client";

import { useCallback, useState } from "react";
import { Loader2, Pencil, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";
import type { SessionSummary } from "@/lib/types/session";
import type { SessionJudgment } from "@/lib/types/session-judgment";
import { useAuthSWR } from "@/lib/api/swr";
import { sessionJudgmentKey } from "@/components/admin/SessionJudgmentCard";

interface Props {
  sessionId: string;
  summary?: SessionSummary;
  /** sessions.fieldVersions.summary */
  version?: string;
  sharedWithStudent: boolean;
  /** 生徒に送った写し */
  sharedSummary?: SessionSummary;
  /** 生徒に届く報告（判定つき）を送った時刻 */
  reportSharedAt?: string;
  /** 共有する・やめる。送る前に未保存分を保存してから呼ぶ */
  onShare: (share: boolean) => Promise<void>;
}

/** 改行区切りテキスト → 配列（空行除去） */
function toLines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

interface SummaryForm {
  overview: string;
  topics: string;
  strengths: string;
  improvements: string;
  actions: string;
}

function toForm(s?: SessionSummary): SummaryForm {
  return {
    overview: s?.overview ?? "",
    topics: (s?.topicsDiscussed ?? []).join("\n"),
    strengths: (s?.strengths ?? []).join("\n"),
    improvements: (s?.improvements ?? []).join("\n"),
    actions: (s?.actionItems ?? []).map((a) => a.task).join("\n"),
  };
}

/** 保存する中身。空白・空行だけの違いは同じとみなす（AI の下書きを講師のものにしない） */
function toPayload(f: SummaryForm) {
  return {
    overview: f.overview.trim(),
    topicsDiscussed: toLines(f.topics),
    strengths: toLines(f.strengths),
    improvements: toLines(f.improvements),
    actionTasks: toLines(f.actions),
  };
}

/**
 * 指導報告書(SessionSummary)のカード。生徒に共有するのはこれ。
 * 録音した回は文字起こしから AI が下書きし（extract-reflection）、講師が直す。
 * 打ち終わりで自動保存し、中身を変えたら source: "teacher" になって AI の下書きで上書きされない。
 * 生徒に見えるのは「報告書を共有」を押したときの写し（sharedSummary）なので、直している途中は見えない。
 */
export function ManualSummaryCard({
  sessionId,
  summary,
  version,
  sharedWithStudent,
  sharedSummary,
  reportSharedAt,
  onShare,
}: Props) {
  // 判定（○△× と生徒へのひとこと）も生徒に届くので、送ったあとに直したら送り直しを出す
  const { data: judgmentData } = useAuthSWR<{ judgment: SessionJudgment }>(
    sessionJudgmentKey(sessionId)
  );
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const save = useCallback(
    async (f: SummaryForm, v: VersionRef) => {
      await versionedSave(
        `/api/admin/sessions/${sessionId}/fields`,
        { field: "summary", value: toPayload(f) },
        v
      );
    },
    [sessionId]
  );
  const reload = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    return { value: toForm(s.summary), version: s.fieldVersions?.summary };
  }, [sessionId]);

  const { value: form, setValue, autosave, reload: reloadFromServer } =
    useVersionedField(toForm(summary), version, save, reload, {
      saveKey: toPayload,
    });

  const set = (key: keyof SummaryForm) => (text: string) =>
    setValue((f) => ({ ...f, [key]: text }));

  const payload = toPayload(form);
  const hasContent = Boolean(
    payload.overview ||
      payload.topicsDiscussed.length ||
      payload.strengths.length ||
      payload.improvements.length ||
      payload.actionTasks.length
  );
  /** 送ったあとに直したか（送り直すまで生徒には前の内容が見えている） */
  const judgmentUpdatedAt = judgmentData?.judgment.updatedAt;
  const changedSinceShared =
    sharedWithStudent &&
    ((!!sharedSummary &&
      JSON.stringify(toPayload(toForm(sharedSummary))) !== JSON.stringify(payload)) ||
      (!!judgmentUpdatedAt && (!reportSharedAt || judgmentUpdatedAt > reportSharedAt)));

  const share = async (next: boolean) => {
    setSharing(true);
    try {
      // 打ち終わり前の文字を残したまま送らない
      if (next) await autosave.flush();
      await onShare(next);
    } finally {
      setSharing(false);
    }
  };

  const actionLines = toLines(form.actions);

  return (
    <section
      aria-labelledby={`summary-head-${sessionId}`}
      className="bg-card overflow-hidden rounded-2xl border"
    >
      <div className="flex flex-wrap items-center gap-2 bg-teal-700 px-5 py-3 text-white">
        <h2 id={`summary-head-${sessionId}`} className="mr-auto text-base font-bold">
          指導報告書
        </h2>
        {autosave.status !== "idle" && autosave.status !== "saved" && (
          <span className="rounded-full bg-white px-2 py-0.5">
            <DraftSaveIndicator
              variant="record"
              status={autosave.status}
              lastSavedAt={autosave.lastSavedAt}
              onRetry={() => void autosave.retry()}
              onReload={() => void reloadFromServer()}
            />
          </span>
        )}
        <span className="rounded-full bg-teal-900 px-3 py-0.5 text-sm font-bold">
          {!sharedWithStudent ? "未送信" : changedSinceShared ? "直した分は未送信" : "送信済み"}
        </span>
      </div>
      <div className="space-y-4 p-5">
        {!editing && (
          <>
            {payload.overview ? (
              <p className="text-base leading-relaxed whitespace-pre-wrap">{payload.overview}</p>
            ) : (
              <p className="text-muted-foreground text-sm">まだありません</p>
            )}
            {actionLines.length > 0 && (
              <div className="space-y-1 rounded-xl bg-slate-50 px-4 py-3 dark:bg-slate-900/40">
                <h3 className="text-sm font-bold">次の授業までにやること</h3>
                <ul className="space-y-0.5 text-[15px]">
                  {actionLines.map((a, k) => (
                    <li key={k}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <div hidden={!editing} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="summary-overview" className="text-sm font-medium">
              概要
            </label>
            <Textarea
              id="summary-overview"
              value={form.overview}
              onChange={(e) => set("overview")(e.target.value)}
              onBlur={() => void autosave.flush()}
              rows={3}
              maxLength={1000}
              placeholder="この回の要点を1〜3文で"
            />
          </div>

          <Separator />

          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["topics", "扱った話題", 4],
                ["actions", "次の授業までにやること", 4],
                ["strengths", "良かった点", 3],
                ["improvements", "改善点", 3],
              ] as const
            ).map(([key, label, rows]) => (
              <div key={key} className="space-y-1.5">
                <label htmlFor={`summary-${key}`} className="text-sm font-medium">
                  {label}
                </label>
                <Textarea
                  id={`summary-${key}`}
                  value={form[key]}
                  onChange={(e) => set(key)(e.target.value)}
                  onBlur={() => void autosave.flush()}
                  rows={rows}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
          <Button
            variant="outline"
            className="h-11"
            aria-pressed={editing}
            onClick={() => {
              if (editing) void autosave.flush();
              setEditing(!editing);
            }}
          >
            <Pencil className="size-4" />
            {editing ? "直し終える" : "文を直す"}
          </Button>
          {sharedWithStudent && (
            <Button
              variant="outline"
              className="h-11"
              onClick={() => void share(false)}
              disabled={sharing}
            >
              共有をやめる
            </Button>
          )}
          {(!sharedWithStudent || changedSinceShared) && (
            <Button
              onClick={() => void share(true)}
              disabled={
                sharing ||
                !hasContent ||
                autosave.status === "conflict" ||
                autosave.status === "error"
              }
              className="h-11 gap-1.5 bg-teal-700 font-bold hover:bg-teal-800"
            >
              {sharing ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
              {sharedWithStudent ? "直した内容を送り直す" : "生徒に送る"}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
