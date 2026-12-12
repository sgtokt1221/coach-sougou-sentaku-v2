"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  CREATABLE_DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  type CreatableDocumentType,
} from "@/lib/types/document";
import {
  CUSTOM_DOCUMENT_TYPE,
  CUSTOM_NAME_MAX,
  QUESTION_MAX,
} from "@/lib/documents/kind";

export interface BoardTarget {
  universityId: string;
  facultyId: string;
  universityName: string;
  facultyName: string;
}

interface Form {
  /** universityId:facultyId */
  target: string;
  type: CreatableDocumentType;
  customName: string;
  question: string;
  targetWordCount: string;
}

const EMPTY: Form = {
  target: "",
  type: "志望理由書",
  customName: "",
  question: "",
  targetWordCount: "",
};

/**
 * 授業中に生徒の書類を新しく作り、そのまま一緒に直す。
 * 選ぶもの（志望校・種類・独自書類の名前と設問・目標字数）は生徒が書類を作るときと同じ。
 * 書きかけは端末に残す（閉じても消えない）。
 */
export function NewBoardDocumentDialog({
  open,
  sessionId,
  targets,
  busy,
  onClose,
  onCreate,
}: {
  open: boolean;
  sessionId: string;
  targets: BoardTarget[];
  busy: boolean;
  onClose: () => void;
  onCreate: (input: {
    type: CreatableDocumentType;
    universityId: string;
    facultyId: string;
    customName?: string;
    question?: string;
    targetWordCount?: number;
  }) => Promise<boolean>;
}) {
  const key = `board-new-document:${sessionId}`;
  const [form, setForm] = useState<Form>(() => {
    if (typeof window === "undefined") return EMPTY;
    try {
      return { ...EMPTY, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
    } catch {
      return EMPTY;
    }
  });
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(form));
  }, [key, form]);

  const target =
    targets.find((t) => `${t.universityId}:${t.facultyId}` === form.target) ??
    (targets.length === 1 ? targets[0] : null);
  const isCustom = form.type === CUSTOM_DOCUMENT_TYPE;
  const words = Number(form.targetWordCount);
  const ready = !!target && (!isCustom || form.customName.trim().length > 0);
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  async function create() {
    if (!target || !ready) return;
    const ok = await onCreate({
      type: form.type,
      universityId: target.universityId,
      facultyId: target.facultyId,
      ...(isCustom
        ? { customName: form.customName.trim(), question: form.question.trim() }
        : {}),
      ...(Number.isInteger(words) && words > 0
        ? { targetWordCount: words }
        : {}),
    });
    if (ok) {
      localStorage.removeItem(key);
      setForm(EMPTY);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>書類を新しく作る</DialogTitle>
        </DialogHeader>
        {targets.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            志望校が登録されていません
          </p>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-semibold">志望校</legend>
              {targets.map((t) => {
                const id = `${t.universityId}:${t.facultyId}`;
                const on = target === t;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ target: id })}
                    className={cn(
                      "flex min-h-11 w-full items-center rounded-lg border px-3 text-left text-sm",
                      on
                        ? "border-teal-700 bg-teal-700 font-semibold text-white"
                        : "border-border bg-background hover:bg-muted"
                    )}
                  >
                    {t.universityName} {t.facultyName}
                  </button>
                );
              })}
            </fieldset>
            <fieldset>
              <legend className="mb-1.5 text-sm font-semibold">種類</legend>
              <div className="grid grid-cols-3 gap-2">
                {CREATABLE_DOCUMENT_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={form.type === t}
                    onClick={() => set({ type: t })}
                    className={cn(
                      "min-h-11 rounded-lg border px-2 text-sm",
                      form.type === t
                        ? "border-teal-700 bg-teal-700 font-semibold text-white"
                        : "border-border bg-background hover:bg-muted"
                    )}
                  >
                    {DOCUMENT_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
            </fieldset>
            {isCustom && (
              <>
                <label className="block space-y-1">
                  <span className="text-sm font-semibold">書類の名前</span>
                  <input
                    value={form.customName}
                    maxLength={CUSTOM_NAME_MAX}
                    onChange={(e) => set({ customName: e.target.value })}
                    className="bg-background h-11 w-full rounded-lg border px-3 text-base sm:text-sm"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-sm font-semibold">設問</span>
                  <textarea
                    value={form.question}
                    maxLength={QUESTION_MAX}
                    rows={3}
                    onChange={(e) => set({ question: e.target.value })}
                    className="bg-background w-full rounded-lg border px-3 py-2 text-base sm:text-sm"
                  />
                </label>
              </>
            )}
            <label className="block space-y-1">
              <span className="text-sm font-semibold">目標字数</span>
              <input
                inputMode="numeric"
                value={form.targetWordCount}
                onChange={(e) =>
                  set({
                    targetWordCount: e.target.value.replace(/[^0-9]/g, ""),
                  })
                }
                className="bg-background h-11 w-32 rounded-lg border px-3 text-base sm:text-sm"
              />
            </label>
            <Button
              className="w-full"
              disabled={!ready || busy}
              onClick={() => void create()}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              作って一緒に直す
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
