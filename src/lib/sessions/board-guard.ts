import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import type { Session } from "@/lib/types/session";

/**
 * 講師側の板の API の入口。担当の講師・同じ塾の管理者・本部だけ通し、
 * 生徒の決まっていない回は断る。
 */
export async function boardGuard(
  request: NextRequest,
  params: Promise<{ id: string }>
) {
  const { id } = await params;
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return { error: auth };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return {
      error: NextResponse.json(
        { error: "サーバー設定エラー" },
        { status: 500 }
      ),
    };
  }
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return {
      error: NextResponse.json(
        { error: "セッションが見つかりません" },
        { status: 404 }
      ),
    };
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const accessError = await assertSessionAccess(adminDb, session, auth);
  if (accessError) return { error: accessError };
  if (!session.studentId) {
    return {
      error: NextResponse.json(
        { error: "生徒が決まっていない回には出せません" },
        { status: 400 }
      ),
    };
  }
  return { db: adminDb, id, session };
}
