import { NextRequest, NextResponse } from "next/server";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import {
  addLessonWeakness,
  loadWeaknessRecords,
} from "@/lib/growth/weakness-store";
import {
  sortTeacherWeaknesses,
  toTeacherWeaknessItem,
} from "@/lib/growth/teacher-weakness-view";

/**
 * GET /api/admin/students/[id]/weaknesses — 講師の画面に出す課題（アーカイブ済みを除く。隠したものは hidden 付きで返す）
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const denied = await scopeStudentById(auth, id, { allowAssignedTeacher: true });
  if (denied) return denied;
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const loaded = await loadWeaknessRecords(adminDb, id);
  const items = loaded.records
    .map((w, i) => ({ w, docId: loaded.docIds[i] }))
    .filter(({ w }) => !w.archivedAt)
    // 文書の実際の ID を使う（古い経路で作られた文書は area と ID がずれていることがある）
    .map(({ w, docId }) => toTeacherWeaknessItem(w, docId));
  return NextResponse.json({ items: sortTeacherWeaknesses(items) });
}

/**
 * POST /api/admin/students/[id]/weaknesses — 講師が課題を1件足す。body: { area }
 * 確定操作（Enter・「追加」）でだけ呼ぶ。打ちかけは画面が持つ。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const denied = await scopeStudentById(auth, id, { allowAssignedTeacher: true });
  if (denied) return denied;
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const body = (await request.json().catch(() => null)) as { area?: unknown } | null;
  const area = typeof body?.area === "string" ? body.area.trim() : "";
  if (!area || area.length > 100) {
    return NextResponse.json({ error: "課題の名前を入れてください" }, { status: 400 });
  }
  await addLessonWeakness(adminDb, id, area);
  return NextResponse.json({ ok: true });
}
