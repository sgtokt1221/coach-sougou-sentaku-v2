import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import type { EssayInlineComment } from "@/lib/types/essay";

/**
 * POST /api/documents/[id]/comments/read
 * 生徒（本人）が書類を開いたとき、先生の範囲コメントを既読にする。
 * 本文の版（updatedAt）は変えない。変えると開いている編集画面の自動保存が 409 で止まる。
 * 読み直しから書き込みまでの間に先生がコメントを足しても消さないよう、トランザクションで行う。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authResult = await requireRole(request, ["student"]);
  if (authResult instanceof NextResponse) return authResult;
  const { uid } = authResult;

  try {
    const { id } = await params;
    if (!adminDb) {
      return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
    }
    const db = adminDb;
    const ref = db.doc(`documents/${id}`);
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return { status: 404 as const };
      if (snap.data()?.userId !== uid) return { status: 403 as const };
      const list = (snap.data()?.inlineComments ?? []) as EssayInlineComment[];
      const unread = list.filter((c) => !c.read).length;
      if (unread > 0) {
        tx.update(ref, {
          inlineComments: list.map((c) => (c.read ? c : { ...c, read: true })),
        });
      }
      return { status: 200 as const, marked: unread };
    });
    if (result.status === 404) {
      return NextResponse.json({ error: "書類が見つかりません" }, { status: 404 });
    }
    if (result.status === 403) {
      return NextResponse.json({ error: "権限がありません" }, { status: 403 });
    }
    return NextResponse.json({ success: true, marked: result.marked });
  } catch (error) {
    console.error("Document comment read error:", error);
    return NextResponse.json({ error: "既読処理に失敗しました" }, { status: 500 });
  }
}
