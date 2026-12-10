"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { Check, Loader2, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import {
  COACHING_FIELD_LABELS,
  COACHING_PROPOSED_FIELDS,
  type CoachingProposal,
  type CoachingProposedField,
} from "@/lib/types/coaching-summary";
import { cn } from "@/lib/utils";
import { coachingSummaryKey } from "./CoachingSummaryCard";

export const coachingProposalKey = (studentId: string, sessionId: string) =>
  `/api/admin/students/${studentId}/coaching-summary/proposals/${sessionId}`;

/** 授業のあとに書き換え案を作る（録音の処理の最後に呼ぶ）。失敗しても授業の流れは止めない */
export async function requestCoachingProposal(studentId: string, sessionId: string) {
  const res = await authFetch(coachingProposalKey(studentId, sessionId), { method: "POST" });
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(d.error ?? "書き換え案を作れませんでした");
  }
  return ((await res.json()) as { proposal: CoachingProposal }).proposal;
}

type Line = { kind: "same" | "add" | "del"; text: string };

/** 行ごとの差分（並びは今のまとめ → 案。消える行に打ち消し線、足す行に＋） */
function lineDiff(before: string, after: string): Line[] {
  const b = before.split("\n").map((l) => l.trim()).filter(Boolean);
  const a = after.split("\n").map((l) => l.trim()).filter(Boolean);
  const aSet = new Set(a);
  const bSet = new Set(b);
  return [
    ...b.map((t) => ({ kind: aSet.has(t) ? ("same" as const) : ("del" as const), text: t })),
    ...a.filter((t) => !bSet.has(t)).map((t) => ({ kind: "add" as const, text: t })),
  ];
}

interface DraftState {
  fields: Partial<Record<CoachingProposedField, string>>;
  history: string | null;
}

/** 振り返りタブ: 指導のまとめの書き換え案。講師が「反映する」まで、まとめは変わらない */
export function CoachingProposalCard({
  studentId,
  sessionId,
}: {
  studentId: string;
  sessionId: string;
}) {
  const key = coachingProposalKey(studentId, sessionId);
  const { mutate: globalMutate } = useSWRConfig();
  const { data, error, isLoading, mutate } = useAuthSWR<{ proposal: CoachingProposal | null }>(key);
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const create = async () => {
    setCreating(true);
    setFailed(null);
    try {
      const proposal = await requestCoachingProposal(studentId, sessionId);
      await mutate({ proposal }, { revalidate: false });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "書き換え案を作れませんでした");
    } finally {
      setCreating(false);
    }
  };

  const proposal = data?.proposal ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">指導のまとめの書き換え案</CardTitle>
        {proposal && (
          <Button size="sm" variant="outline" disabled={creating} onClick={() => void create()}>
            {creating ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            作り直す
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {error && !data ? (
          <div className="flex items-center gap-2 text-sm text-rose-600">
            読み込めませんでした
            <Button size="sm" variant="outline" onClick={() => void mutate()}>
              もう一度
            </Button>
          </div>
        ) : isLoading || !data ? (
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        ) : creating && !proposal ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            作っています
          </p>
        ) : !proposal ? (
          <Button onClick={() => void create()}>
            <Sparkles className="size-4" />
            案を作る
          </Button>
        ) : proposal.status === "applied" ? (
          <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
            <Check className="size-4" />
            まとめに反映しました
          </p>
        ) : proposal.status === "dismissed" ? (
          <p className="text-muted-foreground rounded-xl bg-slate-100 p-3 text-sm">見送りました</p>
        ) : (
          <PendingProposal
            key={proposal.createdAt}
            studentId={studentId}
            sessionId={sessionId}
            proposal={proposal}
            onDone={async (next) => {
              await mutate({ proposal: next }, { revalidate: false });
              await globalMutate(coachingSummaryKey(studentId));
            }}
            onAppended={() => globalMutate(coachingSummaryKey(studentId))}
            onRecreate={() => void create()}
          />
        )}
        {failed && <p className="text-sm text-rose-600">{failed}</p>}
      </CardContent>
    </Card>
  );
}

