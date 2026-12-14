"use client";

import { useSWRConfig } from "swr";
import { useEffect, useState, useCallback } from "react";
import { useRouter, useParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Video,
  Check,
  Share2,
  XCircle,
  User,
  AlertCircle,
  BarChart3,
  FileText,
  Loader2,
  ArrowLeft,
  MoreHorizontal,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { splitScheduledAt } from "@/lib/sessions/schedule";
import { lessonTimeRange, useRooms } from "@/components/admin/lesson-ui";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { authFetch } from "@/lib/api/client";
import type {
  Session,
  SessionStatus,
  SessionKind,
  SessionSubmission,
  GroupSessionFields,
} from "@/lib/types/session";
import {
  SESSION_TYPE_LABELS,
  SESSION_STATUS_LABELS,
  SESSION_KIND_LABELS,
  SESSION_KIND_CREATE_OPTIONS,
  kindToTypeResearch,
  typeResearchToKind,
} from "@/lib/types/session";

type GroupSession = Session & GroupSessionFields;
import type { StudentDetail } from "@/lib/types/admin";
import { LessonPrepSection } from "@/components/admin/LessonPrepSection";
import { ManualSummaryCard } from "@/components/admin/ManualSummaryCard";
import { SessionNotesCard } from "@/components/admin/SessionNotesCard";
import { SessionPracticeQuestionsCard } from "@/components/admin/SessionPracticeQuestionsCard";
import { SessionStudentDossier } from "@/components/admin/SessionStudentDossier";
import { SessionTranscriptCard } from "@/components/admin/SessionTranscriptCard";
import { PreviousSessionDebriefCard } from "@/components/admin/PreviousSessionDebriefCard";
import { useCallDock } from "@/components/call/CallDock";
import {
  LessonRecorderSlot,
  useLessonRecorder,
} from "@/components/call/LessonRecorderHost";
import { SessionWeaknessPanel } from "@/components/admin/SessionWeaknessPanel";
import { CoachingReviewSection } from "@/components/admin/CoachingReviewSection";
import { SessionJudgmentCard } from "@/components/admin/SessionJudgmentCard";
import { SessionBoardPanel } from "@/components/admin/SessionBoardPanel";
import { TeacherConsult } from "@/components/sessions/BoardCoach";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  LazyKeepTabsContent,
  useVisitedTabs,
} from "@/components/ui/tabs";
import { SessionReportDialog } from "@/components/admin/SessionReportDialog";
import { AdminResearchSession } from "@/components/admin/AdminResearchSession";
import { StartCallButton } from "@/components/call/StartCallButton";
import { PresenceDot } from "@/components/sessions/LessonPresenceBanner";
import {
  useLessonPresence,
  useLessonPresenceBeat,
} from "@/lib/hooks/useLessonPresence";

const STATUS_VARIANT: Record<
  SessionStatus,
  "default" | "secondary" | "outline" | "destructive"
> = {
  scheduled: "outline",
  in_progress: "default",
  completed: "secondary",
  cancelled: "destructive",
  ended: "secondary",
};

/**
 * 満点は答案ごとに違う（口頭試問型は専門知識を合計に入れるので60）。
 * 40/30 の絶対値で色を決めると、口頭試問型だけ甘く出る。割合で見る。
 */
function scoreColor(total: number, max = 50): string {
  const pct = max > 0 ? (total / max) * 100 : 0;
  if (pct >= 80) return "text-emerald-600 dark:text-emerald-400";
  if (pct >= 60) return "text-amber-600 dark:text-amber-400";
  return "text-rose-600 dark:text-rose-400";
}

