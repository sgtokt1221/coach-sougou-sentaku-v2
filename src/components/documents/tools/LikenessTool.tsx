"use client";

import { useMemo, useState } from "react";
import { Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { findLoose } from "@/lib/essay/feedback-anchors";
import { AI_LIKENESS_LEVEL_LABELS, type DocumentAiLikeness } from "@/lib/types/document";
import { MarkedText, type TextMark } from "./MarkedText";
import { ToolPane, ToolSplit } from "./ToolSplit";

const LEVEL_BAR = { high: "bg-rose-500", medium: "bg-amber-500", low: "bg-emerald-500" } as const;

export function LikenessTool({
  content,
  aiLikeness,
  checking,
  onCheck,
}: {
  content: string;
  aiLikeness: DocumentAiLikeness | null;
  checking: boolean;
  onCheck: () => void;
}) {
  const [active, setActive] = useState<string[] | null>(null);
  const [pane, setPane] = useState("tool");
  const spots = useMemo(
    () =>
      (aiLikeness?.spots ?? []).map((s, i) => ({
        ...s,
        key: `spot:${i}`,
        span: findLoose(content, s.quote),
      })),
    [aiLikeness, content]
  );
  const marks: TextMark[] = spots
    .filter((s) => s.span)
    .map((s, i) => ({ key: s.key, spans: [s.span!], tone: "purple", no: i + 1 }));
  const numberOf = new Map(marks.map((m) => [m.key, m.no]));
  const stale = !!aiLikeness && aiLikeness.checkedWordCount !== content.length;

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
              <MarkedText
                text={content}
                marks={marks}
                active={active}
                onSelect={(keys) => {
                  setActive(keys);
                  setPane("tool");
                }}
              />
            </ToolPane>
          ),
        },
        {
          key: "tool",
          label: "チェックの結果",
          node: (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              {aiLikeness ? (
                <div className="bg-card space-y-2 rounded-xl p-4 lg:px-5">
                  <div className="flex items-center gap-2">
                    <span className="text-3xl font-bold tabular-nums">{aiLikeness.score}</span>
                    <span className="text-muted-foreground text-sm">/100</span>
                    <span className="text-sm font-bold">{AI_LIKENESS_LEVEL_LABELS[aiLikeness.level]}</span>
                    {stale && (
                      <span className="ml-auto rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        本文が変わりました
                      </span>
                    )}
                  </div>
                  <div className="bg-muted h-2 rounded-full">
                    <div
                      className={`h-2 rounded-full ${LEVEL_BAR[aiLikeness.level]}`}
                      style={{ width: `${aiLikeness.score}%` }}
                    />
                  </div>
                </div>
              ) : null}
              <div className="bg-card flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl p-4 lg:px-5">
                {!aiLikeness ? (
                  <p className="text-muted-foreground py-6 text-center text-sm">まだチェックしていません</p>
                ) : spots.length > 0 ? (
                  <>
                    <p className="text-muted-foreground text-sm font-bold">どこでも書ける言い方 {spots.length}か所</p>
                    {spots.map((s) => {
                      const on = !!active?.includes(s.key);
                      return (
                        <button
                          key={s.key}
                          type="button"
                          disabled={!s.span}
                          onClick={() => {
                            setActive([s.key]);
                            setPane("body");
                          }}
                          className={`space-y-1 rounded-lg px-3 py-2.5 text-left text-sm leading-relaxed transition-colors ${
                            on ? "bg-purple-100 dark:bg-purple-900/40" : "bg-muted hover:bg-muted/70"
                          }`}
                        >
                          <span className="flex gap-2 font-bold">
                            {numberOf.has(s.key) && (
                              <span className="text-purple-700 tabular-nums dark:text-purple-300">
                                {numberOf.get(s.key)}
                              </span>
                            )}
                            <span className={s.span ? "" : "text-muted-foreground line-through"}>「{s.quote}」</span>
                          </span>
                          <span className="block">{s.reason}</span>
                          <span className="text-muted-foreground block">→ {s.suggestion}</span>
                        </button>
                      );
                    })}
                  </>
                ) : (
                  <>
                    {aiLikeness.reasons.length > 0 && (
                      <>
                        <p className="text-muted-foreground text-sm font-bold">個別性を補いたいところ</p>
                        {aiLikeness.reasons.map((r, i) => (
                          <p key={i} className="bg-muted rounded-lg px-3 py-2 text-sm leading-relaxed">
                            {r}
                          </p>
                        ))}
                      </>
                    )}
                    {aiLikeness.suggestions.length > 0 && (
                      <>
                        <p className="text-muted-foreground mt-2 text-sm font-bold">直し方</p>
                        {aiLikeness.suggestions.map((r, i) => (
                          <p key={i} className="bg-muted rounded-lg px-3 py-2 text-sm leading-relaxed">
                            {r}
                          </p>
                        ))}
                      </>
                    )}
                  </>
                )}
              </div>
              <Button
                className="min-h-12 w-full"
                variant={aiLikeness ? "outline" : "default"}
                onClick={onCheck}
                disabled={checking || !content.trim()}
              >
                {checking ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 size-4" />
                )}
                {checking ? "チェック中…" : aiLikeness ? "もう一度チェック" : "個別性をチェック"}
              </Button>
            </div>
          ),
        },
      ]}
    />
  );
}
