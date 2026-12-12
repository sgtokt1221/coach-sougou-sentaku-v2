"use client";

import { useCallback, useState } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import {
  JUDGMENT_LABEL,
  JUDGMENT_MARK,
  JUDGMENT_VERDICTS,
  effectiveJudgment,
  judgmentEditKey,
  type JudgmentVerdict,
  type SessionJudgment,
} from "@/lib/types/session-judgment";
import { cn } from "@/lib/utils";

export const sessionJudgmentKey = (sessionId: string) =>
  `/api/admin/sessions/${sessionId}/judgment`;

/** 録音の処理の最後に呼ぶ。失敗しても授業の流れは止めない */
export async function requestSessionJudgment(sessionId: string) {
  const res = await authFetch(sessionJudgmentKey(sessionId), { method: "POST" });
  const d = (await res.json().catch(() => ({}))) as { judgment?: SessionJudgment; error?: string };
  if (!res.ok || !d.judgment) throw new Error(d.error ?? "判定できませんでした");
  return d.judgment;
}

const TONE: Record<JudgmentVerdict, string> = {
  ok: "bg-emerald-50",
  partial: "bg-amber-50",
  ng: "bg-rose-50",
  not_asked: "bg-slate-100",
  unknown: "bg-slate-100",
};
const MARK_TONE: Record<JudgmentVerdict, string> = {
  ok: "bg-emerald-600 text-white",
  partial: "bg-amber-500 text-white",
  ng: "bg-rose-600 text-white",
  not_asked: "bg-slate-400 text-white",
  unknown: "bg-slate-400 text-white",
};

const mmss = (sec: number) =>
  `${Math.floor(sec / 60)}:${Math.floor(sec % 60)
    .toString()
    .padStart(2, "0")}`;

function Mark({ v, size = "md" }: { v: JudgmentVerdict; size?: "md" | "lg" }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-bold",
        size === "lg" ? "size-10 text-xl" : "size-7 text-base",
        MARK_TONE[v]
      )}
      aria-label={JUDGMENT_LABEL[v]}
    >
      {JUDGMENT_MARK[v]}
    </span>
  );
}

