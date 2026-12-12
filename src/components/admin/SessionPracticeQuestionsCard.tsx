"use client";

import { useSWRConfig } from "swr";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Pencil, Plus, Printer, Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { PracticeQuestionsPanel } from "@/components/admin/PracticeQuestionsPanel";
import { Textarea } from "@/components/ui/textarea";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import { activeBoardItem, type SessionBoardState } from "@/lib/sessions/board";
import { cn } from "@/lib/utils";
import { useVersionedField } from "@/hooks/useVersionedField";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";
import type { PracticeQuestion } from "@/lib/types/growth-report";

interface Props {
  sessionId: string;
  studentId: string;
  questions: PracticeQuestion[];
  /** sessions.fieldVersions.practiceQuestions */
  version?: string;
}

/** 類題の上限（保存の API と同じ） */
const PRACTICE_MAX = 8;

/**
 * 今日使う類題。先生が自由に書いて足し、ここから生徒の画面に出す。
 * 直すと打ち終わりで自動保存し、出している類題なら生徒の画面の問題文もそろう。
 */
export function SessionPracticeQuestionsCard({
  sessionId,
  studentId,
  questions,
  version,
}: Props) {
  const [editing, setEditing] = useState(false);
  const { mutate } = useSWRConfig();
  const save = useCallback(
    async (qs: PracticeQuestion[], v: VersionRef) => {
      await versionedSave(
        `/api/admin/sessions/${sessionId}/practice-questions`,
        { practiceQuestions: qs },
        v
      );
      // 同じ画面の「生徒の画面」の類題の一覧を読み直す
      void mutate(`/api/admin/sessions/${sessionId}/board`);
    },
    [sessionId, mutate]
  );
  const reload = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    return {
      value: s.practiceQuestions ?? [],
      version: s.fieldVersions?.practiceQuestions,
    };
  }, [sessionId]);
  const {
    value,
    setValue,
    autosave,
    reload: reloadFromServer,
  } = useVersionedField(questions, version, save, reload, { delay: 700 });

  // 生徒の画面にいま出している類題（「生徒の画面」の欄と同じ読み込みを使う）
  const boardUrl = `/api/admin/sessions/${sessionId}/board`;
  const { data: boardData } = useAuthSWR<{ board: SessionBoardState | null }>(
    boardUrl
  );
  const shownItem = activeBoardItem(boardData?.board ?? null);
  const shownQuestionId =
    shownItem?.source.type === "practice" ? shownItem.source.questionId : null;
  const [showBusy, setShowBusy] = useState<string | null>(null);
  const [showError, setShowError] = useState<string | null>(null);

  const show = useCallback(
    async (questionId: string) => {
      setShowBusy(questionId);
      setShowError(null);
      try {
        // 書いたばかりの類題もサーバーにあるようにしてから出す
        await autosave.flush();
        const res = await authFetch(boardUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "show", questionId }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || "生徒の画面に出せませんでした");
        await mutate(boardUrl);
      } catch (e) {
        setShowError(
          e instanceof Error ? e.message : "生徒の画面に出せませんでした"
        );
      } finally {
        setShowBusy(null);
      }
    },
    [autosave, boardUrl, mutate]
  );

  const add = (title: string, type: "essay" | "interview") =>
    setValue([
      ...value,
      {
        id: `pq_t_${Date.now()}`,
        type,
        usage: "lesson",
        priority: "primary",
        title,
        order: value.length,
        homeworkAssignable: true,
      },
    ]);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4 text-emerald-600" />
          今日使う類題
        </CardTitle>
        <div className="flex flex-wrap items-center gap-1">
          <DraftSaveIndicator
            variant="record"
            status={autosave.status}
            lastSavedAt={autosave.lastSavedAt}
            onRetry={() => void autosave.retry()}
            onReload={() => void reloadFromServer()}
          />
          {value.length > 0 && !editing && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditing(true)}
                className="cursor-pointer"
              >
                <Pencil className="mr-1 size-3" />
                編集
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="cursor-pointer"
              >
                <Link
                  href={`/admin/sessions/${sessionId}/practice-sheet?mode=both`}
                  target="_blank"
                >
                  <Printer className="mr-1 size-3" />
                  問題用紙
                </Link>
              </Button>
            </>
          )}
          {editing && (
            <Button
              size="sm"
              onClick={() => {
                void autosave.flush();
                setEditing(false);
              }}
              className="cursor-pointer"
            >
              <Check className="mr-1 size-3" />
              閉じる
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <AddPracticeQuestion
          sessionId={sessionId}
          full={value.length >= PRACTICE_MAX}
          onAdd={add}
        />
        {showError && <p className="text-sm text-rose-600">{showError}</p>}
        <PracticeQuestionsPanel
          questions={value}
          studentId={studentId}
          contextType="session"
          contextId={sessionId}
          canAssign
          editing={editing}
          value={value}
          onChange={setValue}
          showControl={{ shownQuestionId, busyId: showBusy, onShow: show }}
        />
      </CardContent>
    </Card>
  );
}

/** 先生が自由に問題を書いて足す欄。書きかけは端末に残す */
function AddPracticeQuestion({
  sessionId,
  full,
  onAdd,
}: {
  sessionId: string;
  full: boolean;
  onAdd: (title: string, type: "essay" | "interview") => void;
}) {
  const key = `practice-add-draft:${sessionId}`;
  const [text, setText] = useState(() =>
    typeof window === "undefined" ? "" : (localStorage.getItem(key) ?? "")
  );
  const [type, setType] = useState<"essay" | "interview">("essay");
  useEffect(() => {
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  }, [key, text]);

  const submit = () => {
    const title = text.trim();
    if (!title || full) return;
    onAdd(title, type);
    setText("");
  };

  return (
    <div className="space-y-2">
      <Textarea
        id={`practice-add-${sessionId}`}
        aria-label="問題を書く"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        rows={2}
        maxLength={300}
        placeholder="問題を書く"
        className="text-sm"
      />
      <div className="flex items-center gap-2">
        {(
          [
            ["essay", "小論文"],
            ["interview", "面接"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={type === v}
            onClick={() => setType(v)}
            className={cn(
              "h-9 rounded-lg border px-3 text-sm",
              type === v
                ? "border-foreground bg-foreground text-background font-semibold"
                : "bg-background"
            )}
          >
            {label}
          </button>
        ))}
        <Button
          size="sm"
          className="ml-auto h-9"
          disabled={!text.trim() || full}
          onClick={submit}
        >
          <Plus className="size-4" />
          {full ? `${PRACTICE_MAX}問まで` : "足す"}
        </Button>
      </div>
    </div>
  );
}
