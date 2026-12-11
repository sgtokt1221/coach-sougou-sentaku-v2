import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { resolveLessonRoom } from "@/lib/sessions/rooms";
import { adminDb } from "@/lib/firebase/admin";
import {
  canScheduleForStudent,
  parseLessonDuration,
  resolveLessonTeacher,
  staffDisplayName,
} from "@/lib/sessions/lesson-input";

/** 呼び出し元 admin の所属組織 ID（未所属なら null）。 */
async function callerOrg(uid: string): Promise<string | null> {
  const d = (await adminDb!.doc(`users/${uid}`).get()).data();
  return (d?.organizationId as string | undefined) ?? null;
}

/**
 * 対象テンプレが呼び出し元の org（or 自分作成）のものか確認する。
 * 所有していれば true、それ以外は false。
 */
function ownsTemplate(
  data: FirebaseFirestore.DocumentData,
  uid: string,
  orgId: string | null,
): boolean {
  if (orgId && data.organizationId === orgId) return true;
  return data.createdByAdminId === uid;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

type Requester = Parameters<typeof canScheduleForStudent>[1];

/**
 * 画面から来た値を授業を入れるときと同じ規則で検査し、保存する形にする。
 * 生徒は同じ塾の職員の担当でコーチプランのものだけ、講師は生徒と同じ塾の人だけ（空は「まだ決めない」）。
 * 名前はサーバーで引き直す（以前は画面の値をそのまま保存し、他塾の講師も付けられた）。
 */
async function validateTemplateFields(
  auth: Requester,
  b: Record<string, unknown>,
  prev: FirebaseFirestore.DocumentData | null,
): Promise<{ ok: true; fields: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const fields: Record<string, unknown> = {};
  if (b.weekday !== undefined) {
    if (!Number.isInteger(b.weekday) || (b.weekday as number) < 0 || (b.weekday as number) > 6) {
      return { ok: false, status: 400, error: "曜日が不正です" };
    }
    fields.weekday = b.weekday;
  }
  if (b.startTime !== undefined) {
    if (typeof b.startTime !== "string" || !TIME_PATTERN.test(b.startTime)) {
      return { ok: false, status: 400, error: "時刻が不正です" };
    }
    fields.startTime = b.startTime;
  }
  if (b.duration !== undefined) {
    const d = parseLessonDuration(b.duration);
    if (d === undefined) return { ok: false, status: 400, error: "長さが不正です" };
    fields.duration = d;
  }
  if (b.format !== undefined) {
    if (b.format !== "online" && b.format !== "offline") {
      return { ok: false, status: 400, error: "やり方が不正です" };
    }
    fields.format = b.format;
  }
  // 部屋: 同じ塾の部屋だけ。オンラインなら外す
  if (b.roomId !== undefined || b.format === "online") {
    const format = (b.format ?? prev?.format ?? "offline") as "online" | "offline";
    const room = await resolveLessonRoom(adminDb!, auth, b.roomId !== undefined ? b.roomId : prev?.roomId, format);
    if (!room.ok) return room;
    fields.roomId = room.roomId;
  }
  if (b.isResearch !== undefined) fields.isResearch = b.isResearch === true;
  if (b.active !== undefined) fields.active = b.active === true;

  const studentId = b.studentId !== undefined ? b.studentId : prev?.studentId;
  if (b.studentId !== undefined || b.teacherId !== undefined) {
    if (typeof studentId !== "string" || !studentId) {
      return { ok: false, status: 400, error: "生徒を選んでください" };
    }
    const studentSnap = await adminDb!.doc(`users/${studentId}`).get();
    const studentData = studentSnap.data();
    if (
      !studentSnap.exists ||
      studentData?.role !== "student" ||
      !(await canScheduleForStudent(adminDb!, auth, studentData))
    ) {
      return { ok: false, status: 403, error: "この生徒の授業を入れる権限がありません" };
    }
    if ((studentData?.plan ?? "self") !== "coach") {
      return { ok: false, status: 403, error: "コーチプランの生徒だけ登録できます" };
    }
    fields.studentId = studentId;
    fields.studentName = staffDisplayName(studentData);
    // 生徒を替えたら講師も新しい生徒の塾で見直す
    const teacherId = b.teacherId !== undefined ? b.teacherId : prev?.teacherId ?? "";
    const teacher = await resolveLessonTeacher(adminDb!, auth, teacherId, studentData);
    if (!teacher.ok) return teacher;
    fields.teacherId = teacher.teacherId;
    fields.teacherName = teacher.teacherName;
  }
  return { ok: true, fields };
}

/** GET: 自 org の定期授業テンプレ一覧。 */
export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const orgId = await callerOrg(auth.uid);
  const snap = orgId
    ? await adminDb
        .collection("recurringClassTemplates")
        .where("organizationId", "==", orgId)
        .get()
    : await adminDb
        .collection("recurringClassTemplates")
        .where("createdByAdminId", "==", auth.uid)
        .get();

  return NextResponse.json(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
}

/** POST: 毎週の授業を登録する。作る回はここでは作らない（一括作成の帯で作る） */
export async function POST(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object" || b.weekday === undefined || b.startTime === undefined || !b.studentId) {
    return NextResponse.json({ error: "必須項目が不足しています" }, { status: 400 });
  }
  const v = await validateTemplateFields(auth, { ...b, teacherId: b.teacherId ?? "" }, null);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: v.status });

  const orgId = await callerOrg(auth.uid);
  const now = new Date().toISOString();
  const ref = adminDb.collection("recurringClassTemplates").doc();
  const doc = {
    id: ref.id,
    type: "general",
    isResearch: false,
    duration: null,
    format: "offline",
    roomId: null,
    active: true,
    skippedDates: [],
    ...v.fields,
    createdByAdminId: auth.uid,
    organizationId: orgId ?? undefined,
    createdAt: now,
    updatedAt: now,
  };
  await ref.set(doc);
  return NextResponse.json(doc, { status: 201 });
}

/** PATCH `?id=`: 自 org のテンプレを更新（自動保存。変えた項目だけ届く）。作った回は変えない */
export async function PATCH(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id が必要です" }, { status: 400 });
  }

  const ref = adminDb.collection("recurringClassTemplates").doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    return NextResponse.json({ error: "見つかりません" }, { status: 404 });
  }
  const orgId = await callerOrg(auth.uid);
  if (!ownsTemplate(snap.data()!, auth.uid, orgId)) {
    return NextResponse.json({ error: "権限がありません" }, { status: 403 });
  }

  const b = await request.json().catch(() => null);
  if (!b || typeof b !== "object") {
    return NextResponse.json({ error: "不正なリクエスト" }, { status: 400 });
  }
  const v = await validateTemplateFields(auth, b, snap.data()!);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: v.status });

  await ref.update({ ...v.fields, updatedAt: new Date().toISOString() });
  const after = await ref.get();
  return NextResponse.json({ id: after.id, ...after.data() });
}

/** DELETE `?id=`: 自 org のテンプレを削除。作った回は残す */
export async function DELETE(request: NextRequest) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id が必要です" }, { status: 400 });
  }

  const ref = adminDb.collection("recurringClassTemplates").doc(id);
  const snap = await ref.get();
  if (!snap.exists) {
    return NextResponse.json({ error: "見つかりません" }, { status: 404 });
  }
  const orgId = await callerOrg(auth.uid);
  if (!ownsTemplate(snap.data()!, auth.uid, orgId)) {
    return NextResponse.json({ error: "権限がありません" }, { status: 403 });
  }

  await ref.delete();
  return NextResponse.json({ ok: true });
}
