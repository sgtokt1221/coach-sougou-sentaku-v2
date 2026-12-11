"use client";

import { STUDENTS_LIST_KEY } from "@/lib/admin/student-list-key";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import { useAuthSWR } from "@/lib/api/swr";
import { ApiErrorBanner } from "@/components/admin/ApiErrorBanner";
import { authFetch } from "@/lib/api/client";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentControl } from "@/components/shared/SegmentControl";
import LessonCreateSheet, { type LessonCreateInitial } from "@/components/admin/LessonCreateSheet";
import LessonEditDialog from "@/components/admin/LessonEditDialog";
import SessionCalendar, { type LessonPlace } from "@/components/admin/SessionCalendar";
import { useLessonZoom, useRooms, ZoomSlider } from "@/components/admin/lesson-ui";
import AdminSessionList from "@/components/admin/AdminSessionList";
import RecurringLessonsPanel from "@/components/admin/RecurringLessonsPanel";
import { addDays, splitScheduledAt, todayJst, weekStartMonday } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";

/** セッション管理画面のタブ種別。 */
type SessionTab = "schedule" | "list" | "master";

/** "12月14日〜20日"（月をまたぐときは両方の月を書く） */
function weekLabel(monday: string): string {
  const sunday = addDays(monday, 6);
  const m1 = Number(monday.slice(5, 7));
  const m2 = Number(sunday.slice(5, 7));
  const d1 = Number(monday.slice(8, 10));
  const d2 = Number(sunday.slice(8, 10));
  return m1 === m2 ? `${m1}月${d1}日〜${d2}日` : `${m1}月${d1}日〜${m2}月${d2}日`;
}

