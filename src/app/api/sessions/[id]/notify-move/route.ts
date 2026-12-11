import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { normalizeScheduledAt } from "@/lib/sessions/lesson-input";
import { notifyLessonMoved } from "@/lib/sessions/lesson-notify";
import type { Session } from "@/lib/types/session";

/**
 * 「予定を直す」を閉じたときに1回だけ呼ぶ。開いたときの日時（previousScheduledAt）と
 * 今の日時が違えば、生徒へ「日時が変わりました」を送る。同じなら何もしない。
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
  if (session.status !== "scheduled") return NextResponse.json({ sent: false });

  const current = normalizeScheduledAt(session.scheduledAt) ?? session.scheduledAt;
  try {
    const sent = await notifyLessonMoved(session.studentId, session.id, previous, current);
    return NextResponse.json({ sent });
  } catch (e) {
    console.warn("[sessions] 日時の変更の通知に失敗:", e);
    return NextResponse.json({ sent: false });
  }
}
