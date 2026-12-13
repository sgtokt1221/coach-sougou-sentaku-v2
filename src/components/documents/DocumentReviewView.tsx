"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  buildDocumentFeedbackModel,
  type DocumentFeedbackGroup,
  type DocumentFeedbackItem,
} from "@/lib/documents/feedback-anchors";
import { documentScoreLayout, documentTotal } from "@/lib/documents/score-axes";
import {
  DocumentAxisEvidence,
  DocumentReviewDigest,
} from "@/components/documents/DocumentReviewDigest";
import {
  ApMapSection,
  DOT_STYLE,
  GROUPS,
  GroupedItems,
  InterviewSection,
  PROGRESS_ORDER,
  PROGRESS_STATUS,
  PairCheckSection,
  SegmentText,
  itemLabel,
  sameKeys,
} from "@/components/documents/DocumentReviewParts";
import {
  type DocumentFeedback,
  type DocumentInterviewQuestion,
} from "@/lib/types/document";

/** 本文と指摘を横に並べる幅（コンテナクエリの @3xl = 48rem と揃える） */
const WIDE_PX = 768;

/**
 * この画面自身の幅で、横に並べるかを決める。生徒の編集画面（全幅）と
 * 管理者の書類詳細（左の列だけ）で置かれる幅が違うので、画面幅では決められない。
 * 狭いときは、選んだ箇所の指摘を下からのシートで出す。
 */
function useIsWide(ref: React.RefObject<HTMLDivElement | null>): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setWide(entry.contentRect.width >= WIDE_PX)
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return wide;
}

/**
 * 書類の添削結果を、添削した本文の上で読む画面。
 *
 * 本文の指摘箇所に印を付け、押すとその箇所への赤ペン・改善点・APの要素・
 * 面接の質問が並ぶ。横には前回からの変化・総合評価・APとの対応表・
 * 面接で聞かれそうなこと・本文に結び付かない指摘を置く。
 * 生徒の画面では赤ペンを「本文に入れる」で編集中の本文へ反映できる。
 * 管理者の画面は読むだけ（onApply を渡さない）。
 */

