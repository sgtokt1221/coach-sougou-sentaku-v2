"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { authFetch } from "@/lib/api/client";
import {
  ChatPanel,
  type ChatPanelMessage,
} from "@/components/shared/ChatPanel";
import type { ResearchCurriculum } from "@/lib/types/research";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { cn } from "@/lib/utils";

interface Decided {
  domain: string;
  theme: string;
  goal: string;
}

/**
 * 生徒がセッション画面で探究分野を決める問答UI。
 * AIとの対話で分野/テーマ/ゴールを決め、決定したら draft 保存する。
 * 実際のカリキュラム生成は講師が初回セッションで行う。
 */
export function StudentResearchDecide() {
  const [messages, setMessages] = useState<ChatPanelMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [suggested, setSuggested] = useState<string[]>([]);
  /** サーバーが採番する会話ID。次のターンに渡して同じ会話へ追記させる */
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [decided, setDecided] = useState<Decided | null>(null);

  const restoreDraft = useCallback(
    (saved: {
      messages: ChatPanelMessage[];
      input: string;
      suggested: string[];
    }) => {
      setMessages(saved.messages);
      setInput(saved.input);
      setSuggested(saved.suggested);
    },
    []
  );
  const decisionDraft = usePersistentDraft({
    key: "research-theme-decision",
    value: { messages, input, suggested },
    onRestore: restoreDraft,
    hasContent: (saved) =>
      saved.input.trim().length > 0 || saved.messages.length > 0,
  });

  // 既に draft があれば「決定済み」を表示
  useEffect(() => {
    (async () => {
      try {
        const res = await authFetch("/api/research/curriculum");
        if (!res.ok) return;
        const cur = (await res.json()) as ResearchCurriculum | null;
        if (cur && cur.status === "draft" && cur.theme) {
          setDecided({ domain: cur.domain, theme: cur.theme, goal: cur.goal });
        }
      } catch {
        /* noop */
      }
    })();
  }, []);

  const send = async (text: string) => {
    const msg = text.trim();
    if (!msg || sending) return;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((m) => [...m, { role: "user", content: msg }]);
    setInput("");
    setSuggested([]);
    setSending(true);
    try {
      const res = await authFetch("/api/research/curriculum/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg, history, conversationId }),
      });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setMessages((m) => [
        ...m,
        { role: "assistant", content: data.aiMessage ?? "" },
      ]);
      if (data.conversationId) setConversationId(data.conversationId);
      setSuggested(
        Array.isArray(data.suggestedDomains) ? data.suggestedDomains : []
      );
      if (data.isReady && data.decided) {
        await saveDecision(data.decided);
      }
    } catch {
      toast.error("対話に失敗しました");
    } finally {
      setSending(false);
    }
  };

  const saveDecision = async (d: Decided) => {
    try {
      const res = await authFetch("/api/research/curriculum/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(d),
      });
      if (!res.ok) throw new Error();
      setDecided(d);
      await decisionDraft.clearDraft();
      toast.success("探究テーマが決まりました");
    } catch {
      toast.error("保存に失敗しました");
    }
  };

  const field = (label: string, value?: string) => (
    <div className="space-y-1">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p
        className={cn(
          "bg-muted/60 rounded-xl px-3 py-2.5",
          !value && "text-muted-foreground"
        )}
      >
        {value || "まだ"}
      </p>
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <main className="bg-card overflow-hidden rounded-2xl">
        <div className="flex items-center gap-3 bg-teal-700 px-4 py-2.5 text-white sm:px-5">
          <span className="flex-1 font-bold">
            {decided
              ? "探究するテーマが決まりました"
              : "探究するテーマを決めよう"}
          </span>
          <span className="text-sm opacity-90">
            {decisionDraft.status === "saved"
              ? "保存済み"
              : decisionDraft.status === "saving"
                ? "保存中"
                : decisionDraft.status === "error"
                  ? "保存できませんでした"
                  : ""}
          </span>
        </div>
        <div className="p-3 sm:p-4">
          <ChatPanel
            className="h-[55vh] border-0 shadow-none"
            messages={messages}
            loading={sending}
            input={input}
            onInputChange={setInput}
            onSend={() => send(input)}
            emptyHint="最近「面白い」「気になる」と思ったことは何ですか？身近なことで大丈夫です。"
            footer={
              suggested.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {suggested.map((d) => (
                    <button
                      key={d}
                      type="button"
                      className="hover:bg-muted h-10 rounded-full border px-4 text-sm"
                      onClick={() => send(`「${d}」に興味があります`)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              ) : undefined
            }
          />
        </div>
      </main>
      <aside className="bg-card h-fit space-y-3 rounded-2xl p-4">
        <h2 className="text-base font-bold">決まったこと</h2>
        {field("分野", decided?.domain)}
        {field("テーマ", decided?.theme)}
        {field("ゴール", decided?.goal)}
        {decided && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => {
              setDecided(null);
              setMessages([]);
            }}
          >
            決め直す
          </Button>
        )}
      </aside>
    </div>
  );
}
