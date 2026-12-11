"use client";

import { useEffect, useState, type MutableRefObject } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { Lightbulb, Loader2, Pause, Play, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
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
}: {
  messages: BoardCoachMessage[];
  you: string;
}) {
  if (messages.length === 0) return null;
  return (
    <ol className="max-h-72 space-y-2 overflow-y-auto">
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
  const draftKey = `board-coach-draft:${itemId}`;
  const [messages, setMessages] = useState<BoardCoachMessage[]>([]);
  const [question, setQuestion] = useState(() =>
    typeof window === "undefined" ? "" : (localStorage.getItem(draftKey) ?? "")
  );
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

  // 書きかけの質問は端末に残す（送るまで消えない）
  useEffect(() => {
    if (question) localStorage.setItem(draftKey, question);
    else localStorage.removeItem(draftKey);
  }, [draftKey, question]);

  async function send() {
    const q = question.trim();
    if (!q || sending || paused) return;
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
      setQuestion("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI コーチに聞けませんでした");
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
        <div className="flex items-end gap-2">
          <label htmlFor={`board-coach-${itemId}`} className="sr-only">
            AI コーチに聞く
          </label>
          <textarea
            id={`board-coach-${itemId}`}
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
            placeholder="AI コーチに聞く"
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
      )}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  );
}

interface TeacherHint {
  text: string;
  at: string;
}

/** 先生: 生徒と AI コーチのやりとりを見る・止める・ヒントを出す */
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
  const [hint, setHint] = useState<TeacherHint | null>(null);
  const [hintBusy, setHintBusy] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    // ヒントは先生だけの場所にあるので API で読む。購読できないときはやりとりもこれで追う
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
    fetchOnce()
      .then((j) => {
        if (!stopped && j?.hint) setHint(j.hint);
      })
      .catch(() => {});
    subscribe();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      unsub?.();
    };
  }, [sessionId, itemId, url]);

  async function makeHint() {
    setHintBusy(true);
    setHintError(null);
    try {
      const res = await authFetch(url, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "ヒントを作れませんでした");
      setHint(json.hint);
    } catch (e) {
      setHintError(e instanceof Error ? e.message : "ヒントを作れませんでした");
    } finally {
      setHintBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-sm font-semibold">AI コーチ</h3>
        <Button
          size="sm"
          variant="outline"
          disabled={hintBusy}
          onClick={() => void makeHint()}
        >
          {hintBusy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Lightbulb className="size-4" />
          )}
          ヒント
        </Button>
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
      {hint && (
        <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm dark:bg-amber-950/40">
          <div className="text-muted-foreground mb-0.5 text-xs font-semibold">
            先生へのヒント
          </div>
          <p className="leading-relaxed whitespace-pre-wrap">{hint.text}</p>
        </div>
      )}
      {hintError && <p className="text-destructive text-sm">{hintError}</p>}
      <MessageList messages={messages} you="生徒" />
    </div>
  );
}
