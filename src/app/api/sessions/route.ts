import { resolveLessonRoom } from "@/lib/sessions/rooms";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { getOrgMemberAdminUids } from "@/lib/api/organization-scope";
import {
  CLIENT_REQUEST_ID_PATTERN,
  ONE_ON_ONE_SESSION_TYPES,
  canScheduleForStudent,
  normalizeScheduledAt,
  parseLessonDuration,
  resolveLessonTeacher,
  staffDisplayName,
} from "@/lib/sessions/lesson-input";
import { sanitizeForStudent } from "@/lib/api/session-sanitize";
import { shouldMarkEnded } from "@/lib/types/session";
import type { Session, SessionType } from "@/lib/types/session";
import { formatSessionTimeJst } from "@/lib/notifications/push-payload";

const TYPE_LABEL: Record<SessionType, string> = {
  coaching: "コーチング",
  mock_interview: "模擬面接",
  essay_review: "小論文レビュー",
  general: "面談",
  group_review: "グループ添削",
};

/**
 * セッション作成・参加追加時に生徒へ FCM Push 通知を送る。
 * トークン未登録なら何もしない。失敗は静かに無視 (本処理を妨げない)。
 */
async function notifyStudentOfSession(
  studentId: string,
  session: {
    id: string;
    scheduledAt: string;
    teacherName?: string;
    type: SessionType;
  }
): Promise<void> {
  /**
   * 送信は sendFcmToUser に一本化する（設定の判定・失効削除・成功記録込み）。
   * 日時は日本時間で組む。サーバーは UTC なので getHours() をそのまま使うと
   * 「14:00 の面談」が「05:00」と通知されていた。
   */
  const when = formatSessionTimeJst(session.scheduledAt);
  const teacher = session.teacherName ? ` / ${session.teacherName}` : "";
  const typeLabel = TYPE_LABEL[session.type] ?? "面談";
  const { sendFcmToUser } = await import("@/lib/chat/conversation");
  await sendFcmToUser(
    studentId,
    {
      title: "新しい面談が予定されました",
      body: `${when} - ${typeLabel}${teacher}`,
      url: `/student/sessions/${session.id}`,
    },
    "session"
  );
}

export async function GET(request: NextRequest) {
  const authResult = await requireRole(request, [
    "student",
    "teacher",
    "admin",
    "superadmin",
  ]);
  if (authResult instanceof NextResponse) return authResult;

  const { uid, role } = authResult;
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const studentId = searchParams.get("studentId");
  const teacherId = searchParams.get("teacherId");
  const sharedOnly = searchParams.get("sharedWithStudent");

  // viewAs support for superadmin
  const viewAs = searchParams.get("viewAs");
  const effectiveUid = role === "superadmin" && viewAs ? viewAs : uid;
  const effectiveRole = role === "superadmin" && viewAs ? "admin" : role;

  let sessions: Session[] = [];

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  try {
    const snap = await adminDb.collection("sessions").get();
    if (!snap.empty) {
      sessions = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Session);
    }
  } catch (error) {
    console.error("Failed to fetch sessions:", error);
    return NextResponse.json(
      { error: "セッションの取得に失敗しました" },
      { status: 500 }
    );
  }

  // 終了予定時刻を過ぎた予定/実施中は「終了(ended)」へ遅延更新（実データも書き換え）。
  // スコープ/フィルタより前に行うことで status=scheduled 等のフィルタからも正しく外れる。
  {
    const nowMs = Date.now();
    const toEnd = sessions.filter((s) => shouldMarkEnded(s, nowMs));
    if (toEnd.length > 0) {
      const nowIso = new Date().toISOString();
      const batch = adminDb.batch();
      for (const s of toEnd) {
        batch.update(adminDb.collection("sessions").doc(s.id), {
          status: "ended",
          updatedAt: nowIso,
        });
        s.status = "ended";
        s.updatedAt = nowIso;
      }
      try {
        await batch.commit();
      } catch (e) {
        console.warn("[sessions] ended 遷移の保存に失敗:", e);
      }
    }
  }

  // ロールベーススコーピング
  if (effectiveRole === "student") {
    // 生徒は自分の面談のみ（予定も含む）。講師専用フィールドは除去して返す。
    const own = sessions.filter((s) => s.studentId === effectiveUid);
    own.sort(
      (a, b) =>
        new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()
    );
    return NextResponse.json(own.map(sanitizeForStudent));
  }
  if (effectiveRole === "teacher") {
    sessions = sessions.filter((s) => s.teacherId === effectiveUid);
  } else if (effectiveRole === "admin") {
    // admin は自分の塾(組織)メンバーが作成したセッションを共有
    const memberUids = new Set(
      await getOrgMemberAdminUids(adminDb, effectiveUid)
    );
    sessions = sessions.filter(
      (s) => s.createdByAdminId && memberUids.has(s.createdByAdminId)
    );
  }
  // superadmin（viewAsなし）: 全件

  if (status) {
    sessions = sessions.filter((s) => s.status === status);
  }
  if (studentId) {
    sessions = sessions.filter((s) => s.studentId === studentId);
  }
  if (teacherId) {
    sessions = sessions.filter((s) => s.teacherId === teacherId);
  }
  if (sharedOnly === "true") {
    sessions = sessions.filter((s) => s.sharedWithStudent);
  }

  sessions.sort(
    (a, b) =>
      new Date(b.scheduledAt).getTime() - new Date(a.scheduledAt).getTime()
  );

  return NextResponse.json(sessions);
}

