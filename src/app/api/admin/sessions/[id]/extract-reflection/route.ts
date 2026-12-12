import { NextRequest, NextResponse } from "next/server";
import { bumpFieldVersions } from "@/lib/api/session-field-write";
import { requireRole } from "@/lib/api/auth";
import { assertSessionAccess } from "@/lib/api/session-auth";
import { buildLessonReflectionPrompt } from "@/lib/ai/prompts/lesson-reflection";
import { extractJsonObject } from "@/lib/ai/extract-json";
import type {
  Session,
  LessonDebrief,
  SessionSummary,
} from "@/lib/types/session";
import { generateSessionSummary } from "@/lib/ai/generate-session-summary";
import { AI_MODEL_SONNET } from "@/lib/ai/prompt-versions";
import { createAnthropic } from "@/lib/ai/usage";
import { formatBoardDigest } from "@/lib/sessions/board-digest";
import { loadBoardDigest } from "@/lib/sessions/board-digest-store";

// 振り返りと報告書の2つを AI で作る
export const maxDuration = 120;

/**
 * POST /api/admin/sessions/[id]/extract-reflection
 *
 * 授業記録 (lessonTranscript) から AI で反省点/課題・次回やること・新弱点を抽出し、
 * debrief に下書き保存する。録音終了フローから自動で呼ばれる。
 * - reflectionPoints: 常に AI 結果で更新
 * - nextAgendaSeed / newWeaknessAreas: 空のときのみ下書き (講師の手編集を尊重)
 *
 * 生徒に見せる指導報告書 (summary) も同じ文字起こしから並行して下書きする。
 * 講師が保存した報告書 (source: "teacher") は上書きしない。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireRole(request, ["admin", "teacher", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "AI 機能は現在利用できません" },
      { status: 503 }
    );
  }

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const ref = adminDb.doc(`sessions/${id}`);
  const snap = await ref.get();
  if (!snap.exists) {
    return NextResponse.json(
      { error: "セッションが見つかりません" },
      { status: 404 }
    );
  }
  const session = { id: snap.id, ...snap.data() } as Session;
  const accessError = await assertSessionAccess(adminDb, session, auth);
  if (accessError) return accessError;

  const transcript =
    session.lessonTranscript?.fullText?.trim() ||
    session.debrief?.notes?.trim() ||
    "";
  // 録音しなかった回も、授業の板を使っていれば板から下書きする
  const digest = await loadBoardDigest(adminDb, id);
  const board = digest.length ? formatBoardDigest(digest) : "";
  if (!transcript && !board) {
    return NextResponse.json(
      { error: "文字起こし (授業記録) がありません" },
      { status: 400 }
    );
  }

  const systemPrompt = buildLessonReflectionPrompt({
    studentName: session.studentName || "生徒",
    lessonGoal: session.prepPlan?.goal,
    transcript,
    ...(board ? { board } : {}),
  });

  const studentUid = session.studentId || null;
  const keepTeacherSummary = session.summary?.source === "teacher";
  const summaryPromise: Promise<SessionSummary | null> = keepTeacherSummary
    ? Promise.resolve(null)
    : generateSessionSummary(
        {
          transcript: session.lessonTranscript?.fullText,
          board,
          notes: session.notes,
          // 板に面接の質問を出した回は、面接向けのまとめにする
          type: digest.some((it) => it.kind === "interview")
            ? "mock_interview"
            : session.type,
        },
        studentUid
          ? { feature: "lesson-summary", uid: studentUid }
          : { feature: "lesson-summary", system: true }
      ).catch((err) => {
        console.error("[extract-reflection] summary failed:", err);
        return null;
      });

  let parsed: {
    reflectionPoints?: string[];
    nextAgendaSeed?: string;
    newWeaknessAreas?: string[];
  } | null = null;
  try {
    const client = createAnthropic(
      studentUid
        ? { feature: "lesson-reflection", uid: studentUid }
        : { feature: "lesson-reflection", system: true }
    );
    const resp = await client.messages.create({
      model: AI_MODEL_SONNET,
      max_tokens: 1200,
      system: systemPrompt,
      messages: [{ role: "user", content: "JSON のみを出力してください。" }],
    });
    const textBlock = resp.content.find((b) => b.type === "text");
    const rawText = textBlock?.type === "text" ? textBlock.text : "";
    const jsonStr = extractJsonObject(rawText);
    if (jsonStr) parsed = JSON.parse(jsonStr);
  } catch (err) {
    console.error("[extract-reflection] AI call failed:", err);
    return NextResponse.json(
      { error: "反省点の抽出に失敗しました" },
      { status: 500 }
    );
  }

  if (!parsed) {
    return NextResponse.json(
      { error: "AI レスポンスの解析に失敗しました" },
      { status: 500 }
    );
  }

  const clean = (v: unknown, maxItems: number, maxLen: number): string[] =>
    Array.isArray(v)
      ? v
          .map((x) => String(x).trim())
          .filter((x) => x.length > 0)
          .map((x) => x.slice(0, maxLen))
          .slice(0, maxItems)
      : [];

  // 生成に失敗すると空の報告書が返る。空で前の報告書を消さない
  const generated = await summaryPromise;
  const generatedSummary: SessionSummary | null =
    generated && generated.overview.trim()
      ? { ...generated, source: "ai" }
      : null;
  const draft = parsed;

  /**
   * AI を待っている間に講師が書いた内容を消さないよう、書く直前に読み直して重ねる。
   * - notes・syncedWeaknessAreas は講師のもの。そのまま残す
   * - nextAgendaSeed / newWeaknessAreas は空のときだけ下書きを入れる
   * - 報告書は講師が書いたもの（source: "teacher"）なら入れない
   * 書いた欄の版を進める（開いている画面は次の自動保存で 409 になり、読み直す）。
   */
  const written = await adminDb.runTransaction(async (tx) => {
    const cur = await tx.get(ref);
    const current = cur.data() as Session | undefined;
    const existing: Partial<LessonDebrief> = current?.debrief ?? {};
    const newWeaknessAreas =
      existing.newWeaknessAreas && existing.newWeaknessAreas.length > 0
        ? existing.newWeaknessAreas
        : clean(draft.newWeaknessAreas, 6, 100);
    const nextAgendaSeed =
      existing.nextAgendaSeed && existing.nextAgendaSeed.trim().length > 0
        ? existing.nextAgendaSeed
        : typeof draft.nextAgendaSeed === "string"
          ? draft.nextAgendaSeed.slice(0, 1000)
          : "";
    const debrief: LessonDebrief = {
      notes: existing.notes ?? "",
      newWeaknessAreas,
      nextAgendaSeed,
      reflectionPoints: clean(draft.reflectionPoints, 6, 300),
      syncedWeaknessAreas: existing.syncedWeaknessAreas ?? [],
      capturedAt: new Date().toISOString(),
    };
    const summary =
      generatedSummary && current?.summary?.source !== "teacher"
        ? generatedSummary
        : null;
    const now = new Date().toISOString();
    tx.set(
      ref,
      {
        debrief,
        ...(summary ? { summary } : {}),
        updatedAt: now,
        ...bumpFieldVersions(
          summary ? ["debrief", "summary"] : ["debrief"],
          now
        ),
      },
      { merge: true }
    );
    return { debrief, summary, updatedAt: now };
  });

  return NextResponse.json(written);
}
