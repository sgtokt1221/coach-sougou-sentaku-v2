import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import { getOrgMemberAdminUids } from "@/lib/api/organization-scope";
import {
  computeGeneration,
  existingKeysOf,
  sessionRangeForMonth,
  type ExistingSessionLike,
} from "@/lib/recurring-class/generate";
import type { GenSlot, GenPreviewItem } from "@/lib/types/recurring-class";
import { todayJst } from "@/lib/sessions/schedule";

/** 呼び出し元 admin の所属組織 ID（未所属なら null）。 */
async function callerOrg(uid: string): Promise<string | null> {
  const d = (await adminDb!.doc(`users/${uid}`).get()).data();
  return (d?.organizationId as string | undefined) ?? null;
}

const PREVIEW_LIMIT = 200;
const BATCH_SIZE = 500;

/**
 * POST: 毎週の授業の登録から、その月の回をまとめて作る。
 * body: { month: "YYYY-MM", dryRun: boolean }
 * 今月なら今日より前の日は作らない。作った回には recurringTemplateId / occurrenceDate を付ける。
 */
export async function POST(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const b = await request.json().catch(() => null);
  const month: string | undefined = b?.month;
  const dryRun: boolean = b?.dryRun === true;

  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ error: "month が不正です" }, { status: 400 });
  }
  const today = todayJst();
  if (month < today.slice(0, 7)) {
    return NextResponse.json({ error: "過ぎた月は作れません" }, { status: 400 });
  }
  // 今月なら今の時刻から（今日でも過ぎた回は作らない。作るとすぐ「終わり」になり前回に数えられる）
  const nowJst = new Date(Date.now() + 9 * 3600_000).toISOString().slice(11, 16);
  const fromAt = month === today.slice(0, 7) ? `${today}T${nowJst}:00` : undefined;

  const orgId = await callerOrg(auth.uid);
  const memberUids = new Set(await getOrgMemberAdminUids(adminDb, auth.uid));

  // --- 登録 ---
  const tplSnap = orgId
    ? await adminDb.collection("recurringClassTemplates").where("organizationId", "==", orgId).get()
    : await adminDb.collection("recurringClassTemplates").where("createdByAdminId", "==", auth.uid).get();
  const templates = tplSnap.docs
    .map((d) => ({ ...d.data(), id: d.id }) as Record<string, unknown> & { id: string })
    .filter((t) => t.active === true && typeof t.studentId === "string");

  // やめた生徒・コーチプランでなくなった生徒・同じ塾の担当でない生徒の登録からは作らない
  // （以前の登録は画面から来た生徒IDを検査せず保存していた）
  const studentIds = [...new Set(templates.map((t) => t.studentId as string))];
  const studentSnaps = studentIds.length
    ? await adminDb.getAll(...studentIds.map((id) => adminDb!.doc(`users/${id}`)))
    : [];
  const activeStudents = new Set(
    studentSnaps
      .filter((s) => {
        const d = s.data();
        return (
          s.exists &&
          d?.role === "student" &&
          (d?.plan ?? "self") === "coach" &&
          (auth.role === "superadmin" || (typeof d?.managedBy === "string" && memberUids.has(d.managedBy)))
        );
      })
      .map((s) => s.id)
  );
  // 部屋も同じ塾のものだけ（消した部屋・他の塾の部屋は外して作る）
  const roomSnap = orgId
    ? await adminDb.collection("rooms").where("organizationId", "==", orgId).get()
    : await adminDb.collection("rooms").where("createdByAdminId", "==", auth.uid).get();
  const roomIds = new Set(roomSnap.docs.map((d) => d.id));
  // 講師も同じ塾の職員だけ。外れていたら講師を空にして作る（回に「講師を決める」が出る）
  const staffOk = (teacherId: unknown) => typeof teacherId === "string" && memberUids.has(teacherId);

  const slots: GenSlot[] = templates
    .filter((t) => activeStudents.has(t.studentId as string))
    .map((t) => ({
      templateId: t.id,
      isResearch: t.isResearch === true,
      skippedDates: Array.isArray(t.skippedDates) ? (t.skippedDates as string[]) : [],
      studentId: t.studentId as string,
      studentName: (t.studentName as string) ?? "",
      teacherId: staffOk(t.teacherId) ? (t.teacherId as string) : "",
      teacherName: staffOk(t.teacherId) ? ((t.teacherName as string) ?? "") : "",
      // 種類は面談か探究授業だけ。以前の登録（coaching ほか）も面談として作る
      type: "general" as const,
      weekday: t.weekday as number,
      startTime: t.startTime as string,
      duration: (t.duration as number | null | undefined) ?? null,
      format: t.format as "online" | "offline" | undefined,
      roomId: t.format !== "online" && typeof t.roomId === "string" && roomIds.has(t.roomId) ? t.roomId : null,
    }));

  // --- 休校日（当月・自 org） ---
  const closureSnap = orgId
    ? await adminDb.collection("closureDays").where("organizationId", "==", orgId).get()
    : await adminDb.collection("closureDays").where("createdByAdminId", "==", auth.uid).get();
  const closureDates = new Set(
    closureSnap.docs
      .map((d) => d.data().date as string)
      .filter((date) => typeof date === "string" && date.startsWith(`${month}-`))
  );

  // --- 既にある回（その月にかかる週だけ読む。以前は sessions を丸ごと2回読んでいた） ---
  // 日時と、毎週の回として作った日の両方で読む（月の外へ振り替えた回は日時の範囲に入らず、作り直されてしまう）
  const range = sessionRangeForMonth(month);
  const [byAt, byOccurrence] = await Promise.all([
    adminDb.collection("sessions").where("scheduledAt", ">=", range.from).where("scheduledAt", "<", range.to).get(),
    adminDb.collection("sessions").where("occurrenceDate", ">=", range.from).where("occurrenceDate", "<", range.to).get(),
  ]);
  const seen = new Map<string, FirebaseFirestore.DocumentData>();
  for (const d of [...byAt.docs, ...byOccurrence.docs]) seen.set(d.id, d.data());
  const existing = existingKeysOf(
    [...seen.values()]
      .filter((s) => typeof s.createdByAdminId === "string" && memberUids.has(s.createdByAdminId))
      .map((s) => s as ExistingSessionLike)
  );

  const result = computeGeneration({ slots, month, fromAt, closureDates, existing });

  const counts = {
    toCreate: result.toCreate.length,
    students: new Set(result.toCreate.map((i) => i.studentId)).size,
    skippedClosure: result.skippedClosure.length,
    skippedDeleted: result.skippedDeleted.length,
    skippedDuplicate: result.skippedDuplicate.length,
  };
  const sliced = (arr: GenPreviewItem[]) => arr.slice(0, PREVIEW_LIMIT);

  if (dryRun) {
    return NextResponse.json({
      month,
      counts,
      toCreate: sliced(result.toCreate),
      skippedClosure: sliced(result.skippedClosure),
      skippedDuplicate: sliced(result.skippedDuplicate),
    });
  }

  // --- 本番作成（通知なし・writeBatch を 500 件ごとに分割） ---
  const now = new Date().toISOString();
  for (let i = 0; i < result.toCreate.length; i += BATCH_SIZE) {
    const chunk = result.toCreate.slice(i, i + BATCH_SIZE);
    const batch = adminDb.batch();
    for (const item of chunk) {
      const ref = adminDb.collection("sessions").doc();
      batch.set(ref, {
        teacherId: item.slot.teacherId,
        studentId: item.slot.studentId,
        teacherName: item.slot.teacherName,
        studentName: item.slot.studentName,
        createdByAdminId: auth.uid,
        type: item.slot.type,
        isResearch: item.slot.isResearch,
        status: "scheduled",
        scheduledAt: item.scheduledAt,
        duration: item.slot.duration ?? null,
        format: item.slot.format === "online" ? "online" : "offline",
        roomId: item.slot.roomId ?? null,
        recurringTemplateId: item.slot.templateId,
        occurrenceDate: item.occurrenceDate,
        notes: null,
        sharedWithStudent: false,
        createdAt: now,
        updatedAt: now,
      });
    }
    await batch.commit();
  }

  return NextResponse.json({
    month,
    created: result.toCreate.length,
    counts,
    toCreate: sliced(result.toCreate),
    skippedClosure: sliced(result.skippedClosure),
    skippedDuplicate: sliced(result.skippedDuplicate),
  });
}
