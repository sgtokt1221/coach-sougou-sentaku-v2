/**
 * 「授業を入れる」「予定を直す」「週の表」で共通に使う見た目の部品。
 */
import { cn } from "@/lib/utils";
import { addMinutesToTime, splitScheduledAt } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import type { TeacherListItem } from "@/lib/types/admin";

export const lessonFieldLabel = "text-sm font-bold text-foreground/80";
export const lessonControl =
  "h-12 w-full rounded-xl border border-input bg-background px-3 text-base";

export function lessonChip(on: boolean) {
  return cn(
    "flex h-12 items-center justify-center gap-2 rounded-xl text-base transition-colors disabled:opacity-50",
    on
      ? "bg-foreground font-bold text-background"
      : "border border-input bg-background hover:bg-muted"
  );
}

/** "17:00〜18:00" */
export function lessonTimeRange(s: { scheduledAt: string; duration?: number | null }): string {
  const d = splitScheduledAt(s.scheduledAt);
  return d ? `${d.time}〜${addMinutesToTime(d.time, s.duration ?? 60)}` : "";
}

/** 重なりを赤の一行にする文 */
export function clashMessages(
  hit: { teacher: Session | null; student: Session | null },
  teacherName: string,
  studentName: string
): string[] {
  const out: string[] = [];
  if (hit.teacher) {
    out.push(`${teacherName}は ${lessonTimeRange(hit.teacher)} に${hit.teacher.studentName || "別"}の授業があります`);
  }
  if (hit.student) {
    out.push(`${studentName}は ${lessonTimeRange(hit.student)} に授業があります`);
  }
  return out;
}

export function ClashLines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((c) => (
        <p
          key={c}
          className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {c}
        </p>
      ))}
    </>
  );
}

/** 講師の候補の名前。「沖藤（管理者・自分）・担当」 */
export function lessonStaffLabel(t: TeacherListItem, assignedIds?: string[]): string {
  const parts: string[] = [];
  if (t.role === "admin") parts.push(t.isSelf ? "管理者・自分" : "管理者");
  else if (t.isSelf) parts.push("自分");
  const assigned = assignedIds?.includes(t.uid);
  return `${t.displayName || "名前なし"}${parts.length ? `（${parts.join("・")}）` : ""}${assigned ? "・担当" : ""}`;
}

/** 回の色（面談＝緑、探究授業＝紫、講師がいない＝赤） */
export function lessonTone(s: Pick<Session, "teacherId" | "isResearch" | "type">) {
  if (!s.teacherId && s.type !== "group_review") {
    return { bg: "bg-[#fdecea] dark:bg-red-950", fg: "text-[#8a1c0e] dark:text-red-200" };
  }
  if (s.isResearch) {
    return { bg: "bg-[#ece9f7] dark:bg-violet-950", fg: "text-[#4b3f8a] dark:text-violet-200" };
  }
  return { bg: "bg-[#e6f2ef] dark:bg-teal-950", fg: "text-[#0b5a53] dark:text-teal-200" };
}
