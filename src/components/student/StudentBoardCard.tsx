"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { AutosaveConflictError, useAutosave } from "@/hooks/useAutosave";
import { authFetch } from "@/lib/api/client";
import { useSessionBoard } from "@/lib/hooks/useSessionBoard";
import {
  activeBoardItem,
  BOARD_KIND_LABELS,
  BOARD_TEXT_MAX,
  boardCharLimit,
  type BoardItem,
  type BoardText,
} from "@/lib/sessions/board";

/** 打ち続けていても、この間隔で送る（先生の画面に届くまでの最長の遅れ） */
const MAX_WAIT_MS = 2000;

/**
 * 出された小論文の問題への答案。問題ごとに作り直す（key に項目 id）。
 * 使い回すと、問題を切り替えた瞬間に前の問題の書きかけが次の問題へ保存される。
 * 読み込んだ後はサーバーの値で入力欄を書き換えない（打っている文・日本語変換を壊さない）。
 */
function BoardAnswer({
  sessionId,
  item,
}: {
  sessionId: string;
  item: BoardItem;
}) {
  const url = `/api/student/sessions/${sessionId}/board/items/${item.id}/text`;
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const revRef = useRef(0);

  const load = useCallback(async (): Promise<BoardText | null> => {
    setLoadError(false);
    try {
      const res = await authFetch(url);
      if (!res.ok) throw new Error();
      const json = (await res.json()) as BoardText;
      revRef.current = json.rev;
      return json;
    } catch {
      setLoadError(true);
      return null;
    }
  }, [url]);

  useEffect(() => {
    let cancelled = false;
    void load().then((json) => {
      if (cancelled || !json) return;
      setText(json.text);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const save = useCallback(
    async (value: string) => {
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: value, baseRev: revRef.current }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) throw new AutosaveConflictError();
      if (!res.ok) throw new Error(json.error || "保存できませんでした");
      revRef.current = json.rev;
    },
    [url]
  );

  const autosave = useAutosave(text, save, { delay: 800, enabled: loaded });
  const { dirty, flush, resetBaseline } = autosave;

  // 打ち続けている間も、最長2秒ごとに送る（打ち終わりを待つと先生の画面に出ない）
  useEffect(() => {
    if (!dirty) return;
    const timer = setInterval(() => void flush(), MAX_WAIT_MS);
    return () => clearInterval(timer);
  }, [dirty, flush]);

  // 衝突したら、この画面の文は保存せずに最新を読み直す（本人が押したときだけ）
  async function reload() {
    const json = await load();
    if (!json) return;
    setText(json.text);
    resetBaseline(json.text);
  }

  const limit = boardCharLimit(item.prompt);
  const inputId = `board-answer-${item.id}`;

  if (!loaded) {
    return loadError ? (
      <div className="flex items-center gap-3 text-sm">
        <span className="text-destructive">答案を読み込めませんでした</span>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void load().then((json) => {
              if (!json) return;
              setText(json.text);
              setLoaded(true);
            })
          }
        >
          もう一度
        </Button>
      </div>
    ) : (
      <Loader2 className="text-muted-foreground size-4 animate-spin" />
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <label htmlFor={inputId} className="flex-1 font-semibold">
          あなたの答案
        </label>
        <span className="text-muted-foreground text-sm">
          {text.length}
          {limit ? ` / ${limit}` : ""}字
        </span>
      </div>
      <textarea
        id={inputId}
        value={text}
        maxLength={BOARD_TEXT_MAX}
        onChange={(e) => setText(e.target.value)}
        rows={12}
        className="bg-background w-full resize-y rounded-lg border-2 border-teal-700 px-4 py-3 text-base leading-loose focus:outline-none"
      />
      <DraftSaveIndicator
        variant="record"
        status={autosave.status}
        lastSavedAt={autosave.lastSavedAt}
        onRetry={() => void autosave.retry()}
        onReload={() => void reload()}
      />
    </div>
  );
}

/** 授業中に先生が出した問題。出していないときは何も出さない */
export function StudentBoardCard({ sessionId }: { sessionId: string }) {
  const item = activeBoardItem(useSessionBoard(sessionId));
  if (!item) return null;
  return (
    <section className="space-y-4 rounded-xl bg-slate-100 px-5 py-4 dark:bg-slate-800">
      <div aria-live="polite">
        <div className="text-muted-foreground text-sm font-semibold">
          {BOARD_KIND_LABELS[item.kind]}
        </div>
        <p className="mt-1 text-lg leading-relaxed font-bold whitespace-pre-wrap">
          {item.prompt}
        </p>
      </div>
      {item.kind === "essay" && (
        <BoardAnswer key={item.id} sessionId={sessionId} item={item} />
      )}
    </section>
  );
}
