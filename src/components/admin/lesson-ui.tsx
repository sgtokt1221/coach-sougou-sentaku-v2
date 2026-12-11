"use client";

/**
 * 「授業を入れる」「予定を直す」「週の表」で共通に使う見た目の部品。
 */
import Link from "next/link";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthSWR } from "@/lib/api/swr";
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

/**
 * 自分の Google カレンダーがつながっているか。
 * null は読み込み中か、サーバーに Google の鍵が無く連携できない（どちらも欄を出さない）
 */
export function useGoogleCalendarConnected(): boolean | null {
  const { data } = useAuthSWR<{ connected: boolean; available?: boolean }>("/api/admin/google/status");
  if (!data || data.available === false) return null;
  return data.connected;
}

const calendarRow = "flex min-h-12 items-center gap-2.5 rounded-xl bg-[#e6f2ef] px-3.5 py-2.5 text-[#0b5a53] dark:bg-teal-950 dark:text-teal-200";

/** 予定がもうある */
export function CalendarAdded() {
  return (
    <p className={cn(calendarRow, "font-medium")}>
      <Check className="size-4 shrink-0" />
      Google カレンダーに入っています
    </p>
  );
}

/** つながっていないときの入口（設定画面へ） */
export function CalendarConnectLink() {
  return (
    <Link href="/admin/settings" className={cn(calendarRow, "font-medium underline-offset-4 hover:underline")}>
      Google カレンダーをつなぐ
    </Link>
  );
}

/** 「Google カレンダーに入れて生徒を招く」のチェック */
export function CalendarCheckbox({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className={cn(calendarRow, "cursor-pointer")}>
      <input
        type="checkbox"
        className="size-5 accent-[#0f766e]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="font-medium">Google カレンダーに入れて生徒を招く</span>
    </label>
  );
}
