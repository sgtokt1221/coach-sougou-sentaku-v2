import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import {
  boardCursorPut,
  boardTextGet,
  boardTextPost,
} from "@/lib/sessions/board-text-route";

type Params = { params: Promise<{ id: string; itemId: string }> };

async function setup(request: NextRequest) {
  const auth = await requireRole(request, ["student"]);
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
  return { db: adminDb, writer: { role: "student" as const, uid: auth.uid } };
}

/** GET — 授業で出された問題に書いている自分の答案 */
export async function GET(request: NextRequest, { params }: Params) {
  const s = await setup(request);
  if ("error" in s) return s.error;
  const { id, itemId } = await params;
  return boardTextGet(s.db, id, s.writer, itemId);
}

/** POST — 答案を保存する。body: { text, baseRev } */
export async function POST(request: NextRequest, { params }: Params) {
  const s = await setup(request);
  if ("error" in s) return s.error;
  const { id, itemId } = await params;
  return boardTextPost(request, s.db, id, s.writer, itemId);
}

/** PUT — 自分のカーソルの位置。body: { pos, before } */
export async function PUT(request: NextRequest, { params }: Params) {
  const s = await setup(request);
  if ("error" in s) return s.error;
  const { id, itemId } = await params;
  return boardCursorPut(request, s.db, id, s.writer, itemId);
}
