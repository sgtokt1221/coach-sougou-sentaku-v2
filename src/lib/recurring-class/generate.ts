// src/lib/recurring-class/generate.ts
import type {
  GenSlot,
  GenPreviewItem,
  GenResult,
} from "@/lib/types/recurring-class";
import { normalizeScheduledAt } from "@/lib/sessions/lesson-input";
import { addDays, weekStartMonday } from "@/lib/sessions/schedule";

/** "YYYY-MM" を {year, monthIndex(0-11)} に分解 */
function parseMonth(month: string): { y: number; mi: number } {
  const [y, m] = month.split("-").map((x) => parseInt(x, 10));
  return { y, mi: m - 1 };
}

/** "YYYY-MM" の1日と、次の月の1日 */
export function monthBounds(month: string): { first: string; nextFirst: string } {
  const { y, mi } = parseMonth(month);
  const next = new Date(Date.UTC(y, mi + 1, 1)).toISOString().slice(0, 7);
  return { first: `${month}-01`, nextFirst: `${next}-01` };
}

/**
 * 重複を見るために読む回の範囲（その月にかかる週の月曜〜最後の週の翌月曜）。
 * 毎週の回は「登録×週」で1回なので、月の外の同じ週の回も見る
 */
export function sessionRangeForMonth(month: string): { from: string; to: string } {
  const { first, nextFirst } = monthBounds(month);
  return {
    from: weekStartMonday(first),
    to: addDays(weekStartMonday(addDays(nextFirst, -1)), 7),
  };
}

/** 対象月の weekday(0-6) に該当する "YYYY-MM-DD" 一覧（昇順） */
export function datesForWeekdayInMonth(month: string, weekday: number): string[] {
  const { y, mi } = parseMonth(month);
  const last = new Date(Date.UTC(y, mi + 1, 0)).getUTCDate(); // 当月末日
  const out: string[] = [];
  for (let d = 1; d <= last; d++) {
    if (new Date(Date.UTC(y, mi, d)).getUTCDay() === weekday) {
      out.push(`${y}-${String(mi + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
    }
  }
  return out;
}

/** 既にある回（重複を見る分だけ） */
export interface ExistingSessionLike {
  studentId?: string;
  scheduledAt?: string;
  recurringTemplateId?: string | null;
  occurrenceDate?: string | null;
}

/**
 * 重複のキー。
 * - 毎週の登録から作った回は「登録ID|その週の月曜」。動かした・曜日を替えた回も同じ週なら作り直さない
 * - 登録IDの無い回（以前に作った回・1回だけの回）は「生徒|日時」
 */
export function existingKeysOf(sessions: ExistingSessionLike[]): {
  weekKeys: Set<string>;
  atKeys: Set<string>;
} {
  const weekKeys = new Set<string>();
  const atKeys = new Set<string>();
  for (const s of sessions) {
    if (s.recurringTemplateId && s.occurrenceDate) {
      weekKeys.add(`${s.recurringTemplateId}|${weekStartMonday(s.occurrenceDate)}`);
    }
    const at = normalizeScheduledAt(s.scheduledAt);
    if (s.studentId && at) atKeys.add(`${s.studentId}|${at}`);
  }
  return { weekKeys, atKeys };
}

/**
 * 生成計算（純関数）。
 * - fromAt（日本時間の "YYYY-MM-DDTHH:MM:00"）より前の回は作らない（今月なら今の時刻から）
 * - 休校日は飛ばす
 * - 消した回の週（skippedDates）は飛ばす。週で比べるので、あとで登録の曜日を替えても作り直さない
 * - 同じ登録の回が同じ週にもうあれば作らない
 */
export function computeGeneration(params: {
  slots: GenSlot[];
  month: string;
  fromAt?: string;
  closureDates: Set<string>;
  existing: { weekKeys: Set<string>; atKeys: Set<string> };
}): GenResult {
  const { slots, month, closureDates, fromAt } = params;
  // 実行内の重複も防ぐためコピーして追記
  const weekKeys = new Set(params.existing.weekKeys);
  const atKeys = new Set(params.existing.atKeys);
  const result: GenResult = { toCreate: [], skippedClosure: [], skippedDeleted: [], skippedDuplicate: [] };

  for (const slot of slots) {
    const skippedWeeks = new Set((slot.skippedDates ?? []).map(weekStartMonday));
    for (const date of datesForWeekdayInMonth(month, slot.weekday)) {
      const scheduledAt = `${date}T${slot.startTime}:00`;
      if (fromAt && scheduledAt < fromAt) continue;
      const item: GenPreviewItem = {
        studentId: slot.studentId,
        studentName: slot.studentName,
        teacherName: slot.teacherName,
        type: slot.type,
        scheduledAt,
        occurrenceDate: date,
        slot,
      };
      if (closureDates.has(date)) {
        result.skippedClosure.push(item);
        continue;
      }
      if (skippedWeeks.has(weekStartMonday(date))) {
        result.skippedDeleted.push(item);
        continue;
      }
      const weekKey = `${slot.templateId}|${weekStartMonday(date)}`;
      const atKey = `${slot.studentId}|${scheduledAt}`;
      if (weekKeys.has(weekKey) || atKeys.has(atKey)) {
        result.skippedDuplicate.push(item);
        continue;
      }
      weekKeys.add(weekKey);
      atKeys.add(atKey);
      result.toCreate.push(item);
    }
  }
  // 見やすさのため scheduledAt 昇順
  const byAt = (a: GenPreviewItem, b: GenPreviewItem) => a.scheduledAt.localeCompare(b.scheduledAt);
  result.toCreate.sort(byAt);
  result.skippedClosure.sort(byAt);
  result.skippedDeleted.sort(byAt);
  result.skippedDuplicate.sort(byAt);
  return result;
}
