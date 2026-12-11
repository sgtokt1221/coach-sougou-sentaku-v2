import { randomUUID } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import {
  BOARD_COMMENT_MAX,
  BOARD_COMMENTS_PER_ITEM_MAX,
  readAnchor,
  readBoardComment,
  type BoardComment,
} from "@/lib/sessions/board-comment";
import { isWritableItem, readBoardState } from "@/lib/sessions/board";
import { BoardError, boardStateRef } from "@/lib/sessions/board-store";

const commentsCol = (db: Firestore, sessionId: string) =>
  db.collection(`sessions/${sessionId}/boardComments`);

/** 問題ごとのコメント（古い順）。where 1つだけなので複合インデックスは要らない */
export async function listBoardComments(
  db: Firestore,
  sessionId: string,
  itemId: string
): Promise<BoardComment[]> {
  const snap = await commentsCol(db, sessionId)
    .where("itemId", "==", itemId)
    .get();
  return snap.docs
    .map((d) => readBoardComment(d.id, d.data()))
    .filter((c): c is BoardComment => c !== null)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 講師がコメントを付ける。生徒に見せる項目（本文・引用・時刻）だけを書く */
export async function addBoardComment(
  db: Firestore,
  sessionId: string,
  itemId: string,
  body: unknown,
  anchorRaw: unknown
): Promise<BoardComment> {
  const text = typeof body === "string" ? body.trim() : "";
  if (!text) throw new BoardError("コメントが空です", 400);
  if (text.length > BOARD_COMMENT_MAX) {
    throw new BoardError("コメントが長すぎます", 400);
  }
  const anchor = readAnchor(anchorRaw);
  if (!anchor) throw new BoardError("コメントを付ける文を選んでください", 400);

  const item = readBoardState(
    (await boardStateRef(db, sessionId).get()).data()
  )?.items.find((i) => i.id === itemId);
  if (!item || !isWritableItem(item)) {
    throw new BoardError("問題が見つかりません", 404);
  }
  const count = (
    await commentsCol(db, sessionId).where("itemId", "==", itemId).count().get()
  ).data().count;
  if (count >= BOARD_COMMENTS_PER_ITEM_MAX) {
    throw new BoardError("この問題に付けられるコメントの数を超えました", 400);
  }
  const comment: BoardComment = {
    id: randomUUID(),
    itemId,
    body: text,
    anchor,
    createdAt: new Date().toISOString(),
  };
  const { id, ...data } = comment;
  await commentsCol(db, sessionId).doc(id).set(data);
  return comment;
}

export async function deleteBoardComment(
  db: Firestore,
  sessionId: string,
  commentId: string
) {
  await commentsCol(db, sessionId).doc(commentId).delete();
}
