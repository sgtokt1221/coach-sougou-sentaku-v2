import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import {
  SESSION_CONFLICT_MESSAGE,
  writeSessionField,
} from "@/lib/api/session-field-write";
import type { Session, LessonDebrief } from "@/lib/types/session";

/**
 * POST /api/admin/sessions/[id]/debrief — 振り返りの自動保存。
 *
 * 弱点DBへは入れない。打ちかけの文字（「論」「論理」）が別々の弱点として積まれるため。
 * 講師が1件ずつ確定したときだけ debrief/weakness で入れる。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 });
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const accessError = await assertSessionAccess(adminDb, session, auth);
  if (accessError) return accessError;

  const body = (await request.json().catch(() => null)) as {
    notes?: string;
    newWeaknessAreas?: string[];
    nextAgendaSeed?: string;
    reflectionPoints?: string[];
    baseUpdatedAt?: string | null;
  } | null;
  if (!body) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }

  let patched: LessonDebrief | null = null;
  const result = await writeSessionField(adminDb, id, "debrief", body, (current) => {
    const existing: Partial<LessonDebrief> = current.debrief ?? {};
    // 空行は保存しない。画面は応答で入力欄を置き換えないので、打ちかけの空行は画面に残る
    const reflectionPoints = Array.isArray(body.reflectionPoints)
      ? body.reflectionPoints
          .map((r) => String(r).trim())
          .filter((r) => r.length > 0)
          .map((r) => r.slice(0, 300))
          .slice(0, 10)
      : existing.reflectionPoints ?? [];
    const newWeaknessAreas = Array.isArray(body.newWeaknessAreas)
      ? Array.from(
          new Set(
            body.newWeaknessAreas
              .map((a) => String(a).trim())
              .filter((a) => a.length > 0 && a.length <= 100),
          ),
        )
      : existing.newWeaknessAreas ?? [];
    patched = {
      notes:
        typeof body.notes === "string" ? body.notes.slice(0, 3000) : existing.notes ?? "",
      newWeaknessAreas,
      nextAgendaSeed:
        typeof body.nextAgendaSeed === "string"
          ? body.nextAgendaSeed.slice(0, 1000)
          : existing.nextAgendaSeed ?? "",
      reflectionPoints,
      syncedWeaknessAreas: existing.syncedWeaknessAreas ?? [],
      capturedAt: new Date().toISOString(),
    };
    return { debrief: patched };
  });
  if ("conflict" in result) {
    return NextResponse.json(
      { error: SESSION_CONFLICT_MESSAGE, updatedAt: result.conflict },
      { status: 409 },
    );
  }

  return NextResponse.json({ debrief: patched, updatedAt: result.version });
}
