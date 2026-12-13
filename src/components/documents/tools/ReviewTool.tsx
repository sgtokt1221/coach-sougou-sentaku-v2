"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentReviewProgress } from "@/components/documents/DocumentReviewProgress";
import { rankTextClass } from "@/components/documents/DocumentTotalScore";
import {
  ApMapSection,
  InterviewSection,
  ItemCard,
  PROGRESS_ORDER,
  PROGRESS_STATUS,
  PairCheckSection,
  itemLabel,
} from "@/components/documents/DocumentReviewParts";
import { charDiff } from "@/lib/text/char-diff";
import {
  buildDocumentFeedbackModel,
  firstImprovementInsert,
  type DocumentFeedbackGroup,
  type DocumentFeedbackItem,
} from "@/lib/documents/feedback-anchors";
import { documentScoreLayout, documentTotal } from "@/lib/documents/score-axes";
import { axisPoints, getRankFromPercentage } from "@/lib/score-rank";
import type { DocumentFeedback, DocumentInterviewQuestion } from "@/lib/types/document";
import { MarkedText, type MarkTone, type TextMark } from "./MarkedText";
import { ToolPane, ToolSplit } from "./ToolSplit";

type Tab = "fix" | "score" | "ap" | "interview";
const TAB_GROUPS: Record<Tab, DocumentFeedbackGroup[]> = {
  fix: ["language", "content"],
  score: [],
  ap: ["ap"],
  interview: ["interview"],
};
const GROUP_TONE: Record<DocumentFeedbackGroup, MarkTone> = {
  language: "rose",
  content: "amber",
  ap: "violet",
  interview: "sky",
};
const NO_COLOR: Record<DocumentFeedbackGroup, string> = {
  language: "text-rose-700 dark:text-rose-300",
  content: "text-amber-700 dark:text-amber-300",
  ap: "text-violet-700 dark:text-violet-300",
  interview: "text-sky-700 dark:text-sky-300",
};

export function ReviewTool({
  documentType,
  feedback,
  reviewedContent,
  content,
  reviewing,
  onReview,
  onApply,
  onGenerateQuestions,
  practiceHref,
  companionHref,
}: {
  documentType?: string;
  feedback: DocumentFeedback | null;
  /** 添削した時点の本文。分からない旧データは null（印を付けずに今の本文を出す） */
  reviewedContent: string | null;
  content: string;
  reviewing: boolean;
  onReview: () => void;
  onApply: (next: string) => void;
  onGenerateQuestions: () => Promise<DocumentInterviewQuestion[] | null>;
  practiceHref?: string;
  companionHref?: (id: string) => string;
}) {
  const [pane, setPane] = useState("result");
  const runButton = (
    <Button
      variant={feedback ? "outline" : "default"}
      className={feedback ? "min-h-10" : "min-h-12 w-full"}
      onClick={onReview}
      disabled={reviewing || !content.trim()}
    >
      {reviewing ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Sparkles className="mr-2 size-4" />}
      {reviewing ? "添削中…" : feedback ? "もう一度添削" : "AI添削を実行"}
    </Button>
  );

  if (!feedback) {
    return (
      <ToolSplit
        columns="minmax(0,1fr) 400px"
        pane={pane}
        onPane={setPane}
        panes={[
          {
            key: "body",
            label: "本文",
            node: (
              <ToolPane title="本文" meta={`${content.length}字`}>
                <div className="text-[15px] leading-8 whitespace-pre-wrap">{content}</div>
              </ToolPane>
            ),
          },
          {
            key: "result",
            label: "添削",
            node: (
              <div className="bg-card flex flex-1 flex-col justify-center gap-4 rounded-xl p-5">
                {runButton}
                <DocumentReviewProgress active={reviewing} />
              </div>
            ),
          },
        ]}
      />
    );
  }
  return (
    <ReviewResult
      key={`${reviewedContent ?? ""}`}
      {...{ documentType, feedback, reviewedContent, content, reviewing, onApply, onGenerateQuestions, practiceHref, companionHref, runButton, pane, setPane }}
    />
  );
}

