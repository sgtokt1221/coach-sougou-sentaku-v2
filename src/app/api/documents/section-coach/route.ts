import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { createAnthropic } from "@/lib/ai/usage";
import {
  COACH_PAUSED_MESSAGE,
  coachPausedForStudent,
} from "@/lib/sessions/board-coach-store";
import { requireFeature } from "@/lib/api/subscription";
import {
  buildDocumentSectionCoachSystemPrompt,
  extractSuggestion,
  extractRestoreVersionId,
  stripSuggestion,
  type DocumentCoachSavedVersion,
  type DocumentCoachSelfAnalysisContext,
} from "@/lib/ai/prompts/document-coach";
import { stripMarkdown } from "@/lib/ai/plain-text";
import type {
  DocumentCoachMessage,
  DocumentSectionCoachRequest,
  DocumentSectionCoachResponse,
  DocumentSectionCoachThread,
} from "@/lib/types/document-coach";
import { prepareAdmissionPolicy } from "@/lib/ai/admission-policy";
import { getDocumentTemplate } from "@/lib/templates/document-templates";
import { AI_MODEL_SONNET } from "@/lib/ai/prompt-versions";
import { loadStudentDocumentContext } from "@/lib/documents/student-context";
import { findSubmissionSet, type SetDocument } from "@/lib/documents/companion";
import {
  documentTypeLabel,
  normalizeDocumentQuestion,
} from "@/lib/documents/kind";

export const maxDuration = 60;

const MAX_CONTENT_CHARS = 8000;
const MAX_HISTORY_TURNS = 10;

