"use client";

import { useSWRConfig } from "swr";
import { useCallback, useState } from "react";
import Link from "next/link";
import { Check, Pencil, Printer, Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { PracticeQuestionsPanel } from "@/components/admin/PracticeQuestionsPanel";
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

/**
 * 今日使う類題。「編集」で開いて直すと、打ち終わりで自動保存する（保存ボタンは無い）。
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
  } = useVersionedField(questions, version, save, reload);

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
      <CardContent>
        <PracticeQuestionsPanel
          questions={value}
          studentId={studentId}
          contextType="session"
          contextId={sessionId}
          canAssign
          editing={editing}
          value={value}
          onChange={setValue}
        />
      </CardContent>
    </Card>
  );
}