/** 振り返りタブ: 今日の授業の判定（ゴールと問いかけごと）。講師が印と生徒へのひとことを直せる */
export function SessionJudgmentCard({
  sessionId,
  canJudge,
  hasPlan,
}: {
  sessionId: string;
  /** 台本と文字起こしがそろっているか */
  canJudge: boolean;
  /** 台本がある（録音が無くても、板を使っていれば判定できる） */
  hasPlan: boolean;
}) {
  const key = sessionJudgmentKey(sessionId);
  const { data, error, isLoading, mutate } = useAuthSWR<{
    judgment: SessionJudgment;
    hasBoard?: boolean;
  }>(key);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const create = async () => {
    setCreating(true);
    setFailed(null);
    try {
      const judgment = await requestSessionJudgment(sessionId);
      await mutate((prev) => ({ ...prev, judgment }), { revalidate: false });
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "判定できませんでした");
    } finally {
      setCreating(false);
    }
  };

  const reload = useCallback(async () => (await mutate())?.judgment, [mutate]);

  const judgment = data?.judgment;
  const view = judgment ? effectiveJudgment(judgment) : null;
  const counts = view
    ? JUDGMENT_VERDICTS.map((v) => [v, view.questions.filter((q) => q.verdict === v).length] as const)
    : [];

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">今日の授業の判定</CardTitle>
        {view && (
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
        ) : !view ? (
          creating ? (
            <p className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              判定しています
            </p>
          ) : (
            <Button
              onClick={() => void create()}
              disabled={!(canJudge || (hasPlan && data.hasBoard))}
            >
              <Sparkles className="size-4" />
              判定する
            </Button>
          )
        ) : (
          <>
            {view.goal && (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded-lg px-3 py-0.5 text-[15px] font-bold",
                    MARK_TONE[view.goal.verdict]
                  )}
                >
                  {JUDGMENT_MARK[view.goal.verdict]} {JUDGMENT_LABEL[view.goal.verdict]}
                </span>
                <p className="min-w-0 flex-1 font-bold">{view.goal.text}</p>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {counts
                .filter(([, n]) => n > 0)
                .map(([v, n]) => (
                  <span
                    key={v}
                    className={cn("rounded-lg px-2.5 py-0.5 text-sm font-bold", MARK_TONE[v])}
                  >
                    {v === "not_asked" ? "聞いていない" : v === "unknown" ? "分からない" : JUDGMENT_MARK[v]}{" "}
                    {n}
                  </span>
                ))}
              <Button
                variant="link"
                className="h-9 px-1 font-bold"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
              >
                {open ? "閉じる" : "問いかけへの答えを見る"}
              </Button>
            </div>
            {/* 閉じても取り外さない（印とひとことの自動保存を保つ） */}
            <div hidden={!open} className="space-y-3 border-t pt-3">
              {(view.truncated || !view.speakerSeparated) && (
                <div className="flex flex-wrap gap-2">
                  {view.truncated && (
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                      文字起こしが長いため途中まで判定
                    </span>
                  )}
                  {!view.speakerSeparated && (
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                      講師と生徒の声が分かれていない録音
                    </span>
                  )}
                </div>
              )}

              {view.goal && (
                <section className={cn("rounded-xl p-3", TONE[view.goal.verdict])}>
                  <div className="flex items-start gap-3">
                    <Mark v={view.goal.verdict} size="lg" />
                    <div className="min-w-0 flex-1">
                      <p className="text-muted-foreground text-xs font-semibold">ゴール</p>
                      <p className="text-sm font-semibold">{view.goal.text}</p>
                      <p className="mt-0.5 text-sm font-bold">{JUDGMENT_LABEL[view.goal.verdict]}</p>
                    </div>
                  </div>
                  {view.goal.elements.length > 1 && (
                    <ul className="mt-2 space-y-1">
                      {view.goal.elements.map((e, i) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <Mark v={e.verdict} />
                          <span>
                            <span className="font-medium">{e.label}</span>
                            {e.note && <span className="text-muted-foreground">（{e.note}）</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-muted-foreground mt-2 text-xs">{view.goal.reason}</p>
                  <ItemEditor
                    sessionId={sessionId}
                    target="goal"
                    verdict={view.goal.verdict}
                    aiVerdict={judgment!.ai!.goal!.verdict}
                    advice={view.goal.advice}
                    version={judgment!.edits.goal?.editedAt}
                    reload={reload}
                  />
                </section>
              )}

              <p className="pt-1 text-sm font-semibold">問いかけへの答え</p>

              <ol className="space-y-2">
                {view.questions.map((q) => (
                  <li key={q.index} className={cn("rounded-xl p-3", TONE[q.verdict])}>
                    <div className="flex items-start gap-3">
                      <Mark v={q.verdict} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-semibold">{q.text}</p>
                        {q.studentQuote && (
                          <p className="text-sm">
                            「{q.studentQuote}」
                            {q.quoteSource === "written" && (
                              <span className="bg-muted text-muted-foreground ml-1 rounded px-1.5 py-0.5 text-xs">
                                板に書いた文
                              </span>
                            )}
                            {!q.quoteVerified && (
                              <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-xs text-rose-700">
                                文字起こしに見当たらない
                              </span>
                            )}
                          </p>
                        )}
                        <p className="text-muted-foreground text-xs">
                          {q.atSec !== null && <span className="mr-2 tabular-nums">{mmss(q.atSec)}</span>}
                          {q.reason}
                        </p>
                      </div>
                    </div>
                    <ItemEditor
                      sessionId={sessionId}
                      target={q.index}
                      verdict={q.verdict}
                      aiVerdict={judgment!.ai!.questions.find((x) => x.index === q.index)!.verdict}
                      advice={q.advice}
                      version={
                        q.edited ? judgment!.edits[judgmentEditKey(q.index)]?.editedAt : undefined
                      }
                      reload={reload}
                    />
                  </li>
                ))}
              </ol>
            </div>
          </>
        )}
        {failed && <p className="text-sm text-rose-600">{failed}</p>}
      </CardContent>
    </Card>
  );
}

function ItemEditor({
  sessionId,
  target,
  verdict,
  aiVerdict,
  advice,
  version,
  reload,
}: {
  sessionId: string;
  target: "goal" | number;
  verdict: JudgmentVerdict;
  aiVerdict: JudgmentVerdict;
  advice: string;
  version?: string;
  reload: () => Promise<SessionJudgment | undefined>;
}) {
  const url = sessionJudgmentKey(sessionId);
  const save = useCallback(
    async (text: string, v: VersionRef) => {
      await versionedSave(url, { target, advice: text }, v);
    },
    [url, target]
  );
  const reloadAdvice = useCallback(async () => {
    const j = await reload();
    const view = j ? effectiveJudgment(j) : null;
    const item = target === "goal" ? view?.goal : view?.questions.find((q) => q.index === target);
    return {
      value: item?.advice ?? "",
      version: j?.edits[judgmentEditKey(target)]?.editedAt,
    };
  }, [reload, target]);
  const field = useVersionedField(advice, version, save, reloadAdvice);
  const [verdictErr, setVerdictErr] = useState<string | null>(null);

  const changeVerdict = async (v: JudgmentVerdict) => {
    setVerdictErr(null);
    try {
      await versionedSave(
        url,
        { target, verdict: v === aiVerdict ? null : v },
        field.getVersion()
      );
      await reload();
    } catch (err) {
      setVerdictErr(err instanceof Error ? err.message : "保存できませんでした");
    }
  };

  const quiet = verdict === "not_asked" || verdict === "unknown";
  const id = `judgment-advice-${target}`;

  return (
    <div className="mt-2 space-y-1.5 rounded-lg bg-white/70 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-muted-foreground text-xs" htmlFor={`${id}-v`}>
          印
        </label>
        <select
          id={`${id}-v`}
          className="border-input h-8 rounded-md border bg-white px-2 text-sm"
          value={verdict}
          onChange={(e) => void changeVerdict(e.target.value as JudgmentVerdict)}
        >
          {JUDGMENT_VERDICTS.map((v) => (
            <option key={v} value={v}>
              {JUDGMENT_MARK[v]} {JUDGMENT_LABEL[v]}
              {v === aiVerdict ? "（AI）" : ""}
            </option>
          ))}
        </select>
        {verdict !== aiVerdict && (
          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs">講師が変更</span>
        )}
        {field.autosave.status !== "idle" && (
          <DraftSaveIndicator
            variant="record"
            status={field.autosave.status}
            lastSavedAt={field.autosave.lastSavedAt}
            onRetry={() => void field.autosave.retry()}
            onReload={() => void field.reload()}
            className="ml-auto"
          />
        )}
      </div>
      {!quiet && (
        <div>
          <label htmlFor={id} className="text-muted-foreground text-xs">
            生徒へのひとこと
          </label>
          <textarea
            id={id}
            className="focus-visible:ring-ring min-h-12 w-full [field-sizing:content] rounded-md bg-white px-2.5 py-1.5 text-sm focus-visible:ring-2 focus-visible:outline-none"
            value={field.value}
            onChange={(e) => field.setValue(e.target.value)}
            onBlur={() => void field.autosave.flush()}
          />
        </div>
      )}
      {verdictErr && <p className="text-xs text-rose-600">{verdictErr}</p>}
    </div>
  );
}
