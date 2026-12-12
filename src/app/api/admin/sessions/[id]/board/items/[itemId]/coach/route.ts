import { NextRequest, NextResponse } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import { loadBoardCoach } from "@/lib/sessions/board-coach-store";

type Params = { params: Promise<{ id: string; itemId: string }> };

/** GET — 生徒と AI コーチのやりとり（先生の相談は board/consult） */
export async function GET(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  return NextResponse.json({
    messages: await loadBoardCoach(g.db, g.id, p.itemId),
  });
}
