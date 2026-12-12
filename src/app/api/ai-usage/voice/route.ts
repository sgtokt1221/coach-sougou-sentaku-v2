import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { geminiLiveCostUsd, type GeminiLiveAmounts } from "@/lib/ai/pricing";
import { recordAiUsage } from "@/lib/ai/usage";

/**
 * POST /api/ai-usage/voice
 *
 * 声の面接（Gemini Live はブラウザから直に繋ぐ）の使用量を、ターンが終わるたびに受け取る。
 * 送られてくるのは接続ごとの累計なので、同じ ID の1件に上書きする（何度送っても二重にならない）。
 * ブラウザの申告なので上限で切り、記録は本人の uid にだけ付ける。
 */

/** 1回の接続で現実にありうる上限（1時間の面接でも桁が1つ下） */
const MAX_TOKENS = 20_000_000;

function tokens(v: unknown): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : 0;
  return Math.min(Math.max(n, 0), MAX_TOKENS);
}

export async function POST(request: NextRequest) {
  const auth = await requireRole(request, ["student", "teacher", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const model = typeof body?.model === "string" ? body.model.slice(0, 100) : "gemini-live";
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) {
    return NextResponse.json({ error: "id が不正です" }, { status: 400 });
  }
  const a: GeminiLiveAmounts = {
    audioIn: tokens(body?.audioIn),
    textIn: tokens(body?.textIn),
    audioOut: tokens(body?.audioOut),
    textOut: tokens(body?.textOut),
  };
  await recordAiUsage({
    provider: "google",
    feature: "interview-voice",
    model,
    caller: { feature: "interview-voice", uid: auth.uid },
    costUsd: geminiLiveCostUsd(a),
    inputTokens: a.audioIn + a.textIn,
    outputTokens: a.audioOut + a.textOut,
    docId: `voice_${auth.uid}_${id}`,
    meta: { estimated: true, ...a },
  });
  return NextResponse.json({ ok: true });
}
