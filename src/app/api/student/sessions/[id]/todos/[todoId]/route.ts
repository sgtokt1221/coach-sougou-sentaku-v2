import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireRole } from "@/lib/api/auth";
import { reportForStudent } from "@/lib/sessions/shared-report";
import type { Session } from "@/lib/types/session";

/**
 * POST /api/student/sessions/[id]/todos/[todoId] — 「次の授業までにやること」のチェック。
 * body: { done: boolean }。本人の回で、送られた報告にある todo だけ。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; todoId: string }> }
) {
  const auth = await requireRole(request, ["student"]);
  if (auth instanceof NextResponse) return auth;
  const { id, todoId } = await params;
  const body = (await request.json().catch(() => null)) as { done?: unknown } | null;
  if (!body || typeof body.done !== "boolean") {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const ref = adminDb.doc(`sessions/${id}`);
  const snap = await ref.get();
  const session = snap.exists ? ({ id: snap.id, ...snap.data() } as Session) : null;
  if (!session || session.studentId !== auth.uid) {
    return NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 });
  }
  const report = reportForStudent(session);
  if (!report?.todos.some((t) => t.id === todoId)) {
    return NextResponse.json({ error: "やることが見つかりません" }, { status: 404 });
  }
  const now = new Date().toISOString();
  // 講師の欄（updatedAt・欄の版）は動かさない。チェックの欄だけを書く
  await ref.update({
    [`studentTodoChecks.${todoId}`]: body.done ? now : FieldValue.delete(),
  });
  return NextResponse.json({ checkedAt: body.done ? now : null });
}
