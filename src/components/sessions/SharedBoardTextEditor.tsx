"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { BoardTimer } from "@/components/sessions/BoardTimer";
import { Loader2 } from "lucide-react";
import {
  BoardCommentComposer,
  BoardCommentList,
} from "@/components/sessions/BoardComments";
import { Button } from "@/components/ui/button";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import {
  BoardRemoteCaret,
  readRemoteCursor,
  type RemoteCursor,
} from "@/components/sessions/BoardRemoteCaret";
import type { AutosaveStatus } from "@/hooks/useAutosave";
import { authFetch } from "@/lib/api/client";
import { db } from "@/lib/firebase/config";
import {
  BOARD_TEXT_MAX,
  boardCharLimit,
  readBoardText,
  type BoardItem,
  type BoardText,
  type BoardTextEditor,
} from "@/lib/sessions/board";
import { BoardTextSync, type SaveResult } from "@/lib/sessions/board-text-sync";
import { mapCaret } from "@/lib/sessions/text-merge";

/** 打ち終わりから送るまで */
const DEBOUNCE_MS = 800;
/** 打ち続けていても、この間隔で送る（相手の画面に届くまでの最長の遅れ） */
const MAX_WAIT_MS = 2000;
/** 購読できない画面（ルールが無い・担当でない管理者）は、これで読み直して追う */
const POLL_MS = 3000;
const RETRY_MS = 3000;
/** 相手の直しが届いてから「書いています」を出しておく長さ */
const OTHER_ACTIVE_MS = 4000;
/** カーソルの位置を送る間隔（動かしている間） */
const CURSOR_MS = 700;

const OTHER_LABEL: Record<BoardTextEditor, string> = {
  student: "先生が書いています",
  teacher: "生徒が書いています",
};

/**
 * 授業の板の答案を、生徒と講師が同時に見て直す欄（Google ドキュメントのように）。
 * 問題ごとに作り直す（呼ぶ側で key に項目 id）。使い回すと前の問題の書きかけが次へ保存される。
 * 同期の決まりは BoardTextSync にある。
 */
