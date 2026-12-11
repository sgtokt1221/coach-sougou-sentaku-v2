"use client";

/**
 * 「授業を入れる」「予定を直す」「週の表」で共通に使う見た目の部品。
 */
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthSWR } from "@/lib/api/swr";
import { addMinutesToTime, countRoomOverlaps, splitScheduledAt } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import type { TeacherListItem } from "@/lib/types/admin";
import type { Room } from "@/lib/types/room";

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

/** 塾の部屋（並び順）。部屋が無い塾は空 */
export function useRooms(): Room[] {
  const { data } = useAuthSWR<Room[]>("/api/admin/rooms");
  return data ?? [];
}

/** 部屋が定員を超えるときの赤の一行 */
export function roomFullLines(
  slot: { scheduledAt: string; duration?: number | null },
  roomId: string | null | undefined,
  rooms: Room[],
  sessions: Session[],
  excludeId?: string
): string[] {
  const room = rooms.find((r) => r.id === roomId);
  if (!room) return [];
  const n = countRoomOverlaps(slot, room.id, sessions, excludeId);
  return n >= room.capacity ? [`${room.name}は定員${room.capacity}人で、この時間にもう${n}件あります`] : [];
}

/** 部屋のチップ（部屋なし＋塾の部屋）。対面のときだけ出す */
export function RoomPicker({
  rooms,
  value,
  onChange,
}: {
  rooms: Room[];
  value: string | null;
  onChange: (roomId: string | null) => void;
}) {
  if (rooms.length === 0) return null;
  const known = value && rooms.some((r) => r.id === value) ? value : null;
  return (
    <div className="space-y-1.5 pt-3">
      <span className={lessonFieldLabel}>部屋</span>
      <div className="flex flex-wrap gap-2">
        {[{ id: null as string | null, name: "部屋なし" }, ...rooms].map((r) => (
          <button
            key={r.id ?? "none"}
            type="button"
            aria-pressed={known === r.id}
            className={cn(lessonChip(known === r.id), "px-4")}
            onClick={() => onChange(r.id)}
          >
            {r.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 週の表の大きさ（%）。表示の好みなので端末に残す */
const ZOOM_KEY = "admin:lesson-zoom";
const zoomListeners = new Set<() => void>();
function readZoom(): number {
  const v = Number(window.localStorage.getItem(ZOOM_KEY));
  return Number.isFinite(v) && v >= 30 && v <= 150 ? v : 100;
}
export function useLessonZoom(): [number, (v: number) => void] {
  const zoom = useSyncExternalStore(
    (cb) => {
      zoomListeners.add(cb);
      return () => zoomListeners.delete(cb);
    },
    readZoom,
    () => 100
  );
  const set = (v: number) => {
    window.localStorage.setItem(ZOOM_KEY, String(v));
    zoomListeners.forEach((l) => l());
  };
  return [zoom, set];
}

/** 表の拡大縮小（30〜150%） */
export function ZoomSlider({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="text-muted-foreground flex items-center gap-2 text-sm">
      表示
      <input
        type="range"
        min={30}
        max={150}
        step={10}
        value={value}
        aria-label="表の大きさ"
        className="w-28 accent-[#0f766e]"
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-10 text-right tabular-nums">{value}%</span>
    </label>
  );
}
