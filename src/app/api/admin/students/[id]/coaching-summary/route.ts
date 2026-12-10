import { NextRequest, NextResponse } from "next/server";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import {
  appendCoachingLine,
  loadCoachingSummary,
  writeCoachingField,
} from "@/lib/coaching/summary-store";
import { COACHING_TEXT_FIELDS, type CoachingTextField } from "@/lib/types/coaching-summary";

async function guard(request: NextRequest, id: string) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return { error: auth };
  const denied = await scopeStudentById(auth, id, { allowAssignedTeacher: true });
  if (denied) return { error: denied };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return { error: NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 }) };
  }
  return { auth, db: adminDb };
}

const isField = (v: unknown): v is CoachingTextField =>
  (COACHING_TEXT_FIELDS as readonly string[]).includes(String(v));

/** GET /api/admin/students/[id]/coaching-summary — 指導のまとめ */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await guard(request, id);
  if ("error" in g) return g.error;
  return NextResponse.json({ summary: await loadCoachingSummary(g.db, id) });
}

/**
 * PATCH — 1つの欄を書く。
 * body: { field, value, baseUpdatedAt } … 自動保存（版が古ければ 409）
 * body: { field, appendLine } … 試した教え方を欄の末尾に足す（版は見ない）
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await guard(request, id);
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || !isField(body.field)) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  if (typeof body.appendLine === "string") {
    if (!body.appendLine.trim()) {
      return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
    }
    const r = await appendCoachingLine(g.db, id, body.field, body.appendLine, g.auth.uid);
    return NextResponse.json({ updatedAt: r.version, value: r.value });
  }
  if (typeof body.value !== "string") {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  const r = await writeCoachingField(g.db, id, body.field, body.value, body, g.auth.uid);
  if ("conflict" in r) {
    return NextResponse.json(
      { error: "別の画面でより新しい内容が保存されています", updatedAt: r.conflict },
      { status: 409 }
    );
  }
  return NextResponse.json({ updatedAt: r.version });
}
