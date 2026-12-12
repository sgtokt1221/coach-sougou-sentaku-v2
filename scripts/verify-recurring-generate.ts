/**
 * 毎週の授業の一括作成（computeGeneration）の検査。TZ=UTC でも通ること。
 *   TZ=UTC npx tsx scripts/verify-recurring-generate.ts
 */
import {
  computeGeneration,
  datesForWeekdayInMonth,
  existingKeysOf,
  sessionRangeForMonth,
} from "../src/lib/recurring-class/generate";
import { weeklyDatesAfter } from "../src/lib/sessions/schedule";
import type { GenSlot } from "../src/lib/types/recurring-class";

let failed = false;
function check(cond: boolean, label: string) {
  console.log(`${cond ? "OK  " : "NG  "} ${label}`);
  if (!cond) failed = true;
}

const slot = (over: Partial<GenSlot> = {}): GenSlot => ({
  templateId: "tpl1",
  isResearch: false,
  skippedDates: [],
  studentId: "stu1",
  studentName: "生徒",
  teacherId: "t1",
  teacherName: "講師",
  type: "general",
  weekday: 4, // 木
  startTime: "17:00",
  duration: 60,
  format: "offline",
  ...over,
});
const none = { weekKeys: new Set<string>(), atKeys: new Set<string>() };
const run = (p: Partial<Parameters<typeof computeGeneration>[0]>) =>
  computeGeneration({ slots: [slot()], month: "2027-01", closureDates: new Set(), existing: none, ...p });

check(datesForWeekdayInMonth("2027-01", 4).join() === "2027-01-07,2027-01-14,2027-01-21,2027-01-28", "1月の木曜は4回");
check(run({}).toCreate.length === 4, "登録1件で4回作る");
check(run({}).toCreate[0].occurrenceDate === "2027-01-07" && run({}).toCreate[0].scheduledAt === "2027-01-07T17:00:00", "作る回の日と日時");

const r = sessionRangeForMonth("2027-01");
check(r.from === "2026-12-28" && r.to === "2027-02-01", `読む範囲は月にかかる週 (${r.from}〜${r.to})`);

check(run({ fromAt: "2027-01-15T09:00:00" }).toCreate.map((i) => i.occurrenceDate).join() === "2027-01-21,2027-01-28", "今日より前の日は作らない");
check(run({ fromAt: "2027-01-14T18:00:00" }).toCreate[0].occurrenceDate === "2027-01-21", "今日でも時刻が過ぎた回は作らない");
check(run({ fromAt: "2027-01-14T16:00:00" }).toCreate[0].occurrenceDate === "2027-01-14", "今日のまだ先の回は作る");
check(run({ closureDates: new Set(["2027-01-14"]) }).toCreate.length === 3, "休校日は飛ばす");
{
  const g = run({ slots: [slot({ skippedDates: ["2027-01-21"] })] });
  check(g.toCreate.length === 3 && g.skippedDeleted.length === 1 && g.skippedClosure.length === 0, "消した回の日は作り直さない（休みには数えない）");
  // 木曜の回を消したあと、登録を水曜に替えた：その週は作らない
  const w2 = run({ slots: [slot({ weekday: 3, skippedDates: ["2027-01-21"] })] });
  check(!w2.toCreate.some((i) => i.occurrenceDate === "2027-01-20") && w2.toCreate.length === 3, "消した週は曜日を替えても作らない");
}

// 動かした回（木→同じ週の土 18:00）：日時は違っても同じ週の同じ登録なので作らない
const moved = existingKeysOf([
  { studentId: "stu1", scheduledAt: "2027-01-09T18:00:00", recurringTemplateId: "tpl1", occurrenceDate: "2027-01-07" },
]);
const m = run({ existing: moved });
check(m.toCreate.length === 3 && !m.toCreate.some((i) => i.occurrenceDate === "2027-01-07"), "動かした回は作り直さない");

// 登録の曜日を木→水に替えた：作り済みの週には作らない
const made = existingKeysOf(
  ["2027-01-07", "2027-01-14"].map((d) => ({ studentId: "stu1", scheduledAt: `${d}T17:00:00`, recurringTemplateId: "tpl1", occurrenceDate: d }))
);
const w = run({ slots: [slot({ weekday: 3 })], existing: made });
check(w.toCreate.map((i) => i.occurrenceDate).join() === "2027-01-20,2027-01-27", "曜日を替えても作り済みの週は二重にしない");

// 以前に作った回（登録IDなし・秒無しの日時）
const legacy = existingKeysOf([{ studentId: "stu1", scheduledAt: "2027-01-14T17:00" }]);
check(run({ existing: legacy }).toCreate.length === 3, "登録IDの無い以前の回も重複とみなす");

// 別の生徒の同じ時刻は別
const other = existingKeysOf([{ studentId: "stu2", scheduledAt: "2027-01-14T17:00:00" }]);
check(run({ existing: other }).toCreate.length === 4, "別の生徒の回とは重ならない");

// 同じ登録が2件（同じ生徒・同じ時刻）でも1回だけ
check(run({ slots: [slot(), slot({ templateId: "tpl2" })] }).toCreate.length === 4, "同じ生徒・同じ日時は1回だけ");

// 授業を入れるで「毎週」: 選んだ日のあと月末まで、休校日は除く
check(
  JSON.stringify(weeklyDatesAfter("2026-12-05", new Set(["2026-12-19"]))) === JSON.stringify(["2026-12-12", "2026-12-26"]),
  "毎週: 12/5 から月末まで（12/19 は休校）"
);
check(weeklyDatesAfter("2026-12-28", new Set()).length === 0, "毎週: 月末の週なら足す回は無い");
check(
  JSON.stringify(weeklyDatesAfter("2027-02-01", new Set())) === JSON.stringify(["2027-02-08", "2027-02-15", "2027-02-22"]),
  "毎週: 2月"
);

if (failed) {
  console.error("失敗あり");
  process.exit(1);
}
console.log("すべて通過");