function PendingProposal({
  studentId,
  sessionId,
  proposal,
  onDone,
  onAppended,
  onRecreate,
}: {
  studentId: string;
  sessionId: string;
  proposal: CoachingProposal;
  onDone: (next: CoachingProposal) => Promise<void>;
  onAppended: () => void;
  onRecreate: () => void;
}) {
  const changed = (f: CoachingProposedField) =>
    proposal.proposed[f].trim() !== proposal.before[f].trim();
  const initial: DraftState = {
    fields: Object.fromEntries(
      COACHING_PROPOSED_FIELDS.filter(changed).map((f) => [f, proposal.proposed[f]])
    ),
    history: proposal.historyEntry || null,
  };
  const [state, setState] = useState<DraftState>(initial);
  const [editing, setEditing] = useState<Partial<Record<CoachingProposedField | "history", boolean>>>({});
  const [busy, setBusy] = useState<"apply" | "dismiss" | null>(null);
  const [failed, setFailed] = useState<{ message: string; conflict: boolean } | null>(null);
  const [appended, setAppended] = useState<Record<string, string>>({});

  // 直しかけの案は端末に残す（画面を離れても消さない）
  const draft = usePersistentDraft({
    key: `coaching-proposal:${studentId}:${sessionId}:${proposal.createdAt}`,
    value: state,
    onRestore: (v: DraftState) => setState(v),
    hasContent: (v: DraftState) => JSON.stringify(v) !== JSON.stringify(initial),
  });

  const apply = async () => {
    setBusy("apply");
    setFailed(null);
    try {
      const res = await authFetch(coachingProposalKey(studentId, sessionId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: state.fields, historyEntry: state.history }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFailed({ message: d.error ?? "反映できませんでした", conflict: res.status === 409 });
        return;
      }
      await draft.clearDraft();
      await onDone({ ...proposal, status: "applied", appliedAt: new Date().toISOString() });
    } catch {
      setFailed({ message: "反映できませんでした", conflict: false });
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    setBusy("dismiss");
    setFailed(null);
    try {
      const res = await authFetch(coachingProposalKey(studentId, sessionId), { method: "DELETE" });
      if (!res.ok) throw new Error();
      await draft.clearDraft();
      await onDone({ ...proposal, status: "dismissed" });
    } catch {
      setFailed({ message: "見送れませんでした", conflict: false });
    } finally {
      setBusy(null);
    }
  };

  const appendMove = async (index: number, field: "workedWell" | "didNotWork") => {
    const m = proposal.triedMoves[index];
    const res = await authFetch(coachingSummaryKey(studentId), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field, appendLine: m.move }),
    });
    if (res.ok) {
      setAppended((a) => ({ ...a, [index]: field }));
      onAppended();
    } else {
      setFailed({ message: "入れられませんでした", conflict: false });
    }
  };

  const toggleField = (f: CoachingProposedField, on: boolean) =>
    setState((s) => {
      const fields = { ...s.fields };
      if (on) fields[f] = s.fields[f] ?? proposal.proposed[f];
      else delete fields[f];
      return { ...s, fields };
    });

  const nothing = Object.keys(state.fields).length === 0 && !state.history?.trim();

  return (
    <div className="space-y-3">
      {proposal.truncated && (
        <p className="w-fit rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
          文字起こしが長いため途中まで読んで作成
        </p>
      )}

      {COACHING_PROPOSED_FIELDS.map((f) => {
        const on = f in state.fields;
        const text = state.fields[f] ?? proposal.proposed[f];
        return (
          <section key={f} className="rounded-xl bg-slate-50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={on}
                  disabled={!changed(f) && !on}
                  onChange={(e) => toggleField(f, e.target.checked)}
                />
                {COACHING_FIELD_LABELS[f]}
                {!changed(f) && (
                  <span className="text-muted-foreground text-xs font-normal">変更なし</span>
                )}
              </label>
              {on && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing((e) => ({ ...e, [f]: !e[f] }))}
                >
                  <Pencil className="size-3.5" />
                  {editing[f] ? "閉じる" : "直す"}
                </Button>
              )}
            </div>
            {on && editing[f] ? (
              <textarea
                className="focus-visible:ring-ring min-h-28 w-full rounded-md bg-white px-3 py-2 text-sm leading-relaxed focus-visible:ring-2 focus-visible:outline-none"
                value={text}
                onChange={(e) =>
                  setState((s) => ({ ...s, fields: { ...s.fields, [f]: e.target.value } }))
                }
              />
            ) : (
              <ul className="space-y-1 text-sm">
                {lineDiff(proposal.before[f], on ? text : proposal.before[f]).map((l, i) => (
                  <li
                    key={i}
                    className={cn(
                      "rounded px-2 py-0.5",
                      l.kind === "add" && "bg-emerald-100 text-emerald-900",
                      l.kind === "del" && "bg-rose-50 text-rose-700 line-through"
                    )}
                  >
                    {l.kind === "add" ? "＋ " : ""}
                    {l.text}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <section className="rounded-xl bg-slate-50 p-3">
        <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            className="size-4"
            checked={state.history !== null}
            disabled={!proposal.historyEntry}
            onChange={(e) =>
              setState((s) => ({ ...s, history: e.target.checked ? proposal.historyEntry : null }))
            }
          />
          これまでの授業に足す
        </label>
        {state.history !== null && (
          <textarea
            className="focus-visible:ring-ring min-h-20 w-full rounded-md bg-white px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
            value={state.history}
            onChange={(e) => setState((s) => ({ ...s, history: e.target.value }))}
          />
        )}
      </section>

      {proposal.changeReasons.length > 0 && (
        <section className="rounded-xl bg-slate-50 p-3">
          <p className="mb-1 text-sm font-semibold">変えた理由</p>
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-5 text-sm">
            {proposal.changeReasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </section>
      )}

      {proposal.triedMoves.length > 0 && (
        <section className="rounded-xl bg-amber-50 p-3">
          <p className="mb-2 text-sm font-semibold">今日試した教え方</p>
          <ul className="space-y-2">
            {proposal.triedMoves.map((m, i) => (
              <li key={i} className="rounded-lg bg-white p-2.5 text-sm">
                <p className="font-medium">{m.move}</p>
                {m.reaction && (
                  <p className="text-muted-foreground mt-0.5">生徒「{m.reaction}」</p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {appended[i] ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-emerald-700">
                      <Check className="size-3.5" />
                      {appended[i] === "workedWell"
                        ? "うまくいった教え方に入れた"
                        : "うまくいかなかった教え方に入れた"}
                    </span>
                  ) : (
                    <>
                      <Button size="sm" variant="outline" onClick={() => void appendMove(i, "workedWell")}>
                        うまくいった
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void appendMove(i, "didNotWork")}>
                        うまくいかなかった
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {failed && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-rose-600">
          {failed.message}
          {failed.conflict && (
            <Button size="sm" variant="outline" onClick={onRecreate}>
              <RefreshCw className="size-4" />
              作り直す
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button disabled={busy !== null || nothing} onClick={() => void apply()}>
          {busy === "apply" ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          反映する
        </Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => void dismiss()}>
          見送る
        </Button>
      </div>
    </div>
  );
}
