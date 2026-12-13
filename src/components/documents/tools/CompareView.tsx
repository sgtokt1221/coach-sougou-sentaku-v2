"use client";

import { useMemo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { compareDiff, type ComparePart } from "@/lib/text/compare-diff";
import { ToolPane, ToolSplit, type SplitPane } from "./ToolSplit";
import type { RewriteProposal } from "./types";

function Parts({ parts, side }: { parts: ComparePart[]; side: "left" | "right" }) {
  return (
    <div className="text-[15px] leading-8 whitespace-pre-wrap">
      {parts.map((p, i) =>
        p.type === "same" ? (
          <span key={i}>{p.text}</span>
        ) : side === "left" ? (
          <del key={i} className="text-muted-foreground bg-rose-50 decoration-rose-400 dark:bg-rose-950/30">
            {p.text}
          </del>
        ) : (
          <ins key={i} className="rounded-sm bg-teal-100 no-underline dark:bg-teal-900/50">
            {p.text}
          </ins>
        )
      )}
    </div>
  );
}

/**
 * 今の本文と書き換え案を左右に並べる。消える所は打ち消し線、足す所は色の面。
 * ほぼ全部が変わった案は印を付けずに並べる（全部に線が引かれて読めなくなるため）。
 */
export function CompareView({
  current,
  proposal,
  busy,
  onApply,
  onDiscard,
  onRetry,
}: {
  current: string;
  proposal: RewriteProposal;
  busy: boolean;
  onApply: () => void;
  onDiscard: () => void;
  /** 案を捨てて指示の画面に戻る（指示の欄は残る） */
  onRetry: () => void;
}) {
  const d = useMemo(() => compareDiff(current, proposal.text), [current, proposal.text]);
  const notes = proposal.notes;
  const panes: SplitPane[] = [
    {
      key: "current",
      label: "今の本文",
      node: (
        <ToolPane title="今の本文" meta={`${current.length}字`}>
          {d.mostlyNew ? (
            <div className="text-[15px] leading-8 whitespace-pre-wrap">{current}</div>
          ) : (
            <Parts parts={d.left} side="left" />
          )}
        </ToolPane>
      ),
    },
    {
      key: "proposal",
      label: "書き換え案",
      node: (
        <ToolPane
          title={<span className="text-foreground">書き換え案</span>}
          meta={`${proposal.text.length}字`}
          className="bg-teal-50/60 dark:bg-teal-950/20"
        >
          {d.mostlyNew ? (
            <div className="text-[15px] leading-8 whitespace-pre-wrap">{proposal.text}</div>
          ) : (
            <Parts parts={d.right} side="right" />
          )}
        </ToolPane>
      ),
    },
  ];
  if (notes) {
    panes.push({
      key: "notes",
      label: "変えたところ",
      node: (
        <ToolPane title="変えたところ">
          <NotesBody notes={notes} />
        </ToolPane>
      ),
    });
  }
  return (
    <ToolSplit
      panes={panes}
      columns={notes ? "minmax(0,1fr) minmax(0,1fr) 300px" : "minmax(0,1fr) minmax(0,1fr)"}
      footer={
        <div className="bg-card flex flex-wrap items-center gap-2 border-t px-3 py-2 lg:px-5 lg:py-3">
          <p className="text-muted-foreground min-w-0 flex-1 basis-full truncate text-sm lg:basis-auto">
            {proposal.label}
          </p>
          <Button variant="outline" className="min-h-11" onClick={onRetry} disabled={busy}>
            指示を変えてもう一度
          </Button>
          <Button variant="outline" className="min-h-11" onClick={onDiscard} disabled={busy}>
            やめる
          </Button>
          <Button className="min-h-11 flex-1 lg:flex-none" onClick={onApply} disabled={busy}>
            この内容で置き換える
          </Button>
        </div>
      }
    />
  );
}

function NotesBody({ notes }: { notes: NonNullable<RewriteProposal["notes"]> }) {
  const list = (title: string, items: string[]): ReactNode =>
    items.length > 0 && (
      <div className="space-y-1.5">
        <p className="text-sm font-bold">{title}</p>
        <ul className="space-y-1.5">
          {items.map((c, i) => (
            <li key={i} className="bg-muted rounded-lg px-3 py-2 text-sm leading-relaxed">
              {c}
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="space-y-4">
      <p className="text-sm tabular-nums">
        引っかかった表現 {notes.beforeCount}件 → <b>{notes.afterCount}件</b>
      </p>
      {notes.notice && (
        <p className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {notes.notice}
        </p>
      )}
      {list("変えたところ", notes.changes)}
      {list("書き足すと伝わるところ", notes.questions)}
    </div>
  );
}
