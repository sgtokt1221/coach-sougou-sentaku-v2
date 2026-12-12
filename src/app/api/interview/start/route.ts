import { NextRequest, NextResponse } from "next/server";
import { createAnthropic } from "@/lib/ai/usage";
import { buildInterviewSystemPrompt } from "@/lib/ai/prompts/interview";
import {
  loadSelectedDocumentsForInterview,
  loadStatementForInterview,
} from "@/lib/interview/statement-context";
import { getInterviewContent } from "@/lib/interview/content-store";
import type { ContentMode } from "@/lib/types/interview-content";
import type {
  InterviewStartRequest,
  InterviewStartResponse,
} from "@/lib/types/interview";
import type { WeaknessRecord } from "@/lib/types/growth";
import type { InterviewTendency } from "@/lib/types/university";
import { AI_MODEL_SONNET } from "@/lib/ai/prompt-versions";

/** 冒頭発話の生成でAIを呼ぶ。既定の実行上限では足りないことがある */
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  try {
    const body: InterviewStartRequest = await request.json();
    const {
      universityId,
      facultyId,
      mode,
      inputMode,
      presentationContent,
      customOpeningQuestion,
      sourceType,
      homeworkAssignmentId,
      oralExam,
      documentIds,
      documentGrill: documentGrillRequested,
    } = body;
    /** 口頭試問以外では分野を持ち回らない（他モードのプロンプトに混ざらないように） */
    const oralExamTopic =
      mode === "oral_exam" && oralExam?.subject?.trim()
        ? {
            subject: oralExam.subject.trim(),
            ...(oralExam.scope?.trim() ? { scope: oralExam.scope.trim() } : {}),
          }
        : undefined;
    const resolvedInputMode = inputMode ?? "text";
    /**
     * 書類激詰めは個人面接だけ。宿題・スキルチェックや決まったお題で始めるときは
     * そのお題が優先なので使わない
     */
    const documentGrill =
      documentGrillRequested === true &&
      mode === "individual" &&
      (sourceType ?? "manual") === "manual" &&
      !(
        typeof customOpeningQuestion === "string" &&
        customOpeningQuestion.trim()
      );

    /**
     * 誰の面接かはトークンからだけ決める。
     *
     * 以前は body.userId があればそれを使い、無いときだけトークンを見ていた。
     * 他人の uid を入れれば、その生徒の弱点リストを読んでプロンプトに載せられた。
     */
    let userId: string | null = null;
    const authHeader = request.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      try {
        const { adminAuth } = await import("@/lib/firebase/admin");
        if (adminAuth) {
          const decoded = await adminAuth.verifyIdToken(authHeader.slice(7));
          userId = decoded.uid;
        }
      } catch (authErr) {
        console.warn("[interview/start] Failed to verify ID token:", authErr);
      }
    }
    // dev mode fallback
    if (!userId && process.env.NODE_ENV === "development") {
      const devRole = request.headers.get("X-Dev-Role");
      if (devRole) userId = "dev-user";
    }
    // トークン無しでも AI を呼んで面接を始められた（課金が誰でも発生する）
    if (!userId) {
      return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    }

    if (!universityId || !facultyId || !mode) {
      return NextResponse.json(
        { error: "universityId, facultyId, mode は必須です" },
        { status: 400 }
      );
    }

    let admissionPolicy = "（AP未設定）";
    let universityName = "（大学名未設定）";
    let facultyName = "（学部名未設定）";
    let weaknessList = "（過去の弱点なし）";
    let existingWeaknesses: WeaknessRecord[] = [];
    let interviewTendency: InterviewTendency | undefined;

    // Admin SDKでFirestoreからデータ取得（サーバーサイドなのでセキュリティルールをバイパス）
    const { adminDb } = await import("@/lib/firebase/admin");
    if (adminDb) {
      try {
        const universityDoc = await adminDb
          .doc(`universities/${universityId}`)
          .get();
        if (universityDoc.exists) {
          const universityData = universityDoc.data()!;
          universityName = universityData.name ?? universityName;
          const faculty = universityData.faculties?.find(
            (f: { id: string; name?: string; admissionPolicy?: string }) =>
              f.id === facultyId
          );
          if (faculty) {
            facultyName = faculty.name ?? facultyName;
            if (faculty.admissionPolicy) {
              admissionPolicy = faculty.admissionPolicy;
            }
            if (faculty.interviewTendency) {
              interviewTendency = faculty.interviewTendency;
            }
          }
        }

        if (userId) {
          const weaknessDocs = await adminDb
            .collection(`users/${userId}/weaknesses`)
            .where("resolved", "==", false)
            .get();
          if (!weaknessDocs.empty) {
            existingWeaknesses = weaknessDocs.docs
              .filter((d) => !d.data().archivedAt) // Phase 4: archive 済みは AI コンテキストから除外
              .map((d) => {
                const w = d.data();
                return {
                  area: w.area,
                  count: w.count,
                  firstOccurred: w.firstOccurred?.toDate() ?? new Date(),
                  lastOccurred: w.lastOccurred?.toDate() ?? new Date(),
                  improving: w.improving ?? false,
                  resolved: w.resolved ?? false,
                  source: w.source ?? "interview",
                  reminderDismissedAt: w.reminderDismissedAt?.toDate() ?? null,
                  categoryId: w.categoryId,
                  archivedAt: w.archivedAt?.toDate?.() ?? w.archivedAt ?? null,
                } satisfies WeaknessRecord;
              });
            weaknessList = existingWeaknesses
              .map((w) => `- ${w.area}（${w.count}回指摘）`)
              .join("\n");
          }
        }
      } catch (err) {
        console.warn("Firestore data fetch failed, using defaults:", err);
      }
    }

    /**
     * 志望校向けの志望理由書。面接官が書類に基づいて質問し、採点で一貫性を見るために、
     * 開始時の本文をセッションに写しておく（途中で書類を直しても面接中は同じ本文を使う）。
     */
    let statementSnapshot = "";
    if (adminDb && userId && userId !== "dev-user" && mode !== "oral_exam" && mode !== "group_discussion") {
      try {
        // 生徒が選んだ書類（空の配列は「渡さない」）。指定が無いときだけ自動で1通選ぶ
        statementSnapshot = Array.isArray(documentIds)
          ? await loadSelectedDocumentsForInterview(adminDb, userId, documentIds)
          : await loadStatementForInterview(adminDb, userId, universityId, facultyId);
      } catch (err) {
        console.warn("[interview/start] 志望理由書の取得に失敗:", err);
      }
    }

    // 書類なしでは詰められない。選んだ書類が空・読めなかったときもここで止める
    if (documentGrill && !statementSnapshot.trim()) {
      return NextResponse.json(
        {
          error: "書類激詰めモードには、本文のある書類を1通以上選んでください",
        },
        { status: 400 }
      );
    }

    // 宿題提出など固定のお題で開始したい場合は Claude を呼ばず、お題をそのまま冒頭発話にする
    const fixedOpening =
      typeof customOpeningQuestion === "string" &&
      customOpeningQuestion.trim().length > 0
        ? customOpeningQuestion.trim()
        : null;

    // 音声モード (個人/プレゼン/口頭試問/GD すべて) は Realtime API が自分で挨拶を生成するので
    // Claude での openingMessage 生成はスキップして爆速化する
    const skipClaudeOpening =
      resolvedInputMode === "voice" || fixedOpening !== null;

    let openingMessage = fixedOpening ?? "";
    if (!skipClaudeOpening) {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey) {
        return NextResponse.json(
          { error: "APIキーが設定されていません", available: false },
          { status: 503 }
        );
      }

      const client = createAnthropic({ feature: "interview-start", uid: userId });
      // バンク(superadmin管理)から優先候補を取得して system prompt に渡す
      const bankItems = await getInterviewContent(mode as ContentMode, {
        facultyName,
      });
      const contentCandidates = bankItems.slice(0, 6).map((i) => i.title);
      const systemPrompt = buildInterviewSystemPrompt(
        mode,
        universityName,
        facultyName,
        admissionPolicy,
        weaknessList,
        interviewTendency,
        presentationContent,
        contentCandidates,
        oralExamTopic,
        statementSnapshot,
        documentGrill
      );

      // GD の導入は 司会→健太→美咲→翔太→司会(締め) の 5 発話を一度に返すため長めに
      const maxTokens = mode === "group_discussion" ? 1800 : 512;

      const response = await client.messages.create({
        model: AI_MODEL_SONNET,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [
          {
            role: "user",
            content:
              "面接を開始してください。開始の挨拶と最初の質問をしてください。",
          },
        ],
      });

      openingMessage =
        response.content[0].type === "text"
          ? response.content[0].text
          : documentGrill
            ? "よろしくお願いします。提出書類の内容から伺います。志望理由書で一番伝えたいことは何ですか。"
            : "本日はお越しいただきありがとうございます。まず、志望理由をお聞かせください。";
    }

    const sessionId = crypto.randomUUID();

    if (adminDb) {
      try {
        const { FieldValue } = await import("firebase-admin/firestore");
        await adminDb.doc(`interviews/${sessionId}`).set({
          userId: userId ?? null,
          universityId,
          facultyId,
          mode,
          status: "in_progress",
          startedAt: FieldValue.serverTimestamp(),
          universityContext: { universityName, facultyName, admissionPolicy },
          inputMode: resolvedInputMode,
          statementSnapshot: statementSnapshot || null,
          sourceType: sourceType ?? "manual",
          // 続きのターンと採点でも同じ分野を使うため、セッションに残す
          ...(oralExamTopic ? { oralExam: oralExamTopic } : {}),
          // 履歴から再開したときも同じ資料で質問・採点できるよう残す
          ...(mode === "presentation" && typeof presentationContent === "string" && presentationContent.trim()
            ? { presentationContent: presentationContent.slice(0, 30000) }
            : {}),
          ...(documentGrill ? { documentGrill: true } : {}),
          ...(homeworkAssignmentId ? { homeworkAssignmentId } : {}),
          ...(fixedOpening ? { openingMessage: fixedOpening } : {}),
        });
      } catch (err) {
        console.warn("Failed to create interview session in Firestore:", err);
      }
    }

    // 音声モードは Realtime API がサーバー側で直接音声生成するため、
    // ここでの TTS prefetch は一切不要
    const result: InterviewStartResponse = {
      sessionId,
      openingMessage,
      estimatedDuration: 15,
      universityContext: { universityName, facultyName, admissionPolicy },
    };
    return NextResponse.json(result);
  } catch (error) {
    console.error("Interview start error:", error);
    return NextResponse.json(
      { error: "面接開始処理中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
