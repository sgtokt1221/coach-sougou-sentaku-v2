"use client";

import { Loader2, Shuffle, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ALTERNATIVE_REASON_LABELS } from "@/lib/documents/alternative";
import { ALTERNATIVE_REASONS } from "@/lib/ai/prompts/statement";
import { CompareView } from "./CompareView";
import { ToolPane, ToolSplit } from "./ToolSplit";
import type { AlternativeControls, ProposalActions } from "./types";

export function RewriteTool({
  content,
  instruction,
  setInstruction,
  rewriting,
  onRewrite,
  alternative,
  actions,
}: {
  content: string;
  instruction: string;
  setInstruction: (v: string) => void;
  rewriting: boolean;
  onRewrite: () => void;
  alternative: AlternativeControls | null;
  actions: ProposalActions;
}) {
  const { proposal } = actions;
  if (proposal && proposal.source !== "naturalize") {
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
  const busy = rewriting || !!alternative?.busy;
  return (
    <ToolSplit
      columns="minmax(0,1fr) 400px"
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
          key: "tool",
          label: "書き直す",
          node: (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="bg-card flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-xl p-4 lg:p-5">
                <label htmlFor="rewrite-instruction" className="text-muted-foreground text-sm font-bold">
                  どう直したいか
                </label>
                <Textarea
                  id="rewrite-instruction"
                  placeholder="例: 最後の段落を、学部で学ぶことと結びつけて具体的にして"
                  value={instruction}
                  onChange={(e) => {
                    setInstruction(e.target.value);
                    if (e.target.value.trim()) alternative?.setReason(null);
                  }}
                  className="min-h-36 text-base lg:text-sm"
                />
                {alternative && (
                  <>
                    <p className="text-muted-foreground mt-2 text-sm font-bold">指示を書かずに作り直す</p>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="別の案の作り方">
                      {ALTERNATIVE_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          role="radio"
                          aria-checked={alternative.reason === r}
                          onClick={() => alternative.setReason(alternative.reason === r ? null : r)}
                          className={`min-h-11 rounded-full px-4 text-sm font-bold transition-colors ${
                            alternative.reason === r
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-foreground hover:bg-muted/70"
                          }`}
                        >
                          {ALTERNATIVE_REASON_LABELS[r]}
                        </button>
                      ))}
                    </div>
                    <p className="text-muted-foreground text-xs">作り直しは今日あと{alternative.remaining}回</p>
                  </>
                )}
              </div>
              {alternative?.reason ? (
                <Button
                  className="min-h-12 w-full"
                  onClick={alternative.onCreate}
                  disabled={busy || alternative.remaining <= 0 || !content.trim()}
                >
                  {alternative.busy ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <Shuffle className="mr-2 size-4" />
                  )}
                  {alternative.busy ? "別の案を書いています…" : "別の案を作る"}
                </Button>
              ) : (
                <Button
                  className="min-h-12 w-full"
                  onClick={onRewrite}
                  disabled={busy || !content.trim() || !instruction.trim()}
                >
                  {rewriting ? (
                    <Loader2 className="mr-2 size-4 animate-spin" />
                  ) : (
                    <Wand2 className="mr-2 size-4" />
                  )}
                  {rewriting ? "書き直しています…" : "書き直す"}
                </Button>
              )}
            </div>
          ),
        },
      ]}
    />
  );
}
