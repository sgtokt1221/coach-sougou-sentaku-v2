import { NextRequest, NextResponse } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import { BoardError } from "@/lib/sessions/board-store";
import {
  loadBoardCoach,
  loadTeacherHint,
  makeTeacherHint,
} from "@/lib/sessions/board-coach-store";

export const maxDuration = 60;

type Params = { params: Promise<{ id: string; itemId: string }> };

/** GET — 生徒と AI コーチのやりとりと、先生へのヒント */
export async function GET(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  const [messages, hint] = await Promise.all([
    loadBoardCoach(g.db, g.id, p.itemId),
    loadTeacherHint(g.db, g.id, p.itemId),
  ]);
  return NextResponse.json({ messages, hint });
}

/** POST — 先生へのヒントを作る（先生が押したときだけ） */
export async function POST(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "AI 機能は現在利用できません" },
      { status: 503 }
    );
  }
  try {
    const hint = await makeTeacherHint(
      g.db,
      g.id,
      g.session.teacherId ?? "",
      p.itemId
    );
    return NextResponse.json({ hint });
  } catch (err) {
    if (err instanceof BoardError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[board hint] failed:", err);
    return NextResponse.json(
      { error: "ヒントを作れませんでした" },
      { status: 500 }
    );
  }
}
