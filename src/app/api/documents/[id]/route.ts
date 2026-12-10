import { writeDocumentContent } from "@/lib/documents/content-store";
import { NextRequest, NextResponse } from "next/server";
import { normalizeDocumentTitle } from "@/lib/documents/title";
import { requireFeature } from "@/lib/api/subscription";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import type { DocumentGeneration } from "@/lib/types/document";
import {
  normalizeStudentEmphasis,
  normalizeStudentResearch,
} from "@/lib/ai/prompts/shared";
import { setSubmissionPlanned } from "@/lib/documents/companion";
import {
  CUSTOM_DOCUMENT_TYPE,
  normalizeCustomName,
  normalizeDocumentQuestion,
} from "@/lib/documents/kind";

/**
 * 指定書類の詳細を取得する。
 * グローバル `documents` コレクション + `userId` 所有者チェック。
 */
export async function GET(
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
    const docSnap = await adminDb.doc(`documents/${id}`).get();

    if (!docSnap.exists) {
      return NextResponse.json(
        { error: "書類が見つかりません" },
        { status: 404 }
      );
    }

    const data = docSnap.data();
    if (data?.userId !== auth.uid) {
      return NextResponse.json(
        { error: "この書類へのアクセス権がありません" },
        { status: 403 }
      );
    }

    return NextResponse.json({ id: docSnap.id, ...data });
  } catch (error) {
    console.error("Document get error:", error);
    return NextResponse.json(
      { error: "書類の取得中にエラーが発生しました" },
      { status: 500 }
    );
  }
}

/**
 * 書類を更新する (内容・ステータス・タイトル等)。
 * 所有者チェック必須。
 */
export async function PUT(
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
    if (existing.data()?.userId !== auth.uid) {
      return NextResponse.json(
        { error: "この書類へのアクセス権がありません" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const now = new Date().toISOString();
    const isAutosave = body.autosave === true;

    const updates: Record<string, unknown> = {
      updatedAt: now,
    };

    if (body.status !== undefined) updates.status = body.status;
    // 生徒が付けるタイトル。空や長すぎる値は保存しない（一覧・管理者の画面が崩れる）
    if (body.title !== undefined) {
      const title = normalizeDocumentTitle(body.title);
      if (title) updates.title = title;
    }
    // 目標字数は消せない（字数が無いと添削で短さを測れない）。正の数だけ受ける
    if (typeof body.targetWordCount === "number" && body.targetWordCount > 0)
      updates.targetWordCount = Math.round(body.targetWordCount);
    if (body.deadline !== undefined) updates.deadline = body.deadline;
    // ウィザード進行状態と書類基本項目（志望校/タイプ変更対応）。ホワイトリストのみ。
    if (body.wizardState !== undefined) updates.wizardState = body.wizardState;
    if (body.universityId !== undefined)
      updates.universityId = body.universityId;
    if (body.facultyId !== undefined) updates.facultyId = body.facultyId;
    if (body.universityName !== undefined)
      updates.universityName = body.universityName;
    if (body.facultyName !== undefined) updates.facultyName = body.facultyName;
    if (body.type !== undefined) updates.type = body.type;
    // 独自書類の名前（空は保存しない）と設問（空で消せる）
    const nextType = (body.type ?? existing.data()?.type) as unknown;
    if (body.customName !== undefined && nextType === CUSTOM_DOCUMENT_TYPE) {
      const customName = normalizeCustomName(body.customName);
      if (customName) updates.customName = customName;
    }
    if (body.question !== undefined) {
      updates.question = normalizeDocumentQuestion(body.question);
    }
    // AI 下書きの生成条件（作成画面が下書きを保存するときに送る）。形を検査してから残す
    if (body.generation !== undefined) {
      const generation = parseDocumentGeneration(body.generation);
      if (generation) updates.generation = generation;
    }

    // 本文は writeDocumentContent だけが書く（版の確認・大きな削除の版・レビューの戻し）。
    // ほかの項目も同じトランザクションで書く。
    let contentRev: number | undefined;
    if (typeof body.content === "string") {
      const baseRev =
        typeof body.baseRev === "number" && Number.isInteger(body.baseRev)
          ? body.baseRev
          : undefined;
      const r = await writeDocumentContent(
        adminDb,
        id,
        { content: body.content, baseRev, autosave: isAutosave, ownerUid: auth.uid, extra: updates },
        now
      );
      if (!r.ok) {
        if (r.reason === "conflict") {
          return NextResponse.json(
            {
              error: "別の画面でより新しい内容が保存されています",
              contentRev: r.rev,
              content: r.content,
            },
            { status: 409 }
          );
        }
        return NextResponse.json(
          { error: r.reason === "not_found" ? "書類が見つかりません" : "この書類へのアクセス権がありません" },
          { status: r.reason === "not_found" ? 404 : 403 }
        );
      }
      Object.assign(updates, r.updates);
      delete updates.versions;
      contentRev = r.rev;
    } else {
      await docRef.update(updates);
    }
    // 提出予定。付けるときは同じ学部・同じ枠のほかの書類の印を外す（companion.ts）
    if (typeof body.submissionPlanned === "boolean") {
      await setSubmissionPlanned(auth.uid, id, body.submissionPlanned);
      updates.submissionPlanned = body.submissionPlanned;
    } else if (
      existing.data()?.submissionPlanned === true &&
      ("type" in updates || "customName" in updates || "universityId" in updates || "facultyId" in updates)
    ) {
      // 提出予定のまま枠が変わったら、新しい枠の先客の印を外す
      await setSubmissionPlanned(auth.uid, id, true);
    }

    return NextResponse.json({
      id,
      ...updates,
      wordCount: body.content !== undefined ? body.content.length : undefined,
      contentRev,
    });
  } catch (error) {
    console.error("Document update error:", error);
    return NextResponse.json(
      { error: "書類の更新中にエラーが発生しました" },
      { status: 500 }
    );
  }
}

/**
 * 書類を削除する。認証＋所有者チェック必須（admin SDK）。
 */
export async function DELETE(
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
    if (existing.data()?.userId !== auth.uid) {
      return NextResponse.json(
        { error: "この書類へのアクセス権がありません" },
        { status: 403 }
      );
    }

    await docRef.delete();
    return NextResponse.json({ success: true, id });
  } catch (error) {
    console.error("Document delete error:", error);
    return NextResponse.json(
      { error: "書類の削除中にエラーが発生しました" },
      { status: 500 }
    );
  }
}

/** 画面から来た生成条件を、決まった形だけ通す（それ以外の欄は捨てる） */
function parseDocumentGeneration(raw: unknown): DocumentGeneration | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as Record<string, unknown>;
  if (g.source !== "statement" && g.source !== "draft") return null;
  const target = Number(g.targetWordCount);
  if (!Number.isFinite(target) || target <= 0 || target > 10000) return null;
  const generation: DocumentGeneration = {
    source: g.source,
    targetWordCount: Math.round(target),
    createdAt: new Date().toISOString(),
  };
  if (typeof g.frameworkType === "string" && g.frameworkType)
    generation.frameworkType = g.frameworkType.slice(0, 64);
  if (Array.isArray(g.activityIds))
    generation.activityIds = g.activityIds
      .filter((x): x is string => typeof x === "string")
      .slice(0, 50);
  const emphasis = normalizeStudentEmphasis(
    typeof g.emphasis === "string" ? g.emphasis : ""
  );
  if (emphasis) generation.emphasis = emphasis;
  const research = normalizeStudentResearch(
    typeof g.universityResearch === "string" ? g.universityResearch : ""
  );
  if (research) generation.universityResearch = research;
  return generation;
}