type Stage = "class" | "board" | "review";
const STAGES: { value: Stage; label: string }[] = [
  { value: "class", label: "授業" },
  { value: "board", label: "生徒の画面" },
  { value: "review", label: "振り返り" },
];
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
/** "12/12(土)" */
function shortDayLabel(date: string): string {
  const w = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${WEEKDAYS[w]})`;
}

function stageForStatus(status?: SessionStatus): Stage {
  return status === "completed" ? "review" : "class";
}

export default function AdminSessionDetailPage() {
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const [session, setSession] = useState<Session | null>(null);
  const { mutate: mutateSwr } = useSWRConfig();
  const [stageChoice, setStageChoice] = useState<{
    status: SessionStatus;
    stage: Stage;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [patchError, setPatchError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const rooms = useRooms();

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [studentLoading, setStudentLoading] = useState(false);
  const [studentError, setStudentError] = useState(false);

  // Group review submissions
  const [submissions, setSubmissions] = useState<SessionSubmission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = useState(false);
  const [submissionUpdating, setSubmissionUpdating] = useState<string | null>(
    null
  );

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`/api/sessions/${id}`);
      if (!res.ok) throw new Error();
      const data: Session = await res.json();
      setSession(data);
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Load submissions for group review sessions
  useEffect(() => {
    if (!session || session.type !== "group_review") return;

    setSubmissionsLoading(true);
    authFetch(`/api/sessions/${id}/submissions`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data: SessionSubmission[] = await res.json();
        setSubmissions(data);
      })
      .catch(() => {
        setSubmissions([]);
      })
      .finally(() => {
        setSubmissionsLoading(false);
      });
  }, [session, id]);

  useEffect(() => {
    const sid = session?.studentId;
    if (!sid || session?.type === "group_review") return;

    setStudentLoading(true);
    setStudentError(false);
    // 生徒詳細を取得 (status に依らず常時表示)
    (async () => {
      try {
        const detailRes = await authFetch(`/api/admin/students/${sid}`);
        if (!detailRes.ok) throw new Error();
        setStudent((await detailRes.json()) as StudentDetail);
      } catch {
        setStudentError(true);
      } finally {
        setStudentLoading(false);
      }
    })();
  }, [session?.studentId, session?.type]);

  /**
   * 状態・種類・共有などの操作。応答の文書をそのまま入れても、入力欄は
   * 打っている途中なら取り込まない（useVersionedField が版で判断する）。
   */
  async function patchSession(updates: Partial<Session>) {
    setSaving(true);
    setPatchError(null);
    try {
      const res = await authFetch(`/api/sessions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error();
      const data: Session = await res.json();
      setSession(data);
    } catch {
      setPatchError("変更を保存できませんでした。もう一度お試しください");
    } finally {
      setSaving(false);
    }
  }

  async function toggleSubmissionSelection(
    submissionId: string,
    selected: boolean
  ) {
    setSubmissionUpdating(submissionId);
    try {
      const res = await authFetch(
        `/api/sessions/${id}/submissions/${submissionId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selectedByTeacher: selected }),
        }
      );
      if (!res.ok) throw new Error();

      // Update local state
      setSubmissions((prev) =>
        prev.map((sub) =>
          sub.id === submissionId
            ? { ...sub, selectedByTeacher: selected }
            : sub
        )
      );
    } catch {
      // silent
    } finally {
      setSubmissionUpdating(null);
    }
  }

  // 開くタブは授業の状態で決める。講師が選んだタブは、状態が変わるまでそのまま
  const stage: Stage =
    stageChoice && stageChoice.status === session?.status
      ? stageChoice.stage
      : stageForStatus(session?.status);
  // 一度開いたタブは隠すだけにする（書きかけの入力を消さない）
  const visitedStages = useVisitedTabs(stage);
  // 授業の画面を開いている間は、生徒に「先生が入った」を知らせる。生徒が入っていればしるしを出す
  useLessonPresenceBeat(session?.studentId ? session.id : null);
  const dock = useCallDock();
  // 授業の録音はアプリの外側で持つ（録音中に別の画面へ移っても止めない）。画面には置き場だけを出す
  useLessonRecorder(
    session && !(session.isResearch && session.type !== "group_review")
      ? {
          sessionId: id,
          role: "teacher",
          session,
          onSessionUpdate: setSession,
          // オンラインの回は通話に入ってから録る
          allowStart:
            session.format !== "online" || dock.sessionId === session.id,
        }
      : null
  );
  const studentIn = useLessonPresence().some(
    (e) => e.sessionId === session?.id
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 text-center">
        <p className="text-muted-foreground">セッションが見つかりません</p>
        <Button
          variant="outline"
          className="mt-4"
          onClick={() => router.push("/admin/sessions")}
        >
          一覧に戻る
        </Button>
      </div>
    );
  }

  // 授業形態。Meet をやめたので format が唯一の正本。未設定は対面として扱う
  const isOnline = session.format === "online";
  /** 共有できる中身があるか。空の報告書を共有しても生徒の画面には何も出ない */
  const hasSummary = Boolean(
    session.summary &&
    (session.summary.overview?.trim() ||
      (session.summary.topicsDiscussed?.length ?? 0) > 0 ||
      (session.summary.actionItems?.length ?? 0) > 0 ||
      (session.summary.strengths?.length ?? 0) > 0 ||
      (session.summary.improvements?.length ?? 0) > 0)
  );

  // 探究授業セッション（生徒が講師に教える回）は専用レイアウトにする
  const isResearchSession =
    !!session.isResearch && session.type !== "group_review";

  // UI 上の種別（type + isResearch を1軸に射影）。レガシー type は面談へ寄せて非表示にする。
  const currentKind = typeResearchToKind(session.type, session.isResearch);
  // group_review は作成対象外だが、既存セッションの表示・保持のため選択肢に加える。
  // 過去の模擬面接の回も、今の種別を選択肢に残す
  const kindOptions: SessionKind[] = SESSION_KIND_CREATE_OPTIONS.includes(
    currentKind
  )
    ? SESSION_KIND_CREATE_OPTIONS
    : [...SESSION_KIND_CREATE_OPTIONS, currentKind];

  // 基本情報 + 操作 (1 対 1 は左カラム先頭、グループは単一カラム先頭で共用)
  const basicInfoCard = (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">基本情報</CardTitle>
          <div className="flex items-center gap-1.5">
            {session.status === "cancelled" &&
              session.absenceReportedBy === "student" && (
                <span className="text-[11px] text-rose-600">生徒から連絡</span>
              )}
            <Badge variant={STATUS_VARIANT[session.status]}>
              {SESSION_STATUS_LABELS[session.status]}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          {session.type !== "group_review" && (
            <div>
              <span className="text-muted-foreground">生徒名:</span>{" "}
              <Link
                href={`/admin/students/${session.studentId}`}
                className="text-primary font-medium underline-offset-4 hover:underline"
              >
                {session.studentName}
              </Link>
            </div>
          )}
          <div>
            <span className="text-muted-foreground">講師名:</span>{" "}
            <span className="font-medium">{session.teacherName}</span>
          </div>
          <div>
            <span className="text-muted-foreground">タイプ:</span>{" "}
            {session.type === "group_review" ? (
              <Badge variant="outline" className="ml-1 text-xs">
                {session.isResearch
                  ? "探究授業"
                  : SESSION_TYPE_LABELS[session.type]}
              </Badge>
            ) : (
              <select
                className="ml-1 rounded-md border px-2 py-1 text-xs"
                value={currentKind}
                onChange={(e) => {
                  const { type, isResearch } = kindToTypeResearch(
                    e.target.value as SessionKind
                  );
                  patchSession({ type, isResearch });
                }}
                disabled={saving}
              >
                {kindOptions.map((k) => (
                  <option key={k} value={k}>
                    {SESSION_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <span className="text-muted-foreground">日時:</span>{" "}
            <span className="font-medium">
              {new Date(session.scheduledAt).toLocaleString("ja-JP")}
            </span>
          </div>
          {session.duration && (
            <div>
              <span className="text-muted-foreground">時間:</span>{" "}
              <span className="font-medium">{session.duration}分</span>
            </div>
          )}
          {session.type !== "group_review" && (
            <div>
              <span className="text-muted-foreground">形態:</span>{" "}
              <Badge
                variant="outline"
                className={`ml-1 text-xs ${
                  isOnline
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300"
                }`}
              >
                {isOnline ? "オンライン" : "対面"}
              </Badge>
            </div>
          )}

          {/* Group review specific fields */}
          {session.type === "group_review" && (
            <>
              {(session as GroupSession).theme && (
                <div>
                  <span className="text-muted-foreground">テーマ:</span>{" "}
                  <span className="font-medium">
                    {(session as GroupSession).theme}
                  </span>
                </div>
              )}
              {(session as GroupSession).targetWeakness && (
                <div>
                  <span className="text-muted-foreground">対象の弱点:</span>{" "}
                  <span className="font-medium">
                    {(session as GroupSession).targetWeakness}
                  </span>
                </div>
              )}
              <div className="sm:col-span-2">
                <span className="text-muted-foreground">提出期限:</span>{" "}
                <span className="font-medium">
                  {new Date(
                    (session as GroupSession).submissionDeadline
                  ).toLocaleString("ja-JP")}
                </span>
              </div>
            </>
          )}
        </div>

        {/* オンラインの回はアプリ内で通話する。Meet は使わない */}
        {isOnline && session.studentId && (
          <>
            <Separator />
            <div className="flex flex-wrap items-center gap-2">
              <Video className="size-4 shrink-0 text-emerald-600" />
              <span className="min-w-0 flex-1 text-sm">オンライン授業</span>
              <StartCallButton
                participantUids={[session.studentId]}
                sessionId={session.id}
                label="通話を始める"
              />
            </div>
          </>
        )}

        {/* 操作 (旧「ステータス変更」を統合) */}
        <Separator />
        <div className="flex flex-wrap gap-2">
          {session.status === "scheduled" && (
            <Button
              size="sm"
              variant="destructive"
              onClick={() => patchSession({ status: "cancelled" })}
              disabled={saving}
            >
              <XCircle className="mr-1 size-4" />
              欠席にする
            </Button>
          )}
          {session.status === "cancelled" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                patchSession({
                  status: "scheduled",
                  absenceReportedBy: null,
                  absenceReportedAt: null,
                } as unknown as Partial<Session>)
              }
              disabled={saving}
            >
              <Check className="mr-1 size-4" />
              出席に戻す
            </Button>
          )}
          {(isResearchSession || session.type === "group_review") && (
            <Button
              size="sm"
              variant={session.sharedWithStudent ? "secondary" : "outline"}
              onClick={() =>
                patchSession({ sharedWithStudent: !session.sharedWithStudent })
              }
              // 共有中の取り消しはいつでもできる
              disabled={saving || (!session.sharedWithStudent && !hasSummary)}
            >
              <Share2 className="mr-1 size-4" />
              {session.sharedWithStudent ? "報告書を共有中" : "報告書を共有"}
            </Button>
          )}
          {session.type !== "group_review" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReportOpen(true)}
            >
              <BarChart3 className="mr-1 size-4" />
              成長レポート
            </Button>
          )}
        </div>
        {patchError && <p className="text-sm text-rose-600">{patchError}</p>}
      </CardContent>
    </Card>
  );

  // メモ (1 対 1 は右カラム末尾、グループは単一カラム末尾で共用)
  const memoCard = (
    <SessionNotesCard
      sessionId={id}
      notes={session.notes}
      version={session.fieldVersions?.notes}
    />
  );

  // 1 対 1: 上の帯（生徒・日時・始める・段階のタブ）＋授業の中身＋右に生徒情報。
  // 探究授業も同じ帯（始める・段階のタブは無く、中身は専用の画面）
  if (session.type !== "group_review") {
    const date = splitScheduledAt(session.scheduledAt)?.date;
    const roomName =
      !isOnline && session.roomId
        ? rooms.find((r) => r.id === session.roomId)?.name
        : undefined;
    return (
      <Tabs
        className="block"
        value={stage}
        onValueChange={(v) =>
          setStageChoice({ status: session.status, stage: v as Stage })
        }
      >
        <header className="bg-background border-b lg:sticky lg:top-0 lg:z-20">
          <div className="mx-auto max-w-[1360px] px-4 pt-4 lg:px-8">
            <div className="flex flex-wrap items-start gap-3">
              <Button
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
                aria-label="戻る"
                onClick={() => router.back()}
              >
                <ArrowLeft className="size-5" />
              </Button>
              <div className="flex min-w-0 flex-[1_1_200px] flex-col gap-1">
                <h1 className="truncate text-2xl leading-tight font-bold">
                  <Link
                    href={`/admin/students/${session.studentId}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {session.studentName}
                  </Link>
                </h1>
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  {date && (
                    <span>
                      {shortDayLabel(date)} {lessonTimeRange(session)}
                    </span>
                  )}
                  <span>・{SESSION_KIND_LABELS[currentKind]}</span>
                  <span>・{isOnline ? "オンライン" : "対面"}</span>
                  {roomName && <span>・{roomName}</span>}
                  {session.teacherName && <span>・{session.teacherName}</span>}
                  <Badge variant={STATUS_VARIANT[session.status]}>
                    {SESSION_STATUS_LABELS[session.status]}
                  </Badge>
                  {session.status === "cancelled" &&
                    session.absenceReportedBy === "student" && (
                      <span className="text-rose-600">生徒から連絡</span>
                    )}
                  {studentIn && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                      <PresenceDot className="bg-emerald-500" />
                      生徒が入っています
                    </span>
                  )}
                </div>
              </div>
              {/* スマホは「…」を名前の行に残し、始めるボタンを次の行へ回す */}
              <div className="order-last flex w-full flex-wrap items-start justify-end gap-2 sm:order-none sm:ml-auto sm:w-auto">
                {/* オンラインの回はアプリ内で通話して録る */}
                {isOnline &&
                  session.studentId &&
                  session.status !== "cancelled" && (
                    <StartCallButton
                      participantUids={[session.studentId]}
                      sessionId={session.id}
                      label="通話を始める"
                    />
                  )}
                {!isResearchSession && (
                  <LessonRecorderSlot sessionId={id} role="teacher" />
                )}
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-10"
                      aria-label="その他の操作"
                    />
                  }
                >
                  <MoreHorizontal className="size-5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      種類を変える
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuRadioGroup
                        value={currentKind}
                        onValueChange={(v) => {
                          const { type, isResearch } = kindToTypeResearch(
                            v as SessionKind
                          );
                          void patchSession({ type, isResearch });
                        }}
                      >
                        {kindOptions.map((k) => (
                          <DropdownMenuRadioItem
                            closeOnClick
                            key={k}
                            value={k}
                            disabled={saving}
                          >
                            {SESSION_KIND_LABELS[k]}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuItem onClick={() => setReportOpen(true)}>
                    <BarChart3 className="size-4" />
                    成長レポート
                  </DropdownMenuItem>
                  {isResearchSession && (
                    <DropdownMenuItem
                      // 共有中の取り消しはいつでもできる
                      disabled={
                        saving || (!session.sharedWithStudent && !hasSummary)
                      }
                      onClick={() =>
                        void patchSession({
                          sharedWithStudent: !session.sharedWithStudent,
                        })
                      }
                    >
                      <Share2 className="size-4" />
                      {session.sharedWithStudent
                        ? "報告書の共有をやめる"
                        : "報告書を共有"}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  {session.status === "scheduled" && (
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={saving}
                      onClick={() => void patchSession({ status: "cancelled" })}
                    >
                      <XCircle className="size-4" />
                      欠席にする
                    </DropdownMenuItem>
                  )}
                  {session.status === "cancelled" && (
                    <DropdownMenuItem
                      disabled={saving}
                      onClick={() =>
                        void patchSession({
                          status: "scheduled",
                          absenceReportedBy: null,
                          absenceReportedAt: null,
                        } as unknown as Partial<Session>)
                      }
                    >
                      <Check className="size-4" />
                      出席に戻す
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {patchError && (
              <p className="mt-2 text-sm text-rose-600">{patchError}</p>
            )}
            {!isResearchSession && (
              <TabsList className="mt-3 flex h-auto w-full justify-start gap-2 overflow-x-auto bg-transparent p-0 pb-3">
                {STAGES.map((s) => (
                  <TabsTrigger
                    key={s.value}
                    value={s.value}
                    className="bg-muted h-11 max-w-36 min-w-28 flex-1 rounded-lg text-sm data-active:bg-slate-900 data-active:font-bold data-active:text-white dark:data-active:bg-slate-100 dark:data-active:text-slate-900"
                  >
                    {s.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            )}
            {isResearchSession && <div className="pb-4" />}
          </div>
        </header>

        {isResearchSession ? (
          <div className="isolate mx-auto max-w-[1360px] space-y-6 px-4 py-6 lg:px-8">
            <AdminResearchSession
              sessionId={id}
              studentId={session.studentId}
              studentName={session.studentName}
              initialComment={session.researchTeacherComment}
              onSaveComment={(c) => patchSession({ researchTeacherComment: c })}
              savingComment={saving}
            />
            {memoCard}
          </div>
        ) : (
          // isolate: 中の札・つまみの z-index を貼り付けた帯より上に出さない
          <div className="isolate mx-auto grid max-w-[1360px] items-start gap-6 px-4 py-6 lg:px-8 xl:grid-cols-[minmax(0,1fr)_380px]">
            {/* min-w-0: グリッド子が中の長文・図で膨らむのを防ぐ */}
            <div className="min-w-0">
              <LazyKeepTabsContent
                value="class"
                visited={visitedStages.has("class")}
                className="space-y-6 pt-2"
              >
                {/* 授業の前も最中も同じ画面。引き継ぎ→台本→課題→メモ（生徒の画面と類題は隣のタブ） */}
                <PreviousSessionDebriefCard sessionId={id} />
                <LessonPrepSection
                  sessionId={id}
                  plan={session.prepPlan}
                  version={session.fieldVersions?.prepPlan}
                  hasPracticeQuestions={
                    (session.practiceQuestions?.length ?? 0) > 0
                  }
                  onGenerated={({ prepPlan, practiceQuestions, updatedAt }) => {
                    // 台本と一緒に作った類題を、「生徒の画面」のタブにも出す
                    void mutateSwr(`/api/admin/sessions/${id}/board`);
                    setSession((prev) =>
                      prev
                        ? {
                            ...prev,
                            prepPlan,
                            practiceQuestions,
                            fieldVersions: {
                              ...prev.fieldVersions,
                              ...(updatedAt
                                ? {
                                    prepPlan: updatedAt,
                                    practiceQuestions: updatedAt,
                                  }
                                : {}),
                            },
                          }
                        : prev
                    );
                  }}
                />
                {session.studentId && (
                  <SessionWeaknessPanel studentId={session.studentId} />
                )}
                {memoCard}
              </LazyKeepTabsContent>
              {/* 生徒に出す問題と、生徒が書いている答案。類題もここから出す */}
              <LazyKeepTabsContent
                value="board"
                visited={visitedStages.has("board")}
                className="space-y-6 pt-2"
              >
                {session.studentId && !session.isResearch && (
                  <SessionBoardPanel
                    sessionId={id}
                    studentId={session.studentId}
                    active={stage === "board"}
                    essays={student?.essays ?? []}
                  />
                )}
                {session.studentId && (
                  <SessionPracticeQuestionsCard
                    sessionId={id}
                    studentId={session.studentId}
                    questions={session.practiceQuestions ?? []}
                    version={session.fieldVersions?.practiceQuestions}
                  />
                )}
              </LazyKeepTabsContent>
              <LazyKeepTabsContent
                value="review"
                visited={visitedStages.has("review")}
                className="space-y-6 pt-2"
              >
                <SessionJudgmentCard
                  sessionId={id}
                  canJudge={
                    !!session.prepPlan &&
                    (session.lessonTranscript?.segments?.length ?? 0) > 0
                  }
                  hasPlan={!!session.prepPlan}
                />
                {/* 指導のまとめ・AI の書き換え案・授業の振り返りを1か所に（版で取り込む） */}
                <CoachingReviewSection
                  sessionId={id}
                  studentId={session.studentId}
                  debrief={session.debrief}
                  debriefVersion={session.fieldVersions?.debrief}
                />
                <ManualSummaryCard
                  sessionId={id}
                  summary={session.summary}
                  version={session.fieldVersions?.summary}
                  sharedWithStudent={session.sharedWithStudent}
                  sharedSummary={session.sharedSummary}
                  reportSharedAt={session.sharedReport?.sharedAt}
                  onShare={(share) =>
                    patchSession({ sharedWithStudent: share })
                  }
                />
                <SessionTranscriptCard transcript={session.lessonTranscript} />
              </LazyKeepTabsContent>
            </div>
            <aside className="min-w-0 space-y-6">
              {studentLoading ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <User className="size-4" />
                      生徒情報
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <Skeleton className="h-20 w-full" />
                    <Skeleton className="h-[280px] w-full" />
                    <Skeleton className="h-40 w-full" />
                  </CardContent>
                </Card>
              ) : studentError || !student ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <User className="size-4" />
                      生徒情報
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-sm">
                      <AlertCircle className="size-8" />
                      <p>生徒データの取得に失敗しました</p>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <SessionStudentDossier
                  studentId={session.studentId}
                  detail={student}
                />
              )}
            </aside>
          </div>
        )}

        {/* 先生の AI 相談。右下の球で開け閉めする（授業・振り返りのどちらでも） */}
        {session.studentId && <TeacherConsult sessionId={id} />}

        {session.studentId && (
          <SessionReportDialog
            studentId={session.studentId}
            sessionId={id}
            open={reportOpen}
            onOpenChange={setReportOpen}
          />
        )}
      </Tabs>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <PageHeader title="セッション詳細" backAction={() => router.back()} />

      {/* グループ添削: 1 カラム */}
      <>
        {basicInfoCard}
        {/* Group Review Submissions */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">提出された小論文</CardTitle>
          </CardHeader>
          <CardContent>
            {submissionsLoading ? (
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
                  <Skeleton key={i} className="h-24 w-full" />
                ))}
              </div>
            ) : submissions.length === 0 ? (
              <div className="py-8 text-center">
                <FileText className="text-muted-foreground mx-auto mb-2 size-8" />
                <p className="text-muted-foreground mb-1 text-sm">
                  まだ提出された小論文がありません
                </p>
                <p className="text-muted-foreground text-xs">
                  提出期限:{" "}
                  {(session as GroupSession).submissionDeadline
                    ? new Date(
                        (session as GroupSession).submissionDeadline
                      ).toLocaleString("ja-JP")
                    : "未設定"}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Stats */}
                <div className="text-muted-foreground flex items-center gap-4 border-b pb-2 text-sm">
                  <span>
                    総提出数:{" "}
                    <strong className="text-foreground">
                      {submissions.length}件
                    </strong>
                  </span>
                  <span>
                    選択済み:{" "}
                    <strong className="text-foreground">
                      {submissions.filter((s) => s.selectedByTeacher).length}件
                    </strong>
                  </span>
                  {(session as GroupSession).submissionDeadline && (
                    <span>
                      期限:{" "}
                      {new Date(
                        (session as GroupSession).submissionDeadline
                      ).toLocaleString("ja-JP")}
                    </span>
                  )}
                </div>

                {/* Submissions List */}
                <div className="space-y-3">
                  {submissions
                    .sort((a, b) => b.voteCount - a.voteCount) // Sort by votes descending
                    .map((submission) => (
                      <div
                        key={submission.id}
                        className={`rounded-lg border p-4 ${
                          submission.selectedByTeacher
                            ? "border-primary bg-primary/5"
                            : "border-border"
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex-1 space-y-2">
                            <div className="flex items-center gap-2">
                              <Badge variant="secondary" className="text-xs">
                                {submission.anonymousLabel}
                              </Badge>
                              {submission.topic && (
                                <Badge variant="outline" className="text-xs">
                                  {submission.topic}
                                </Badge>
                              )}
                            </div>

                            {submission.scores?.total && (
                              <div className="flex items-center gap-2">
                                <span className="text-muted-foreground text-xs">
                                  スコア:
                                </span>
                                <span
                                  className={`font-medium ${scoreColor(submission.scores.total, submission.scoreMaximum ?? 50)}`}
                                >
                                  {submission.scores.total}/
                                  {submission.scoreMaximum ?? 50}
                                </span>
                              </div>
                            )}

                            <div className="text-muted-foreground flex items-center gap-4 text-xs">
                              <span>👍 {submission.voteCount} votes</span>
                              <span>
                                {new Date(
                                  submission.createdAt
                                ).toLocaleDateString("ja-JP")}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant={
                                submission.selectedByTeacher
                                  ? "secondary"
                                  : "outline"
                              }
                              onClick={() =>
                                toggleSubmissionSelection(
                                  submission.id,
                                  !submission.selectedByTeacher
                                )
                              }
                              disabled={submissionUpdating === submission.id}
                            >
                              {submissionUpdating === submission.id ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : submission.selectedByTeacher ? (
                                <>
                                  <Check className="mr-1 size-4" />
                                  選択中
                                </>
                              ) : (
                                "取り上げる"
                              )}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
        {memoCard}
      </>
    </div>
  );
}
