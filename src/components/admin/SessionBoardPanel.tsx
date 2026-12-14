"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, MonitorUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SharedBoardTextEditor } from "@/components/sessions/SharedBoardTextEditor";
import { TeacherBoardCoach } from "@/components/sessions/BoardCoach";
import {
  NewBoardDocumentDialog,
  type BoardTarget,
} from "@/components/admin/NewBoardDocumentDialog";
import {
  SubmissionPreviewDialog,
  type PreviewTarget,
} from "@/components/admin/SubmissionPreviewDialog";
import { authFetch } from "@/lib/api/client";
import { SegmentControl } from "@/components/shared/SegmentControl";
import { SkillRankBadge } from "@/components/skill-check/SkillRankBadge";
import { DocumentTotalScoreInline } from "@/components/documents/DocumentTotalScore";
import { InterviewsSection } from "@/components/admin/InterviewsSection";
import {
  DocumentsSection,
  getDeadlineBadge,
} from "@/components/admin/DocumentsSection";
import { scoreToSkillRank } from "@/lib/history-rank";
import type { DocumentScoreFields } from "@/lib/documents/score-axes";
import type { EssayListItem } from "@/lib/types/admin";
import { useAuthSWR } from "@/lib/api/swr";
import {
  activeBoardItem,
  boardCharLimit,
  BOARD_TIMER_MINUTES,
  boardItemLabel,
  isWritableItem,
  type BoardItem,
  type BoardText,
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
  texts: Record<string, BoardText>;
  documents: BoardDocument[];
  targets?: BoardTarget[];
}

interface BoardDocument {
  id: string;
  label: string;
  universityName: string;
  facultyName: string;
  wordCount: number;
  type: string;
  aiScore?: DocumentScoreFields;
  deadline?: string;
  submissionPlanned?: boolean;
}

const PAST_ANSWERS_POLL_MS = 5000;

function timeLabel(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" });
}

/** 生徒の答案（読むだけ） */
function StudentAnswer({ item, text }: { item: BoardItem; text?: BoardText }) {
  const limit = boardCharLimit(item);
  if (!text?.text) {
    return <p className="text-muted-foreground text-sm">まだ書いていません</p>;
  }
  return (
    <div className="space-y-1">
      <div className="text-muted-foreground flex gap-3 text-xs">
        <span>
          {text.text.length}
          {limit ? ` / ${limit}` : ""}字
        </span>
        <span>{timeLabel(text.updatedAt)}</span>
      </div>
      <p className="bg-background max-h-80 overflow-y-auto rounded-md px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap">
        {text.text}
      </p>
    </div>
  );
}

