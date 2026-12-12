import { NextRequest, NextResponse } from "next/server";
import { loadBoardDigest } from "@/lib/sessions/board-digest-store";
import { requireRole, scopeStudentById } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { proposeCoachingSummary } from "@/lib/ai/coaching-summary-propose";
import { createAnthropic } from "@/lib/ai/usage";
import {
  applyProposal,
  dismissProposal,
  loadCoachingSummary,
  proposalRef,
  readProposal,
  saveProposal,
} from "@/lib/coaching/summary-store";
import { loadWeaknessRecords } from "@/lib/growth/weakness-store";
import { WEAKNESS_STAGE_LABELS, effectiveWeaknessStage } from "@/lib/types/growth";
import {
  COACHING_PROPOSED_FIELDS,
  type CoachingProposal,
  type CoachingProposedField,
} from "@/lib/types/coaching-summary";
import type { Session } from "@/lib/types/session";

// 文字起こしを読んで案を作る
export const maxDuration = 120;

type Params = { params: Promise<{ id: string; sessionId: string }> };

/** 生徒の担当であり、その回がこの生徒の回であること */
async function guard(request: NextRequest, params: Params["params"]) {
  const { id, sessionId } = await params;
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return { error: auth };
  const denied = await scopeStudentById(auth, id, { allowAssignedTeacher: true });
  if (denied) return { error: denied };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return { error: NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 }) };
  }
  const snap = await adminDb.doc(`sessions/${sessionId}`).get();
  const session = snap.exists ? ({ id: snap.id, ...snap.data() } as Session) : null;
  if (!session || session.studentId !== id) {
    return { error: NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 }) };
  }
  const accessError = await assertSessionAccess(adminDb, session, auth);
  if (accessError) return { error: accessError };
  return { auth, db: adminDb, id, sessionId, session };
}

/** 授業の日（ISO）。scheduledAt は日本時間でタイムゾーンが無い（CLAUDE.md §6.5） */
function sessionDate(s: Session): string {
  const raw = s.startedAt || s.scheduledAt || s.createdAt;
  if (!raw) return new Date().toISOString();
  const withTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(raw) ? raw : `${raw}+09:00`;
  const d = new Date(withTz);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/** GET — この回の書き換え案（無ければ null） */
export async function GET(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const snap = await proposalRef(g.db, g.id, g.sessionId).get();
  return NextResponse.json({ proposal: readProposal(snap.data()) });
}

/** POST — 書き換え案を作る（作り直すときも同じ。前の案は置き換える） */
export async function POST(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "AI 機能は現在利用できません" }, { status: 503 });
  }
  const s = g.session;
  const board = await loadBoardDigest(g.db, g.sessionId);
  const hasMaterial =
    board.length > 0 ||
    !!s.lessonTranscript?.fullText?.trim() ||
    !!s.debrief?.notes?.trim() ||
    (s.debrief?.reflectionPoints?.length ?? 0) > 0 ||
    !!s.summary?.overview?.trim();
  if (!hasMaterial) {
    return NextResponse.json(
      { error: "授業の記録（録音・板・メモ・振り返り）がまだありません" },
      { status: 400 }
    );
  }

  const [summary, weak] = await Promise.all([
    loadCoachingSummary(g.db, g.id),
    loadWeaknessRecords(g.db, g.id),
  ]);
  const weaknesses = weak.records
    .filter((w) => !w.archivedAt && !w.hiddenAt)
    .map((w) => {
      const stage = effectiveWeaknessStage(w);
      return {
        name: w.displayName || w.area,
        stage: stage ? WEAKNESS_STAGE_LABELS[stage] : "段階なし",
      };
    })
    .slice(0, 12);

  let out;
  try {
    out = await proposeCoachingSummary({
      studentName: s.studentName || "生徒",
      summary,
      session: s,
      weaknesses,
      board,
    }, createAnthropic({ feature: "lesson-coaching", uid: g.id }));
  } catch (err) {
    console.error("[coaching-summary/propose] failed:", err);
    return NextResponse.json({ error: "書き換え案を作れませんでした" }, { status: 502 });
  }

  const basedOn: CoachingProposal["basedOn"] = {};
  for (const f of COACHING_PROPOSED_FIELDS) basedOn[f] = summary.fieldVersions[f] ?? null;
  const proposal: CoachingProposal = {
    sessionId: g.sessionId,
    createdAt: new Date().toISOString(),
    status: "pending",
    basedOn,
    before: { canDo: summary.canDo, nextSteps: summary.nextSteps },
    proposed: out.proposed,
    historyEntry: out.historyEntry,
    triedMoves: out.triedMoves,
    changeReasons: out.changeReasons,
    truncated: out.truncated,
  };
  await saveProposal(g.db, g.id, proposal);
  return NextResponse.json({ proposal });
}

/**
 * PATCH — 案を反映する。
 * body: { fields: { canDo?: string, nextSteps?: string }, historyEntry: string | null }
 * 案を作ったあとにまとめが直されていたら 409（案を作り直してもらう）。
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const rawFields = (body?.fields ?? {}) as Record<string, unknown>;
  const fields: Partial<Record<CoachingProposedField, string>> = {};
  for (const f of COACHING_PROPOSED_FIELDS) {
    if (typeof rawFields[f] === "string") fields[f] = rawFields[f] as string;
  }
  const historyEntry =
    typeof body?.historyEntry === "string" ? (body.historyEntry as string) : null;
  if (Object.keys(fields).length === 0 && !historyEntry?.trim()) {
    return NextResponse.json({ error: "反映する内容がありません" }, { status: 400 });
  }
  const r = await applyProposal(
    g.db,
    g.id,
    g.sessionId,
    { fields, historyEntry, sessionDate: sessionDate(g.session) },
    g.auth.uid
  );
  if (r.ok) return NextResponse.json({ summary: r.summary });
  if (r.reason === "conflict") {
    return NextResponse.json(
      { error: "案を作ったあとで、まとめが直されています。案を作り直してください" },
      { status: 409 }
    );
  }
  if (r.reason === "done") {
    return NextResponse.json({ error: "この案はもう反映済みか、見送られています" }, { status: 409 });
  }
  return NextResponse.json({ error: "案が見つかりません" }, { status: 404 });
}

/** DELETE — 案を見送る */
export async function DELETE(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  await dismissProposal(g.db, g.id, g.sessionId);
  return NextResponse.json({ ok: true });
}