export async function POST(request: NextRequest) {
  const authResult = await requireRole(request, ["admin", "superadmin"]);
  if (authResult instanceof NextResponse) return authResult;

  const body = await request.json();
  const now = new Date().toISOString();
  const isGroup = body.type === "group_review";

  const { adminDb } = await import("@/lib/firebase/admin");

  // Group review session
  if (isGroup) {
    const sessionData = {
      teacherId: body.teacherId,
      teacherName: body.teacherName,
      createdByAdminId: authResult.uid,
      type: "group_review" as const,
      status: "scheduled" as const,
      scheduledAt: body.scheduledAt,
      duration: body.duration ?? null,
      notes: body.notes ?? null,
      theme: body.theme ?? null,
      targetWeakness: body.targetWeakness ?? null,
      submissionDeadline: body.submissionDeadline,
      maxParticipants: body.maxParticipants ?? 20,
      participantIds: body.participantIds ?? [],
      votingEnabled: true,
      sharedWithStudent: true,
      studentId: "",
      studentName: "",
      createdAt: now,
      updatedAt: now,
    };

    if (!adminDb) {
      return NextResponse.json(
        { error: "サーバー設定エラー" },
        { status: 500 }
      );
    }
    const ref = await adminDb.collection("sessions").add(sessionData);

    // 参加生徒全員に Push 通知 (登録済みトークンがあれば)
    if (Array.isArray(sessionData.participantIds)) {
      await Promise.all(
        sessionData.participantIds.map((sid: string) =>
          notifyStudentOfSession(sid, {
            id: ref.id,
            scheduledAt: sessionData.scheduledAt,
            teacherName: sessionData.teacherName,
            type: sessionData.type,
          })
        )
      );
    }

    return NextResponse.json({ ...sessionData, id: ref.id });
  }

  // 1:1 の回。入力は lesson-input の規則で検査し、名前はサーバーで引き直す
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const scheduledAt = normalizeScheduledAt(body.scheduledAt);
  if (!scheduledAt) {
    return NextResponse.json({ error: "日時が不正です" }, { status: 400 });
  }
  const duration =
    body.duration === undefined ? null : parseLessonDuration(body.duration);
  if (duration === undefined) {
    return NextResponse.json({ error: "長さが不正です" }, { status: 400 });
  }
  const type = body.type ?? "general";
  if (!(ONE_ON_ONE_SESSION_TYPES as readonly string[]).includes(type)) {
    return NextResponse.json({ error: "種類が不正です" }, { status: 400 });
  }
  if (body.format !== undefined && body.format !== "online" && body.format !== "offline") {
    return NextResponse.json({ error: "やり方が不正です" }, { status: 400 });
  }
  if (
    body.clientRequestId !== undefined &&
    (typeof body.clientRequestId !== "string" ||
      !CLIENT_REQUEST_ID_PATTERN.test(body.clientRequestId))
  ) {
    return NextResponse.json({ error: "要求IDが不正です" }, { status: 400 });
  }
  if (typeof body.studentId !== "string" || !body.studentId) {
    return NextResponse.json({ error: "生徒を選んでください" }, { status: 400 });
  }

  let created: Session;
  let isNew = true;
  try {
    const studentDoc = await adminDb.doc(`users/${body.studentId}`).get();
    const studentData = studentDoc.data();
    // 同じ塾の職員が担当する生徒なら入れられる（以前は担当が自分の生徒だけで、同じ塾の別の管理者の生徒が 403 になった）
    if (
      !studentDoc.exists ||
      studentData?.role !== "student" ||
      !(await canScheduleForStudent(adminDb, authResult, studentData))
    ) {
      return NextResponse.json(
        { error: "この生徒の授業を入れる権限がありません" },
        { status: 403 }
      );
    }
    if ((studentData?.plan ?? "self") !== "coach") {
      return NextResponse.json(
        { error: "コーチプランの生徒のみセッションを作成できます" },
        { status: 403 }
      );
    }
    const teacher = await resolveLessonTeacher(adminDb, authResult, body.teacherId, studentData);
    if (!teacher.ok) {
      return NextResponse.json({ error: teacher.error }, { status: teacher.status });
    }

    const format = body.format === "online" ? ("online" as const) : ("offline" as const);
    const room = await resolveLessonRoom(adminDb, authResult, body.roomId, format);
    if (!room.ok) {
      return NextResponse.json({ error: room.error }, { status: room.status });
    }

    const data = {
      teacherId: teacher.teacherId,
      studentId: body.studentId as string,
      teacherName: teacher.teacherName,
      studentName: staffDisplayName(studentData) || (typeof body.studentName === "string" ? body.studentName : ""),
      createdByAdminId: authResult.uid,
      type: type as SessionType,
      status: "scheduled" as const,
      // 自己探究授業セッション（生徒が教える回）
      isResearch: body.isResearch === true,
      // 授業形態 (1 対 1 のみ。既定は対面)
      format,
      // 部屋（対面のときだけ。同じ塾の部屋）
      roomId: room.roomId,
      scheduledAt,
      duration,
      notes: typeof body.notes === "string" && body.notes ? body.notes : null,
      sharedWithStudent: false,
      createdAt: now,
      updatedAt: now,
    };

    if (body.clientRequestId) {
      // 「もう一度」で同じ要求が2回届いても1件にする。同じ ID の2回目は作ったものを返す
      const ref = adminDb.doc(`sessions/lesson_${body.clientRequestId}`);
      try {
        await ref.create(data);
      } catch (e) {
        if ((e as { code?: number }).code !== 6) throw e;
        const existing = await ref.get();
        const ex = existing.data() as Session | undefined;
        if (!ex || ex.studentId !== data.studentId || ex.createdByAdminId !== authResult.uid) {
          return NextResponse.json({ error: "要求IDが重なりました" }, { status: 409 });
        }
        isNew = false;
        created = { ...ex, id: ref.id };
        return NextResponse.json(created, { status: 200 });
      }
      created = { ...data, id: ref.id } as Session;
    } else {
      const ref = await adminDb.collection("sessions").add(data);
      created = { ...data, id: ref.id } as Session;
    }
  } catch (error) {
    console.error("Failed to create session:", error);
    return NextResponse.json(
      { error: "セッションの作成に失敗しました" },
      { status: 500 }
    );
  }

  // 通知は保存のあと。届かなくても作成は成功として返す（以前は通知の失敗で 500 になり、画面が作り直していた）
  if (isNew) {
    try {
      await notifyStudentOfSession(created.studentId, {
        id: created.id,
        scheduledAt: created.scheduledAt,
        teacherName: created.teacherName,
        type: created.type,
      });
    } catch (e) {
      console.warn("[sessions] 作成の通知に失敗:", e);
    }
  }

  return NextResponse.json(created, { status: 201 });
}
