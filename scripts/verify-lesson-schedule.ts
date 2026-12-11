/**
 * 授業の予定の日時計算（src/lib/sessions/schedule.ts）の検査。
 *   npx tsx scripts/verify-lesson-schedule.ts
 */
import {
  SCHEDULED_AT_PATTERN,
  addDays,
  addMinutesToTime,
  countRoomOverlaps,
  findClashes,
  lessonTimeOptions,
  overlaps,
  splitScheduledAt,
  toScheduledAt,
  todayJst,
  weekStartMonday,
} from "../src/lib/sessions/schedule";
import { parseScheduledAt } from "../src/lib/types/session";
import { sessionEventTimes } from "../src/lib/google/session-calendar";
import { formatSessionTimeJst } from "../src/lib/notifications/push-payload";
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

check(addMinutesToTime("18:00", 90) === "19:30" && addMinutesToTime("23:30", 60) === "00:30", "終わりの時刻");
check(lessonTimeOptions()[0] === "08:00" && lessonTimeOptions().at(-1) === "22:00" && lessonTimeOptions("17:15").includes("17:15"), "はじまりの候補");
{
  const ss = [
    { id: "a", status: "scheduled", teacherId: "t1", studentId: "s1", scheduledAt: "2026-12-17T17:00:00", duration: 60 },
    { id: "b", status: "cancelled", teacherId: "t2", studentId: "s2", scheduledAt: "2026-12-17T17:00:00", duration: 60 },
  ];
  const slot = { scheduledAt: "2026-12-17T17:30:00", duration: 60 };
  check(findClashes(slot, { teacherId: "t1" }, ss).teacher?.id === "a", "重なり: 講師");
  check(findClashes(slot, { teacherId: "t2", studentId: "s2" }, ss).teacher === null, "重なり: 取り消した回は数えない");
  check(findClashes(slot, { teacherId: "t1", excludeId: "a" }, ss).teacher === null, "重なり: 直している回そのものは数えない");
}

// 通知の時刻（サーバーは UTC。TZ=UTC で流しても日本時間で出ること）
check(formatSessionTimeJst("2026-12-17T17:00:00") === "12/17(木) 17:00", "通知: ゾーン無しを日本時間で出す");
check(formatSessionTimeJst("2026-12-17T08:00:00.000Z") === "12/17(木) 17:00", "通知: UTC の文字列も日本時間で出す");

// Google カレンダーの時刻（以前は UTC のサーバーで 9 時間ずれていた）
{
  const t = sessionEventTimes({ scheduledAt: "2026-12-17T17:00:00", duration: 90 });
  check(t.startIso === "2026-12-17T08:00:00.000Z" && t.endIso === "2026-12-17T09:30:00.000Z", "カレンダー: 17:00〜18:30 JST");
  const u = sessionEventTimes({ scheduledAt: "2026-12-17T17:00", duration: null });
  check(u.endIso === "2026-12-17T09:00:00.000Z", "カレンダー: 長さ未設定は60分");
}

// 部屋の定員（同じ時間・同じ部屋の回の数。取り消し・オンライン・自分は数えない）
{
  const base = { status: "scheduled", duration: 60 };
  const ss = [
    { ...base, id: "a", roomId: "r1", scheduledAt: "2026-12-17T17:00:00" },
    { ...base, id: "b", roomId: "r1", scheduledAt: "2026-12-17T17:30:00", status: "cancelled" },
    { ...base, id: "c", roomId: "r1", scheduledAt: "2026-12-17T17:00:00", format: "online" },
    { ...base, id: "d", roomId: "r2", scheduledAt: "2026-12-17T17:00:00" },
    { ...base, id: "e", roomId: "r1", scheduledAt: "2026-12-17T18:00:00" },
  ];
  const slot = { scheduledAt: "2026-12-17T17:00:00", duration: 60 };
  check(countRoomOverlaps(slot, "r1", ss) === 1, "部屋: 同じ部屋・重なる回だけ数える");
  check(countRoomOverlaps(slot, "r1", ss, "a") === 0, "部屋: 自分は数えない");
  check(countRoomOverlaps({ ...slot, duration: 90 }, "r1", ss) === 2, "部屋: 長いと次の回とも重なる");
  check(countRoomOverlaps(slot, null, ss) === 0, "部屋: 部屋なしは数えない");
}

if (failed) {
  console.error(`${failed} 件失敗`);
  process.exit(1);
}
console.log("すべて通過");
