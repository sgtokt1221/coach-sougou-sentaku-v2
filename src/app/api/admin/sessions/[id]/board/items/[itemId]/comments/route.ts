import { NextRequest, NextResponse } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import { BoardError } from "@/lib/sessions/board-store";
import {
  addBoardComment,
  listBoardComments,
} from "@/lib/sessions/board-comment-store";

type Params = { params: Promise<{ id: string; itemId: string }> };

/** GET — この問題の答案へのコメント */
export async function GET(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  return NextResponse.json({
    comments: await listBoardComments(g.db, g.id, p.itemId),
  });
}

/** POST — 答案の途中の文にコメントを付ける。body: { body, anchor } */
export async function POST(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  try {
    const comment = await addBoardComment(
      g.db,
      g.id,
      p.itemId,
      body?.body,
      body?.anchor
    );
    return NextResponse.json({ comment });
  } catch (err) {
    if (err instanceof BoardError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[board comment] failed:", err);
    return NextResponse.json(
      { error: "コメントを付けられませんでした" },
      { status: 500 }
    );
  }
}
