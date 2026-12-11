"use client";

import { STUDENTS_LIST_KEY } from "@/lib/admin/student-list-key";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useRouter } from "next/navigation";

import { cn } from "@/lib/utils";
import { useAuthSWR } from "@/lib/api/swr";
import { ApiErrorBanner } from "@/components/admin/ApiErrorBanner";
import { authFetch } from "@/lib/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentControl } from "@/components/shared/SegmentControl";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import LessonCreateSheet, { type LessonCreateInitial } from "@/components/admin/LessonCreateSheet";
import { todayJst } from "@/lib/sessions/schedule";
import SessionCalendar from "@/components/admin/SessionCalendar";
import UnplacedStudentsSidebar from "@/components/admin/UnplacedStudentsSidebar";
import AdminSessionList from "@/components/admin/AdminSessionList";
import RecurringMasterPanel from "@/components/admin/RecurringMasterPanel";
import type { Session } from "@/lib/types/session";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";

// 指定日のローカル(=日本時間)0時を返すヘルパー。カレンダーは本日起点で表示する。
function startOfDay(d: Date): Date {
  const date = new Date(d);
  date.setHours(0, 0, 0, 0);
  return date;
}

interface UnplacedStudent {
  uid: string;
  displayName: string;
  targetUniversities: string[];
  latestScore: number | null;
  grade?: number | null;
  gradeUpdatedAt?: string | null;
  isRonin?: boolean;
  school?: string | null;
}

interface Teacher {
  uid: string;
  displayName: string;
  studentCount: number;
}

interface AvailableSlot {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

/** セッション管理画面のタブ種別。 */
type SessionTab = "schedule" | "list" | "master";

export default function AdminSessionsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<SessionTab>("schedule");
  const [weekStart, setWeekStart] = useState<Date>(startOfDay(new Date()));
  const [pickerSession, setPickerSession] = useState<Session | null>(null);
  // 「授業を入れる」（空き枠＝日時つき / 生徒のドロップ＝生徒つき / ボタン＝何も決めずに）
  const [createInitial, setCreateInitial] = useState<LessonCreateInitial | null>(null);

  // 週の範囲を計算
  const weekEnd = useMemo(() => {
    const end = new Date(weekStart);
    end.setDate(weekStart.getDate() + 6);
    end.setHours(23, 59, 59, 999);
    return end;
  }, [weekStart]);