function ReviewResult({
  documentType,
  feedback,
  reviewedContent,
  content,
  reviewing,
  onApply,
  onGenerateQuestions,
  practiceHref,
  companionHref,
  runButton,
  pane,
  setPane,
}: {
  documentType?: string;
  feedback: DocumentFeedback;
  reviewedContent: string | null;
  content: string;
  reviewing: boolean;
  onApply: (next: string) => void;
  onGenerateQuestions: () => Promise<DocumentInterviewQuestion[] | null>;
  practiceHref?: string;
  companionHref?: (id: string) => string;
  runButton: React.ReactNode;
  pane: string;
  setPane: (p: string) => void;
}) {
  // 作った質問は親が feedback に足す（作り直した添削では前の質問は消える）
  const questions = useMemo(() => feedback.interviewQuestions ?? [], [feedback]);
  const [generating, setGenerating] = useState(false);
  const [tab, setTab] = useState<Tab>("fix");
  const [selected, setSelected] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const model = useMemo(
    () => buildDocumentFeedbackModel(reviewedContent ?? "", { ...feedback, interviewQuestions: questions }),
    [reviewedContent, feedback, questions]
  );
  /** 本文の順に番号を振る（右の一覧と本文の印で同じ番号） */
  const numbered = useMemo(() => {
    const sorted = [...model.marked].sort(
      (a, b) => Math.min(...a.spans.map((s) => s.start)) - Math.min(...b.spans.map((s) => s.start))
    );
    const no = new Map<string, number>();
    for (const g of ["fix", "ap", "interview"] as Tab[]) {
      sorted.filter((it) => TAB_GROUPS[g].includes(it.group)).forEach((it, i) => no.set(it.key, i + 1));
    }
    return { sorted, no };
  }, [model]);
  const marks: TextMark[] = numbered.sorted
    .filter((it) => TAB_GROUPS[tab].includes(it.group))
    .map((it) => ({ key: it.key, spans: it.spans, tone: GROUP_TONE[it.group], no: numbered.no.get(it.key) }));

  useEffect(() => {
    if (!selected) return;
    listRef.current
      ?.querySelector(`[data-item="${CSS.escape(selected)}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selected]);

  const focus = (item: DocumentFeedbackItem) => {
    setSelected(item.key);
    setPane("body");
  };
  const generate = async () => {
    if (generating) return;
    setGenerating(true);
    try {
      await onGenerateQuestions();
    } finally {
      setGenerating(false);
    }
  };

  const layout = documentScoreLayout(feedback, documentType);
  const total = documentTotal(layout);
  const rank = total.max > 0 ? getRankFromPercentage(total.percentage) : null;
  const stale = reviewedContent !== null && reviewedContent !== content;
  const priority = feedback.priorityImprovement ?? feedback.overallFeedback;
  const first = feedback.improvementDetails?.[0];
  const insert = firstImprovementInsert(feedback, content);
  const hasAp = (feedback.apMap?.length ?? 0) > 0 || !!feedback.apSpecificNotes || !!feedback.pairCheck;
  const fixItems = numbered.sorted.filter((it) => TAB_GROUPS.fix.includes(it.group));
  const tabs: { key: Tab; label: string }[] = [
    { key: "fix", label: `直すところ ${fixItems.length + model.unanchored.length}` },
    { key: "score", label: "点" },
    ...(hasAp ? [{ key: "ap" as const, label: "AP" }] : []),
    { key: "interview", label: "面接" },
  ];

  const progress = feedback.progress;
  const previous = progress?.previousTotal ?? null;
  const comparable =
    !!previous && !layout.incomplete && previous.version === layout.version && previous.max === total.max;
  const progressItems = progress
    ? [...progress.items].sort((a, b) => PROGRESS_ORDER.indexOf(a.status) - PROGRESS_ORDER.indexOf(b.status))
    : [];

  const itemCard = (it: DocumentFeedbackItem) => (
    <ItemCard item={it} feedback={feedback} questions={questions} currentContent={content} onApply={onApply} />
  );

  return (
    <ToolSplit
      columns="minmax(0,1fr) 420px"
      pane={pane}
      onPane={setPane}
      panes={[
        {
          key: "body",
          label: "本文",
          node: (
            <ToolPane
              title={reviewedContent !== null ? "添削したときの本文" : "本文"}
              meta={stale ? "添削後に書き換えあり" : `${(reviewedContent ?? content).length}字`}
            >
              <MarkedText
                text={reviewedContent ?? content}
                marks={reviewedContent !== null ? marks : []}
                active={selected ? [selected] : null}
                onSelect={(keys) => {
                  const k = keys.find((x) => marks.some((m) => m.key === x)) ?? keys[0];
                  setSelected(k);
                  setPane("result");
                }}
              />
            </ToolPane>
          ),
        },
        {
          key: "result",
          label: "添削の結果",
          node: (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="bg-card space-y-3 rounded-xl p-4 lg:px-5">
                <div className="flex items-center gap-2.5">
                  {layout.incomplete ? (
                    <span className="text-2xl font-bold">書きかけ</span>
                  ) : (
                    total.max > 0 && (
                      <>
                        <span className="text-4xl leading-none font-bold tabular-nums">{total.total}</span>
                        <span className="text-muted-foreground text-sm">/{total.max}</span>
                        {rank && <span className={`text-2xl font-bold ${rankTextClass(rank)}`}>{rank}</span>}
                        {comparable && (
                          <span className="text-muted-foreground text-xs tabular-nums">前回 {previous!.total}</span>
                        )}
                      </>
                    )
                  )}
                  <span className="flex-1" />
                  {runButton}
                </div>
                {!layout.incomplete && (
                  <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2.5 gap-y-1.5 text-xs">
                    {layout.axes.map((a) => (
                      <AxisRow key={a.key} label={a.label} score={a.score} weight={a.weight} />
                    ))}
                  </div>
                )}
                <DocumentReviewProgress active={reviewing} />
              </div>
              <div className="bg-muted grid shrink-0 gap-1 rounded-xl p-1" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0,1fr))` }} role="tablist">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.key}
                    onClick={() => {
                      setTab(t.key);
                      setSelected(null);
                    }}
                    className={`min-h-10 rounded-lg px-2 text-sm font-bold whitespace-nowrap transition-colors ${
                      tab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain [isolation:isolate]">
                {tab === "fix" && (
                  <>
                    {priority && (
                      <section className="space-y-2 rounded-xl bg-amber-100 p-4 dark:bg-amber-950/40">
                        <p className="text-sm font-bold text-amber-900 dark:text-amber-300">
                          {feedback.priorityImprovement ? "今回の課題" : "総合評価"}
                        </p>
                        <p className="text-sm leading-relaxed">{priority}</p>
                        {feedback.priorityImprovement && first?.example && (
                          <div className="bg-card space-y-2 rounded-lg p-3">
                            <p className="text-sm leading-relaxed whitespace-pre-wrap">
                              {insert.insertable
                                ? charDiff(first.location, first.example).map((p, i) =>
                                    p.type === "same" ? (
                                      <span key={i}>{p.text}</span>
                                    ) : p.type === "del" ? (
                                      <span key={i} className="text-muted-foreground line-through decoration-rose-500">
                                        {p.text}
                                      </span>
                                    ) : (
                                      <span key={i} className="rounded bg-emerald-100 px-0.5 dark:bg-emerald-950/60">
                                        {p.text}
                                      </span>
                                    )
                                  )
                                : first.example}
                            </p>
                            {insert.insertable && (
                              <div className="flex justify-end">
                                <Button
                                  size="sm"
                                  className="min-h-9"
                                  disabled={insert.applied === null}
                                  onClick={() => insert.applied !== null && onApply(insert.applied)}
                                >
                                  {insert.applied === null ? "本文に無し" : "本文に入れる"}
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    )}
                    {fixItems.length > 0 && (
                      <section className="bg-card space-y-1.5 rounded-xl p-3">
                        {fixItems.map((it) => {
                          const on = selected === it.key;
                          return (
                            <div key={it.key} data-item={it.key} className="space-y-2">
                              <button
                                type="button"
                                aria-expanded={on}
                                onClick={() => (on ? setSelected(null) : focus(it))}
                                className={`flex min-h-11 w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left text-sm leading-snug transition-colors ${
                                  on ? "bg-amber-100 dark:bg-amber-900/40" : "hover:bg-muted"
                                }`}
                              >
                                <b className={`tabular-nums ${NO_COLOR[it.group]}`}>{numbered.no.get(it.key)}</b>
                                <span>{itemLabel(it, feedback, questions)}</span>
                              </button>
                              {on && <div className="pl-2">{itemCard(it)}</div>}
                            </div>
                          );
                        })}
                      </section>
                    )}
                    {model.unanchored.length > 0 && (
                      <section className="bg-card space-y-2 rounded-xl p-3">
                        <p className="text-sm font-bold">全体への指摘</p>
                        {model.unanchored.map((it) => (
                          <div key={it.key}>{itemCard(it)}</div>
                        ))}
                      </section>
                    )}
                  </>
                )}
                {tab === "score" && (
                  <>
                    {progress && (progressItems.length > 0 || comparable) && (
                      <section className="bg-card space-y-2 rounded-xl p-4">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-bold">前回から</p>
                          {comparable && (
                            <p className="text-sm tabular-nums">
                              {previous!.total}
                              <span className="text-muted-foreground mx-1">→</span>
                              <b>{total.total}</b>
                              <span className="text-muted-foreground">/{total.max}</span>
                            </p>
                          )}
                        </div>
                        {progressItems.map((p, i) => (
                          <div key={i} className="bg-muted rounded-lg p-3">
                            <p className="flex items-start gap-2 text-sm leading-snug">
                              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${PROGRESS_STATUS[p.status].className}`}>
                                {PROGRESS_STATUS[p.status].label}
                              </span>
                              {p.label}
                            </p>
                            {p.note && <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{p.note}</p>}
                          </div>
                        ))}
                      </section>
                    )}
                    {typeof feedback.fillRate === "number" && (
                      <p className="bg-card rounded-xl px-4 py-3 text-sm tabular-nums">目標字数の{feedback.fillRate}%</p>
                    )}
                    {!layout.incomplete &&
                      layout.axes
                        .filter((a) => a.score !== null)
                        .map((a) => {
                          const quote = feedback.scoreEvidence?.[a.key]?.[0];
                          return (
                            <section key={a.key} className="bg-card space-y-2 rounded-xl p-4">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-sm font-bold">{a.label}</span>
                                <span className="tabular-nums">
                                  <b>{axisPoints(a.score as number, a.weight).toFixed(1)}</b>
                                  <span className="text-muted-foreground text-xs"> / {a.weight}</span>
                                </span>
                              </div>
                              {quote && <p className="text-muted-foreground text-sm leading-relaxed">「{quote}」</p>}
                            </section>
                          );
                        })}
                  </>
                )}
                {tab === "ap" && (
                  <div className="bg-card space-y-5 rounded-xl p-4">
                    <PairCheckSection feedback={feedback} companionHref={companionHref} />
                    <ApMapSection feedback={feedback} model={model} onFocus={focus} />
                  </div>
                )}
                {tab === "interview" && (
                  <div className="bg-card rounded-xl p-4">
                    <InterviewSection
                      questions={questions}
                      model={model}
                      onFocus={focus}
                      onGenerate={generate}
                      generating={generating}
                      practiceHref={practiceHref}
                    />
                    {selected?.startsWith("interview:") && model.itemByKey.get(selected) && (
                      <div className="mt-3">{itemCard(model.itemByKey.get(selected)!)}</div>
                    )}
                  </div>
                )}
                {tab === "ap" && selected?.startsWith("ap:") && model.itemByKey.get(selected) && (
                  <div>{itemCard(model.itemByKey.get(selected)!)}</div>
                )}
              </div>
            </div>
          ),
        },
      ]}
    />
  );
}

function AxisRow({ label, score, weight }: { label: string; score: number | null; weight: number }) {
  return (
    <>
      <span className="text-muted-foreground whitespace-nowrap">{label}</span>
      <span className="bg-muted h-1.5 rounded-full">
        {score !== null && (
          <span className="bg-primary block h-1.5 rounded-full" style={{ width: `${score * 10}%` }} />
        )}
      </span>
      <span className="text-right tabular-nums">
        {score === null ? "未評価" : `${axisPoints(score, weight).toFixed(1)}/${weight}`}
      </span>
    </>
  );
}
