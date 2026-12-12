import { NextRequest } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import {
  boardCursorPut,
  boardTextGet,
  boardTextPost,
} from "@/lib/sessions/board-text-route";

type Params = { params: Promise<{ id: string; itemId: string }> };

const TEACHER = { role: "teacher" as const };

/** GET — 生徒の答案（購読できない画面は、これを読み直して追う） */
export async function GET(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  return boardTextGet(g.db, g.id, TEACHER, p.itemId);
}

/** POST — 講師が生徒の答案を直す。body: { text, baseRev }。正本は生徒の下書き */
export async function POST(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  return boardTextPost(request, g.db, g.id, TEACHER, p.itemId);
}

/** PUT — 講師のカーソルの位置。body: { pos, before } */
export async function PUT(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  return boardCursorPut(request, g.db, g.id, TEACHER, p.itemId);
}
