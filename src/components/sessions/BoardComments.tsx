"use client";

import { useEffect, useState, type RefObject } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { Loader2, MessageSquarePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { authFetch } from "@/lib/api/client";
import { db } from "@/lib/firebase/config";
import {
  BOARD_COMMENT_MAX,
  locateAnchor,
  makeAnchor,
  readBoardComment,
  type BoardComment,
  type CommentAnchor,
} from "@/lib/sessions/board-comment";
import type { BoardTextEditor } from "@/lib/sessions/board";

/** 購読できない画面（担当でない管理者など）は、これで読み直して追う */
const POLL_MS = 5000;

function useBoardComments(sessionId: string, itemId: string, url: string) {
  const [comments, setComments] = useState<BoardComment[]>([]);
  useEffect(() => {
    let stopped = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const sortSet = (list: BoardComment[]) =>
      setComments(
        [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      );
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await authFetch(url);
        if (res.ok) {
          const json = await res.json();
          if (!stopped) sortSet(json.comments ?? []);
        }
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
        query(
          collection(db, "sessions", sessionId, "boardComments"),
          where("itemId", "==", itemId)
        ),
        (snap) => {
          attempt = 0;
          sortSet(
            snap.docs
              .map((d) => readBoardComment(d.id, d.data()))
              .filter((c): c is BoardComment => c !== null)
          );
        },
        (err) => {
          if (stopped) return;
          if (err.code === "permission-denied") {
            void poll();
            return;
          }
          console.error("[BoardComments] snapshot error:", err);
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
  return [comments, setComments] as const;
}

const short = (s: string, n = 30) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 答案への先生のコメント（一覧） */
export function BoardCommentList({
  sessionId,
  itemId,
  url,
  role,
  text,
  areaRef,
}: {
  sessionId: string;
  itemId: string;
  url: string;
  role: BoardTextEditor;
  text: string;
  areaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [comments, setComments] = useBoardComments(sessionId, itemId, url);
  const [removing, setRemoving] = useState<string | null>(null);

  if (comments.length === 0) return null;

  function select(c: BoardComment) {
    const range = locateAnchor(text, c.anchor);
    const el = areaRef.current;
    if (!range || !el) return;
    el.focus();
    el.setSelectionRange(range.start, range.end);
  }

  async function remove(id: string) {
    setRemoving(id);
    try {
      const res = await authFetch(`${url}/${id}`, { method: "DELETE" });
      if (res.ok) setComments((list) => list.filter((c) => c.id !== id));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <ul className="space-y-2" aria-label="先生のコメント">
      {comments.map((c) => {
        const found = locateAnchor(text, c.anchor) !== null;
        return (
          <li
            key={c.id}
            className="flex items-start gap-2.5 rounded-lg bg-amber-50 px-3 py-2 dark:bg-amber-950/40"
          >
            <span className="mt-0.5 shrink-0 rounded bg-amber-700 px-1.5 text-xs font-bold text-white">
              先生
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              {found ? (
                <button
                  type="button"
                  onClick={() => select(c)}
                  className="text-muted-foreground block text-left text-xs underline decoration-dotted underline-offset-2"
                >
                  「{short(c.anchor.quote)}」
                </button>
              ) : (
                <span className="text-muted-foreground block text-xs">
                  この文は消されました（「{short(c.anchor.quote, 20)}」）
                </span>
              )}
              <p className="text-sm whitespace-pre-wrap">{c.body}</p>
            </div>
            {role === "teacher" && (
              <Button
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                aria-label="コメントを取り消す"
                disabled={removing === c.id}
                onClick={() => void remove(c.id)}
              >
                {removing === c.id ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <X className="size-3.5" />
                )}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 講師が答案の選んだ文にコメントを付ける。
 * 書きかけはこの端末に残す（送るまで消えない）。
 */
export function BoardCommentComposer({
  itemId,
  url,
  text,
  getRev,
  areaRef,
}: {
  itemId: string;
  url: string;
  text: string;
  getRev: () => number;
  areaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const draftKey = `board-comment-draft:${itemId}`;
  const [selection, setSelection] = useState<{
    start: number;
    end: number;
  } | null>(null);
  // 開いた時点の引用を使う（書いている間に答案が直されても、選んだ文がずれない）
  const [frozen, setFrozen] = useState<CommentAnchor | null>(null);
  const open = frozen !== null;
  const [body, setBody] = useState(() =>
    typeof window === "undefined" ? "" : (localStorage.getItem(draftKey) ?? "")
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 答案の欄で選んでいる範囲を追う（欄の外を押しても選んだ範囲は残す）
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const update = () => {
      if (document.activeElement !== el) return;
      setSelection(
        el.selectionEnd > el.selectionStart
          ? { start: el.selectionStart, end: el.selectionEnd }
          : null
      );
    };
    document.addEventListener("selectionchange", update);
    return () => document.removeEventListener("selectionchange", update);
  }, [areaRef]);

  useEffect(() => {
    if (body) localStorage.setItem(draftKey, body);
    else localStorage.removeItem(draftKey);
  }, [draftKey, body]);

  const live = selection
    ? makeAnchor(text, selection.start, selection.end, getRev())
    : null;
  const anchor = frozen ?? live;

  async function send() {
    if (!anchor || !body.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: body.trim(), anchor }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(json.error || "コメントを付けられませんでした");
      setBody("");
      setFrozen(null);
      setSelection(null);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "コメントを付けられませんでした"
      );
    } finally {
      setSending(false);
    }
  }

  if (!open) {
    return (
      <Button
        size="sm"
        variant="outline"
        disabled={!anchor}
        // 押したときに答案の欄の選択が外れないよう、フォーカスを移さない
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setFrozen(live)}
      >
        <MessageSquarePlus className="size-4" />
        選んだ文にコメント
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/40">
      <div className="text-muted-foreground text-xs">
        「{short(frozen.quote)}」
      </div>
      <label htmlFor={`board-comment-${itemId}`} className="sr-only">
        コメント
      </label>
      <textarea
        id={`board-comment-${itemId}`}
        value={body}
        maxLength={BOARD_COMMENT_MAX}
        onChange={(e) => setBody(e.target.value)}
        rows={2}
        autoFocus
        className="bg-background w-full resize-y rounded-md border px-3 py-2 text-base sm:text-sm"
      />
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          disabled={!anchor || !body.trim() || sending}
          onClick={() => void send()}
        >
          {sending && <Loader2 className="size-4 animate-spin" />}
          送る
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setFrozen(null)}>
          閉じる
        </Button>
        {error && <span className="text-destructive text-sm">{error}</span>}
      </div>
    </div>
  );
}
