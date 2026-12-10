import { NextRequest, NextResponse } from "next/server";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import {
  listCoachingVersions,
  restoreCoachingVersion,
} from "@/lib/coaching/summary-store";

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

/** GET — 前の版（新しい順に20件） */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await guard(request, id);
  if ("error" in g) return g.error;
  return NextResponse.json({ versions: await listCoachingVersions(g.db, id) });
}

/** POST — 前の版に戻す。body: { versionId } */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const g = await guard(request, id);
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as { versionId?: unknown } | null;
  if (!body || typeof body.versionId !== "string" || !body.versionId) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  const summary = await restoreCoachingVersion(g.db, id, body.versionId, g.auth.uid);
  if (!summary) return NextResponse.json({ error: "版が見つかりません" }, { status: 404 });
  return NextResponse.json({ summary });
}
