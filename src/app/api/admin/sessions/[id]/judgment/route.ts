import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { judgeSession } from "@/lib/ai/session-judge";
import { createAnthropic } from "@/lib/ai/usage";
import { loadBoardDigest } from "@/lib/sessions/board-digest-store";
import {
  loadJudgment,
  saveJudgmentAi,
  writeJudgmentEdit,
  type JudgmentEditPatch,
} from "@/lib/sessions/judgment-store";
import { JUDGMENT_VERDICTS, type JudgmentVerdict } from "@/lib/types/session-judgment";
import type { Session } from "@/lib/types/session";

// 授業1回分の文字起こしを読んで判定する
export const maxDuration = 180;

type Params = { params: Promise<{ id: string }> };

async function guard(request: NextRequest, params: Params["params"]) {
  const { id } = await params;
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return { error: auth };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return { error: NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 }) };
  }
  const snap = await adminDb.doc(`sessions/${id}`).get();
  if (!snap.exists) {
    return { error: NextResponse.json({ error: "セッションが見つかりません" }, { status: 404 }) };
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const accessError = await assertSessionAccess(adminDb, session, auth);
  if (accessError) return { error: accessError };
  return { auth, db: adminDb, id, session };
}

/** GET — この回の判定（AI の判定と講師の直し） */
export async function GET(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const [judgment, board] = await Promise.all([
    loadJudgment(g.db, g.id),
    loadBoardDigest(g.db, g.id),
  ]);
  // 録音しなかった回でも、板を使っていれば「判定する」を押せるように
  return NextResponse.json({ judgment, hasBoard: board.length > 0 });
}

/** POST — 判定する（作り直しも同じ。講師の直しは残す） */
export async function POST(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "AI 機能は現在利用できません" }, { status: 503 });
  }
  const plan = g.session.prepPlan;
  if (!plan || (!plan.goal?.trim() && plan.questions.length === 0)) {
    return NextResponse.json({ error: "台本（ゴールと問いかけ）がありません" }, { status: 400 });
  }
  const transcript = g.session.lessonTranscript;
  const hasTranscript = (transcript?.segments ?? []).length > 0;
  // 録音しなかった回も、授業の板を使っていれば板で判定する
  const board = await loadBoardDigest(g.db, g.id);
  if (!hasTranscript && board.length === 0) {
    return NextResponse.json(
      { error: "文字起こしも、授業の板に書いたものもありません" },
      { status: 400 }
    );
  }
  try {
    const ai = await judgeSession(
      { plan, transcript, board },
      createAnthropic(
        g.session.studentId
          ? { feature: "lesson-judge", uid: g.session.studentId }
          : { feature: "lesson-judge", system: true }
      )
    );
    await saveJudgmentAi(g.db, g.id, ai);
  } catch (err) {
    console.error("[judgment] failed:", err);
    return NextResponse.json({ error: "判定できませんでした" }, { status: 502 });
  }
  return NextResponse.json({ judgment: await loadJudgment(g.db, g.id) });
}

/**
 * PATCH — 1項目を講師が直す。
 * body: { target: "goal" | 問いかけの番号, verdict?: 印|null, advice?: string|null, baseUpdatedAt }
 */
export async function PATCH(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if ("error" in g) return g.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  const target = body.target;
  const questions = g.session.prepPlan?.questions ?? [];
  let key: string;
  const patch: JudgmentEditPatch = {};
  if (target === "goal") {
    key = "goal";
  } else if (typeof target === "number" && Number.isInteger(target) && target >= 0 && target < questions.length) {
    key = `q${target}`;
    patch.questionText = questions[target];
  } else {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  if ("verdict" in body) {
    if (body.verdict !== null && !JUDGMENT_VERDICTS.includes(body.verdict as JudgmentVerdict)) {
      return NextResponse.json({ error: "印が不正です" }, { status: 400 });
    }
    patch.verdict = body.verdict as JudgmentVerdict | null;
  }
  if ("advice" in body) {
    if (body.advice !== null && typeof body.advice !== "string") {
      return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
    }
    patch.advice = body.advice as string | null;
  }
  const r = await writeJudgmentEdit(g.db, g.id, key, patch, body, g.auth.uid);
  if ("conflict" in r) {
    return NextResponse.json(
      { error: "別の画面でより新しい内容が保存されています", updatedAt: r.conflict },
      { status: 409 }
    );
  }
  return NextResponse.json({ updatedAt: r.version });
}