function truncate(s: string, max: number = MAX_CONTENT_CHARS): string {
  if (!s) return "";
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * POST /api/documents/section-coach
 * 1 ターン分の対話を処理し、Firestore にスレッドを upsert する。
 */
export async function POST(request: NextRequest) {
  const gate = await requireFeature(request, "documentEditor");
  if (gate) return gate;

  const auth = await requireRole(request, ["student", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { uid } = auth;
  // 授業中に先生が AI コーチを止めていたら、書類のコーチも止める（生徒だけ）
  if (auth.role === "student") {
    const { adminDb } = await import("@/lib/firebase/admin");
    if (adminDb && (await coachPausedForStudent(adminDb, uid))) {
      return NextResponse.json(
        { error: COACH_PAUSED_MESSAGE },
        { status: 403 }
      );
    }
  }

  const body = (await request
    .json()
    .catch(() => null)) as DocumentSectionCoachRequest | null;
  if (
    !body ||
    typeof body.userMessage !== "string" ||
    body.userMessage.trim().length === 0 ||
    !body.frameworkType ||
    !body.sectionId ||
    !body.sectionTitle
  ) {
    return NextResponse.json(
      {
        error: "frameworkType, sectionId, sectionTitle, userMessage は必須です",
      },
      { status: 400 }
    );
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "AI 機能は現在利用できません", available: false },
      { status: 503 }
    );
  }

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  // スレッド取得 or 新規作成
  const threadsCol = adminDb.collection(`users/${uid}/documentCoachThreads`);
  let threadDocRef = body.threadId
    ? threadsCol.doc(body.threadId)
    : threadsCol.doc();
  let existing: DocumentSectionCoachThread | null = null;
  if (body.threadId) {
    const snap = await threadDocRef.get();
    if (snap.exists) {
      existing = snap.data() as DocumentSectionCoachThread;
      if (existing.studentId && existing.studentId !== uid) {
        return NextResponse.json(
          { error: "権限がありません" },
          { status: 403 }
        );
      }
    } else {
      threadDocRef = threadsCol.doc();
      existing = null;
    }
  }

  // 大学名・学部名・AP取得 (任意)
  let universityName: string | undefined;
  let facultyName: string | undefined;
  let admissionPolicy: string | undefined;
  if (body.universityId) {
    try {
      const uniSnap = await adminDb
        .doc(`universities/${body.universityId}`)
        .get();
      if (uniSnap.exists) {
        const uni = uniSnap.data() as {
          name?: string;
          faculties?: Array<{
            id: string;
            name?: string;
            admissionPolicy?: string;
          }>;
        };
        universityName = uni.name;
        const fac = uni.faculties?.find((f) => f.id === body.facultyId);
        if (fac) {
          facultyName = fac.name;
          if (fac.admissionPolicy) {
            admissionPolicy = prepareAdmissionPolicy(fac.admissionPolicy).text;
          }
        }
      }
    } catch (err) {
      console.warn("[documents/section-coach] university fetch failed:", err);
    }
  }

  /**
   * 生徒の材料（任意）。認証済み uid のもの。
   * ※ admin/superadmin が呼んだ場合は本人=管理者の uid を見るため通常は空で続行する。
   *
   * 以前はここで selfAnalysis/{uid} だけを直接読んでいたため、旧形式
   * （users/{uid}/selfAnalysis/current）のまま止まっている生徒では材料なしで
   * 会話していた。活動実績も読んでいなかった。共通ローダーに寄せて両方を読む。
   */
  const { selfAnalysis, activities } = await loadStudentDocumentContext(uid);

  /**
   * この書類の保存済みの版（新しい順に5件）。「前の文に戻して」と頼まれたときに
   * どれを戻すかを選ばせる。以前は渡しておらず、本文を消してしまった生徒に
   * 「変更前の全文を復元する機能は持っていない」と答えていた（2026-10-06）。
   * 本人の書類だけを読む。
   */
  let versionsById = new Map<string, string>();
  let savedVersions: DocumentCoachSavedVersion[] = [];
  /** 保存済みの書類の種類・名前・設問（セットの書き分けに使う）。新規作成中は送られた種類だけ */
  let ownDoc: {
    type: string;
    name: string;
    question?: string;
    customName?: unknown;
  } | null = body.documentType
    ? { type: body.documentType, name: body.documentType }
    : null;
  if (body.docId) {
    try {
      const docSnap = await adminDb.doc(`documents/${body.docId}`).get();
      const docData = docSnap.data();
      if (docData && docData.userId === uid) {
        if (typeof docData.type === "string") {
          const question = normalizeDocumentQuestion(docData.question);
          ownDoc = {
            type: docData.type,
            name: documentTypeLabel(docData),
            customName: docData.customName,
            ...(question ? { question } : {}),
          };
        }
        const versions = (
          Array.isArray(docData.versions) ? docData.versions : []
        ) as { id?: string; content?: string; createdAt?: string }[];
        const recent = versions
          .filter(
            (v) => v.id && typeof v.content === "string" && v.content.trim()
          )
          .sort((a, b) =>
            String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? ""))
          )
          .slice(0, 5);
        versionsById = new Map(recent.map((v) => [v.id!, v.content!]));
        savedVersions = recent.map((v) => ({
          id: v.id!,
          savedAt: v.createdAt ?? "",
          chars: v.content!.length,
          content: truncate(v.content!, 1500),
        }));
      }
    } catch (err) {
      console.warn("[documents/section-coach] versions fetch failed:", err);
    }
  }

  /**
   * 同じ学部に出すほかの提出予定の書類（2026-12-13）。添削と同じく、この書類が提出予定でなくても引く。
   * 渡すと「この話はもう一通へ」と振り分けて助言できる。引けなくても会話は続ける。
   */
  const submissionSet: SetDocument[] = ownDoc
    ? await findSubmissionSet({
        uid,
        universityId: body.universityId,
        facultyId: body.facultyId,
        type: ownDoc.type,
        customName: ownDoc.customName,
        excludeId: body.docId ?? undefined,
      }).catch((err) => {
        console.warn(
          "[documents/section-coach] submission set fetch failed:",
          err
        );
        return [] as SetDocument[];
      })
    : [];

  const historyMessages: DocumentCoachMessage[] = existing?.messages ?? [];
  const trimmedHistory = historyMessages.slice(-MAX_HISTORY_TURNS * 2);
  const turnCount = Math.floor(trimmedHistory.length / 2) + 1;

  const systemPrompt = buildDocumentSectionCoachSystemPrompt({
    frameworkType: body.frameworkType,
    sectionTitle: body.sectionTitle,
    sectionGuidingQuestion: body.sectionGuidingQuestion ?? "",
    currentSectionContent: truncate(body.currentSectionContent ?? ""),
    // 他セクションは参照用。丸ごと渡すと長いので1つずつ切り詰める
    otherSections: (body.otherSections ?? [])
      .filter((s) => s?.content?.trim())
      .slice(0, 10)
      .map((s) => ({ title: s.title, content: truncate(s.content, 1200) })),
    documentType: body.documentType,
    documentStructure: getDocumentTemplate(body.documentType ?? "")
      ?.sampleStructure,
    universityName,
    facultyName,
    admissionPolicy,
    selfAnalysis,
    activities,
    savedVersions,
    submissionSet:
      ownDoc && submissionSet.length > 0
        ? { own: ownDoc, others: submissionSet }
        : undefined,
    turnCount,
  });

  const userMsg: DocumentCoachMessage = {
    role: "user",
    content: body.userMessage.trim(),
    at: new Date().toISOString(),
  };

  // Claude 呼び出し
  let reply = "";
  try {
    const client = createAnthropic({ feature: "document-coach", uid });
    const response = await client.messages.create({
      model: AI_MODEL_SONNET,
      // 背景知識や本文の候補を書くため長めに取る。編集画面ではセクションが
      // 本文全体（1200字超もある）なので、直した全文を書くと 2500 では切れうる
      max_tokens: 6000,
      system: systemPrompt,
      messages: [
        ...trimmedHistory.map((m) => ({ role: m.role, content: m.content })),
        { role: "user" as const, content: userMsg.content },
      ],
    });
    reply = stripMarkdown(
      response.content[0]?.type === "text" ? response.content[0].text : ""
    );
  } catch (err) {
    console.error("[documents/section-coach] Claude call failed:", err);
    return NextResponse.json(
      { error: "AI 応答に失敗しました" },
      { status: 500 }
    );
  }

  if (!reply.trim()) {
    return NextResponse.json(
      { error: "AI が応答を生成できませんでした" },
      { status: 500 }
    );
  }

  // 版を戻すときは、モデルに書き写させず保存済みの本文をそのまま候補にする
  const restoreId = extractRestoreVersionId(reply);
  const applicableText =
    (restoreId ? versionsById.get(restoreId) : undefined) ??
    extractSuggestion(reply);
  const replyClean = stripSuggestion(reply);
  // Firestore に保存するのは振り込み候補を含むフル応答 (履歴復元時に再生する)
  const assistantMsg: DocumentCoachMessage = {
    role: "assistant",
    content: reply.trim(),
    at: new Date().toISOString(),
  };

  const now = new Date().toISOString();
  const nextMessages = [...historyMessages, userMsg, assistantMsg];
  const threadDoc: DocumentSectionCoachThread = {
    id: threadDocRef.id,
    studentId: uid,
    docId: body.docId ?? null,
    frameworkType: body.frameworkType,
    sectionId: body.sectionId,
    sectionTitle: body.sectionTitle,
    messages: nextMessages,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await threadDocRef.set(threadDoc);

  const resBody: DocumentSectionCoachResponse = {
    threadId: threadDocRef.id,
    reply: replyClean,
    applicableText,
  };
  return NextResponse.json(resBody);
}

