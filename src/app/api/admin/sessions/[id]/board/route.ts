import { NextRequest, NextResponse } from "next/server";
import { boardGuard as guard } from "@/lib/sessions/board-guard";
import {
  BoardError,
  loadBoard,
  setActiveBoardItem,
  setCoachPaused,
  setBoardTimer,
  showDocument,
  showPracticeQuestion,
  showResult,
} from "@/lib/sessions/board-store";
import {
  createDocumentFromRewrite,
  loadBoardTexts,
} from "@/lib/sessions/board-text-store";
import { pickDocumentScoreFields } from "@/lib/documents/score-axes";
import { BOARD_TIMER_MINUTES } from "@/lib/sessions/board";
import {
  CUSTOM_DOCUMENT_TYPE,
  documentTypeLabel,
  normalizeCustomName,
} from "@/lib/documents/kind";
import { newDocumentData } from "@/lib/documents/create";
import { ensureFacultyInfo } from "@/lib/universities/faculty-info-request";
import { MOCK_UNIVERSITIES } from "@/lib/matching/mockData";
import { CREATABLE_DOCUMENT_TYPES } from "@/lib/types/document";
import type { University } from "@/lib/types/university";
import type { Firestore } from "firebase-admin/firestore";
import { resolveUsage } from "@/lib/growth/practice-questions-helpers";

type Params = { params: Promise<{ id: string }> };

const USAGE_ORDER = { lesson: 0, extra: 1, homework: 2 } as const;

/** 大学と学部の名前。大学データに無ければ null */
async function universityFaculty(
  db: Firestore,
  universityId: string,
  facultyId: string
): Promise<{ universityName: string; facultyName: string } | null> {
  let uni: University | null =
    MOCK_UNIVERSITIES.find((u) => u.id === universityId) ?? null;
  const snap = await db.doc(`universities/${universityId}`).get();
  if (snap.exists) uni = { id: snap.id, ...snap.data() } as University;
  const fac = uni?.faculties?.find((f) => f.id === facultyId);
  return uni && fac
    ? { universityName: uni.name, facultyName: fac.name }
    : null;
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
  const [board, texts, docSnap, studentSnap] = await Promise.all([
    loadBoard(g.db, g.id),
    loadBoardTexts(g.db, g.id),
    g.db
      .collection("documents")
      .where("userId", "==", g.session.studentId)
      .get(),
    g.db.doc(`users/${g.session.studentId}`).get(),
  ]);
  // 書類を新しく作るときの志望校の候補（生徒が書類を作るときと同じ並び）
  const targetIds: string[] = Array.isArray(
    studentSnap.get("targetUniversities")
  )
    ? studentSnap.get("targetUniversities")
    : [];
  const targets = (
    await Promise.all(
      targetIds.map(async (compound) => {
        const [universityId, facultyId = ""] = compound.split(":");
        const names = await universityFaculty(g.db, universityId, facultyId);
        return names ? { universityId, facultyId, ...names } : null;
      })
    )
  ).filter((t) => t !== null);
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
      type: typeof d.type === "string" ? d.type : "",
      deadline: typeof d.deadline === "string" ? d.deadline : undefined,
      submissionPlanned: d.submissionPlanned === true,
      // 添削結果は本体の feedback、無ければ最後の版（生徒詳細の一覧と同じ順）
      aiScore: pickDocumentScoreFields(
        (d.feedback ??
          (Array.isArray(d.versions) ? d.versions.at(-1)?.feedback : null)) as
          | Parameters<typeof pickDocumentScoreFields>[0]
          | null
      ),
    }));
  return NextResponse.json({ board, questions, texts, documents, targets });
}

/**
 * POST — 生徒の画面を変える。
 * body: { action: "show", questionId } | { action: "showDocument", documentId, mode }
 *   | { action: "saveRewriteAsNew", itemId } | { action: "coachPause", paused } | { action: "activate", itemId } | { action: "hide" }
 *   | { action: "timer", itemId, minutes: 5 | 10 | … | null }
 *   | { action: "showResult", kind: "essay" | "interview", id }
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
    // 生徒の書類を新しく作って、そのまま一緒に直す（生徒が作るときと同じ newDocumentData を通す）
    if (body?.action === "createDocument") {
      const type = body.type;
      const universityId = body.universityId;
      const facultyId = body.facultyId;
      if (
        typeof type !== "string" ||
        !(CREATABLE_DOCUMENT_TYPES as readonly string[]).includes(type) ||
        typeof universityId !== "string" ||
        typeof facultyId !== "string" ||
        (type === CUSTOM_DOCUMENT_TYPE && !normalizeCustomName(body.customName))
      ) {
        return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
      }
      const names = await universityFaculty(g.db, universityId, facultyId);
      if (!names) {
        return NextResponse.json(
          { error: "大学・学部が見つかりません" },
          { status: 400 }
        );
      }
      const target =
        typeof body.targetWordCount === "number" &&
        Number.isInteger(body.targetWordCount) &&
        body.targetWordCount > 0 &&
        body.targetWordCount <= 10000
          ? body.targetWordCount
          : undefined;
      const data = newDocumentData(
        g.session.studentId,
        {
          type: type as (typeof CREATABLE_DOCUMENT_TYPES)[number],
          universityId,
          facultyId,
          ...names,
          targetWordCount: target,
          customName:
            typeof body.customName === "string" ? body.customName : undefined,
          question:
            typeof body.question === "string" ? body.question : undefined,
        },
        new Date().toISOString()
      );
      const ref = await g.db.collection("documents").add(data);
      await ensureFacultyInfo(universityId, facultyId);
      return NextResponse.json({
        documentId: ref.id,
        board: await showDocument(g.db, g.id, ref.id, "edit"),
      });
    }
    if (body?.action === "coachPause" && typeof body.paused === "boolean") {
      return NextResponse.json({
        board: await setCoachPaused(g.db, g.id, body.paused),
      });
    }
    if (
      body?.action === "saveRewriteAsNew" &&
      typeof body.itemId === "string"
    ) {
      return NextResponse.json(
        await createDocumentFromRewrite(g.db, g.id, body.itemId)
      );
    }
    if (body?.action === "activate" && typeof body.itemId === "string") {
      return NextResponse.json({
        board: await setActiveBoardItem(g.db, g.id, body.itemId),
      });
    }
    if (
      body?.action === "timer" &&
      typeof body.itemId === "string" &&
      (body.minutes === null ||
        BOARD_TIMER_MINUTES.includes(
          body.minutes as (typeof BOARD_TIMER_MINUTES)[number]
        ))
    ) {
      return NextResponse.json({
        board: await setBoardTimer(
          g.db,
          g.id,
          body.itemId,
          body.minutes as number | null
        ),
      });
    }
    if (
      body?.action === "showResult" &&
      (body.kind === "essay" || body.kind === "interview") &&
      typeof body.id === "string" &&
      body.id
    ) {
      return NextResponse.json({
        board: await showResult(g.db, g.id, body.kind, body.id),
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
