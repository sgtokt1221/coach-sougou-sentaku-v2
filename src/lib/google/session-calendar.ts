/**
 * 授業と Google カレンダーの予定をそろえる（サーバー専用）。
 *
 * - 予定は「入れた人」のカレンダーに作り、その人の uid を calendarOwnerUid に残す。
 *   以前は講師のカレンダーを見ていたので、講師を替えると予定が見つからず直せなかった。
 * - 時刻は parseScheduledAt で読む。サーバー（UTC）で new Date(scheduledAt) とすると
 *   日本時間の 17:00 が 17:00Z になり、カレンダーで 9 時間ずれていた。
 * - 予定の書き換えは生徒にメールが届く（sendUpdates: all）。自動保存のたびに呼ばず、
 *   「予定を直す」を閉じたとき・表で動かしたときに1回だけ呼ぶ。
 */
import type { Firestore } from "firebase-admin/firestore";
import {
  createCalendarEvent,
  deleteEvent,
  getAuthedClient,
  updateEvent,
} from "@/lib/google/calendar-client";
import { parseScheduledAt, sessionEndTime } from "@/lib/types/session";
import type { Session } from "@/lib/types/session";

const SESSION_TYPE_LABEL: Record<string, string> = {
  coaching: "面談",
  mock_interview: "模擬面接",
  essay_review: "小論文レビュー",
  general: "面談",
  group_review: "グループ添削",
};

export function sessionEventTimes(session: Pick<Session, "scheduledAt" | "duration">): {
  startIso: string;
  endIso: string;
} {
  return {
    startIso: new Date(parseScheduledAt(session.scheduledAt)).toISOString(),
    endIso: new Date(sessionEndTime(session)).toISOString(),
  };
}

function summaryOf(session: Session): string {
  const type = session.isResearch ? "探究授業" : SESSION_TYPE_LABEL[session.type] ?? "授業";
  return `${type}: ${session.studentName ?? ""}`.trim();
}

function descriptionOf(session: Session): string {
  const parts: string[] = [];
  if (session.prepPlan?.goal) parts.push(`今日のゴール: ${session.prepPlan.goal}`);
  if (session.notes) parts.push(session.notes);
  return parts.join("\n\n");
}

/** 予定が入っているカレンダーの持ち主。旧データは講師 */
export function calendarOwnerOf(session: Session): string | null {
  return session.calendarOwnerUid || session.teacherId || null;
}

export type CalendarResult =
  | { ok: true; eventId?: string }
  | { ok: false; status: number; error: string };

/** 押した人のカレンダーに予定を作り、生徒を招く */
export async function createSessionCalendarEvent(
  db: Firestore,
  session: Session,
  ownerUid: string
): Promise<CalendarResult> {
  if (session.calendarEventId) {
    return { ok: false, status: 409, error: "Google カレンダーにはもう入っています" };
  }
  const authed = await getAuthedClient(db, ownerUid);
  if (!authed) {
    return { ok: false, status: 400, error: "Google カレンダーが連携されていません" };
  }
  const studentEmail = session.studentId
    ? ((await db.doc(`users/${session.studentId}`).get()).data()?.email as string | undefined)
    : undefined;
  const { eventId } = await createCalendarEvent(authed.client, {
    summary: summaryOf(session),
    description: descriptionOf(session),
    ...sessionEventTimes(session),
    attendeeEmails: studentEmail ? [studentEmail] : undefined,
  });
  await db.doc(`sessions/${session.id}`).set(
    { calendarEventId: eventId, calendarOwnerUid: ownerUid, updatedAt: new Date().toISOString() },
    { merge: true }
  );
  return { ok: true, eventId };
}

/** 授業の今の日時・長さ・状態を予定へ写す。予定が無ければ何もしない */
export async function syncSessionCalendarEvent(
  db: Firestore,
  session: Session
): Promise<CalendarResult> {
  if (!session.calendarEventId) return { ok: true };
  const owner = calendarOwnerOf(session);
  const authed = owner ? await getAuthedClient(db, owner) : null;
  if (!authed) {
    return { ok: false, status: 400, error: "予定を入れた人の Google カレンダーが連携されていません" };
  }
  await updateEvent(authed.client, session.calendarEventId, {
    summary: summaryOf(session),
    description: descriptionOf(session),
    ...sessionEventTimes(session),
    status: session.status === "cancelled" ? "cancelled" : "confirmed",
  });
  return { ok: true };
}

/** 予定を消す（授業を消したとき）。もう無ければ成功扱い */
export async function deleteSessionCalendarEvent(
  db: Firestore,
  session: Session
): Promise<CalendarResult> {
  if (!session.calendarEventId) return { ok: true };
  const owner = calendarOwnerOf(session);
  const authed = owner ? await getAuthedClient(db, owner) : null;
  if (!authed) {
    return { ok: false, status: 400, error: "予定を入れた人の Google カレンダーが連携されていません" };
  }
  await deleteEvent(authed.client, session.calendarEventId);
  return { ok: true };
}
