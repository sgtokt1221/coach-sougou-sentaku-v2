import { NextRequest, NextResponse } from "next/server";
import { buildSelfAnalysisPrompt } from "@/lib/ai/prompts/self-analysis";
import { requireRole } from "@/lib/api/auth";
import { createAnthropic } from "@/lib/ai/usage";

interface WorkshopRequest {
  step: number;
  message: string;
  history?: Array<{ role: string; content: string }>;
  previousStepsData?: Record<string, unknown>;
  /** 音声会話からの終了依頼: これまでの history のみから stepData を抽出する */
  forceComplete?: boolean;
}


export async function POST(request: NextRequest) {
  // 認証なしで Claude を呼べた（課金が誰でも発生する）
  const auth = await requireRole(request, ["student", "teacher", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  try {
    const body: WorkshopRequest = await request.json();
    const { step, message, history, previousStepsData, forceComplete } = body;

    if (!message || !step) {
      return NextResponse.json(
        { error: "step と message は必須です" },
        { status: 400 }
      );
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "APIキーが設定されていません", available: false },
        { status: 503 }
      );
    }

    const client = createAnthropic({ feature: "self-analysis", uid: auth.uid });

    // Step 7「統合・言語化」では、登録済み志望校の実AP本文をプロンプトに注入する。
    // 認証・志望校が無い場合は従来どおり（対話内容ベース）にフォールバックする。
    let targetApText: string | undefined;
    if (step === 7) {
      try {
        const { adminDb } = await import("@/lib/firebase/admin");
        if (auth.uid !== "dev-user" && adminDb) {
          const userSnap = await adminDb.doc(`users/${auth.uid}`).get();
          const targets = (userSnap.data()?.targetUniversities ?? []) as string[];
          if (targets.length) {
            const { getAdmissionPolicies } = await import("@/lib/universities/catalog");
            targetApText = await getAdmissionPolicies(targets);
          }
        }
      } catch (e) {
        console.warn("[self-analysis/workshop] AP 解決に失敗:", e);
      }
    }

    let systemPrompt = buildSelfAnalysisPrompt(step, previousStepsData, targetApText);
    if (forceComplete) {
      systemPrompt += `\n\n## 重要: 即時完了モード
ここまでの history を踏まえ、追加質問はせず直ちに stepData を抽出して JSON で返してください。
必ず isComplete: true で、全フィールドを history から抽出してください。追加質問は禁止です。`;
    }
    const messages: Array<{ role: "user" | "assistant"; content: string }> = [];

    if (history) {
      for (const msg of history) {
        messages.push({
          role: msg.role === "user" ? "user" : "assistant",
          content: msg.content,
        });
      }
    }
    messages.push({ role: "user", content: message });

    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      // Step7「統合・言語化」は自己紹介文+自分ストーリー+志望校ごとのまとめを JSON で返すため、
      // 1024 では複数志望校で途中で切れて JSON 解析に失敗する。十分なトークンを確保する。
      max_tokens: step === 7 ? 4096 : 1024,
      system: systemPrompt,
      messages,
    });

    const text =
      response.content[0].type === "text" ? response.content[0].text : "";

    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        return NextResponse.json({
          aiQuestion: parsed.aiQuestion ?? text,
          isComplete: parsed.isComplete ?? false,
          stepData: parsed.stepData,
        });
      }
    } catch {
      // JSON parse failed, return raw text
    }

    return NextResponse.json({
      aiQuestion: text,
      isComplete: false,
    });
  } catch (error) {
    console.error("Self-analysis workshop error:", error);
    return NextResponse.json(
      { error: "ワークショップ処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
