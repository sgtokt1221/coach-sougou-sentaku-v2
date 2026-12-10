import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import {
  SESSION_CONFLICT_MESSAGE,
  writeSessionField,
} from "@/lib/api/session-field-write";
import type { Session, SessionSummary } from "@/lib/types/session";

/**
 * PATCH /api/admin/sessions/[id]/fields — 自動保存で1つの欄だけを書く。
 * body: { field: "notes" | "summary" | "researchTeacherComment", value, baseUpdatedAt }
 *
 * 欄ごとの版を確かめ、保存先の方が新しければ 409。応答は版だけ返す
 * （文書全体を返すと、画面が打っている途中の入力欄を巻き戻すため）。
 */

const lines = (v: unknown, maxItems = 20, maxLen = 300): string[] =>
  Array.isArray(v)
    ? v
        .map((x) => String(x).trim())
        .filter(Boolean)
        .map((x) => x.slice(0, maxLen))
        .slice(0, maxItems)
    : [];

/**
 * 講師が直した報告書。生徒へのアクションは文で受け取り、同じ文の完了状態は引き継ぐ
 * （作り直すたびに未完了へ戻さない）。
 */
function buildSummary(value: unknown, current?: SessionSummary): SessionSummary {
  const v = (value ?? {}) as Record<string, unknown>;
  const done = new Map(
    (current?.actionItems ?? []).map((a) => [a.task, a] as const)
  );
  return {
    overview: typeof v.overview === "string" ? v.overview.trim().slice(0, 1000) : "",
    topicsDiscussed: lines(v.topicsDiscussed),
    strengths: lines(v.strengths),
    improvements: lines(v.improvements),
    actionItems: lines(v.actionTasks).map((task) => {
      const prev = done.get(task);
      return {
        task,
        assignee: prev?.assignee ?? "student",
        completed: prev?.completed ?? false,
        ...(prev?.deadline ? { deadline: prev.deadline } : {}),
      };
    }),
    generatedAt: new Date().toISOString(),
    source: "teacher",
  };
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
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
  const denied = await assertSessionAccess(
    adminDb,
    { id: snap.id, ...snap.data() } as Session,
    auth
  );
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const field = body?.field;
  if (
    !body ||
    (field !== "notes" && field !== "summary" && field !== "researchTeacherComment")
  ) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  if (field !== "summary" && typeof body.value !== "string") {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }

  const result = await writeSessionField(adminDb, id, field, body, (session) =>
    field === "summary"
      ? { summary: buildSummary(body.value, session.summary) }
      : { [field]: String(body.value).slice(0, 5000) }
  );
  if ("conflict" in result) {
    return NextResponse.json(
      { error: SESSION_CONFLICT_MESSAGE, updatedAt: result.conflict },
      { status: 409 }
    );
  }
  return NextResponse.json({ updatedAt: result.version, ...result.written });
}
