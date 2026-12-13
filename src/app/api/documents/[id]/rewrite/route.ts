import { documentTypeLabel } from "@/lib/documents/kind";
import { NextRequest, NextResponse } from "next/server";
import { requireFeature } from "@/lib/api/subscription";
import { requireRole } from "@/lib/api/auth";
import { createAnthropic } from "@/lib/ai/usage";
import { adminDb } from "@/lib/firebase/admin";
import {
  buildDocumentRewritePrompt,
  parseRewriteDecline,
} from "@/lib/ai/prompts/document-rewrite";
import {
  charRangeFor,
  cleanAiText,
  fitToCharRange,
  responseText,
} from "@/lib/ai/fit-char-limit";
import { prepareAdmissionPolicy } from "@/lib/ai/admission-policy";
import { selectDocumentModel } from "@/lib/ai/prompt-versions";
import { loadStudentDocumentContext } from "@/lib/documents/student-context";

/**
 * AIによる書き換え。指示に沿って本文を丸ごと書き直す（一時期は「直すところ」だけを返していた）。
 */
export const maxDuration = 180;

/** 指示文から「N字以下 / N字以内 / N文字まで」等の上限文字数を抽出する。無ければ null。 */
function extractCharLimit(instruction: string): number | null {
  const m = instruction.match(/(\d{2,4})\s*(?:文字|字)\s*(?:以下|以内|まで)/);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * 生徒の指示に従って書類本文をAIで書き換え、書き換え案を返す（永続化はしない）。
 * 生徒がプレビューを確認して「置き換える」を選んだ場合のみ、クライアント側が保存する。
 * グローバル documents コレクション + userId 所有者チェック。
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const gate = await requireFeature(request, "documentEditor");
    if (gate) return gate;

    const auth = await requireRole(request, ["student"]);
    if (auth instanceof NextResponse) return auth;

    if (!adminDb) {
      return NextResponse.json(
        { error: "サーバー設定エラー" },
        { status: 500 }
      );
    }

    const { id } = await params;
    const docRef = adminDb.doc(`documents/${id}`);
    const existing = await docRef.get();
    if (!existing.exists) {
      return NextResponse.json(
        { error: "書類が見つかりません" },
        { status: 404 }
      );
    }
    const data = existing.data();
    if (data?.userId !== auth.uid) {
      return NextResponse.json(
        { error: "この書類へのアクセス権がありません" },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const content: string =
      typeof body.content === "string" ? body.content : "";
    const instruction: string =
      typeof body.instruction === "string" ? body.instruction : "";
    if (!content.trim() || !instruction.trim()) {
      return NextResponse.json(
        { error: "content と instruction は必須です" },
        { status: 400 }
      );
    }

    // AP取得
    let admissionPolicy = "";
    if (data?.universityId) {
      try {
        const uniDoc = await adminDb
          .doc(`universities/${data.universityId}`)
          .get();
        if (uniDoc.exists) {
          const uniData = uniDoc.data();
          const faculty = uniData?.faculties?.find(
            (f: { id: string; admissionPolicy?: string }) =>
              f.id === data.facultyId
          );
          if (faculty?.admissionPolicy) {
            admissionPolicy = prepareAdmissionPolicy(
              faculty.admissionPolicy
            ).text;
          }
        }
      } catch (err) {
        console.warn("AP fetch failed:", err);
      }
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: "APIキーが設定されていません", available: false },
        { status: 503 }
      );
    }

    /**
     * 生徒の材料。「もっと具体的なエピソードを入れて」のような指示に対して、
     * 材料が無いとモデルはそれらしい話を作る。実在の実績を渡して、
     * そこからしか足せないようにする。
     */
    const { selfAnalysis, activities } = await loadStudentDocumentContext(
      auth.uid
    );

    const client = createAnthropic({ feature: "document-rewrite", uid: auth.uid });
    const instructionCharLimit = extractCharLimit(instruction);
    const systemPrompt = buildDocumentRewritePrompt({
      instructionCharLimit,
      instruction,
      documentType: documentTypeLabel(data ?? {}),
      universityName: data?.universityName ?? "未指定",
      facultyName: data?.facultyName ?? "未指定",
      admissionPolicy,
      targetWordCount: data?.targetWordCount,
      selfAnalysis,
      activities,
    });

    const response = await client.messages.create({
      // 生成・添削と同じモデル（志望理由書は上位モデル）
      model: selectDocumentModel(data?.type),
      // Sonnet 5 は思考と本文で max_tokens を分け合うので、本文全文が切れないよう広めに取る
      max_tokens: 16000,
      system: systemPrompt,
      messages: [
        {
          role: "user",
          content: `<document_under_rewrite>\n${content}\n</document_under_rewrite>`,
        },
      ],
    });

    // 本文全文は出力が長くなりやすい。max_tokens で切れた場合は、
    // 不完全な本文を返さず分かりやすいメッセージにする。
    if (response.stop_reason === "max_tokens") {
      return NextResponse.json(
        {
          error:
            "本文が長く、書き換え結果が途中で切れました。指示を分けるか目標文字数を下げてお試しください。",
        },
        { status: 500 }
      );
    }

    const rawText = responseText(response);
    // 沿えない指示への返事を本文として返すと、字数合わせで本文らしく伸ばされて書き換え案に出てしまう
    const declined = parseRewriteDecline(rawText);
    if (declined) {
      return NextResponse.json({ error: declined, declined: true }, { status: 422 });
    }
    let rewritten = cleanAiText(rawText);
    if (!rewritten) {
      console.error("Empty rewrite response:", rawText);
      return NextResponse.json(
        { error: "書き換えた本文を取得できませんでした" },
        { status: 500 }
      );
    }

    /**
     * 字数を合わせる。指示に「N字以内」があればその字数、無ければ生徒が設定した目標字数。
     * どちらも無ければ元の本文の分量のまま（合わせない）。
     */
    const target: number | undefined =
      instructionCharLimit ?? data?.targetWordCount ?? undefined;
    if (target) {
      const { min, max } = instructionCharLimit
        ? {
            min: Math.round(instructionCharLimit * 0.9),
            max: instructionCharLimit,
          }
        : charRangeFor(target);
      rewritten = await fitToCharRange(
        client,
        rewritten,
        min,
        max,
        `${documentTypeLabel(data ?? {})}の本文`,
        selectDocumentModel(data?.type)
      );
    }

    // 本文はまだ保存しない。生徒が「この内容で置き換える」を選んだときに画面側が保存する
    return NextResponse.json({ rewritten });
  } catch (error) {
    console.error("Document rewrite error:", error);
    return NextResponse.json(
      { error: "書き換え処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
