/**
 * 授業の予定の日時計算（src/lib/sessions/schedule.ts）の検査。
 *   npx tsx scripts/verify-lesson-schedule.ts
 */
import {
  SCHEDULED_AT_PATTERN,
  addDays,
  overlaps,
  splitScheduledAt,
  toScheduledAt,
  todayJst,
  weekStartMonday,
} from "../src/lib/sessions/schedule";
import { parseScheduledAt } from "../src/lib/types/session";
import { normalizeScheduledAt, parseLessonDuration } from "../src/lib/sessions/lesson-input";

let failed = 0;
function check(cond: boolean, label: string) {
  console.log(cond ? "OK  " : "NG  ", label);
  if (!cond) failed++;
}

check(toScheduledAt("2026-12-17", "17:00") === "2026-12-17T17:00:00", "日と時刻から組み立てる");
check(toScheduledAt("2026-12-17", "7:00") === null, "時刻の形が違えば null");
check(toScheduledAt("2026/12/17", "17:00") === null, "日の形が違えば null");
check(toScheduledAt("2026-12-17", "24:00") === null, "24時は不正");
check(SCHEDULED_AT_PATTERN.test("2026-12-17T17:00:00"), "書く形に合う");
check(!SCHEDULED_AT_PATTERN.test("2026-12-17T17:00"), "秒無しは新しく書かない");

// 17:00 JST は 08:00Z（Google カレンダーの 9 時間ずれの再発防止）
check(
  new Date(parseScheduledAt("2026-12-17T17:00:00")).toISOString() === "2026-12-17T08:00:00.000Z",
  "17:00 JST は 08:00Z"
);

const s1 = splitScheduledAt("2026-12-17T17:00:00");
check(s1?.date === "2026-12-17" && s1?.time === "17:00", "ゾーン無しを分ける");
const s2 = splitScheduledAt("2026-12-17T17:30");
check(s2?.date === "2026-12-17" && s2?.time === "17:30", "秒無しの旧データも分ける");
const s3 = splitScheduledAt("2026-12-17T16:00:00.000Z");
check(s3?.date === "2026-12-18" && s3?.time === "01:00", "UTC の文字列は日本時間に直す（日をまたぐ）");
check(splitScheduledAt("壊れた値") === null, "壊れた値は null");

check(todayJst(Date.parse("2026-12-17T15:30:00Z")) === "2026-12-18", "UTC 15:30 は日本の翌日");
check(addDays("2026-12-31", 1) === "2027-01-01", "年をまたいで足す");
check(weekStartMonday("2026-12-17") === "2026-12-14", "木曜の週の月曜");
check(weekStartMonday("2026-12-20") === "2026-12-14", "日曜は前の月曜から");
check(weekStartMonday("2026-12-14") === "2026-12-14", "月曜はその日");

const a = { scheduledAt: "2026-12-17T17:00:00", duration: 60 };
check(overlaps(a, { scheduledAt: "2026-12-17T17:30:00", duration: 60 }), "途中で重なる");
check(!overlaps(a, { scheduledAt: "2026-12-17T18:00:00", duration: 60 }), "端が接するだけは重ならない");
check(overlaps(a, { scheduledAt: "2026-12-17T16:30", duration: null }), "長さ未設定は60分として重なる");
check(overlaps({ scheduledAt: "2026-12-17T18:00:00", duration: 90 }, { scheduledAt: "2026-12-17T19:00:00", duration: 60 }), "90分の回と重なる");
check(!overlaps(a, { scheduledAt: "2026-12-18T17:00:00", duration: 60 }), "別の日は重ならない");

check(normalizeScheduledAt("2026-12-24T16:30") === "2026-12-24T16:30:00", "API: 秒無しを秒付きにそろえる");
check(normalizeScheduledAt("2026-12-24T23:59:00") === "2026-12-24T23:59:00", "API: 23:59 は通す");
check(normalizeScheduledAt("2026-12-24T24:00:00") === null, "API: 24時は断る");
check(normalizeScheduledAt("2026-12-24T16:30:15") === null, "API: 秒が0でなければ断る");
check(normalizeScheduledAt("2026-12-24T16:30:00Z") === null, "API: ゾーン付きは断る");
check(parseLessonDuration(90) === 90 && parseLessonDuration(null) === null, "API: 長さ90と未設定を通す");
check(parseLessonDuration(5) === undefined && parseLessonDuration(60.5) === undefined && parseLessonDuration("60") === undefined, "API: 不正な長さを断る");

if (failed) {
  console.error(`${failed} 件失敗`);
  process.exit(1);
}
console.log("すべて通過");
