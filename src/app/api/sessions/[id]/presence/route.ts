import { FieldValue } from "firebase-admin/firestore";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { sessionEndTime, type Session } from "@/lib/types/session";
import {
  presenceWindowOpen,
  stalePresenceKeys,
  type LessonPresenceEntry,
  type PresenceRole,
} from "@/lib/sessions/presence";

const ROLES = ["student", "teacher", "admin", "superadmin"];

type Resolved =
  | { ok: true; session: Session; fromRole: PresenceRole; recipient: string | null; fromName: () => Promise<string> }
  | { ok: false; res: NextResponse };

/** 呼んだ人がこの回のどちら側か、知らせる相手は誰かを決める */
async function resolve(
  db: FirebaseFirestore.Firestore,
  request: NextRequest,
  id: string
): Promise<Resolved> {
  const auth = await requireRole(request, ROLES);
  if (auth instanceof NextResponse) return { ok: false, res: auth };
  const snap = await db.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return { ok: false, res: NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 }) };
  }
  const session = { id: snap.id, ...snap.data() } as Session;

  if (auth.role === "student") {
    if (session.studentId !== auth.uid) {
      return { ok: false, res: NextResponse.json({ error: "権限がありません" }, { status: 403 }) };
    }
    return {
      ok: true,
      session,
      fromRole: "student",
      recipient: session.teacherId ?? null,
      fromName: async () => session.studentName || "生徒",
    };
  }

  const denied = await assertSessionAccess(db, session, auth);
  if (denied) return { ok: false, res: denied };
  return {
    ok: true,
    session,
    fromRole: "teacher",
    recipient: session.studentId ?? null,
    fromName: async () => {
      if (session.teacherId === auth.uid && session.teacherName) return session.teacherName;
      const u = (await db.doc(`users/${auth.uid}`).get()).data() ?? {};
      return (u.displayName as string) || (u.name as string) || "先生";
    },
  };
}

/** 授業の画面を開いている間、一定の間隔で呼ぶ。相手の受け箱に「入っている」を書く */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  const { id } = await params;
  const r = await resolve(adminDb, request, id);
  if (!r.ok) return r.res;
  const { session, recipient } = r;
  const now = Date.now();
  // 1対1で相手がいて、当日のその時間帯（10分前〜終わり）だけ知らせる
  if (!recipient || !presenceWindowOpen(session, now)) {
    return NextResponse.json({ ok: true, live: false });
  }

  const ref = adminDb.doc(`lessonPresence/${recipient}`);
  const current = (await ref.get()).data()?.entries as Record<string, LessonPresenceEntry> | undefined;
  const entry: LessonPresenceEntry = {
    sessionId: session.id,
    fromRole: r.fromRole,
    fromName: await r.fromName(),
    at: now,
    scheduledAt: session.scheduledAt,
    endAt: sessionEndTime(session),
    format: session.format === "online" ? "online" : "offline",
  };
  const entries: Record<string, unknown> = { [session.id]: entry };
  // 終わった回はここで片付ける（受け箱が回の数だけ育たないように）
  for (const k of stalePresenceKeys(current, now)) {
    if (k !== session.id) entries[k] = FieldValue.delete();
  }
  await ref.set({ entries, updatedAt: new Date(now).toISOString() }, { merge: true });
  return NextResponse.json({ ok: true, live: true });
}

/** 授業の画面を離れたとき。相手の受け箱からすぐ消す（呼べなくても時間で消える） */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  const { id } = await params;
  const r = await resolve(adminDb, request, id);
  if (!r.ok) return r.res;
  if (!r.recipient) return NextResponse.json({ ok: true });
  const ref = adminDb.doc(`lessonPresence/${r.recipient}`);
  const entry = (await ref.get()).data()?.entries?.[id] as LessonPresenceEntry | undefined;
  // 別の側（同じ回の別の人）の知らせは消さない
  if (entry && entry.fromRole === r.fromRole) {
    await ref.set({ entries: { [id]: FieldValue.delete() } }, { merge: true });
  }
  return NextResponse.json({ ok: true });
}
