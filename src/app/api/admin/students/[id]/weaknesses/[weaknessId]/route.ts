import { NextRequest, NextResponse } from "next/server";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import {
  updateWeaknessTeacherFields,
  type WeaknessTeacherPatch,
} from "@/lib/growth/weakness-store";

const STAGES = new Set(["critical", "warning", "improving", "resolved"]);

/**
 * PATCH /api/admin/students/[id]/weaknesses/[weaknessId] — 講師の項目を直す。
 * body: { displayName?: string|null, stage?: stage|null, hidden?: boolean, baseUpdatedAt }
 * 版が古ければ 409。統合で文書が消えていれば 410（読み込み直してもらう）。
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; weaknessId: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id, weaknessId } = await params;
  const denied = await scopeStudentById(auth, id, { allowAssignedTeacher: true });
  if (denied) return denied;
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "入力が不正です" }, { status: 400 });

  const patch: WeaknessTeacherPatch = {};
  if ("displayName" in body) {
    if (body.displayName !== null && typeof body.displayName !== "string") {
      return NextResponse.json({ error: "名前が不正です" }, { status: 400 });
    }
    const name = (body.displayName as string | null)?.slice(0, 100) ?? null;
    patch.displayName = name;
  }
  if ("stage" in body) {
    if (body.stage !== null && !STAGES.has(String(body.stage))) {
      return NextResponse.json({ error: "段階が不正です" }, { status: 400 });
    }
    patch.stage = body.stage as WeaknessTeacherPatch["stage"];
  }
  if ("hidden" in body) patch.hidden = body.hidden === true;

  const result = await updateWeaknessTeacherFields(
    adminDb,
    id,
    weaknessId,
    patch,
    body,
    auth.uid
  );
  if (result.ok) return NextResponse.json({ updatedAt: result.version });
  if (result.reason === "not_found") {
    return NextResponse.json(
      { error: "この課題はほかの課題にまとめられました。読み込み直してください" },
      { status: 410 }
    );
  }
  return NextResponse.json(
    { error: "別の画面でより新しい内容が保存されています", updatedAt: result.version },
    { status: 409 }
  );
}
