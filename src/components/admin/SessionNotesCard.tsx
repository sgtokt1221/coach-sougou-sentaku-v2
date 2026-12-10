"use client";

import { useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";

interface Props {
  sessionId: string;
  notes?: string;
  /** sessions.fieldVersions.notes */
  version?: string;
}

/** セッションのメモ。打ち終わりで自動保存する */
export function SessionNotesCard({ sessionId, notes, version }: Props) {
  const save = useCallback(
    async (text: string, v: VersionRef) => {
      await versionedSave(
        `/api/admin/sessions/${sessionId}/fields`,
        { field: "notes", value: text },
        v
      );
    },
    [sessionId]
  );
  const reload = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    return { value: s.notes ?? "", version: s.fieldVersions?.notes };
  }, [sessionId]);
  const { value, setValue, autosave, reload: reloadFromServer } =
    useVersionedField(notes ?? "", version, save, reload);

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">
          <label htmlFor="session-notes">メモ</label>
        </CardTitle>
        <DraftSaveIndicator
          variant="record"
          status={autosave.status}
          lastSavedAt={autosave.lastSavedAt}
          onRetry={() => void autosave.retry()}
          onReload={() => void reloadFromServer()}
        />
      </CardHeader>
      <CardContent>
        <textarea
          id="session-notes"
          className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring flex min-h-24 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:outline-none"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void autosave.flush()}
        />
      </CardContent>
    </Card>
  );
}
