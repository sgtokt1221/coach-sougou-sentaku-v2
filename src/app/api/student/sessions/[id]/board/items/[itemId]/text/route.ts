import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { BoardError } from "@/lib/sessions/board-store";
import {
  loadStudentBoardText,
  saveStudentBoardText,
} from "@/lib/sessions/board-text-store";

type Params = { params: Promise<{ id: string; itemId: string }> };

async function setup(request: NextRequest) {
  const auth = await requireRole(request, ["student"]);
  if (auth instanceof NextResponse) return { error: auth };
  const { adminDb } = await import("@/lib/firebase/admin");
  if (!adminDb) {
    return {
      error: NextResponse.json(
        { error: "サーバー設定エラー" },
        { status: 500 }
      ),
    };
  }
  return { db: adminDb, uid: auth.uid };
}

function fail(err: unknown) {
  if (err instanceof BoardError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[board text] failed:", err);
  return NextResponse.json(
    { error: "答案を保存できませんでした" },
    { status: 500 }
  );
}

/** GET — 授業で出された問題に書いている自分の答案 */
export async function GET(request: NextRequest, { params }: Params) {
  const s = await setup(request);
  if ("error" in s) return s.error;
  const { id, itemId } = await params;
  try {
    return NextResponse.json(
      await loadStudentBoardText(s.db, id, s.uid, itemId)
    );
  } catch (err) {
    return fail(err);
  }
}

/**
 * POST — 答案を保存する。body: { text, baseRev }。
 * baseRev は最後に読んだ・保存した版。今の版と違えば 409 と今の答案を返す。
 */
export async function POST(request: NextRequest, { params }: Params) {
  const s = await setup(request);
  if ("error" in s) return s.error;
  const { id, itemId } = await params;
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (
    typeof body?.text !== "string" ||
    typeof body.baseRev !== "number" ||
    !Number.isInteger(body.baseRev)
  ) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  try {
    const result = await saveStudentBoardText(
      s.db,
      id,
      s.uid,
      itemId,
      body.text,
      body.baseRev
    );
    if (!result.ok) {
      return NextResponse.json(
        {
          error: "別の画面でより新しい答案が保存されています",
          ...result.current,
        },
        { status: 409 }
      );
    }
    return NextResponse.json(result.text);
  } catch (err) {
    return fail(err);
  }
}