/** 授業中、類題を生徒の画面に出す・下げる */
export function SessionBoardPanel({
  sessionId,
  studentId,
  active,
  essays,
}: {
  sessionId: string;
  studentId: string;
  active: boolean;
  /** 添削履歴（生徒詳細で読んだもの） */
  essays: EssayListItem[];
}) {
  const [listTab, setListTab] = useState<"documents" | "essays" | "interviews">(
    "documents"
  );
  // 下げた小論文があれば読み直す（下げる直前に生徒が打った分は、下げたあとに届く）
  const { data, error, isLoading, mutate } = useAuthSWR<BoardResponse>(
    `/api/admin/sessions/${sessionId}/board`,
    {
      refreshInterval: (latest) =>
        active &&
        latest?.board?.items.some(
          (i) => isWritableItem(i) && i.id !== latest.board?.activeItemId
        )
          ? PAST_ANSWERS_POLL_MS
          : 0,
    }
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [creating, setCreating] = useState(false);
  // 書類の「確認」は生徒詳細と同じ窓（承認・差し戻し・AI添削・版の履歴）で開く
  const openDocumentRef = useRef<((docId: string) => void) | null>(null);

  // 「振り返り」から戻ってきたときに読み直す（タブは取り外さないため）
  useEffect(() => {
    if (active) void mutate();
  }, [active, mutate]);

  async function send(key: string, body: Record<string, unknown>) {
    setBusy(key);
    setActionError(null);
    setApplied(null);
    try {
      const res = await authFetch(`/api/admin/sessions/${sessionId}/board`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(json.error || "生徒の画面を変えられませんでした");
      if (body.action === "saveRewriteAsNew") {
        setApplied(String(body.itemId));
        return;
      }
      // 下げた問題の答案（書いた答案）も読み直す
      await mutate((prev) => (prev ? { ...prev, board: json.board } : prev));
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "生徒の画面を変えられませんでした"
      );
    } finally {
      setBusy(null);
    }
  }

  // 書類を新しく作って、そのまま生徒の画面に出す
  async function createDocument(
    input: Record<string, unknown>
  ): Promise<boolean> {
    setBusy("createDocument");
    setActionError(null);
    try {
      const res = await authFetch(`/api/admin/sessions/${sessionId}/board`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "createDocument", ...input }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "書類を作れませんでした");
      setCreating(false);
      await mutate();
      return true;
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "書類を作れませんでした");
      setCreating(false);
      return false;
    } finally {
      setBusy(null);
    }
  }

  const board = data?.board ?? null;
  const shown = activeBoardItem(board);
  // 添削・面接の結果を生徒の画面に出す（出しているものは「表示中」）
  const resultButton = (kind: "essay" | "interview", resultId: string) => {
    const isShown =
      (kind === "essay" &&
        shown?.source.type === "essayResult" &&
        shown.source.essayId === resultId) ||
      (kind === "interview" &&
        shown?.source.type === "interviewResult" &&
        shown.source.interviewId === resultId);
    const key = `result-${resultId}`;
    return (
      <Button
        size="sm"
        variant={isShown ? "secondary" : "outline"}
        disabled={busy !== null || isShown}
        onClick={() =>
          void send(key, { action: "showResult", kind, id: resultId })
        }
      >
        {busy === key && <Loader2 className="size-4 animate-spin" />}
        {isShown ? "表示中" : "出す"}
      </Button>
    );
  };
  const texts = data?.texts ?? {};
  const documents = data?.documents ?? [];
  const isRewrite = (i: BoardItem) =>
    i.source.type === "document" && i.source.mode === "rewrite";
  // 白紙から書き直した文は、元の書類を変えずに新しい書類として残す
  const applyControl = (i: BoardItem) =>
    isRewrite(i) && (
      <span className="flex items-center gap-2">
        {applied === i.id && (
          <span className="text-sm text-teal-800 dark:text-teal-300">
            新しい書類に保存しました
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null}
          onClick={() =>
            void send(`apply-${i.id}`, {
              action: "saveRewriteAsNew",
              itemId: i.id,
            })
          }
        >
          {busy === `apply-${i.id}` && (
            <Loader2 className="size-4 animate-spin" />
          )}
          新しい書類として保存
        </Button>
      </span>
    );
  // 下げた問題に書いた答案もあとから読めるように残す
  const pastAnswers = (board?.items ?? []).filter(
    (i) => i.id !== shown?.id && isWritableItem(i) && texts[i.id]?.text
  );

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
                    表示中・{boardItemLabel(shown)}
                  </div>
                  <p className="mt-1 text-base font-semibold whitespace-pre-wrap">
                    {shown.prompt}
                  </p>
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
                {isWritableItem(shown) && (
                  <div className="flex basis-full flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground mr-1 text-xs font-semibold">
                      制限時間
                    </span>
                    {BOARD_TIMER_MINUTES.map((m) => (
                      <Button
                        key={m}
                        size="sm"
                        variant={
                          shown.timer?.minutes === m ? "default" : "outline"
                        }
                        className="h-8 px-2.5"
                        disabled={busy !== null}
                        onClick={() =>
                          void send(`timer-${m}`, {
                            action: "timer",
                            itemId: shown.id,
                            minutes: m,
                          })
                        }
                      >
                        {busy === `timer-${m}` && (
                          <Loader2 className="size-4 animate-spin" />
                        )}
                        {m}分
                      </Button>
                    ))}
                    {shown.timer && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2.5"
                        disabled={busy !== null}
                        onClick={() =>
                          void send("timer-off", {
                            action: "timer",
                            itemId: shown.id,
                            minutes: null,
                          })
                        }
                      >
                        なし
                      </Button>
                    )}
                  </div>
                )}
                {isWritableItem(shown) && (
                  <div className="basis-full space-y-2">
                    <SharedBoardTextEditor
                      key={shown.id}
                      sessionId={sessionId}
                      item={shown}
                      url={`/api/admin/sessions/${sessionId}/board/items/${shown.id}/text`}
                      commentsUrl={`/api/admin/sessions/${sessionId}/board/items/${shown.id}/comments`}
                      role="teacher"
                      label={shown.kind === "document" ? "本文" : "生徒の答案"}
                    />
                    {applyControl(shown)}
                    <TeacherBoardCoach
                      key={`coach-${shown.id}`}
                      sessionId={sessionId}
                      itemId={shown.id}
                    />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">
                何も出していません
              </p>
            )}

            <SegmentControl
              value={listTab}
              onChange={(v) => setListTab(v as typeof listTab)}
              options={[
                { id: "documents", label: "出願書類" },
                { id: "essays", label: "添削" },
                { id: "interviews", label: "面接" },
              ]}
              fullWidth
              size="sm"
            />
            {listTab === "essays" &&
              (essays.length === 0 ? (
                <p className="text-muted-foreground py-4 text-center text-sm">
                  添削履歴なし
                </p>
              ) : (
                <ul className="divide-y">
                  {essays.map((e) => {
                    const max = e.scoreMaximum ?? 50;
                    return (
                      <li
                        key={e.id}
                        className="flex flex-wrap items-center gap-2 py-2.5"
                      >
                        <span className="line-clamp-2 min-w-0 flex-1 text-sm">
                          {e.topic ||
                            `${e.targetUniversity} ${e.targetFaculty}`}
                          <span className="text-muted-foreground ml-2 text-xs">
                            {new Date(e.submittedAt).toLocaleDateString(
                              "ja-JP"
                            )}
                          </span>
                        </span>
                        {e.scores && (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-sm font-semibold tabular-nums">
                              {e.scores.total}
                              <span className="text-muted-foreground text-xs">
                                /{max}
                              </span>
                            </span>
                            <SkillRankBadge
                              rank={scoreToSkillRank(e.scores.total, max)}
                              size="sm"
                              animate={false}
                            />
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setPreview({ kind: "essay", id: e.id })
                          }
                        >
                          確認
                        </Button>
                        {e.scores && resultButton("essay", e.id)}
                      </li>
                    );
                  })}
                </ul>
              ))}
            {listTab === "interviews" && (
              <InterviewsSection
                studentId={studentId}
                embedded
                rowAction={(interviewId) =>
                  resultButton("interview", interviewId)
                }
              />
            )}
            {listTab === "documents" && (
              <div className="space-y-1">
                <div className="flex items-center justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => setCreating(true)}
                  >
                    新規作成
                  </Button>
                </div>
                <ul className="divide-y">
                  {documents.map((d) => {
                    const shownMode =
                      shown?.source.type === "document" &&
                      shown.source.documentId === d.id
                        ? shown.source.mode
                        : null;
                    return (
                      <li
                        key={d.id}
                        className="flex flex-wrap items-center gap-2 py-2.5"
                      >
                        <span className="min-w-0 flex-1 text-sm">
                          {d.label}
                          <span className="text-muted-foreground ml-2 text-xs">
                            {[d.universityName, d.facultyName]
                              .filter(Boolean)
                              .join(" ")}
                            ・{d.wordCount}字
                          </span>
                        </span>
                        {d.submissionPlanned && (
                          <Badge className="text-[10px]">提出予定</Badge>
                        )}
                        {d.deadline && (
                          <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                            {new Date(d.deadline).toLocaleDateString("ja-JP", {
                              month: "numeric",
                              day: "numeric",
                            })}
                            まで
                            {getDeadlineBadge(d.deadline)}
                          </span>
                        )}
                        {d.aiScore && (
                          <DocumentTotalScoreInline
                            scores={d.aiScore}
                            documentType={d.type}
                          />
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openDocumentRef.current?.(d.id)}
                        >
                          確認
                        </Button>
                        {(() => {
                          // 書類は「一緒に直す」だけ（白紙から書き直すのはやめた）
                          const key = `${d.id}-edit`;
                          const isShown = shownMode === "edit";
                          return (
                            <Button
                              size="sm"
                              variant={isShown ? "secondary" : "outline"}
                              disabled={busy !== null || isShown}
                              onClick={() =>
                                void send(key, {
                                  action: "showDocument",
                                  documentId: d.id,
                                  mode: "edit",
                                })
                              }
                            >
                              {busy === key && (
                                <Loader2 className="size-4 animate-spin" />
                              )}
                              {isShown ? "表示中" : "一緒に直す"}
                            </Button>
                          );
                        })()}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {pastAnswers.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">書いた答案</h3>
                {pastAnswers.map((i) => (
                  <details key={i.id} className="bg-muted rounded-lg px-4 py-2">
                    <summary className="cursor-pointer text-sm">
                      {i.kind === "document"
                        ? `${boardItemLabel(i)}・${i.prompt.split("\n")[0]}`
                        : i.prompt}
                    </summary>
                    <div className="mt-2 space-y-2">
                      <StudentAnswer item={i} text={texts[i.id]} />
                      {applyControl(i)}
                    </div>
                  </details>
                ))}
              </div>
            )}
            {actionError && (
              <p className="text-destructive text-sm">{actionError}</p>
            )}
          </>
        )}
      </CardContent>
      <DocumentsSection studentId={studentId} openRef={openDocumentRef} />
      <NewBoardDocumentDialog
        open={creating}
        sessionId={sessionId}
        targets={data?.targets ?? []}
        busy={busy === "createDocument"}
        onClose={() => setCreating(false)}
        onCreate={createDocument}
      />
      <SubmissionPreviewDialog
        studentId={studentId}
        target={preview}
        onClose={() => setPreview(null)}
      />
    </Card>
  );
}
