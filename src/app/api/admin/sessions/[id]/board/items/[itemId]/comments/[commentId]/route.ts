import { NextRequest, NextResponse } from "next/server";
import { boardGuard } from "@/lib/sessions/board-guard";
import { deleteBoardComment } from "@/lib/sessions/board-comment-store";

type Params = {
  params: Promise<{ id: string; itemId: string; commentId: string }>;
};

/** DELETE — 講師が付けたコメントを取り消す */
export async function DELETE(request: NextRequest, { params }: Params) {
  const p = await params;
  const g = await boardGuard(request, Promise.resolve(p));
  if ("error" in g) return g.error;
  await deleteBoardComment(g.db, g.id, p.commentId);
  return NextResponse.json({ ok: true });
}
