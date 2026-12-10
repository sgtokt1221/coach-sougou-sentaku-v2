import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import {
  loadWeaknessRecords,
  saveWeaknessRecords,
} from "@/lib/growth/weakness-store";
import { weaknessDocId } from "@/lib/growth/weakness-id";
import type { Session } from "@/lib/types/session";
import type { WeaknessRecord } from "@/lib/types/growth";

/**
 * POST /api/admin/sessions/[id]/debrief/weakness — 授業で見つけた課題を1件、生徒の弱点DBへ入れる。
 * body: { area }
 *
 * 講師が確定したとき（Enter・欄を離れる・「課題に入れる」）だけ呼ぶ。自動保存では呼ばない。
 * 同じ回で同じ名前を二度数えない（debrief.syncedWeaknessAreas）。
 * 名前は講師が書いたまま使う（正規化で汎用の名前に寄せない。授業での見立てを残すため）。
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

  const ref = adminDb.doc(`sessions/${id}`);
  const snap = await ref.get();
  if (!snap.exists) {
    return NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 });
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const denied = await assertSessionAccess(adminDb, session, auth);
  if (denied) return denied;
  if (!session.studentId) {
    return NextResponse.json({ error: "生徒のいない回です" }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as { area?: unknown } | null;
  const area = typeof body?.area === "string" ? body.area.trim() : "";
  if (!area || area.length > 100) {
    return NextResponse.json({ error: "課題の名前を入れてください" }, { status: 400 });
  }

  // 先に「入れた」と記録する（同時に2回押されても1回しか数えない）
  const already = await adminDb.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    const synced: string[] = cur.data()?.debrief?.syncedWeaknessAreas ?? [];
    if (synced.includes(area)) return true;
    tx.set(
      ref,
      { debrief: { syncedWeaknessAreas: FieldValue.arrayUnion(area) } },
      { merge: true },
    );
    return false;
  });
  if (already) {
    return NextResponse.json({ area, synced: true, added: false });
  }

  try {
    const loaded = await loadWeaknessRecords(adminDb, session.studentId);
    const id0 = weaknessDocId(area);
    const now = new Date();
    let found = false;
    const after: WeaknessRecord[] = loaded.records.map((w) => {
      if (weaknessDocId(w.area) !== id0) return w;
      found = true;
      return {
        ...w,
        count: w.count + 1,
        lastOccurred: now,
        source: w.source === "lesson" ? "lesson" : "both",
      };
    });
    if (!found) {
      after.push({
        area,
        count: 1,
        firstOccurred: now,
        lastOccurred: now,
        improving: false,
        resolved: false,
        source: "lesson",
        reminderDismissedAt: null,
        archivedAt: null,
      });
    }
    await saveWeaknessRecords(adminDb, session.studentId, loaded, after);
    return NextResponse.json({ area, synced: true, added: true });
  } catch (err) {
    console.error("[debrief/weakness] failed:", err);
    // 弱点DBに入らなかったので、入れた記録も戻す（次の確定でもう一度入れられるように）
    await ref
      .set(
        { debrief: { syncedWeaknessAreas: FieldValue.arrayRemove(area) } },
        { merge: true },
      )
      .catch(() => {});
    return NextResponse.json({ error: "課題を保存できませんでした" }, { status: 500 });
  }
}
