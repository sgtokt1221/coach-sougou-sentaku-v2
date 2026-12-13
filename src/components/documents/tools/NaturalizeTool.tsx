"use client";

import { useMemo, useState } from "react";
import { Languages, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DOCUMENT_PROSE_STYLE_LABELS,
  locateUnnaturalJapanese,
  type DocumentProseStyle,
} from "@/lib/documents/natural-japanese";
import { CompareView } from "./CompareView";
import { MarkedText, type MarkTone, type TextMark } from "./MarkedText";
import { ToolPane, ToolSplit } from "./ToolSplit";
import type { ProposalActions } from "./types";

const TONES: MarkTone[] = ["amber", "orange", "rose", "violet", "sky", "purple"];

export function NaturalizeTool({
  content,
  style,
  setStyle,
  naturalizing,
  onNaturalize,
  actions,
}: {
  content: string;
  style: DocumentProseStyle;
  setStyle: (s: DocumentProseStyle) => void;
  naturalizing: boolean;
  onNaturalize: () => void;
  actions: ProposalActions;
}) {
  const findings = useMemo(() => locateUnnaturalJapanese(content, style), [content, style]);
  const marks: TextMark[] = useMemo(
    () => findings.map((f, i) => ({ key: f.id, spans: f.spans, tone: TONES[i % TONES.length] })),
    [findings]
  );
  const [active, setActive] = useState<string[] | null>(null);
  const [pane, setPane] = useState("tool");
  const { proposal } = actions;
  if (proposal?.source === "naturalize") {
    return (
      <CompareView
        current={content}
        proposal={proposal}
        busy={actions.saving}
        onApply={actions.onApply}
        onDiscard={actions.onDiscard}
        onRetry={actions.onDiscard}
      />
    );
  }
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
          label: "引っかかった表現",
          node: (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="bg-card space-y-2 rounded-xl p-4 lg:px-5">
                <p className="text-muted-foreground text-sm font-bold">文体</p>
                <div className="flex gap-2">
                  {(Object.keys(DOCUMENT_PROSE_STYLE_LABELS) as DocumentProseStyle[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={style === s}
                      onClick={() => setStyle(s)}
                      className={`min-h-11 rounded-full px-4 text-sm font-bold transition-colors ${
                        style === s ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70"
                      }`}
                    >
                      {DOCUMENT_PROSE_STYLE_LABELS[s]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="bg-card flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-xl p-4 lg:px-5">
                <p className="text-muted-foreground text-sm font-bold">
                  引っかかった表現 {findings.reduce((n, f) => n + f.count, 0)}件
                </p>
                {findings.length === 0 ? (
                  <p className="text-muted-foreground py-6 text-center text-sm">ありません</p>
                ) : (
                  findings.map((f, i) => {
                    const on = !!active?.includes(f.id);
                    return (
                      <button
                        key={f.id}
                        type="button"
                        disabled={f.spans.length === 0}
                        onClick={() => {
                          setActive([f.id]);
                          setPane("body");
                        }}
                        className={`flex min-h-11 items-start gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                          on ? "bg-amber-100 dark:bg-amber-900/40" : "bg-muted hover:bg-muted/70"
                        }`}
                      >
                        <span
                          className={`mt-1.5 size-2.5 shrink-0 rounded-full ${DOT[TONES[i % TONES.length]]}`}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="font-bold">{f.label}</span>
                          <span className="text-muted-foreground ml-1.5 tabular-nums">{f.count}件</span>
                          {on && <span className="text-muted-foreground mt-1 block leading-relaxed">{f.why}</span>}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <Button
                className="min-h-12 w-full"
                onClick={onNaturalize}
                disabled={naturalizing || !content.trim()}
              >
                {naturalizing ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <Languages className="mr-2 size-4" />
                )}
                {naturalizing ? "整えています…" : "整えた案を作る"}
              </Button>
            </div>
          ),
        },
      ]}
    />
  );
}

const DOT: Record<MarkTone, string> = {
  amber: "bg-amber-400",
  orange: "bg-orange-400",
  rose: "bg-rose-400",
  violet: "bg-violet-400",
  sky: "bg-sky-400",
  purple: "bg-purple-400",
};
