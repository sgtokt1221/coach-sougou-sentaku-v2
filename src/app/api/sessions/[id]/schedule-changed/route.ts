import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { normalizeScheduledAt } from "@/lib/sessions/lesson-input";
import { notifyLessonMoved } from "@/lib/sessions/lesson-notify";
import { syncSessionCalendarEvent } from "@/lib/google/session-calendar";
import type { Session } from "@/lib/types/session";

/**
 * 予定の日時・長さを直し終えたときに1回だけ呼ぶ（「予定を直す」を閉じたとき、表で動かしたとき）。
 * - 開いたときの日時（previousScheduledAt）と今の日時が違えば、生徒へ「日時が変わりました」
 * - Google カレンダーに予定があれば、今の日時・長さへそろえる（生徒にメールが届くので、保存ごとには呼ばない）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const previous = normalizeScheduledAt(body?.previousScheduledAt);
  if (!previous) {
    return NextResponse.json({ error: "日時が不正です" }, { status: 400 });
  }

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }
  const session = { ...snap.data(), id: snap.id } as Session;
  const denied = await assertSessionAccess(adminDb, session, auth);
  if (denied) return denied;

  let calendar: "none" | "synced" | "failed" = "none";
  if (session.calendarEventId) {
    try {
      const r = await syncSessionCalendarEvent(adminDb, session);
      calendar = r.ok ? "synced" : "failed";
      if (!r.ok) console.warn("[sessions] カレンダーをそろえられない:", r.error);
    } catch (e) {
      calendar = "failed";
      console.warn("[sessions] カレンダーの書き換えに失敗:", e);
    }
  }

  let sent = false;
  if (session.status === "scheduled") {
    const current = normalizeScheduledAt(session.scheduledAt) ?? session.scheduledAt;
    try {
      sent = await notifyLessonMoved(session.studentId, session.id, previous, current);
    } catch (e) {
      console.warn("[sessions] 日時の変更の通知に失敗:", e);
    }
  }
  return NextResponse.json({ sent, calendar });
}
