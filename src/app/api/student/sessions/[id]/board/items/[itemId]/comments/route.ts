import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { listBoardComments } from "@/lib/sessions/board-comment-store";

type Params = { params: Promise<{ id: string; itemId: string }> };

/** GET — 自分の答案に先生が付けたコメント（購読できない画面が読み直す） */
export async function GET(request: NextRequest, { params }: Params) {
  const auth = await requireRole(request, ["student"]);
  if (auth instanceof NextResponse) return auth;
  const { id, itemId } = await params;
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists || snap.data()?.studentId !== auth.uid) {
    return NextResponse.json(
      { error: "セッションが見つかりません" },
      { status: 404 }
    );
  }
  return NextResponse.json({
    comments: await listBoardComments(adminDb, id, itemId),
  });
}
