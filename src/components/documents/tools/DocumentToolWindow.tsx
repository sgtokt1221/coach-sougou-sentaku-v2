"use client";

import type { ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DOCUMENT_TOOL_LABELS, DOCUMENT_TOOL_ORDER, type DocumentToolKey } from "./types";

/**
 * 書類のAIの道具の窓。どの道具も同じ大きさの窓で開き、上のタブで閉じずに行き来する。
 * 窓そのものは送らない（送るのは中の欄だけ）。スマホは全画面。
 * コーチのつまみ（z-60）より上に出す。
 */
export function DocumentToolWindow({
  tool,
  onTool,
  onClose,
  title,
  dots,
  panels,
}: {
  tool: DocumentToolKey | null;
  onTool: (t: DocumentToolKey) => void;
  onClose: () => void;
  title: string;
  /** タブに点を出す（添削がある・案が出ている） */
  dots: Partial<Record<DocumentToolKey, boolean>>;
  panels: Record<DocumentToolKey, ReactNode>;
}) {
  const tabs = (
    <div className="flex min-w-0 gap-1 overflow-x-auto [scrollbar-width:none]" role="tablist">
      {DOCUMENT_TOOL_ORDER.map((k) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={tool === k}
          onClick={() => onTool(k)}
          className={`relative min-h-11 shrink-0 rounded-lg px-3 text-sm whitespace-nowrap transition-colors lg:px-4 ${
            tool === k
              ? "bg-primary text-primary-foreground font-bold"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          }`}
        >
          {DOCUMENT_TOOL_LABELS[k]}
          {dots[k] && tool !== k && (
            <span className="bg-primary absolute top-2 right-1 size-1.5 rounded-full" />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <Dialog
      open={tool !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="bg-muted z-[70] flex h-[var(--vvh,100dvh)] max-h-none w-full max-w-full flex-col gap-0 overflow-hidden rounded-none p-0 pt-[var(--app-safe-top)] sm:h-[calc(var(--vvh,100dvh)-2rem)] sm:max-h-none sm:w-[calc(100vw-2rem)] sm:max-w-[96rem] sm:rounded-xl sm:pt-0"
      >
        <div className="bg-card flex shrink-0 flex-col gap-1 border-b px-2 py-1.5 lg:flex-row lg:items-center lg:gap-4 lg:px-4">
          <div className="flex min-w-0 items-center gap-2 pl-2 lg:pl-1">
            <DialogTitle className="min-w-0 flex-1 truncate text-base font-bold">{title}</DialogTitle>
            <Button variant="ghost" size="icon" className="size-11 lg:hidden" onClick={onClose} aria-label="閉じる">
              <XIcon className="size-5" />
            </Button>
          </div>
          {tabs}
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto hidden size-11 shrink-0 lg:inline-flex"
            onClick={onClose}
            aria-label="閉じる"
          >
            <XIcon className="size-5" />
          </Button>
        </div>
        {tool && panels[tool]}
      </DialogContent>
    </Dialog>
  );
}
