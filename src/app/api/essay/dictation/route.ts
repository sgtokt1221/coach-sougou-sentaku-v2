import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { recordTranscription } from "@/lib/ai/usage";

const FILLERS = [
  "えーと", "ええと", "えっと",
  "あのー", "あのー", "あのう",
  "そのー", "その―",
  "えー", "えぇ",
  "あー", "ああ",
  "うー", "うーん",
  "まあ", "まぁ",
  "なんか",
  "こう",
  "ほら",
  "なんていうか",
  "なんだろう",
];

function removeFillers(text: string): string {
  let result = text;
  for (const filler of FILLERS) {
    result = result.replaceAll(filler, "");
  }
  // 連続する空白や句読点前後の余分な空白を整理
  result = result.replace(/\s{2,}/g, " ").replace(/\s([、。])/g, "$1").trim();
  return result;
}

export async function POST(request: NextRequest) {
  // 認証なしで有料の AI を呼べた
  const auth = await requireRole(request, ["student", "teacher", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  try {
    const { audioBase64, mimeType } = await request.json();

    if (!audioBase64) {
      return NextResponse.json({ error: "audioBase64 は必須です" }, { status: 400 });
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "OPENAI_API_KEY が設定されていません" }, { status: 500 });
    }

    const audioBuffer = Buffer.from(audioBase64, "base64");
    const ext = mimeType?.includes("webm") ? "webm" : mimeType?.includes("mp4") ? "m4a" : "wav";
    const blob = new Blob([audioBuffer], { type: mimeType || "audio/webm" });

    const formData = new FormData();
    formData.append("file", blob, `dictation.${ext}`);
    formData.append("model", "whisper-1");
    formData.append("language", "ja");
    formData.append("response_format", "verbose_json");
    formData.append("timestamp_granularities[]", "segment");

    const whisperRes = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
    });

    const data = await whisperRes.json();
    await recordTranscription(
      { feature: "dictation", uid: auth.uid },
      "whisper-1",
      Number(data.duration) || 0
    );

    if (!whisperRes.ok) {
      console.error("[Dictation] Whisper error:", data);
      return NextResponse.json({ error: "音声認識に失敗しました" }, { status: 500 });
    }

    const rawText = data.text ?? "";
    const cleanText = removeFillers(rawText);

    return NextResponse.json({
      text: cleanText,
      rawText,
      segments: (data.segments ?? []).map((s: { start: number; end: number; text: string }) => ({
        start: s.start,
        end: s.end,
        text: removeFillers(s.text.trim()),
      })),
      duration: data.duration ?? 0,
      language: data.language ?? "ja",
    });
  } catch (error) {
    console.error("Dictation error:", error);
    return NextResponse.json({ error: "音読処理中にエラーが発生しました" }, { status: 500 });
  }
}
