import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import {
  createSessionCalendarEvent,
  deleteSessionCalendarEvent,
} from "@/lib/google/session-calendar";
import type { Session } from "@/lib/types/session";

async function loadSession(request: NextRequest, id: string) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return { error: auth };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return { error: NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 }) };
  }
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return { error: NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 }) };
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const denied = await assertSessionAccess(adminDb, session, auth);
  if (denied) return { error: denied };
  return { auth, db: adminDb, session };
}

/** 押した人の Google カレンダーに予定を作り、生徒を招く */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const loaded = await loadSession(request, id);
  if ("error" in loaded) return loaded.error;
  try {
    const r = await createSessionCalendarEvent(loaded.db, loaded.session, loaded.auth.uid);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ calendarEventId: r.eventId });
  } catch (err) {
    console.error("[calendar-event] create failed:", err);
    return NextResponse.json({ error: "Google カレンダーに入れられませんでした" }, { status: 500 });
  }
}

/** 予定だけを消す（授業は残す） */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const loaded = await loadSession(request, id);
  if ("error" in loaded) return loaded.error;
  try {
    const r = await deleteSessionCalendarEvent(loaded.db, loaded.session);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await loaded.db.doc(`sessions/${id}`).set(
      { calendarEventId: null, calendarOwnerUid: null, updatedAt: new Date().toISOString() },
      { merge: true }
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[calendar-event] delete failed:", err);
    return NextResponse.json({ error: "Google カレンダーの予定を消せませんでした" }, { status: 500 });
  }
}
