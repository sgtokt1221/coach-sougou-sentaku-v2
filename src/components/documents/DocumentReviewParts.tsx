"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { charDiff } from "@/lib/text/char-diff";
import {
  applyCorrection,
  buildDocumentFeedbackModel,
  type DocumentFeedbackGroup,
  type DocumentFeedbackItem,
} from "@/lib/documents/feedback-anchors";
import type { Segment } from "@/lib/essay/feedback-anchors";
import {
  type DocumentApMapItem,
  type DocumentFeedback,
  type DocumentInterviewQuestion,
  type DocumentProgressItem,
} from "@/lib/types/document";

/**
 * 書類の添削を読む部品。添削の画面（DocumentReviewView、管理者も使う）と、
 * 生徒の編集画面の道具の窓（AI添削のタブ）の両方から使う。
 */

export const GROUPS: { id: DocumentFeedbackGroup; label: string }[] = [
  { id: "language", label: "言葉" },
  { id: "content", label: "内容・構成" },
  { id: "ap", label: "AP" },
  { id: "interview", label: "面接" },
];
/** 区間に複数のまとまりがあるときは、この順で先のものの色で出す */
export const MARK_PRIORITY: DocumentFeedbackGroup[] = [
  "language",
  "content",
  "ap",
  "interview",
];
export const MARK_STYLE: Record<DocumentFeedbackGroup, string> = {
  language: "decoration-rose-500",
  content: "decoration-amber-500",
  ap: "decoration-violet-500",
  interview: "decoration-sky-500",
};
export const DOT_STYLE: Record<DocumentFeedbackGroup, string> = {
  language: "bg-rose-500",
  content: "bg-amber-500",
  ap: "bg-violet-500",
  interview: "bg-sky-500",
};

export const PROGRESS_STATUS: Record<
  DocumentProgressItem["status"],
  { label: string; className: string }
> = {
  resolved: {
    label: "直った",
    className:
      "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
  },
  improved: {
    label: "良くなった",
    className: "bg-sky-100 text-sky-900 dark:bg-sky-950/50 dark:text-sky-200",
  },
  unchanged: {
    label: "まだ",
    className:
      "bg-rose-100 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200",
  },
};

/** 前回の結果を並べる順。残っているものを先に読ませる */
export const PROGRESS_ORDER: DocumentProgressItem["status"][] = [
  "unchanged",
  "improved",
  "resolved",
];

export const AP_STATUS: Record<
  DocumentApMapItem["status"],
  { label: string; className: string }
> = {
  met: {
    label: "応えている",
    className:
      "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
  },
  partial: {
    label: "一部だけ",
    className:
      "bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-200",
  },
  missing: {
    label: "書かれていない",
    className:
      "bg-rose-100 text-rose-900 dark:bg-rose-950/50 dark:text-rose-200",
  },
};

export const PAIR_KIND: Record<
  "same_angle" | "same_sentence" | "contradiction",
  { label: string; className: string }
> = {
  same_angle: { label: "同じ切り口", className: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" },
  same_sentence: { label: "同じ文", className: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200" },
  contradiction: { label: "食い違い", className: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200" },
};

/** 指摘の一覧に出す一行 */
export function itemLabel(
  item: DocumentFeedbackItem,
  feedback: DocumentFeedback,
  questions: DocumentInterviewQuestion[]
): string {
  const cut = (t: string, n = 48) => (t.length > n ? `${t.slice(0, n)}…` : t);
  switch (item.kind) {
    case "language": {
      const c = feedback.languageCorrections?.[item.index];
      return c ? cut(c.reason || c.suggestion) : "";
    }
    case "improvement": {
      const d = feedback.improvementDetails?.[item.index];
      return d ? cut(d.problem) : "";
    }
    case "ap":
      return feedback.apMap?.[item.index]?.element ?? "";
    case "interview":
      return cut(questions[item.index]?.question ?? "");
  }
}

export function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((k) => b.includes(k));
}

export function SegmentText({
  segment,
  text,
  groupOf,
  active,
  onSelect,
}: {
  segment: Segment;
  text: string;
  groupOf: (key: string) => DocumentFeedbackGroup | undefined;
  active: boolean;
  onSelect: (keys: string[]) => void;
}) {
  if (segment.keys.length === 0) return <span>{text}</span>;
  const present = new Set(segment.keys.map(groupOf));
  const groups = MARK_PRIORITY.filter((g) => present.has(g));
  if (groups.length === 0) groups.push("content");
  // 指摘が重なる箇所は、まとまりごとの色の線を全部引く（入れ子にして内側ほど下にずらす）
  const lined = groups.reduceRight<React.ReactNode>(
    (inner, g, i) => (
      <span
        className={`underline decoration-wavy decoration-2 ${MARK_STYLE[g]}`}
        style={{ textUnderlineOffset: `${3 + i * 5}px` }}
      >
        {inner}
      </span>
    ),
    text
  );
  // button 要素だと印ごとに塊で折り返すので、文の流れのまま折り返す span にする
  return (
    <span
      role="button"
      tabIndex={0}
      data-mark-keys={segment.keys.join(" ")}
      onClick={() => onSelect(segment.keys)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(segment.keys);
        }
      }}
      className={[
        "cursor-pointer rounded-sm transition-colors",
        active ? "bg-amber-100 dark:bg-amber-900/40" : "hover:bg-muted",
      ].join(" ")}
    >
      {lined}
    </span>
  );
}