export default function AdminSessionsPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<SessionTab>("schedule");
  const [today] = useState(() => todayJst());
  const [weekStart, setWeekStart] = useState(() => weekStartMonday(todayJst()));
  // 「授業を入れる」（空き枠＝日時つき / ボタン＝今日）
  const [createInitial, setCreateInitial] = useState<LessonCreateInitial | null>(null);
  // 「予定を直す」で開いている回
  const [editing, setEditing] = useState<Session | null>(null);
  const rooms = useRooms();
  const [zoom, setZoom] = useLessonZoom();

  const { data: allSessions = [], mutate: mutateSessions, error: sessionsError } = useAuthSWR<Session[]>('/api/sessions');
  // 授業を入れる生徒: コーチプランの担当生徒全員
  const { data: allStudentsData = [] } = useAuthSWR<StudentListItem[]>(STUDENTS_LIST_KEY);
  const coachStudents = allStudentsData.filter((s) => s.plan === "coach");
  // 授業の講師に選べる人（同じ塾の講師と管理者）
  const { data: lessonStaff = [], error: staffError } = useAuthSWR<TeacherListItem[]>('/api/admin/teachers/all?withAdmins=1');

  // この週（月〜日、日本時間）の回
  const weekSessions = useMemo(() => {
    const end = addDays(weekStart, 6);
    return allSessions.filter((s) => {
      const d = splitScheduledAt(s.scheduledAt)?.date;
      return !!d && d >= weekStart && d <= end;
    });
  }, [allSessions, weekStart]);

  const handleCreated = async (session: Session, goPrep: boolean) => {
    setCreateInitial(null);
    if (goPrep) {
      router.push(`/admin/sessions/${session.id}`);
      return;
    }
    await mutateSessions();
  };

  // 回をつまんで別の日時・部屋へ。日時を動かしたらその場で生徒に1通
  const handleMoveSession = async (session: Session, date: string, time: string, place?: LessonPlace) => {
    const next = `${date}T${time}:00`;
    const timeChanged = next !== session.scheduledAt;
    const body: Record<string, unknown> = {};
    if (timeChanged) body.scheduledAt = next;
    // グループ添削はやり方・部屋を持たない（日時だけ動かす）
    if (place && session.type !== "group_review") {
      if (place.format !== (session.format ?? "offline")) body.format = place.format;
      body.roomId = place.roomId;
    }
    if (Object.keys(body).length === 0) return;
    try {
      const res = await authFetch(`/api/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "動かせませんでした");
      }
      await mutateSessions();
      if (!timeChanged) return;
      void authFetch(`/api/sessions/${session.id}/schedule-changed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previousScheduledAt: session.scheduledAt }),
      }).catch(() => undefined);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "動かせませんでした");
    }
  };

  // 回の下端をつまんで長さを変える
  const handleResizeSession = async (session: Session, duration: number) => {
    try {
      const res = await authFetch(`/api/sessions/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration }),
      });
      if (!res.ok) throw new Error();
      await mutateSessions();
      // Google カレンダーの予定の長さもそろえる（日時は同じなので生徒への通知は出ない）
      if (session.calendarEventId) {
        void authFetch(`/api/sessions/${session.id}/schedule-changed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ previousScheduledAt: session.scheduledAt }),
        }).catch(() => undefined);
      }
    } catch {
      toast.error("長さを変えられませんでした");
    }
  };

  // グループ添削は生徒がいないので、直すより先に詳細を開く
  const handleClickSession = (session: Session) => {
    if (session.type === "group_review") {
      router.push(`/admin/sessions/${session.id}`);
      return;
    }
    setEditing(session);
  };

  const isSchedule = activeTab === "schedule";

  return (
    // scrollOwner="main" のため、ページは自前高さ・自前 overflow を持たない縦フロー。
    // スケジュールタブのみ PC(lg) でビューポート高に収め、週の表を内部スクロールさせる。
    <div
      className={cn(
        "p-4 lg:p-6",
        isSchedule && "lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:overflow-hidden",
      )}
    >
      {(sessionsError || staffError) && (
        <div className="mb-4 space-y-2">
          {sessionsError && <ApiErrorBanner error={sessionsError} title="セッション一覧の取得に失敗しました" />}
          {staffError && <ApiErrorBanner error={staffError} title="講師一覧の取得に失敗しました" />}
        </div>
      )}

      <PageHeader
        title="セッション管理"
        actions={
          <Button size="sm" onClick={() => setCreateInitial({ date: todayJst() })}>
            <Plus className="size-4" />
            授業を入れる
          </Button>
        }
      />

      <SegmentControl<SessionTab>
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: "schedule", label: "スケジュール" },
          { id: "list", label: "一覧" },
          { id: "master", label: "定期授業" },
        ]}
        fullWidth
        size="sm"
        className="mb-4"
      />

      {isSchedule ? (
        <>
          {/* 週の表はPC。スマホは一覧 */}
          <div className="bg-card hidden min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border lg:flex">
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Button variant="outline" size="icon" aria-label="前の週" onClick={() => setWeekStart((w) => addDays(w, -7))}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={() => setWeekStart(weekStartMonday(todayJst()))}>
                今週
              </Button>
              <Button variant="outline" size="icon" aria-label="次の週" onClick={() => setWeekStart((w) => addDays(w, 7))}>
                <ChevronRight className="size-4" />
              </Button>
              <span className="ml-2 flex-1 text-[17px] font-bold">{weekLabel(weekStart)}</span>
              <ZoomSlider value={zoom} onChange={setZoom} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <SessionCalendar
                weekStart={weekStart}
                today={today}
                sessions={weekSessions}
                onClickSession={handleClickSession}
                onClickEmptySlot={(date, time, duration, place) =>
                  setCreateInitial({ date, time, duration, format: place?.format, roomId: place?.roomId })
                }
                onMoveSession={handleMoveSession}
                onResizeSession={handleResizeSession}
                rooms={rooms}
                zoom={zoom}
              />
            </div>
          </div>
          <div className="lg:hidden">
            <AdminSessionList
              sessions={allSessions}
              onAddClick={() => setCreateInitial({ date: todayJst() })}
            />
          </div>
        </>
      ) : activeTab === "master" ? (
        <RecurringLessonsPanel
          coachStudents={coachStudents}
          staff={lessonStaff}
          sessions={allSessions}
          onSessionsCreated={() => void mutateSessions()}
        />
      ) : (
        <AdminSessionList sessions={allSessions} />
      )}

      <LessonCreateSheet
        open={createInitial !== null}
        initial={createInitial}
        onClose={() => setCreateInitial(null)}
        onCreated={(session, goPrep) => void handleCreated(session, goPrep)}
        students={coachStudents}
        staff={lessonStaff}
        sessions={allSessions}
      />
      <LessonEditDialog
        session={editing}
        onClose={() => setEditing(null)}
        onChanged={() => void mutateSessions()}
        staff={lessonStaff}
        students={coachStudents}
        sessions={allSessions}
      />
    </div>
  );
}
