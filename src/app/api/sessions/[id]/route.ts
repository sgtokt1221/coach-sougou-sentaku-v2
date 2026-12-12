import { FieldValue } from "firebase-admin/firestore";
import { resolveLessonRoom } from "@/lib/sessions/rooms";
import { NextRequest, NextResponse } from "next/server";
import type { Session } from "@/lib/types/session";
import { sessionEndTime, shouldMarkEnded } from "@/lib/types/session";
import { generateSessionSummary } from "@/lib/ai/generate-session-summary";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { sanitizeForStudent } from "@/lib/api/session-sanitize";
import type { SessionSummary, SessionVersionedField } from "@/lib/types/session";
import { loadJudgment } from "@/lib/sessions/judgment-store";
import { buildSharedReport } from "@/lib/sessions/shared-report";
import { loadBoardDigest } from "@/lib/sessions/board-digest-store";
import {
  normalizeScheduledAt,
  parseLessonDuration,
  resolveLessonTeacher,
} from "@/lib/sessions/lesson-input";
import { notifyLessonCancelled } from "@/lib/sessions/lesson-notify";
import { deleteSessionCalendarEvent } from "@/lib/google/session-calendar";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const authResult = await requireRole(request, [
    "student",
    "teacher",
    "admin",
    "superadmin",
  ]);
  if (authResult instanceof NextResponse) return authResult;
  const { uid, role } = authResult;

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  try {
    const snap = await adminDb.doc(`sessions/${id}`).get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    const session = { id: snap.id, ...snap.data() } as Session;

    // 終了予定時刻を過ぎた予定/実施中は「終了(ended)」へ遅延更新（実データも書き換え）。
    if (shouldMarkEnded(session)) {
      const nowIso = new Date().toISOString();
      try {
        await adminDb.doc(`sessions/${id}`).update({ status: "ended", updatedAt: nowIso });
        session.status = "ended";
        session.updatedAt = nowIso;
      } catch (e) {
        console.warn("[sessions] ended 遷移の保存に失敗:", e);
      }
    }

    // 生徒は自分のセッションのみ。講師専用フィールドと未共有 summary は除去して返す。
    if (role === "student") {
      if (session.studentId !== uid && session.teacherId !== uid) {
        return NextResponse.json({ error: "権限がありません" }, { status: 403 });
      }
      return NextResponse.json(sanitizeForStudent(session));
    }

    // 職員は ID さえ分かれば他塾の面談も読めた。編集できる人か、その生徒の担当範囲
    // （担当講師を含む）の人だけが読める。
    let denied = await assertSessionAccess(adminDb, session, { uid, role });
    if (denied && session.studentId) {
      denied = await scopeStudentById({ uid, role }, session.studentId, { allowAssignedTeacher: true });
    }
    if (denied) return denied;

    return NextResponse.json(session);
  } catch (error) {
    console.error("Failed to fetch session:", error);
    return NextResponse.json({ error: "セッションの取得に失敗しました" }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const updates = await request.json();

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  try {
    const ref = adminDb.doc(`sessions/${id}`);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const prevData = snap.data() as Session;
    // 認可: 自塾の担当/管理者のみ編集可（管理者は自塾内なら代行可）
    const denied = await assertSessionAccess(
      adminDb,
      { ...prevData, id: snap.id } as Session,
      auth,
    );
    if (denied) return denied;
    // 誰の・どの塾の面談かを決める項目は書き換えさせない（他塾の生徒へ付け替えられた）
    for (const key of [
      "id",
      "studentId",
      "createdByAdminId",
      "organizationId",
      "createdAt",
      // 版と生徒に送った写しはサーバーだけが書く
      "fieldVersions",
      "sharedSummary",
      "sharedReport",
      "studentTodoChecks",
      // カレンダーの予定は calendar-event の経路だけが書く
      "calendarEventId",
      "calendarOwnerUid",
      // 毎週の授業のどの回か（作り直しの判定に使う）は一括作成だけが書く
      "recurringTemplateId",
      "occurrenceDate",
    ]) {
      delete updates[key];
    }
    // 予定の項目は作成と同じ規則で検査する（以前は何でも書けた。他塾の講師も入れられた）
    if ("teacherId" in updates) {
      const studentSnap = prevData.studentId
        ? await adminDb.doc(`users/${prevData.studentId}`).get()
        : null;
      const teacher = await resolveLessonTeacher(
        adminDb,
        auth,
        updates.teacherId,
        studentSnap?.data()
      );
      if (!teacher.ok) {
        return NextResponse.json({ error: teacher.error }, { status: teacher.status });
      }
      updates.teacherId = teacher.teacherId;
      updates.teacherName = teacher.teacherName;
    } else {
      delete updates.teacherName;
    }
    if ("scheduledAt" in updates) {
      const at = normalizeScheduledAt(updates.scheduledAt);
      if (!at) return NextResponse.json({ error: "日時が不正です" }, { status: 400 });
      updates.scheduledAt = at;
      // 時刻が過ぎて自動で「終わり」になった回（始めていない）を先の日へ動かしたら、予定に戻す（振替）
      if (
        prevData.status === "ended" &&
        !prevData.startedAt &&
        !("status" in updates) &&
        sessionEndTime({ scheduledAt: at, duration: updates.duration ?? prevData.duration }) > Date.now()
      ) {
        updates.status = "scheduled";
      }
    }
    if ("duration" in updates) {
      const d = parseLessonDuration(updates.duration);
      if (d === undefined) return NextResponse.json({ error: "長さが不正です" }, { status: 400 });
      updates.duration = d;
    }
    if ("format" in updates) {
      if (updates.format !== "online" && updates.format !== "offline") {
        return NextResponse.json({ error: "やり方が不正です" }, { status: 400 });
      }
      // 授業が始まってから替えると、録音の持ち場（通話か対面か）が入れ替わる
      if (updates.format !== (prevData.format ?? "offline") && prevData.status !== "scheduled") {
        return NextResponse.json(
          { error: "始まった授業のやり方は替えられません" },
          { status: 409 }
        );
      }
    }
    // 部屋: 同じ塾の部屋だけ。オンラインにしたら部屋は外す
    if ("roomId" in updates || updates.format === "online") {
      const format = (updates.format ?? prevData.format ?? "offline") as "online" | "offline";
      const room = await resolveLessonRoom(adminDb, auth, "roomId" in updates ? updates.roomId : prevData.roomId, format);
      if (!room.ok) return NextResponse.json({ error: room.error }, { status: room.status });
      updates.roomId = room.roomId;
    }
    const nowIso = new Date().toISOString();
    const updatePayload: Record<string, unknown> = { ...updates, updatedAt: nowIso };
    /**
     * 欄ごとの版を持つ欄をこの経路で書いたら版を進める。進めないと、その欄を
     * 自動保存している別の画面が古い内容で黙って上書きする。
     */
    const versioned: SessionVersionedField[] = (
      ["notes", "summary", "researchTeacherComment"] as const
    ).filter((k) => k in updates);
    /**
     * 「報告書を共有」を押したときの報告書を写しとして残す。生徒はこの写しを読む。
     * 共有したあとに講師が直しても、送り直すまで生徒には見えない。
     */
    if (updates.sharedWithStudent === true) {
      const toShare = updates.summary ?? prevData.summary;
      if (toShare) updatePayload.sharedSummary = toShare;
      // 生徒に届く報告（判定つき）も同じときに写す。判定は講師の直しを重ねたもの
      const [judgment, board] = await Promise.all([
        loadJudgment(adminDb, snap.id).catch(() => null),
        loadBoardDigest(adminDb, snap.id),
      ]);
      updatePayload.sharedReport = buildSharedReport(
        (toShare as SessionSummary | undefined) ?? undefined,
        judgment,
        nowIso,
        board
      );
    }

    // セッション完了時にサマリーを自動生成。材料がメモしか無いので、メモがあり
    // 報告書がまだ無いときだけ。録音した回は文字起こしの後（extract-reflection）で作る
    if (
      updates.status === "completed" &&
      prevData.status !== "completed" &&
      prevData.notes?.trim() &&
      !prevData.summary
    ) {
      try {
        const summary = await generateSessionSummary({
          notes: prevData.notes,
          type: prevData.type,
        }, prevData.studentId
          ? { feature: "lesson-summary", uid: prevData.studentId }
          : { feature: "lesson-summary", system: true });
        updatePayload.summary = summary;
        versioned.push("summary");
        // 自動公開はしない。講師がレビュー後「報告書を共有」を押して公開する。
      } catch (err) {
        console.warn("Auto summary generation failed:", err);
      }
    }

    for (const f of versioned) updatePayload[`fieldVersions.${f}`] = nowIso;
    await ref.update(updatePayload);
    const updated = await ref.get();
    return NextResponse.json({ id: updated.id, ...updated.data() });
  } catch (error) {
    console.error("Failed to update session:", error);
    return NextResponse.json({ error: "セッションの更新に失敗しました" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // 認証なしで誰でも ID 指定で消せた。編集(PATCH)と同じく自塾の担当/管理者だけに限る。
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  try {
    const ref = adminDb.doc(`sessions/${id}`);
    const snap = await ref.get();
    if (!snap.exists) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    const denied = await assertSessionAccess(
      adminDb,
      { ...snap.data(), id: snap.id } as Session,
      auth,
    );
    if (denied) return denied;
    const data = snap.data() as Session;
    // 毎週の授業の回なら、その日を登録の「作らない日」に、何より先に足す（足さないと次の一括作成で作り直される）
    if (data.recurringTemplateId && data.occurrenceDate) {
      const tpl = adminDb.doc(`recurringClassTemplates/${data.recurringTemplateId}`);
      if ((await tpl.get()).exists) {
        await tpl.update({ skippedDates: FieldValue.arrayUnion(data.occurrenceDate) });
      }
    }
    // Google カレンダーの予定も消す（残すと生徒のカレンダーに無い授業が残る）。失敗しても授業は消す
    if (data.calendarEventId) {
      try {
        const r = await deleteSessionCalendarEvent(adminDb, { ...data, id: snap.id });
        if (!r.ok) console.warn("[sessions] カレンダーの予定を消せない:", r.error);
      } catch (e) {
        console.warn("[sessions] カレンダーの予定の削除に失敗:", e);
      }
    }
    await ref.delete();
    // 予定どおりの回を消したら生徒に知らせる（届かなくても消したことは成功で返す）
    let notified = false;
    if (data.status === "scheduled" && data.studentId) {
      try {
        notified = await notifyLessonCancelled(data.studentId, data.scheduledAt);
      } catch (e) {
        console.warn("[sessions] 取り消しの通知に失敗:", e);
      }
    }
    return NextResponse.json({ success: true, id, notified });
  } catch (error) {
    console.error("Failed to delete session:", error);
    return NextResponse.json({ error: "セッションの削除に失敗しました" }, { status: 500 });
  }
}
