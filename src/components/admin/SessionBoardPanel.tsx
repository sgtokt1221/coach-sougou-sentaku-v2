"use client";

import { useEffect, useState } from "react";
import { Loader2, MonitorUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authFetch } from "@/lib/api/client";
import { useAuthSWR } from "@/lib/api/swr";
import {
  activeBoardItem,
  BOARD_KIND_LABELS,
  type SessionBoardState,
} from "@/lib/sessions/board";

interface BoardQuestion {
  id: string;
  type: "essay" | "interview";
  title: string;
  usage: "lesson" | "homework" | "extra";
}

interface BoardResponse {
  board: SessionBoardState | null;
  questions: BoardQuestion[];
}

const USAGE_LABELS: Record<BoardQuestion["usage"], string> = {
  lesson: "授業",
  extra: "予備",
  homework: "宿題",
};

/** 授業中、類題を生徒の画面に出す・下げる */
export function SessionBoardPanel({
  sessionId,
  active,
}: {
  sessionId: string;
  active: boolean;
}) {
  const { data, error, isLoading, mutate } = useAuthSWR<BoardResponse>(
    `/api/admin/sessions/${sessionId}/board`
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // 「準備」で類題を直してから戻ってきたときに読み直す（タブは取り外さないため）
  useEffect(() => {
    if (active) void mutate();
  }, [active, mutate]);

  async function send(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setActionError(null);
    try {
      const res = await authFetch(`/api/admin/sessions/${sessionId}/board`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(json.error || "生徒の画面を変えられませんでした");
      await mutate((prev) => (prev ? { ...prev, board: json.board } : prev), {
        revalidate: false,
      });
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "生徒の画面を変えられませんでした"
      );
    } finally {
      setBusy(null);
    }
  }

  const board = data?.board ?? null;
  const shown = activeBoardItem(board);
  const questions = data?.questions ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MonitorUp className="size-4" />
          生徒の画面
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            読み込み中
          </div>
        ) : error ? (
          <div className="flex items-center gap-3 text-sm">
            <span className="text-destructive">読み込めませんでした</span>
            <Button size="sm" variant="outline" onClick={() => void mutate()}>
              もう一度
            </Button>
          </div>
        ) : (
          <>
            {shown ? (
              <div className="flex flex-wrap items-start gap-3 rounded-lg bg-teal-50 px-4 py-3 dark:bg-teal-950/40">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-teal-800 dark:text-teal-300">
                    表示中・{BOARD_KIND_LABELS[shown.kind]}
                  </div>
                  <p className="mt-1 text-base font-semibold">{shown.prompt}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void send("hide", { action: "hide" })}
                >
                  {busy === "hide" && (
                    <Loader2 className="size-4 animate-spin" />
                  )}
                  下げる
                </Button>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                何も出していません
              </p>
            )}

            {questions.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                類題はまだありません
              </p>
            ) : (
              <ul className="divide-y">
                {questions.map((q) => {
                  const isShown =
                    shown?.source.questionId === q.id &&
                    shown.prompt === q.title;
                  return (
                    <li key={q.id} className="flex items-center gap-3 py-2.5">
                      <span className="bg-muted text-muted-foreground shrink-0 rounded px-1.5 py-0.5 text-xs">
                        {q.type === "interview" ? "面接" : "小論文"}・
                        {USAGE_LABELS[q.usage]}
                      </span>
                      <span className="min-w-0 flex-1 text-sm">{q.title}</span>
                      <Button
                        size="sm"
                        variant={isShown ? "secondary" : "default"}
                        disabled={busy !== null || isShown}
                        onClick={() =>
                          void send(q.id, { action: "show", questionId: q.id })
                        }
                      >
                        {busy === q.id && (
                          <Loader2 className="size-4 animate-spin" />
                        )}
                        {isShown ? "表示中" : "出す"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
            {actionError && (
              <p className="text-destructive text-sm">{actionError}</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