  // 現在月を計算（未配置生徒取得用）
  const currentMonth = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${(now.getMonth() + 1).toString().padStart(2, '0')}`;
  }, []);

  // データ取得
  const { data: allSessions = [], mutate: mutateSessions, error: sessionsError } = useAuthSWR<Session[]>('/api/sessions');
  // 直接予定追加の生徒選択肢: コーチプランの担当生徒全員
  const { data: allStudentsData = [] } = useAuthSWR<StudentListItem[]>(STUDENTS_LIST_KEY);
  const coachStudents = allStudentsData.filter((s) => s.plan === "coach");
  const { data: unplacedData, error: unplacedError, mutate: mutateUnplaced } = useAuthSWR<{ students: UnplacedStudent[] } | UnplacedStudent[]>(
    `/api/admin/sessions/unplaced?month=${currentMonth}`
  );
  const unplacedStudents: UnplacedStudent[] = Array.isArray(unplacedData)
    ? unplacedData
    : unplacedData?.students ?? [];
  const { data: teachers = [], error: teachersError } = useAuthSWR<Teacher[]>('/api/admin/teachers/all');
  // 授業の講師に選べる人（同じ塾の講師と管理者）
  const { data: lessonStaff = [] } = useAuthSWR<TeacherListItem[]>('/api/admin/teachers/all?withAdmins=1');
  const { data: availabilityData = {}, error: availabilityError } = useAuthSWR('/api/admin/schedule/availability');

  // 週範囲内のセッションをフィルタリング
  const weekSessions = useMemo(() => {
    return allSessions.filter(session => {
      const scheduledAt = new Date(session.scheduledAt);
      return scheduledAt >= weekStart && scheduledAt <= weekEnd;
    });
  }, [allSessions, weekStart, weekEnd]);

  // 利用可能性データをMapに変換
  const availabilities = useMemo(() => {
    const map = new Map<string, AvailableSlot[]>();
    if (availabilityData && typeof availabilityData === 'object') {
      Object.entries(availabilityData as Record<string, AvailableSlot[]>).forEach(([teacherId, slots]) => {
        map.set(teacherId, slots);
      });
    }
    return map;
  }, [availabilityData]);

  // 週ナビゲーション
  const goToPreviousWeek = () => {
    const newDate = new Date(weekStart);
    newDate.setDate(newDate.getDate() - 7);
    setWeekStart(newDate);
  };

  const goToNextWeek = () => {
    const newDate = new Date(weekStart);
    newDate.setDate(newDate.getDate() + 7);
    setWeekStart(newDate);
  };

  const goToCurrentWeek = () => {
    setWeekStart(startOfDay(new Date()));
  };

  // 週表示フォーマット
  const formatWeekRange = (): string => {
    const endDate = new Date(weekStart);
    endDate.setDate(weekStart.getDate() + 6);

    const startStr = `${weekStart.getFullYear()}/${(weekStart.getMonth() + 1).toString().padStart(2, '0')}/${weekStart.getDate().toString().padStart(2, '0')}`;
    const endStr = `${(endDate.getMonth() + 1).toString().padStart(2, '0')}/${endDate.getDate().toString().padStart(2, '0')}`;

    return `${startStr} - ${endStr}`;
  };

  // ドロップハンドラー（未配置カードを枠にドロップ）。生徒と日時を入れた状態で開く。
  const handleDropStudent = (studentId: string, date: string, time: string) => {
    setCreateInitial({ date, time, studentId });
  };

  const handleCreated = async (session: Session, goPrep: boolean) => {
    setCreateInitial(null);
    if (goPrep) {
      router.push(`/admin/sessions/${session.id}`);
      return;
    }
    await Promise.all([mutateSessions(), mutateUnplaced()]);
  };

  // セッション移動ハンドラー（D&Dで別の時間帯に移動）
  const handleMoveSession = async (sessionId: string, date: string, time: string) => {
    try {
      const response = await authFetch(`/api/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scheduledAt: `${date}T${time}:00` }),
      });
      if (!response.ok) throw new Error();
      await mutateSessions();
    } catch {
      console.error('セッション移動エラー');
    }
  };

  // セッション所要時間リサイズ（ブロック下端ドラッグで duration を変更）
  const handleResizeSession = async (sessionId: string, duration: number) => {
    const safe = Math.min(Math.max(duration, 30), 600); // 念のためクランプ (30分〜10時間)
    try {
      const response = await authFetch(`/api/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ duration: safe }),
      });
      if (!response.ok) throw new Error();
      await mutateSessions();
    } catch {
      console.error('セッション時間変更エラー');
    }
  };

  // セッション削除（未配置に戻す）
  const handleRemoveSession = async (sessionId: string) => {
    if (!confirm('このセッションを未配置に戻しますか？')) return;
    try {
      const response = await authFetch(`/api/sessions/${sessionId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error();
      await Promise.all([mutateSessions(), mutateUnplaced()]);
    } catch {
      console.error('セッション削除エラー');
    }
  };

  // セッションクリックハンドラー
  const handleClickSession = (sessionId: string) => {
    window.location.href = `/admin/sessions/${sessionId}`;
  };

  // 講師未設定セッションクリック
  const handleClickUnassignedSession = (session: Session) => {
    setPickerSession(session);
  };

  // 講師選択ハンドラー
  const handleTeacherSelect = async (teacherId: string, teacherName: string) => {
    if (!pickerSession) return;

    try {
      const response = await authFetch(`/api/sessions/${pickerSession.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          teacherId,
          teacherName,
        }),
      });

      if (!response.ok) {
        throw new Error('講師の割り当てに失敗しました');
      }

      // SWRデータを更新
      await mutateSessions();
      setPickerSession(null);

    } catch (error) {
      console.error('講師割り当てエラー:', error);
      // TODO: トースト通知でエラーを表示
    }
  };

  // セッションクリックハンドラーを統合
  const handleSessionClick = (sessionId: string) => {
    const session = weekSessions.find(s => s.id === sessionId);
    if (session && !session.teacherId) {
      handleClickUnassignedSession(session);
    } else {
      handleClickSession(sessionId);
    }
  };

  // ポップオーバー用の曜日・時間計算
  const getSessionDayAndTime = (session: Session) => {
    const scheduledAt = new Date(session.scheduledAt);
    const dayOfWeek = scheduledAt.getDay(); // 0=Sun, 1=Mon, ...
    const time = `${scheduledAt.getHours().toString().padStart(2, '0')}:${scheduledAt.getMinutes().toString().padStart(2, '0')}`;
    return { dayOfWeek, time };
  };

  const isSchedule = activeTab === "schedule";

  return (
    // scrollOwner="main" のため、ページは自前高さ・自前 overflow を持たない縦フロー。
    // スケジュールタブのみ PC(lg) でビューポート高に収め、カレンダーD&D領域と
    // 未配置サイドバーを内部スクロールさせて既存のPC体験を維持する。
    <div
      className={cn(
        "p-4 lg:p-6",
        isSchedule && "lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:overflow-hidden",
      )}
    >
      {(sessionsError || unplacedError || teachersError || availabilityError) && (
        <div className="mb-4 space-y-2">
          {sessionsError && <ApiErrorBanner error={sessionsError} title="セッション一覧の取得に失敗しました" />}
          {unplacedError && <ApiErrorBanner error={unplacedError} title="未配置生徒の取得に失敗しました" />}
          {teachersError && <ApiErrorBanner error={teachersError} title="講師一覧の取得に失敗しました" />}
          {availabilityError && <ApiErrorBanner error={availabilityError} title="シフト情報の取得に失敗しました" />}
        </div>
      )}

      <PageHeader
        title="セッション管理"
        actions={
          <div className="flex items-center gap-2">
          {isSchedule ? (
            // 週ナビゲーションはPCのカレンダー操作用。モバイルは一覧表示のため非表示。
            <div className="hidden items-center gap-2 lg:flex">
              <Button variant="outline" size="sm" onClick={goToPreviousWeek}>
                <ChevronLeft className="size-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={goToCurrentWeek}>
                今日
              </Button>
              <Button variant="outline" size="sm" onClick={goToNextWeek}>
                <ChevronRight className="size-4" />
              </Button>
              <div className="ml-2 text-sm font-medium">{formatWeekRange()}</div>
            </div>
          ) : null}
            <Button size="sm" onClick={() => setCreateInitial({ date: todayJst() })}>
              <Plus className="size-4" />
              授業を入れる
            </Button>
          </div>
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
        // PC(lg): カレンダー + 未配置サイドバーを横並びにし、行内で内部スクロール。
        // モバイル: 通常の縦フロー（共通 main がスクロール）。
        <div className="lg:flex lg:min-h-0 lg:flex-1 lg:overflow-hidden">
          <div className="lg:min-w-0 lg:flex-1 lg:overflow-auto">
            {/* カレンダー(D&D)はPC専用。モバイルは一覧で代替 */}
            <div className="hidden lg:block">
              <SessionCalendar
                weekStart={weekStart}
                sessions={weekSessions}
                onDropStudent={handleDropStudent}
                onMoveSession={handleMoveSession}
                onRemoveSession={handleRemoveSession}
                onResizeSession={handleResizeSession}
                onClickSession={handleSessionClick}
                onClickEmptySlot={(date, time) => setCreateInitial({ date, time })}
              />
            </div>
            <div className="lg:hidden">
              <AdminSessionList
                sessions={allSessions}
                onAddClick={() => setCreateInitial({ date: todayJst() })}
              />
            </div>
          </div>

          {/* 未配置生徒サイドバー（PC専用） */}
          <div className="hidden w-64 shrink-0 border-l bg-gray-50/50 lg:block lg:overflow-y-auto">
            <UnplacedStudentsSidebar
              students={unplacedStudents}
              loading={!unplacedStudents}
            />
          </div>
        </div>
      ) : activeTab === "master" ? (
        <RecurringMasterPanel coachStudents={coachStudents} />
      ) : (
        <AdminSessionList sessions={allSessions} />
      )}

      {/* 講師選択ダイアログ */}
      <Dialog
        open={pickerSession !== null}
        onOpenChange={(open) => {
          if (!open) setPickerSession(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>講師を選択</DialogTitle>
            <DialogDescription>
              {pickerSession?.studentName}のセッション講師を選択してください
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-2">
            {!pickerSession ? null : teachers.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">講師が登録されていません</p>
            ) : (
              teachers
                .map((teacher) => {
                  const { dayOfWeek, time } = getSessionDayAndTime(pickerSession);
                  const slots = availabilities.get(teacher.uid) || [];
                  const targetMinutes = parseInt(time.split(':')[0]) * 60 + parseInt(time.split(':')[1]);
                  const isAvailable = slots.some(slot => {
                    if (slot.dayOfWeek !== dayOfWeek) return false;
                    const startMinutes = parseInt(slot.startTime.split(':')[0]) * 60 + parseInt(slot.startTime.split(':')[1]);
                    const endMinutes = parseInt(slot.endTime.split(':')[0]) * 60 + parseInt(slot.endTime.split(':')[1]);
                    return targetMinutes >= startMinutes && targetMinutes < endMinutes;
                  });
                  return { teacher, isAvailable };
                })
                .sort((a, b) => (a.isAvailable === b.isAvailable ? 0 : a.isAvailable ? -1 : 1))
                .map(({ teacher, isAvailable }) => (
                  <div
                    key={teacher.uid}
                    className={`flex items-center gap-3 p-3 rounded-md hover:bg-accent cursor-pointer transition-colors border ${!isAvailable ? "opacity-60" : ""}`}
                    onClick={() => handleTeacherSelect(teacher.uid, teacher.displayName)}
                  >
                    <div className={`w-3 h-3 rounded-full flex-shrink-0 ${isAvailable ? "bg-emerald-500" : "bg-gray-300"}`}></div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{teacher.displayName}</div>
                      <div className="text-xs text-muted-foreground">
                        担当: {teacher.studentCount}名
                        {!isAvailable && " · この時間帯は未登録"}
                      </div>
                    </div>
                  </div>
                ))
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPickerSession(null)}>
              キャンセル
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <LessonCreateSheet
        open={createInitial !== null}
        initial={createInitial}
        onClose={() => setCreateInitial(null)}
        onCreated={(session, goPrep) => void handleCreated(session, goPrep)}
        students={coachStudents}
        staff={lessonStaff}
        sessions={allSessions}
      />
    </div>
  );
}