export function SharedBoardTextEditor({
  sessionId,
  item,
  url,
  role,
  label,
  commentsUrl,
  flushRef,
}: {
  sessionId: string;
  item: BoardItem;
  /** 答案の読み書きの API（生徒用・講師用） */
  url: string;
  role: BoardTextEditor;
  label: string;
  /** 答案へのコメントの API（生徒用は読むだけ） */
  commentsUrl: string;
  /** 外から書きかけを送り切るとき（AI コーチに聞く前など）に呼ぶ */
  flushRef?: MutableRefObject<(() => Promise<void>) | null>;
}) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [status, setStatus] = useState<AutosaveStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [otherActive, setOtherActive] = useState(false);
  const [mergedBoth, setMergedBoth] = useState(false);
  const [otherCursor, setOtherCursor] = useState<RemoteCursor | null>(null);

  const syncRef = useRef<BoardTextSync | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelection = useRef<{
    start: number;
    end: number;
    scroll: number;
  } | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const otherTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstDirtyAt = useRef<number | null>(null);
  const running = useRef(false);
  const scheduleRef = useRef<() => void>(() => {});
  const lastSeenRev = useRef(0);
  const cursorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCursor = useRef("");

  // 相手の直しで文が変わったら、カーソルとスクロールを中身に合わせて戻す
  useLayoutEffect(() => {
    const sel = pendingSelection.current;
    const el = areaRef.current;
    if (!sel || !el) return;
    pendingSelection.current = null;
    el.setSelectionRange(sel.start, sel.end);
    el.scrollTop = sel.scroll;
  }, [text]);

  const replaceText = useCallback((next: string, conflict: boolean) => {
    const el = areaRef.current;
    if (el && document.activeElement === el) {
      pendingSelection.current = {
        start: mapCaret(el.value, next, el.selectionStart),
        end: mapCaret(el.value, next, el.selectionEnd),
        scroll: el.scrollTop,
      };
    }
    setText(next);
    if (conflict) setMergedBoth(true);
  }, []);

  const post = useCallback(
    async (value: string, baseRev: number): Promise<SaveResult> => {
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: value, baseRev }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        return { ok: false, current: readBoardText(json) };
      }
      if (!res.ok) throw new Error(json.error || "保存できませんでした");
      return { ok: true, text: readBoardText(json) };
    },
    [url]
  );

  const runFlush = useCallback(async (force = false) => {
    const sync = syncRef.current;
    if (!sync || running.current) return;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    // 変換中は送らない（確定したときに予約し直す）
    if (!sync.dirty || (sync.isComposing && !force)) return;
    running.current = true;
    firstDirtyAt.current = null;
    setStatus("saving");
    let failed = false;
    try {
      while (await sync.flush(force)) {
        /* 送っている間に打った分・当て直した分を送り切る */
      }
      if (!sync.dirty) {
        setStatus("saved");
        setLastSavedAt(new Date());
      }
    } catch {
      failed = true;
      setStatus("error");
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = setTimeout(() => scheduleRef.current(), RETRY_MS);
    } finally {
      running.current = false;
    }
    // 送っている間に打った分（そのときの予約は送信中で空振りしている）
    if (!failed && sync.dirty && !sync.isComposing) scheduleRef.current();
  }, []);

  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = () => runFlush(true);
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, runFlush]);

  const schedule = useCallback(() => {
    const now = Date.now();
    firstDirtyAt.current ??= now;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const wait = Math.max(
      0,
      Math.min(DEBOUNCE_MS, firstDirtyAt.current + MAX_WAIT_MS - now)
    );
    debounceTimer.current = setTimeout(() => void runFlush(), wait);
  }, [runFlush]);
  useEffect(() => {
    scheduleRef.current = schedule;
  }, [schedule]);

  const receive = useCallback(
    (remote: BoardText) => {
      const sync = syncRef.current;
      if (!sync) return;
      if (
        remote.rev > lastSeenRev.current &&
        remote.editor &&
        remote.editor !== role
      ) {
        setOtherActive(true);
        if (otherTimer.current) clearTimeout(otherTimer.current);
        otherTimer.current = setTimeout(
          () => setOtherActive(false),
          OTHER_ACTIVE_MS
        );
      }
      lastSeenRev.current = Math.max(lastSeenRev.current, remote.rev);
      sync.receive(remote);
    },
    [role]
  );

  // 自分のカーソルの位置を相手に見せる（同じ位置は送り直さない）
  const sendCursor = useCallback(
    (pos: number, before: string) => {
      const key = `${pos}|${before}`;
      if (key === lastCursor.current) return;
      lastCursor.current = key;
      void authFetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pos, before }),
      }).catch(() => {});
    },
    [url]
  );
  const reportCursor = useCallback(() => {
    if (cursorTimer.current) return;
    cursorTimer.current = setTimeout(() => {
      cursorTimer.current = null;
      const el = areaRef.current;
      if (!el || document.activeElement !== el) return;
      const pos = el.selectionEnd;
      sendCursor(pos, el.value.slice(Math.max(0, pos - 16), pos));
    }, CURSOR_MS);
  }, [sendCursor]);

  const fetchText = useCallback(async (): Promise<BoardText | null> => {
    try {
      const res = await authFetch(url);
      if (!res.ok) return null;
      return readBoardText(await res.json());
    } catch {
      return null;
    }
  }, [url]);

  const start = useCallback(
    (initial: BoardText | null) => {
      if (!initial) {
        setLoadError(true);
        return;
      }
      lastSeenRev.current = initial.rev;
      syncRef.current = new BoardTextSync(initial, {
        post,
        onReplace: replaceText,
      });
      setText(initial.text);
      setLoaded(true);
    },
    [post, replaceText]
  );

  useEffect(() => {
    let cancelled = false;
    void fetchText().then((initial) => {
      if (!cancelled) start(initial);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchText, start]);

  // 相手の直しを受け取る。購読を断られたら読み直しに切り替える
  useEffect(() => {
    if (!loaded) return;
    let stopped = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const poll = async () => {
      if (stopped) return;
      try {
        const res = await authFetch(url);
        if (res.ok) {
          const json = await res.json();
          receive(readBoardText(json));
          setOtherCursor(readRemoteCursor(json, role));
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
        doc(db, "sessions", sessionId, "boardTexts", item.id),
        (snap) => {
          attempt = 0;
          if (snap.exists()) {
            receive(readBoardText(snap.data()));
            setOtherCursor(readRemoteCursor(snap.data(), role));
          }
        },
        (err) => {
          if (stopped) return;
          if (err.code === "permission-denied") {
            void poll();
            return;
          }
          console.error("[SharedBoardTextEditor] snapshot error:", err);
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
  }, [loaded, sessionId, item.id, url, receive, role]);

  // 画面を離れる・タブが隠れる・問題が切り替わるときに送る（変換中でも送る）
  useEffect(() => {
    if (!loaded) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") void runFlush(true);
    };
    const onPageHide = () => void runFlush(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      void runFlush(true);
    };
  }, [loaded, runFlush]);

  useEffect(
    () => () => {
      for (const t of [debounceTimer, retryTimer, otherTimer, cursorTimer]) {
        if (t.current) clearTimeout(t.current);
      }
    },
    []
  );

  if (!loaded) {
    return loadError ? (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-destructive">答案を読み込めませんでした</span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setLoadError(false);
            void fetchText().then(start);
          }}
        >
          もう一度
        </Button>
      </div>
    ) : (
      <Loader2 className="text-muted-foreground size-4 animate-spin" />
    );
  }

  const limit = boardCharLimit(item);
  const inputId = `board-answer-${item.id}`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className="flex-1 font-semibold">
          {label}
        </label>
        {otherActive && (
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
            {OTHER_LABEL[role]}
          </span>
        )}
        {item.timer && <BoardTimer timer={item.timer} />}
        <span className="text-muted-foreground text-sm">
          {text.length}
          {limit ? ` / ${limit}` : ""}字
        </span>
      </div>
      <BoardCommentList
        sessionId={sessionId}
        itemId={item.id}
        url={commentsUrl}
        role={role}
        text={text}
        areaRef={areaRef}
      />
      <div className="relative">
        <textarea
          ref={areaRef}
          id={inputId}
          value={text}
          maxLength={BOARD_TEXT_MAX}
          onChange={(e) => {
            setText(e.target.value);
            syncRef.current?.setLocal(e.target.value);
            setMergedBoth(false);
            schedule();
            reportCursor();
          }}
          onSelect={reportCursor}
          onBlur={() => {
            if (cursorTimer.current) clearTimeout(cursorTimer.current);
            cursorTimer.current = null;
            sendCursor(-1, "");
          }}
          onCompositionStart={() => syncRef.current?.setComposing(true)}
          onCompositionEnd={(e) => {
            // 確定の文を先に渡してから、溜めていた相手の直しを当てる
            syncRef.current?.setLocal(e.currentTarget.value);
            syncRef.current?.setComposing(false);
            schedule();
          }}
          rows={12}
          className="bg-background w-full resize-y rounded-lg border-2 border-teal-700 px-4 py-3 text-base leading-loose focus:outline-none"
        />
        <BoardRemoteCaret
          areaRef={areaRef}
          text={text}
          cursor={otherCursor}
          label={role === "student" ? "先生" : "生徒"}
        />
      </div>
      {role === "teacher" && (
        <BoardCommentComposer
          itemId={item.id}
          url={commentsUrl}
          text={text}
          getRev={() => syncRef.current?.rev ?? 0}
          areaRef={areaRef}
        />
      )}
      {mergedBoth && (
        <p className="text-sm text-amber-800 dark:text-amber-300">
          同じ所を同時に直したので、両方の文を残しました
        </p>
      )}
      <DraftSaveIndicator
        variant="record"
        status={status}
        lastSavedAt={lastSavedAt}
        onRetry={() => void runFlush()}
      />
    </div>
  );
}
