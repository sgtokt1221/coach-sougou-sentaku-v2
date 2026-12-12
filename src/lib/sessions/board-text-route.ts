import { NextRequest, NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { BoardError } from "@/lib/sessions/board-store";
import {
  loadBoardText,
  saveBoardCursor,
  saveBoardText,
  type BoardWriter,
} from "@/lib/sessions/board-text-store";

/** 板の答案の読み書きの応答（生徒・講師のルートで共通） */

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

export async function boardTextGet(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
) {
  try {
    return NextResponse.json(
      await loadBoardText(db, sessionId, writer, itemId)
    );
  } catch (err) {
    return fail(err);
  }
}

/**
 * body: { text, baseRev }。baseRev は最後に読んだ・保存した版。
 * 今の版と違えば 409 と今の答案を返す（画面が3方向マージして送り直す）。
 */
export async function boardTextPost(
  request: NextRequest,
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
) {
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
    const result = await saveBoardText(
      db,
      sessionId,
      writer,
      itemId,
      body.text,
      body.baseRev
    );
    if (!result.ok) {
      return NextResponse.json(
        { error: "より新しい答案が保存されています", ...result.current },
        { status: 409 }
      );
    }
    return NextResponse.json(result.text);
  } catch (err) {
    return fail(err);
  }
}

/** body: { pos, before }。答案の欄のカーソルの位置を相手に見せる（pos -1 で消す） */
export async function boardCursorPut(
  request: NextRequest,
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
) {
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (
    typeof body?.pos !== "number" ||
    !Number.isInteger(body.pos) ||
    body.pos < -1 ||
    typeof body.before !== "string"
  ) {
    return NextResponse.json({ error: "入力が不正です" }, { status: 400 });
  }
  try {
    await saveBoardCursor(db, sessionId, writer, itemId, {
      pos: body.pos,
      before: body.before.slice(-16),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fail(err);
  }
}
