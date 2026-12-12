"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import {
  Lightbulb,
  Loader2,
  Pause,
  Play,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authFetch } from "@/lib/api/client";
import { db } from "@/lib/firebase/config";
import {
  BOARD_COACH_QUESTION_MAX,
  readBoardCoach,
  type BoardCoachMessage,
} from "@/lib/sessions/board";

/** 購読できない画面（ルールの反映前・担当でない管理者）は、これで読み直して追う */
const POLL_MS = 5000;

function MessageList({
  messages,
  you,
  pane = false,
}: {
  messages: BoardCoachMessage[];
  you: string;
  /** チャットの画面として、空でも決まった高さで出し、新しい返事まで送る */
  pane?: boolean;
}) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (pane && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [pane, messages.length]);
  if (messages.length === 0 && !pane) return null;
  return (
    <ol
      ref={ref}
      className={
        pane
          ? "bg-background h-[min(26rem,calc(100dvh-24rem))] min-h-48 space-y-2 overflow-y-auto rounded-lg border p-2"
          : "max-h-72 space-y-2 overflow-y-auto"
      }
    >
      {messages.map((m, i) => (
        <li
          key={i}
          className={
            m.role === "user"
              ? "bg-background ml-8 rounded-lg px-3 py-2 text-sm"
              : "mr-8 rounded-lg bg-sky-100 px-3 py-2 text-sm dark:bg-sky-950/50"
          }
        >
          <div className="text-muted-foreground mb-0.5 text-xs font-semibold">
            {m.role === "user" ? you : "AI コーチ"}
          </div>
          <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
        </li>
      ))}
    </ol>
  );
}

/** 質問の欄と「聞く」を横に並べる（生徒・先生とも同じ形）。書きかけは端末に残す */
function AskBox({
  id,
  draftKey,
  placeholder,
  sending,
  onSend,
}: {
  id: string;
  draftKey: string;
  placeholder: string;
  sending: boolean;
  /** 送れたら true（欄を空にする） */
  onSend: (question: string) => Promise<boolean>;
}) {
  const [question, setQuestion] = useState(() =>
    typeof window === "undefined" ? "" : (localStorage.getItem(draftKey) ?? "")
  );
  useEffect(() => {
    if (question) localStorage.setItem(draftKey, question);
    else localStorage.removeItem(draftKey);
  }, [draftKey, question]);
  async function send() {
    const q = question.trim();
    if (!q || sending) return;
    if (await onSend(q)) setQuestion("");
  }
  return (
    <div className="flex items-end gap-2">
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <textarea
        id={id}
        value={question}
        maxLength={BOARD_COACH_QUESTION_MAX}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey) &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            void send();
          }
        }}
        rows={2}
        placeholder={placeholder}
        className="bg-background min-w-0 flex-1 resize-y rounded-md border px-3 py-2 text-base sm:text-sm"
      />
      <Button
        size="sm"
        disabled={!question.trim() || sending}
        onClick={() => void send()}
      >
        {sending ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <Send className="size-4" />
        )}
        聞く
      </Button>
    </div>
  );
}

