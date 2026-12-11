"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthSWR } from "@/lib/api/swr";
import { authFetch } from "@/lib/api/client";
import { ApiErrorBanner } from "@/components/admin/ApiErrorBanner";
import SessionCalendar from "@/components/admin/SessionCalendar";
import RecurringLessonDialog, {
  RECURRING_WEEKDAYS,
  type RecurringDialogTarget,
} from "@/components/admin/RecurringLessonDialog";
import { lessonTone } from "@/components/admin/lesson-ui";
import { addDays, addMinutesToTime, splitScheduledAt, todayJst } from "@/lib/sessions/schedule";
import { parseScheduledAt } from "@/lib/types/session";
import type { Session } from "@/lib/types/session";
import type { RecurringClassTemplate } from "@/lib/types/recurring-class";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";

/** 曜日の表に並べるための週（月曜）。日付は画面に出さない */
const REF_MONDAY = "2001-01-01";
const dateOfWeekday = (w: number) => addDays(REF_MONDAY, w === 0 ? 6 : w - 1);
const weekdayOfDate = (date: string) => {
  const i = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${REF_MONDAY}T00:00:00Z`)) / 86_400_000);
  return i === 6 ? 0 : i + 1;
};

interface GenPlan {
  month: string;
  counts: { toCreate: number; students: number; skippedClosure: number };
}

/** 次に作る月（今月の残り → 来月の順で、作る回がある最初の月）。無ければ null */
async function fetchGenPlan(): Promise<GenPlan | null> {
  const today = todayJst();
  const [y, m] = today.slice(0, 7).split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  for (const month of [today.slice(0, 7), next]) {
    const res = await authFetch("/api/admin/sessions/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ month, dryRun: true }),
    });
    if (!res.ok) throw new Error("作る回を数えられませんでした");
    const data = (await res.json()) as GenPlan;
    if (data.counts.toCreate > 0) return data;
  }
  return null;
}

interface Props {
  coachStudents: StudentListItem[];
  staff: TeacherListItem[];
  sessions: Session[];
  /** 回を作った（授業の予定を読み直す） */
  onSessionsCreated: () => void;
}

/**
 * 毎週の授業（定期授業）。曜日を横に、時刻を縦に並べた時間割で、なぞって足す・つまんで動かす。
 * 上の帯で次の月の回をまとめて作る。毎週の授業がない生徒を下に出す。
 */
export default function RecurringLessonsPanel({ coachStudents, staff, sessions, onSessionsCreated }: Props) {
  const { user } = useAuth();
  const {
    data: templates = [],
    error: templatesError,
    mutate: mutateTemplates,
  } = useAuthSWR<RecurringClassTemplate[]>("/api/admin/recurring-templates");
  const activeCount = templates.filter((t) => t.active !== false).length;
  const {
    data: plan,
    mutate: mutatePlan,
    error: planError,
  } = useSWR(user && activeCount > 0 ? ["recurring-gen-plan", user.uid] : null, fetchGenPlan, {
    revalidateOnFocus: false,
  });
  const [target, setTarget] = useState<RecurringDialogTarget | null>(null);
  const [generating, setGenerating] = useState(false);
  const [now] = useState(() => Date.now());

  const refresh = async () => {
    await mutateTemplates();
    void mutatePlan();
  };

  // 表に出すための見かけの回（止めている登録は cancelled）
  const pseudo = useMemo(
    () =>
      templates.map(
        (t) =>
          ({
            id: t.id,
            studentId: t.studentId,
            studentName: t.studentName,
            teacherId: t.teacherId ?? "",
            teacherName: t.teacherName ?? "",
            type: "general",
            isResearch: t.isResearch === true,
            status: t.active === false ? "cancelled" : "scheduled",
            format: t.format,
            scheduledAt: `${dateOfWeekday(t.weekday)}T${t.startTime}:00`,
            duration: t.duration ?? 60,
          }) as Session
      ),
    [templates]
  );
  const byId = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);

  async function patch(id: string, body: Record<string, unknown>) {
    try {
      const res = await authFetch(`/api/admin/recurring-templates?id=${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "動かせませんでした");
      }
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "動かせませんでした");
    }
  }

  async function generate() {
    if (!plan || generating) return;
    setGenerating(true);
    try {
      const res = await authFetch("/api/admin/sessions/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month: plan.month, dryRun: false }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "作れませんでした");
      toast.success(`${Number(plan.month.slice(5, 7))}月の授業を${data.created}回つくりました`);
      onSessionsCreated();
      void mutatePlan();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "作れませんでした");
    } finally {
      setGenerating(false);
    }
  }

  // 毎週の授業がない生徒（止めている登録だけの生徒も含める）
  const withoutWeekly = useMemo(() => {
    const has = new Set(templates.filter((t) => t.active !== false).map((t) => t.studentId));
    return coachStudents
      .filter((s) => !has.has(s.uid))
      .map((s) => {
        const last = sessions
          .filter((x) => x.studentId === s.uid && x.status !== "cancelled" && parseScheduledAt(x.scheduledAt) < now)
          .sort((a, b) => parseScheduledAt(b.scheduledAt) - parseScheduledAt(a.scheduledAt))[0];
        const d = last ? splitScheduledAt(last.scheduledAt) : null;
        const parts: string[] = [];
        if (s.isRonin) parts.push("既卒");
        else if (s.grade) parts.push(`高${s.grade}`);
        parts.push(d ? `前回 ${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))}` : "まだ1回もなし");
        return { student: s, line: parts.join("・") };
      });
  }, [coachStudents, templates, sessions, now]);

  const monthLabel = plan ? `${Number(plan.month.slice(5, 7))}月` : "";

  return (
    <div className="space-y-5">
      {templatesError && <ApiErrorBanner error={templatesError} title="毎週の授業を読めませんでした" />}
      {planError && <ApiErrorBanner error={planError} title="作る回を数えられませんでした" />}

      {plan && (
        <section
          aria-labelledby="recurring-month"
          className="flex flex-wrap items-center gap-3 rounded-2xl bg-[#e6f2ef] px-5 py-4 text-[#0b5a53] dark:bg-teal-950 dark:text-teal-200"
        >
          <div className="min-w-0 flex-1">
            <h2 id="recurring-month" className="text-lg font-bold">
              {monthLabel}の授業をつくる
            </h2>
            <p className="text-sm">
              {plan.counts.students}人・{plan.counts.toCreate}回
              {plan.counts.skippedClosure > 0 && `（休み ${plan.counts.skippedClosure}回）`}
            </p>
          </div>
          <Button asChild variant="outline" className="h-11 rounded-xl bg-background">
            <Link href="/admin/settings/closure-days">休みの日</Link>
          </Button>
          <Button className="h-11 rounded-xl px-5 font-bold" disabled={generating} onClick={() => void generate()}>
            {plan.counts.toCreate}回をつくる
          </Button>
        </section>
      )}

      <section aria-labelledby="recurring-week" className="bg-card overflow-hidden rounded-2xl border">
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <h2 id="recurring-week" className="flex-1 text-[17px] font-bold">
            毎週の授業
          </h2>
          <Button size="sm" onClick={() => setTarget({ mode: "create", initial: {} })}>
            <Plus className="size-4" />
            足す
          </Button>
        </div>

        {/* パソコン: 曜日が横、時刻が縦の時間割 */}
        <div className="hidden max-h-[calc(100vh-16rem)] overflow-auto lg:block">
          <SessionCalendar
            weekly
            weekStart={REF_MONDAY}
            today=""
            sessions={pseudo}
            onClickSession={(s) => {
              const t = byId.get(s.id);
              if (t) setTarget({ mode: "edit", template: t });
            }}
            onClickEmptySlot={(date, time, duration) =>
              setTarget({ mode: "create", initial: { weekday: weekdayOfDate(date), time, duration } })
            }
            onMoveSession={(s, date, time) => patch(s.id, { weekday: weekdayOfDate(date), startTime: time })}
            onResizeSession={(s, duration) => patch(s.id, { duration })}
          />
        </div>

        {/* スマホ: 曜日ごとに縦に並べる */}
        <div className="divide-y lg:hidden">
          {RECURRING_WEEKDAYS.map((d) => {
            const list = templates
              .filter((t) => t.weekday === d.value)
              .sort((a, b) => a.startTime.localeCompare(b.startTime));
            return (
              <div key={d.value} className="flex gap-3 px-4 py-3">
                <div className="w-6 shrink-0 pt-2 font-bold">{d.label}</div>
                <div className="min-w-0 flex-1 space-y-2">
                  {list.length === 0 && (
                    <button
                      type="button"
                      className="text-muted-foreground h-11 w-full rounded-xl border border-dashed text-sm"
                      onClick={() => setTarget({ mode: "create", initial: { weekday: d.value } })}
                    >
                      足す
                    </button>
                  )}
                  {list.map((t) => {
                    const stopped = t.active === false;
                    const tone = lessonTone({ teacherId: t.teacherId, isResearch: t.isResearch, type: "general" });
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTarget({ mode: "edit", template: t })}
                        className={cn(
                          "flex w-full flex-col rounded-xl px-3 py-2 text-left",
                          stopped ? "bg-muted text-muted-foreground" : tone.bg
                        )}
                      >
                        <span className={cn("font-bold", stopped && "line-through")}>{t.studentName}</span>
                        <span className={cn("text-sm", !stopped && tone.fg)}>
                          {t.startTime}〜{addMinutesToTime(t.startTime, t.duration ?? 60)}
                          {t.teacherName ? `・${t.teacherName}` : "・講師を決める"}
                          {stopped ? "・止めている" : `・${t.isResearch ? "探究授業" : "面談"}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {withoutWeekly.length > 0 && (
        <section aria-labelledby="recurring-none" className="rounded-2xl bg-[#fdf3e1] px-5 py-4 dark:bg-amber-950">
          <div className="mb-3 flex items-center gap-2">
            <h2 id="recurring-none" className="flex-1 text-lg font-bold text-[#6e4b0e] dark:text-amber-200">
              毎週の授業がない生徒
            </h2>
            <span className="rounded-full bg-[#6e4b0e] px-2.5 text-sm font-bold text-white">{withoutWeekly.length}</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {withoutWeekly.map(({ student, line }) => (
              <div key={student.uid} className="bg-background flex items-center gap-3 rounded-xl px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{student.displayName}</div>
                  <div className="text-muted-foreground text-sm">{line}</div>
                </div>
                <Button
                  variant="outline"
                  className="h-10 rounded-xl"
                  onClick={() => setTarget({ mode: "create", initial: { studentId: student.uid } })}
                >
                  毎週を決める
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}

      <RecurringLessonDialog
        target={target}
        onClose={() => setTarget(null)}
        onChanged={() => void refresh()}
        students={coachStudents}
        staff={staff}
      />
    </div>
  );
}
