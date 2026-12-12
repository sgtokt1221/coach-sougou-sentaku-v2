import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { livePresence, type LessonPresenceEntry } from "@/lib/sessions/presence";

/** 自分の授業に、いま相手が入っているか。受け箱は本人のものだけ読む */
export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["student", "teacher", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });

  const snap = await adminDb.doc(`lessonPresence/${auth.uid}`).get();
  const entries = snap.data()?.entries as Record<string, LessonPresenceEntry> | undefined;
  return NextResponse.json({ entries: livePresence(entries) });
}
