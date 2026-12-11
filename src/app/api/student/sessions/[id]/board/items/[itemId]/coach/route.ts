import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { BoardError } from "@/lib/sessions/board-store";
import {
  askBoardCoach,
  loadBoardCoach,
} from "@/lib/sessions/board-coach-store";

export const maxDuration = 60;

type Params = { params: Promise<{ id: string; itemId: string }> };

async function ownSession(request: NextRequest, id: string) {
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
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists || snap.data()?.studentId !== auth.uid) {
    return {
      error: NextResponse.json(
        { error: "セッションが見つかりません" },
        { status: 404 }
      ),
    };
  }
  return { db: adminDb, uid: auth.uid };
}

/** GET — この問題で AI コーチとしたやりとり */
export async function GET(request: NextRequest, { params }: Params) {
  const { id, itemId } = await params;
  const g = await ownSession(request, id);
  if ("error" in g) return g.error;
  return NextResponse.json({
    messages: await loadBoardCoach(g.db, id, itemId),
  });
}

/** POST — 授業中の AI コーチに聞く。body: { question } */
export async function POST(request: NextRequest, { params }: Params) {
  const { id, itemId } = await params;
  const g = await ownSession(request, id);
  if ("error" in g) return g.error;
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "AI 機能は現在利用できません" },
      { status: 503 }
    );
  }
  const body = (await request.json().catch(() => null)) as {
    question?: unknown;
  } | null;
  try {
    const messages = await askBoardCoach(
      g.db,
      id,
      g.uid,
      itemId,
      typeof body?.question === "string" ? body.question : ""
    );
    return NextResponse.json({ messages });
  } catch (err) {
    if (err instanceof BoardError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[board coach] failed:", err);
    return NextResponse.json(
      { error: "AI コーチに聞けませんでした" },
      { status: 500 }
    );
  }
}
