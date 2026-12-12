import { NextRequest, NextResponse } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import { BoardError } from "@/lib/sessions/board-store";
import {
  askTeacherConsult,
  loadTeacherConsult,
} from "@/lib/sessions/teacher-consult";

export const maxDuration = 60;

type Params = { params: Promise<{ id: string }> };

/** GET — 先生と AI の相談（先生だけが読む） */
export async function GET(request: NextRequest, { params }: Params) {
  const g = await boardGuard(request, params);
  if ("error" in g) return g.error;
  return NextResponse.json({ messages: await loadTeacherConsult(g.db, g.id) });
}

/** POST — 先生が AI に相談する。body: { question } */
export async function POST(request: NextRequest, { params }: Params) {
  const g = await boardGuard(request, params);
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
  if (typeof body?.question !== "string") {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  try {
    const messages = await askTeacherConsult(
      g.db,
      { ...g.session, id: g.id },
      body.question
    );
    return NextResponse.json({ messages });
  } catch (err) {
    if (err instanceof BoardError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[teacher consult] failed:", err);
    return NextResponse.json(
      { error: "AI に相談できませんでした" },
      { status: 500 }
    );
  }
}