/** 生徒: 授業中に AI コーチに聞く */
export function StudentBoardCoach({
  sessionId,
  itemId,
  paused,
  flushRef,
}: {
  sessionId: string;
  itemId: string;
  paused: boolean;
  /** 聞く前に答案の書きかけを送り切る（AI がいまの本文を読めるように） */
  flushRef: MutableRefObject<(() => Promise<void>) | null>;
}) {
  const url = `/api/student/sessions/${sessionId}/board/items/${itemId}/coach`;
  const [messages, setMessages] = useState<BoardCoachMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    authFetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!stopped && j) setMessages(readBoardCoach(j));
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [url]);

  async function send(q: string): Promise<boolean> {
    if (paused) return false;
    setSending(true);
    setError(null);
    try {
      await flushRef.current?.().catch(() => {});
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "AI コーチに聞けませんでした");
      setMessages(readBoardCoach(json));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI コーチに聞けませんでした");
      return false;
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">AI コーチ</h3>
      <MessageList messages={messages} you="あなた" />
      {paused ? (
        <p className="text-muted-foreground text-sm">
          先生が AI コーチを止めています
        </p>
      ) : (
        <AskBox
          id={`board-coach-${itemId}`}
          draftKey={`board-coach-draft:${itemId}`}
          placeholder="AI コーチに聞く"
          sending={sending}
          onSend={send}
        />
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  );
}

/** 先生: 生徒と AI コーチのやりとりを見る・止める */
export function TeacherBoardCoach({
  sessionId,
  itemId,
  paused,
  pauseBusy,
  onTogglePause,
}: {
  sessionId: string;
  itemId: string;
  paused: boolean;
  pauseBusy: boolean;
  onTogglePause: () => void;
}) {
  const url = `/api/admin/sessions/${sessionId}/board/items/${itemId}/coach`;
  const [messages, setMessages] = useState<BoardCoachMessage[]>([]);

  useEffect(() => {
    let stopped = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    // 購読できないとき（担当でない管理者など）は API で読み直して追う
    const fetchOnce = async () => {
      const res = await authFetch(url);
      if (!res.ok) return null;
      return res.json();
    };
    const poll = async () => {
      if (stopped) return;
      try {
        const j = await fetchOnce();
        if (!stopped && j) setMessages(readBoardCoach(j));
      } catch {
        /* 次の回でまた読む */
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    const subscribe = () => {
      if (!db) {
        void poll();
        return;
      }
      unsub = onSnapshot(
        doc(db, "sessions", sessionId, "boardCoach", itemId),
        (snap) => {
          attempt = 0;
          setMessages(readBoardCoach(snap.data()));
        },
        (err) => {
          if (stopped) return;
          if (err.code === "permission-denied") {
            void poll();
            return;
          }
          console.error("[TeacherBoardCoach] snapshot error:", err);
          timer = setTimeout(
            subscribe,
            Math.min(60_000, 2_000 * 2 ** attempt++)
          );
        }
      );
    };
    subscribe();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      unsub?.();
    };
  }, [sessionId, itemId, url]);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">生徒の AI コーチ</h3>
        <Button
          size="sm"
          variant={paused ? "default" : "outline"}
          disabled={pauseBusy}
          onClick={onTogglePause}
        >
          {pauseBusy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : paused ? (
            <Play className="size-4" />
          ) : (
            <Pause className="size-4" />
          )}
          {paused ? "AI コーチを動かす" : "AI コーチを止める"}
        </Button>
      </div>
      <MessageList messages={messages} you="生徒" />
    </div>
  );
}

/**
 * 先生: 授業中に AI に相談する（うまく教えるため。生徒には見えない）。
 * 右下の球のボタンで開け閉めする。閉じても取り外さない（打ちかけの相談と会話を残す）。
 */
export function TeacherConsult({ sessionId }: { sessionId: string }) {
  const url = `/api/admin/sessions/${sessionId}/board/consult`;
  const [open, setOpen] = useConsultOpen();
  const [messages, setMessages] = useState<BoardCoachMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelId = `teacher-consult-panel-${sessionId}`;
  const inputId = `teacher-consult-${sessionId}`;

  useEffect(() => {
    let stopped = false;
    authFetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!stopped && j) setMessages(readBoardCoach(j));
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [url]);

  async function ask(question: string): Promise<boolean> {
    setSending(true);
    setError(null);
    try {
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "AI に相談できませんでした");
      setMessages(readBoardCoach(json));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI に相談できませんでした");
      return false;
    } finally {
      setSending(false);
    }
  }

  const show = (v: boolean) => {
    setOpen(v);
    if (v)
      requestAnimationFrame(() => document.getElementById(inputId)?.focus());
  };

  return (
    <>
      <section
        id={panelId}
        aria-label="AI に相談"
        aria-hidden={!open}
        inert={!open}
        onKeyDown={(e) => {
          if (e.key === "Escape") show(false);
        }}
        className={cn(
          "bg-background fixed right-4 z-40 w-[min(24rem,calc(100vw-2rem))] origin-bottom-right space-y-2 rounded-2xl border p-3 shadow-2xl transition-[opacity,transform] duration-200 sm:right-6",
          "bottom-[calc(var(--app-bottom-nav-offset,0px)+6rem)]",
          open
            ? "translate-y-0 scale-100 opacity-100"
            : "pointer-events-none translate-y-2 scale-95 opacity-0"
        )}
      >
        <div className="flex items-center gap-2">
          <h3 className="mr-auto text-sm font-semibold">AI に相談</h3>
          <Button
            size="sm"
            variant="outline"
            disabled={sending}
            onClick={() => void ask(HINT_QUESTION)}
          >
            <Lightbulb className="size-4" />
            ヒント
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="閉じる"
            onClick={() => show(false)}
          >
            <X className="size-4" />
          </Button>
        </div>
        <MessageList messages={messages} you="先生" pane />
        <AskBox
          id={inputId}
          draftKey={`teacher-consult-draft:${sessionId}`}
          placeholder="AI に相談"
          sending={sending}
          onSend={ask}
        />
        {error && <p className="text-destructive text-sm">{error}</p>}
      </section>
      <button
        type="button"
        aria-label={open ? "AI に相談を閉じる" : "AI に相談"}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => show(!open)}
        className="consult-orb fixed right-4 bottom-[calc(var(--app-bottom-nav-offset,0px)+1.25rem)] z-40 sm:right-6"
      >
        {sending ? (
          <Loader2 className="relative size-6 animate-spin" />
        ) : open ? (
          <X className="relative size-6" />
        ) : (
          <Sparkles className="relative size-6" />
        )}
      </button>
    </>
  );
}

const CONSULT_OPEN_KEY = "teacher-consult-open";

/** 相談の窓の開け閉め（端末ごとに覚える。初めては閉じておく） */
function useConsultOpen() {
  // 授業の回を読み込んでから描く部品なので、最初からブラウザの値を読める
  const [open, setOpen] = useState(
    () =>
      typeof window !== "undefined" &&
      localStorage.getItem(CONSULT_OPEN_KEY) === "1"
  );
  const set = (v: boolean) => {
    localStorage.setItem(CONSULT_OPEN_KEY, v ? "1" : "0");
    setOpen(v);
  };
  return [open, set] as const;
}

/** 「ヒント」で送る相談（ほかの相談と同じ経路を通す） */
const HINT_QUESTION =
  "いまの本文を見て、次に生徒に投げかけるとよい問いを2つか3つ、ねらいを添えて出してください。";
