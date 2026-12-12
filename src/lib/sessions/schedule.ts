/**
 * 授業の予定の日時を扱う純粋関数。
 *
 * sessions.scheduledAt は日本時間でタイムゾーン無しの文字列（"2026-12-17T17:00:00"。秒無しの旧データもある）。
 * サーバー（UTC）で new Date(scheduledAt) とすると 9 時間ずれるので、読むときは必ず
 * parseScheduledAt（+09:00 を補う）を通す。書くときは toScheduledAt で組み立てる。
 */
import { parseScheduledAt, sessionEndTime } from "@/lib/types/session";

/** 新しく書く scheduledAt の形（秒まで）。旧データの秒無しは読むときだけ許す */
export const SCHEDULED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** "2026-12-17" と "17:00" から scheduledAt を組み立てる。形が違えば null */
export function toScheduledAt(date: string, time: string): string | null {
  if (!DATE_PATTERN.test(date) || !TIME_PATTERN.test(time)) return null;
  return `${date}T${time}:00`;
}

/** scheduledAt を日本時間の日（YYYY-MM-DD）と時刻（HH:MM）に分ける。ゾーン付きの文字列も日本時間に直す */
export function splitScheduledAt(
  scheduledAt: string
): { date: string; time: string } | null {
  const ms = parseScheduledAt(scheduledAt);
  if (Number.isNaN(ms)) return null;
  const iso = new Date(ms + JST_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** 日本時間の「今日」（YYYY-MM-DD） */
export function todayJst(now: number = Date.now()): string {
  return new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/** YYYY-MM-DD に n 日足す */
export function addDays(date: string, n: number): string {
  const ms = Date.parse(`${date}T00:00:00Z`) + n * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** その日を含む週の月曜（YYYY-MM-DD） */
export function weekStartMonday(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0=日
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

type Slot = { scheduledAt: string; duration?: number | null };

/** 2つの回の時間が重なるか（端が接するだけなら重ならない） */
export function overlaps(a: Slot, b: Slot): boolean {
  const aStart = parseScheduledAt(a.scheduledAt);
  const bStart = parseScheduledAt(b.scheduledAt);
  if (Number.isNaN(aStart) || Number.isNaN(bStart)) return false;
  return aStart < sessionEndTime(b) && bStart < sessionEndTime(a);
}

/** "17:00" に n 分足した時刻（日をまたいだら 24 で回す） */
export function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const t = h * 60 + m + minutes;
  return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/** はじまりの候補（30分きざみ 8:00〜22:00）。今の値が候補に無ければ足す */
export function lessonTimeOptions(current?: string): string[] {
  const base = Array.from({ length: 29 }, (_, i) => {
    const m = 8 * 60 + i * 30;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  });
  return current && !base.includes(current) ? [...base, current].sort() : base;
}

/**
 * 「おわり」の選択肢。値は長さ（分）、見出しは終わる時刻。
 * 30分〜4時間を15分刻みで出し、今の長さが外れていれば足す（選び直しても消えない）。
 */
export function lessonEndOptions(
  start: string,
  currentDuration?: number
): { duration: number; label: string }[] {
  const m = /^(\d{1,2}):(\d{2})$/.exec(start);
  const startMin = m ? Number(m[1]) * 60 + Number(m[2]) : null;
  const durations = Array.from({ length: 15 }, (_, i) => 30 + i * 15);
  if (currentDuration && currentDuration > 0 && !durations.includes(currentDuration)) {
    durations.push(currentDuration);
    durations.sort((a, b) => a - b);
  }
  return durations.map((d) => {
    if (startMin === null) return { duration: d, label: `${d}分` };
    const end = (startMin + d) % (24 * 60);
    const hm = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    return { duration: d, label: `${hm}（${d}分）` };
  });
}

type ClashSession = Slot & {
  id: string;
  status: string;
  teacherId?: string;
  studentId?: string;
};

/** 同じ時間に、講師・生徒それぞれ別の回があるか（取り消した回と自分自身は除く） */
export function findClashes<T extends ClashSession>(
  slot: Slot,
  who: { teacherId?: string; studentId?: string; excludeId?: string },
  sessions: T[]
): { teacher: T | null; student: T | null } {
  const live = sessions.filter(
    (s) => s.status !== "cancelled" && s.id !== who.excludeId && overlaps(slot, s)
  );
  return {
    teacher: who.teacherId ? live.find((s) => s.teacherId === who.teacherId) ?? null : null,
    student: who.studentId ? live.find((s) => s.studentId === who.studentId) ?? null : null,
  };
}

/**
 * 同じ時間に同じ部屋を使う回の数（取り消した回・オンライン・自分自身は除く）。
 * 部屋の定員と比べて、超えるなら赤で知らせる（入れることは止めない）
 */
export function countRoomOverlaps(
  slot: Slot,
  roomId: string | null | undefined,
  sessions: Array<Slot & { id: string; status: string; roomId?: string | null; format?: string }>,
  excludeId?: string
): number {
  if (!roomId) return 0;
  return sessions.filter(
    (s) =>
      s.roomId === roomId &&
      s.format !== "online" &&
      s.status !== "cancelled" &&
      s.id !== excludeId &&
      overlaps(slot, s)
  ).length;
}

/**
 * 「授業を入れる」で毎週を選んだとき、最初の回のあとに月末まで作る日（同じ曜日、休校日は除く）。
 * 最初の日そのものは含めない（最初の回は選んだ日に必ず作る）。
 */
export function weeklyDatesAfter(date: string, closureDates: Set<string>): string[] {
  const out: string[] = [];
  for (let d = addDays(date, 7); d.slice(0, 7) === date.slice(0, 7); d = addDays(d, 7)) {
    if (!closureDates.has(d)) out.push(d);
  }
  return out;
}