export function DocumentReviewView({
  documentType,
  reviewedText,
  feedback,
  currentContent,
  onApply,
  onGenerateQuestions,
  practiceHref,
  digest = false,
  companionHref,
}: {
  /** 書類の種類。点の軸の名前が種類で変わる */
  documentType?: string;
  /** 添削した時点の本文。印はこちらに付ける */
  reviewedText: string;
  feedback: DocumentFeedback;
  /** 編集中の本文。赤ペンを入れられるかの判定と置き換えに使う */
  currentContent?: string;
  /** 無ければ「本文に入れる」を出さない（管理者） */
  onApply?: (nextContent: string) => void;
  /** 面接の質問を作る。無ければ「作る」を出さない */
  onGenerateQuestions?: () => Promise<DocumentInterviewQuestion[] | null>;
  /** 面接練習へのリンク（生徒だけ） */
  practiceHref?: string;
  /**
   * 先頭にダイジェスト（ランク・点・チャート・前回の課題・今回の課題）を出し、
   * 詳細（本文と指摘・軸ごとの点・AP・面接）を下に並べる。生徒の編集画面だけ
   */
  digest?: boolean;
  /** 書き分けの相手の書類を開くリンク。無ければ名前だけ出す（管理者） */
  companionHref?: (companionId: string) => string;
}) {
  const [questions, setQuestions] = useState<DocumentInterviewQuestion[]>(
    feedback.interviewQuestions ?? []
  );
  const [generating, setGenerating] = useState(false);
  // 添削し直したら、作った質問は前の本文のものなので捨てる
  useEffect(() => {
    setQuestions(feedback.interviewQuestions ?? []);
  }, [feedback]);
  const model = useMemo(
    () =>
      buildDocumentFeedbackModel(reviewedText, {
        ...feedback,
        interviewQuestions: questions,
      }),
    [reviewedText, feedback, questions]
  );
  const [selected, setSelected] = useState<string[] | null>(null);
  /** 本文の印を1つのまとまりだけに絞る（ダイジェストのときだけ出す） */
  const [filter, setFilter] = useState<DocumentFeedbackGroup | "all">("all");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sideRef = useRef<HTMLDivElement | null>(null);
  const isWide = useIsWide(rootRef);
  // 横並びのときは選んだ箇所の指摘を右の列の先頭に出すので、そこまで戻す
  useEffect(() => {
    if (selected && isWide)
      sideRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [selected, isWide]);

  const generate = async () => {
    if (!onGenerateQuestions || generating) return;
    setGenerating(true);
    try {
      const made = await onGenerateQuestions();
      if (made) setQuestions(made);
    } finally {
      setGenerating(false);
    }
  };

  /** 対応表の行から、本文の印へ送る */
  const focusItem = (item: DocumentFeedbackItem) => {
    setSelected([item.key]);
    document
      .querySelector(`[data-mark-keys~="${item.key}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const itemList = (keys: string[]) => (
    <GroupedItems
      keys={keys}
      model={model}
      feedback={feedback}
      questions={questions}
      currentContent={currentContent ?? ""}
      onApply={onApply}
    />
  );

  const progress = feedback.progress;
  const progressItems = progress
    ? [...progress.items].sort(
        (a, b) =>
          PROGRESS_ORDER.indexOf(a.status) - PROGRESS_ORDER.indexOf(b.status)
      )
    : [];
  // 前回と今回の合計は、軸の版が同じときだけ並べる（v10 と旧軸の合計は比べられない）
  const currentLayout = documentScoreLayout(feedback, documentType);
  const current = documentTotal(currentLayout);
  const previousTotal = progress
    ? (progress.previousTotal ??
      (progress.previousScores
        ? {
            version: "legacy" as const,
            ...documentTotal(
              documentScoreLayout(
                {
                  apAlignmentScore: progress.previousScores.apAlignment,
                  structureScore:
                    progress.previousScores.structure ?? undefined,
                  originalityScore:
                    progress.previousScores.originality ?? undefined,
                  learningPlanScore: progress.previousScores.learningPlan,
                  expressionScore:
                    progress.previousScores.expression ?? undefined,
                },
                documentType
              )
            ),
          }
        : null))
    : null;
  const comparable =
    !!previousTotal &&
    !currentLayout.incomplete &&
    previousTotal.version === currentLayout.version &&
    previousTotal.max === current.max;

  const apAndInterview = (
    <>
      <PairCheckSection feedback={feedback} companionHref={companionHref} />
      <ApMapSection feedback={feedback} model={model} onFocus={focusItem} />
      <InterviewSection
        questions={questions}
        model={model}
        onFocus={focusItem}
        onGenerate={onGenerateQuestions ? generate : undefined}
        generating={generating}
        practiceHref={practiceHref}
      />
    </>
  );

  const groupCounts = GROUPS.map((g) => ({
    ...g,
    count: [...model.itemByKey.values()].filter((it) => it.group === g.id)
      .length,
  })).filter((g) => g.count > 0);

  return (
    <div ref={rootRef} className="@container">
      {digest && (
        <div className="mb-6 space-y-6">
          <DocumentReviewDigest
            documentType={documentType}
            feedback={feedback}
            currentContent={currentContent ?? ""}
            onApply={onApply}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">本文と指摘</h2>
            {groupCounts.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {[
                  {
                    id: "all" as const,
                    label: "すべて",
                    count: model.itemByKey.size,
                  },
                  ...groupCounts,
                ].map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setFilter(g.id)}
                    aria-pressed={filter === g.id}
                    className={`min-h-11 rounded-full px-4 text-sm font-bold transition-colors ${
                      filter === g.id
                        ? "bg-foreground text-background"
                        : "bg-muted text-foreground hover:bg-muted/70"
                    }`}
                  >
                    {g.label} {g.count}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      <div className="@3xl:grid @3xl:grid-cols-[minmax(0,1fr)_19rem] @3xl:items-start @3xl:gap-5">
        <p
          className={
            digest
              ? "bg-card rounded-2xl p-5 text-base leading-8 whitespace-pre-wrap shadow-sm @3xl:p-7"
              : "text-[15px] leading-8 whitespace-pre-wrap"
          }
        >
          {model.segments.map((s) => {
            const keys =
              filter === "all"
                ? s.keys
                : s.keys.filter(
                    (k) => model.itemByKey.get(k)?.group === filter
                  );
            return (
              <SegmentText
                key={`${s.start}-${s.end}`}
                segment={keys === s.keys ? s : { ...s, keys }}
                text={reviewedText.slice(s.start, s.end)}
                groupOf={(k) => model.itemByKey.get(k)?.group}
                active={
                  !!selected && keys.length > 0 && sameKeys(selected, keys)
                }
                onSelect={setSelected}
              />
            );
          })}
        </p>

        <div
          ref={sideRef}
          className="mt-6 space-y-5 @3xl:sticky @3xl:top-4 @3xl:mt-0 @3xl:max-h-[calc(100dvh-8rem)] @3xl:overflow-y-auto"
        >
          {selected && isWide && (
            <div className="bg-muted/40 space-y-3 rounded-lg p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold">選んだ箇所</p>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label="閉じる"
                  className="text-muted-foreground hover:text-foreground p-1"
                >
                  <X className="size-4" />
                </button>
              </div>
              {itemList(selected)}
            </div>
          )}

          {!digest && progress && (progressItems.length > 0 || comparable) && (
            <section className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-semibold">前回から</p>
                {comparable && (
                  <p className="text-sm tabular-nums">
                    {previousTotal!.total}
                    <span className="text-muted-foreground mx-1">→</span>
                    <span className="font-semibold">{current.total}</span>
                    <span className="text-muted-foreground">
                      /{current.max}
                    </span>
                  </p>
                )}
              </div>
              {progressItems.length > 0 && (
                <ul className="space-y-2">
                  {progressItems.map((p, i) => {
                    const style = PROGRESS_STATUS[p.status];
                    return (
                      <li key={i} className="bg-muted/40 rounded-lg p-3">
                        <p className="flex items-start gap-2">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${style.className}`}
                          >
                            {style.label}
                          </span>
                          <span className="text-sm leading-snug">
                            {p.label}
                          </span>
                        </p>
                        {p.note && (
                          <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
                            {p.note}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          {!digest &&
            (feedback.priorityImprovement || feedback.overallFeedback) && (
              <section className="space-y-1.5 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/30">
                <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                  {feedback.priorityImprovement ? "今回の課題" : "総合評価"}
                </p>
                <p className="text-sm leading-relaxed">
                  {feedback.priorityImprovement ?? feedback.overallFeedback}
                </p>
              </section>
            )}

          {!digest && apAndInterview}

          {model.unanchored.length > 0 && (
            <section className="space-y-2">
              <p className="text-sm font-semibold">全体への指摘</p>
              {itemList(model.unanchored.map((i) => i.key))}
            </section>
          )}

          {digest && !selected && model.marked.length > 0 && (
            <section className="bg-card space-y-1 rounded-2xl p-3 shadow-sm">
              {model.marked
                .filter((it) => filter === "all" || it.group === filter)
                .map((it) => (
                  <button
                    key={it.key}
                    type="button"
                    onClick={() => focusItem(it)}
                    className="hover:bg-muted flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left text-sm leading-snug"
                  >
                    <span
                      className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT_STYLE[it.group]}`}
                    />
                    <span>{itemLabel(it, feedback, questions)}</span>
                  </button>
                ))}
            </section>
          )}
        </div>

        <Sheet
          open={!!selected && !isWide}
          onOpenChange={(o) => {
            if (!o) setSelected(null);
          }}
        >
          {/* スマホの「AIコーチ」のつまみ（z-60）より上に出す */}
          <SheetContent side="bottom" className="z-[61] max-h-[80vh]">
            <SheetHeader className="pb-0">
              <SheetTitle>この箇所への指摘</SheetTitle>
            </SheetHeader>
            <div className="overflow-y-auto px-4 pb-4">
              {selected && itemList(selected)}
            </div>
          </SheetContent>
        </Sheet>
      </div>

      {digest && (
        <div className="mt-8 space-y-6">
          <DocumentAxisEvidence
            documentType={documentType}
            feedback={feedback}
          />
          <div className="[&>section]:bg-card grid items-start gap-4 @3xl:grid-cols-2 [&>section]:rounded-2xl [&>section]:p-5 [&>section]:shadow-sm">
            {apAndInterview}
          </div>
        </div>
      )}
    </div>
  );
}