export function GroupedItems({
  keys,
  model,
  feedback,
  questions,
  currentContent,
  onApply,
}: {
  keys: string[];
  model: ReturnType<typeof buildDocumentFeedbackModel>;
  feedback: DocumentFeedback;
  questions: DocumentInterviewQuestion[];
  currentContent: string;
  onApply?: (nextContent: string) => void;
}) {
  return (
    <div className="space-y-4">
      {GROUPS.map((g) => {
        const inGroup = keys
          .map((k) => model.itemByKey.get(k))
          .filter((it): it is DocumentFeedbackItem => it?.group === g.id);
        if (inGroup.length === 0) return null;
        return (
          <div key={g.id} className="space-y-2">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <span className={`size-2 rounded-full ${DOT_STYLE[g.id]}`} />
              {g.label}
            </p>
            {inGroup.map((it) => (
              <ItemCard
                key={it.key}
                item={it}
                feedback={feedback}
                questions={questions}
                currentContent={currentContent}
                onApply={onApply}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function ItemCard({
  item,
  feedback,
  questions,
  currentContent,
  onApply,
}: {
  item: DocumentFeedbackItem;
  feedback: DocumentFeedback;
  questions: DocumentInterviewQuestion[];
  currentContent: string;
  onApply?: (nextContent: string) => void;
}) {
  if (item.kind === "language") {
    const c = feedback.languageCorrections?.[item.index];
    if (!c) return null;
    const applied = applyCorrection(currentContent, c.original, c.suggestion);
    return (
      <div className="bg-background space-y-2 rounded-lg border p-3">
        <p className="text-sm leading-relaxed">
          {charDiff(c.original, c.suggestion).map((p, i) =>
            p.type === "same" ? (
              <span key={i}>{p.text}</span>
            ) : p.type === "del" ? (
              <span key={i} className="text-rose-600 line-through">
                {p.text}
              </span>
            ) : (
              <span key={i} className="font-semibold text-rose-600">
                {p.text}
              </span>
            )
          )}
        </p>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {c.reason}
        </p>
        {onApply && (
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={applied === null}
            onClick={() => applied !== null && onApply(applied)}
          >
            {applied === null ? "本文に無し" : "本文に入れる"}
          </Button>
        )}
      </div>
    );
  }
  if (item.kind === "improvement") {
    const d = feedback.improvementDetails?.[item.index];
    if (!d) return null;
    return (
      <div className="bg-background space-y-1.5 rounded-lg border p-3 text-sm">
        {item.spans.length === 0 && (
          <p className="text-muted-foreground text-xs">{d.location}</p>
        )}
        <p className="leading-relaxed">{d.problem}</p>
        <p className="flex gap-2 leading-relaxed">
          <span className="shrink-0 text-amber-500">→</span>
          <span>{d.action}</span>
        </p>
        {d.example && (
          <div className="rounded-md bg-emerald-50 p-2 dark:bg-emerald-950/30">
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              書き換え例
            </p>
            <p className="mt-1 leading-relaxed whitespace-pre-wrap">
              {d.example}
            </p>
          </div>
        )}
      </div>
    );
  }
  if (item.kind === "interview") {
    const q = questions[item.index];
    if (!q) return null;
    return (
      <div className="bg-background space-y-1.5 rounded-lg border p-3 text-sm">
        <p className="leading-relaxed font-medium">{q.question}</p>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {q.intent}
        </p>
        <div className="rounded-md bg-sky-50 p-2 dark:bg-sky-950/30">
          <p className="text-xs font-medium text-sky-700 dark:text-sky-300">
            準備
          </p>
          <p className="mt-1 leading-relaxed">{q.prep}</p>
        </div>
      </div>
    );
  }
  const a = feedback.apMap?.[item.index];
  if (!a) return null;
  const style = AP_STATUS[a.status];
  return (
    <div className="bg-background space-y-1.5 rounded-lg border p-3 text-sm">
      <p className="flex items-start gap-2">
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${style.className}`}
        >
          {style.label}
        </span>
        <span className="font-medium">{a.element}</span>
      </p>
      <p className="text-muted-foreground text-xs leading-relaxed">
        AP「{a.apQuote}」
      </p>
      {a.advice && <p className="leading-relaxed">{a.advice}</p>}
    </div>
  );
}


type FeedbackModel = ReturnType<typeof buildDocumentFeedbackModel>;

/** ほかの提出書類との書き分け */
export function PairCheckSection({
  feedback,
  companionHref,
}: {
  feedback: DocumentFeedback;
  /** 書き分けの相手の書類を開くリンク。無ければ名前だけ出す（管理者） */
  companionHref?: (companionId: string) => string;
}) {
  const pair = feedback.pairCheck;
  if (!pair || (pair.overlaps.length === 0 && !pair.allocation)) return null;
  // v2 から並べた書類の一覧を持つ。旧データ（v1）は companion* の1通
  const pairOthers = pair.others ?? [
    { id: pair.companionId, type: pair.companionType, title: pair.companionTitle },
  ];
  return (
    <section className="space-y-2">
      <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
        <span className={`size-2 rounded-full ${DOT_STYLE.ap}`} />
        ほかの提出書類との書き分け
        {pairOthers.map((o) =>
          companionHref ? (
            <Link
              key={o.id}
              href={companionHref(o.id)}
              className="text-primary text-xs font-normal hover:underline"
            >
              {o.title}
            </Link>
          ) : (
            <span key={o.id} className="text-muted-foreground text-xs font-normal">
              {o.title}
            </span>
          )
        )}
      </p>
      {pair.allocation && <p className="text-sm leading-relaxed">{pair.allocation}</p>}
      {pair.overlaps.length > 0 && (
        <ul className="space-y-2">
          {pair.overlaps.map((o, i) => (
            <li key={i} className="bg-muted/40 space-y-1.5 rounded-lg p-3">
              <span
                className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${PAIR_KIND[o.kind].className}`}
              >
                {PAIR_KIND[o.kind].label}
              </span>
              <p className="text-sm leading-snug">
                <span className="text-muted-foreground mr-1 text-xs">この書類</span>
                「{o.thisQuote}」
              </p>
              <p className="text-sm leading-snug">
                <span className="text-muted-foreground mr-1 text-xs">
                  {(pairOthers.find((x) => x.id === o.otherId) ?? pairOthers[0])?.type}
                </span>
                「{o.otherQuote}」
              </p>
              <p className="text-muted-foreground text-xs leading-relaxed">{o.advice}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** APとの対応。行を押すと本文の根拠へ送る（旧データは apSpecificNotes の文だけ） */
export function ApMapSection({
  feedback,
  model,
  onFocus,
}: {
  feedback: DocumentFeedback;
  model: FeedbackModel;
  onFocus: (item: DocumentFeedbackItem) => void;
}) {
  if ((feedback.apMap?.length ?? 0) === 0) {
    if (!feedback.apSpecificNotes) return null;
    return (
      <section className="space-y-1.5">
        <p className="flex items-center gap-1.5 text-sm font-semibold">
          <span className={`size-2 rounded-full ${DOT_STYLE.ap}`} />
          AP
        </p>
        <p className="text-sm leading-relaxed">{feedback.apSpecificNotes}</p>
      </section>
    );
  }
  return (
    <section className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <span className={`size-2 rounded-full ${DOT_STYLE.ap}`} />
        APとの対応
      </p>
      <ul className="space-y-2">
        {feedback.apMap!.map((a, i) => {
          const item = model.itemByKey.get(`ap:${i}`);
          const linked = !!item && item.spans.length > 0;
          const style = AP_STATUS[a.status];
          return (
            <li key={i} className="bg-muted/40 rounded-lg p-3">
              <button
                type="button"
                disabled={!linked}
                onClick={() => item && onFocus(item)}
                className="flex w-full items-start gap-2 text-left enabled:cursor-pointer"
              >
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${style.className}`}
                >
                  {style.label}
                </span>
                <span className="text-sm leading-snug font-medium">{a.element}</span>
              </button>
              {a.advice && (
                <p className="text-muted-foreground mt-1.5 text-xs leading-relaxed">{a.advice}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 面接で聞かれそうなこと。まだ無ければ「作る」 */
export function InterviewSection({
  questions,
  model,
  onFocus,
  onGenerate,
  generating,
  practiceHref,
}: {
  questions: DocumentInterviewQuestion[];
  model: FeedbackModel;
  onFocus: (item: DocumentFeedbackItem) => void;
  /** 無ければ「作る」を出さない */
  onGenerate?: () => void;
  generating: boolean;
  practiceHref?: string;
}) {
  if (questions.length === 0 && !onGenerate) return null;
  return (
    <section className="space-y-2">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <span className={`size-2 rounded-full ${DOT_STYLE.interview}`} />
        面接で聞かれそうなこと
      </p>
      {questions.length > 0 ? (
        <ul className="space-y-2">
          {questions.map((q, i) => {
            const item = model.itemByKey.get(`interview:${i}`);
            return (
              <li key={i}>
                <button
                  type="button"
                  disabled={!item || item.spans.length === 0}
                  onClick={() => item && onFocus(item)}
                  className="bg-muted/40 w-full rounded-lg p-3 text-left text-sm leading-snug font-medium enabled:cursor-pointer"
                >
                  {q.question}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={onGenerate}
          disabled={generating}
        >
          {generating && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
          {generating ? "作っています…" : "作る"}
        </Button>
      )}
      {questions.length > 0 && practiceHref && (
        <Button asChild variant="outline" size="sm" className="w-full">
          <Link href={practiceHref}>模擬面接で練習する</Link>
        </Button>
      )}
    </section>
  );
}
