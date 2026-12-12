"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarX, CheckCircle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { JoinSessionCallButton } from "@/components/call/JoinSessionCallButton";
import { parseScheduledAt, type Session } from "@/lib/types/session";
import { todayJst } from "@/lib/sessions/schedule";
import { cn } from "@/lib/utils";

export type LessonPhase = "before" | "live" | "after" | "absent";

const WEEK = ["日", "月", "火", "水", "木", "金", "土"];

function hhmm(ms: number): string {
  const d = new Date(ms + 9 * 3600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 12/15(火) 17:00〜18:30・教室 */
export function lessonWhen(session: Session): string {
  const start = parseScheduledAt(session.scheduledAt);
  const d = new Date(start + 9 * 3600_000);
  const day = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEK[d.getUTCDay()]})`;
  const end = session.duration
    ? `〜${hhmm(start + session.duration * 60_000)}`
    : "";
  const place = session.format === "online" ? "オンライン" : "教室";
  return `${day} ${hhmm(start)}${end}・${place}`;
}

/** 授業前・授業中・授業のあと・欠席 */
export function lessonPhaseOf(
  session: Session,
  teacherIn: boolean
): LessonPhase {
  if (session.status === "cancelled") return "absent";
  if (
    session.sharedReport ||
    session.status === "completed" ||
    session.status === "ended"
  )
    return "after";
  if (teacherIn || session.status === "in_progress") return "live";
  return "before";
}

function beforeLabel(scheduledAt: string): string {
  const date = scheduledAt.slice(0, 10);
  const today = todayJst();
  const days = Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
      86_400_000
  );
  if (days <= 0) return "今日";
  if (days === 1) return "明日";
  return `あと${days}日`;
}

/** 生徒の授業の画面の上の帯（だれと・いつ・いまの段階・欠席連絡） */
export function StudentLessonHeader({
  session,
  phase,
  reporting,
  onAbsent,
  onRestore,
}: {
  session: Session;
  phase: LessonPhase;
  reporting: boolean;
  onAbsent: () => void;
  onRestore: () => void;
}) {
  const router = useRouter();
  const [openedAt] = useState(() => Date.now());
  const pill =
    phase === "live"
      ? { text: "授業中", tone: "bg-teal-50 text-teal-800" }
      : phase === "after"
        ? { text: "終わった授業", tone: "bg-muted text-muted-foreground" }
        : phase === "absent"
          ? { text: "欠席", tone: "bg-rose-50 text-rose-700" }
          : {
              text: beforeLabel(session.scheduledAt),
              tone: "bg-muted text-foreground/80",
            };
  const canReportAbsence =
    session.status === "scheduled" &&
    parseScheduledAt(session.scheduledAt) > openedAt;

  return (
    <header className="bg-card flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3 py-2.5 sm:px-4">
      <Button
        variant="ghost"
        size="icon"
        aria-label="戻る"
        onClick={() => router.back()}
      >
        <ArrowLeft className="size-5" />
      </Button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-lg leading-tight font-bold">
          {session.teacherName ? `${session.teacherName}先生との` : ""}
          {session.isResearch ? "探究" : "授業"}
        </h1>
        <p className="text-muted-foreground text-sm">{lessonWhen(session)}</p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 pl-12 sm:w-auto sm:pl-0">
        <span
          className={cn("rounded-full px-3 py-1 text-sm font-bold", pill.tone)}
        >
          {pill.text}
        </span>
        <JoinSessionCallButton sessionId={session.id} />
        {phase === "absent" && session.absenceReportedBy === "student" && (
          <Button
            variant="outline"
            size="sm"
            onClick={onRestore}
            disabled={reporting}
          >
            {reporting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle className="size-4" />
            )}
            出席に戻す
          </Button>
        )}
        {phase === "before" && canReportAbsence && (
          <Button
            variant="outline"
            size="sm"
            className="border-rose-200 text-rose-700 hover:text-rose-800"
            onClick={onAbsent}
          >
            <CalendarX className="size-4" />
            欠席を連絡
          </Button>
        )}
      </div>
    </header>
  );
}