/**
 * GET /api/documents/section-coach
 * クエリパラメータ:
 * - threadId: 指定スレッドのメッセージ履歴を返す
 * - docId + sectionId: 該当書類・セクションの既存スレッドを検索して返す
 */
export async function GET(request: NextRequest) {
  const gate = await requireFeature(request, "documentEditor");
  if (gate) return gate;

  const auth = await requireRole(request, ["student", "admin", "superadmin"]);
  if (auth instanceof NextResponse) return auth;
  const { uid } = auth;

  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const { searchParams } = new URL(request.url);
  const threadId = searchParams.get("threadId");
  const docId = searchParams.get("docId");
  const sectionId = searchParams.get("sectionId");

  try {
    if (threadId) {
      const snap = await adminDb
        .doc(`users/${uid}/documentCoachThreads/${threadId}`)
        .get();
      if (!snap.exists) {
        return NextResponse.json({ thread: null });
      }
      return NextResponse.json({ thread: snap.data() });
    }

    if (docId && sectionId) {
      const snap = await adminDb
        .collection(`users/${uid}/documentCoachThreads`)
        .where("docId", "==", docId)
        .where("sectionId", "==", sectionId)
        .limit(1)
        .get();
      if (snap.empty) {
        return NextResponse.json({ thread: null });
      }
      return NextResponse.json({ thread: snap.docs[0].data() });
    }

    return NextResponse.json(
      { error: "threadId または (docId + sectionId) を指定してください" },
      { status: 400 }
    );
  } catch (err) {
    console.error("[documents/section-coach] GET error:", err);
    return NextResponse.json(
      { error: "スレッドの取得中にエラーが発生しました" },
      { status: 500 }
    );
  }
}
