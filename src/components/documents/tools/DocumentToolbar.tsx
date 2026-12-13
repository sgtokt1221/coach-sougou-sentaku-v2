"use client";

import { History, Languages, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DOCUMENT_TOOL_LABELS, DOCUMENT_TOOL_ORDER, type DocumentToolKey } from "./types";

const ICONS: Record<DocumentToolKey, React.ComponentType<{ className?: string }>> = {
  review: Sparkles,
  rewrite: Wand2,
  naturalize: Languages,
  likeness: ShieldCheck,
  versions: History,
};

/** 本文の上に置く、AIの道具を開くボタン群。名前は広い画面だけ出す（幅を食わせない） */
export function DocumentToolbar({
  onOpen,
  dots,
  versionCount,
}: {
  onOpen: (target: DocumentToolKey) => void;
  dots: Partial<Record<DocumentToolKey, boolean>>;
  versionCount: number;
}) {
  return (
    <div className="flex items-center gap-1">
      {DOCUMENT_TOOL_ORDER.map((k) => {
        const Icon = ICONS[k];
        const label =
          k === "versions" && versionCount > 0
            ? `${DOCUMENT_TOOL_LABELS[k]}（${versionCount}）`
            : DOCUMENT_TOOL_LABELS[k];
        return (
          <Button
            key={k}
            type="button"
            variant="ghost"
            size="sm"
            title={label}
            aria-label={label}
            onClick={() => onOpen(k)}
            className="text-muted-foreground hover:text-foreground relative min-h-9 gap-1.5 px-2"
          >
            <Icon className="size-4" />
            <span className="hidden text-xs xl:inline">{label}</span>
            {dots[k] && <span className="bg-primary absolute top-1 right-1 size-1.5 rounded-full" />}
          </Button>
        );
      })}
    </div>
  );
}
