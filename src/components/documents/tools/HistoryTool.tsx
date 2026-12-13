"use client";

import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentReviewView } from "@/components/documents/DocumentReviewView";
import { DocumentTotalScoreInline } from "@/components/documents/DocumentTotalScore";
import { compareDiff } from "@/lib/text/compare-diff";
import { formatVersionDate } from "@/lib/ui/format-version-date";
import type { Document, DocumentReviewRecord } from "@/lib/types/document";
import { ToolPane, ToolSplit } from "./ToolSplit";

type Version = Document["versions"][number];

export function HistoryTool({
  content,
  documentType,
  versions,
  reviews,
  saving,
  onRestore,
}: {
  content: string;
  documentType?: string;
  versions: Document["versions"];
  /** 添削の履歴（新しい順）。本文が同じ版に添える */
  reviews: DocumentReviewRecord[];
  saving: boolean;
  onRestore: (v: Version) => void;
}) {
  /**
   * 版ごとに、本文が同じ添削（いちばん新しいもの）を添える。
   * 版に無い本文への添削（版を積む前の旧データ）も1行として混ぜ、新しい順に並べる
   */
  const rows = useMemo(() => {
    const out: { version: Version; review: DocumentReviewRecord | undefined }[] = (versions ?? []).map(
      (v) => ({ version: v, review: reviews.find((r) => r.content === v.content) })
    );
    for (const r of reviews) {
      if (out.some((row) => row.version.content === r.content)) continue;
      out.push({
        version: { id: `review-${r.id}`, content: r.content, wordCount: r.content.length, createdAt: r.feedbackAt },
        review: r,
      });
    }
    return out.sort((a, b) => b.version.createdAt.localeCompare(a.version.createdAt));
  }, [versions, reviews]);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"diff" | "review">("diff");
  const [pane, setPane] = useState("list");
  const row = rows.find((r) => r.version.id === selectedId) ?? rows[0];
  const diff = useMemo(
    () => (row ? compareDiff(content, row.version.content) : null),
    [content, row]
  );

  if (!row) {
    return <p className="text-muted-foreground m-auto py-16 text-center text-sm">まだ前の版はありません</p>;
  }
  const same = row.version.content === content;
  const showReview = view === "review" && !!row.review;

  return (
    <ToolSplit
      columns="320px minmax(0,1fr)"
      pane={pane}
      onPane={setPane}
      footer={
        <div className="bg-card flex items-center gap-2 border-t px-3 py-2 lg:px-5 lg:py-3">
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
            {formatVersionDate(row.version.createdAt)}・{row.version.wordCount}字
          </span>
          <Button className="min-h-11 gap-1.5" disabled={same || saving} onClick={() => onRestore(row.version)}>
            <History className="size-4" />
            {same ? "今の本文と同じ" : "この版に戻す"}
          </Button>
        </div>
      }
      panes={[
        {
          key: "list",
          label: "版の一覧",
          node: (
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain">
              {rows.map(({ version: v, review }) => {
                const on = v.id === row.version.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setSelectedId(v.id);
                      setPane("body");
                    }}
                    className={`flex flex-col gap-0.5 rounded-xl px-4 py-3 text-left transition-colors ${
                      on ? "bg-primary text-primary-foreground" : "bg-card hover:bg-accent"
                    }`}
                  >
                    <span className="text-sm font-bold">{formatVersionDate(v.createdAt)}</span>
                    <span className={`flex flex-wrap items-center gap-x-2 text-xs ${on ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                      <span className="tabular-nums">{v.wordCount}字</span>
                      {review && (
                        <span className={on ? "[&_*]:!text-primary-foreground" : ""}>
                          <DocumentTotalScoreInline scores={review.feedback} documentType={documentType} />
                        </span>
                      )}
                      {v.reason === "before-large-deletion" && <span>大きく減る前</span>}
                      {v.reason === "before-session" && <span>授業の前</span>}
                      {v.content === content && <span>今の本文</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ),
        },
        {
          key: "body",
          label: "この版",
          node: (
            <ToolPane
              title={formatVersionDate(row.version.createdAt)}
              meta={
                row.review ? (
                  <span className="bg-muted inline-flex rounded-lg p-0.5" role="tablist">
                    {(
                      [
                        ["diff", "今との違い"],
                        ["review", "この版の添削"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        role="tab"
                        aria-selected={view === k}
                        onClick={() => setView(k)}
                        className={`min-h-9 rounded-md px-3 text-xs font-bold ${
                          view === k ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                ) : (
                  `${row.version.wordCount}字`
                )
              }
            >
              {showReview ? (
                <DocumentReviewView
                  documentType={documentType}
                  reviewedText={row.review!.content}
                  feedback={row.review!.feedback}
                />
              ) : (
                <div className="text-[15px] leading-8 whitespace-pre-wrap">
                  {!row.version.content
                    ? "（本文なし）"
                    : diff && !diff.mostlyNew
                      ? diff.right.map((p, i) =>
                          p.type === "same" ? (
                            <span key={i}>{p.text}</span>
                          ) : (
                            <ins key={i} className="rounded-sm bg-amber-100 no-underline dark:bg-amber-900/40">
                              {p.text}
                            </ins>
                          )
                        )
                      : row.version.content}
                </div>
              )}
            </ToolPane>
          ),
        },
      ]}
    />
  );
}
