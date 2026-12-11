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
