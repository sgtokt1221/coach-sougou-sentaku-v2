import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import {
  BoardError,
  loadBoard,
  setActiveBoardItem,
  showPracticeQuestion,
} from "@/lib/sessions/board-store";
import { loadBoardTexts } from "@/lib/sessions/board-text-store";
import { resolveUsage } from "@/lib/growth/practice-questions-helpers";
import type { Session } from "@/lib/types/session";

type Params = { params: Promise<{ id: string }> };

const USAGE_ORDER = { lesson: 0, extra: 1, homework: 2 } as const;

async function guard(request: NextRequest, params: Params["params"]) {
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

/** GET — 生徒の画面に出している問題、出せる類題、生徒が書いている答案 */
export async function GET(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const questions = (g.session.practiceQuestions ?? [])
    .filter((q) => q.title?.trim())
    .map((q) => ({
      id: q.id,
      type: q.type,
      title: q.title.trim(),
      usage: resolveUsage(q),
    }))
    .sort((a, b) => USAGE_ORDER[a.usage] - USAGE_ORDER[b.usage]);
  const [board, texts] = await Promise.all([
    loadBoard(g.db, g.id),
    loadBoardTexts(g.db, g.id),
  ]);
  return NextResponse.json({ board, questions, texts });
}

/**
 * POST — 生徒の画面を変える。
 * body: { action: "show", questionId } | { action: "activate", itemId } | { action: "hide" }
 */
export async function POST(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  try {
    if (body?.action === "show" && typeof body.questionId === "string") {
      return NextResponse.json({
        board: await showPracticeQuestion(g.db, g.id, body.questionId),
      });
    }
    if (body?.action === "activate" && typeof body.itemId === "string") {
      return NextResponse.json({
        board: await setActiveBoardItem(g.db, g.id, body.itemId),
      });
    }
    if (body?.action === "hide") {
      return NextResponse.json({
        board: await setActiveBoardItem(g.db, g.id, null),
      });
    }
  } catch (err) {
    if (err instanceof BoardError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[board] failed:", err);
    return NextResponse.json(
      { error: "生徒の画面を変えられませんでした" },
      { status: 500 }
    );
  }
  return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
}
