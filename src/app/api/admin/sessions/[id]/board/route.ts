import { NextRequest, NextResponse } from "next/server";
import { boardGuard as guard } from "@/lib/sessions/board-guard";
import {
  BoardError,
  loadBoard,
  setActiveBoardItem,
  setCoachPaused,
  showDocument,
  showPracticeQuestion,
} from "@/lib/sessions/board-store";
import {
  createDocumentFromRewrite,
  loadBoardTexts,
} from "@/lib/sessions/board-text-store";
import { documentTypeLabel } from "@/lib/documents/kind";
import { resolveUsage } from "@/lib/growth/practice-questions-helpers";

type Params = { params: Promise<{ id: string }> };

const USAGE_ORDER = { lesson: 0, extra: 1, homework: 2 } as const;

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
  const [board, texts, docSnap] = await Promise.all([
    loadBoard(g.db, g.id),
    loadBoardTexts(g.db, g.id),
    g.db
      .collection("documents")
      .where("userId", "==", g.session.studentId)
      .get(),
  ]);
  // 生徒の書類（作成の途中のものは除く）。本文は送らない
  const documents = docSnap.docs
    .map((d): Record<string, unknown> & { id: string } => ({
      ...d.data(),
      id: d.id,
    }))
    .filter((d) => {
      const w = d.wizardState as { completed?: boolean } | undefined;
      return !w || w.completed === true;
    })
    .sort((a, b) =>
      String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))
    )
    .map((d) => ({
      id: d.id,
      label: documentTypeLabel({ type: d.type, customName: d.customName }),
      universityName:
        typeof d.universityName === "string" ? d.universityName : "",
      facultyName: typeof d.facultyName === "string" ? d.facultyName : "",
      wordCount: typeof d.wordCount === "number" ? d.wordCount : 0,
    }));
  return NextResponse.json({ board, questions, texts, documents });
}

/**
 * POST — 生徒の画面を変える。
 * body: { action: "show", questionId } | { action: "showDocument", documentId, mode }
 *   | { action: "saveRewriteAsNew", itemId } | { action: "coachPause", paused } | { action: "activate", itemId } | { action: "hide" }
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
    if (
      body?.action === "showDocument" &&
      typeof body.documentId === "string" &&
      (body.mode === "edit" || body.mode === "rewrite")
    ) {
      return NextResponse.json({
        board: await showDocument(g.db, g.id, body.documentId, body.mode),
      });
    }
    if (body?.action === "coachPause" && typeof body.paused === "boolean") {
      return NextResponse.json({
        board: await setCoachPaused(g.db, g.id, body.paused),
      });
    }
    if (body?.action === "saveRewriteAsNew" && typeof body.itemId === "string") {
      return NextResponse.json(
        await createDocumentFromRewrite(g.db, g.id, body.itemId)
      );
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
