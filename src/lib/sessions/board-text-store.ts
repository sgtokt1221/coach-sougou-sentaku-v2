import { Timestamp, type Firestore } from "firebase-admin/firestore";
import type { Session } from "@/lib/types/session";
import {
  BOARD_TEXT_MAX,
  boardDraftId,
  readBoardState,
  readBoardText,
  type BoardItem,
  type BoardText,
} from "@/lib/sessions/board";
import { BoardError, boardStateRef } from "@/lib/sessions/board-store";

export const boardTextRef = (
  db: Firestore,
  sessionId: string,
  itemId: string
) => db.doc(`sessions/${sessionId}/boardTexts/${itemId}`);

/** 講師の画面に出す、この回の答案の写し全部（項目 id ごと） */
export async function loadBoardTexts(
  db: Firestore,
  sessionId: string
): Promise<Record<string, BoardText>> {
  const snap = await db.collection(`sessions/${sessionId}/boardTexts`).get();
  return Object.fromEntries(
    snap.docs.map((d) => [d.id, readBoardText(d.data())])
  );
}

/**
 * 書く人。講師はルートで担当の確認（assertSessionAccess）を済ませてから渡す。
 * 生徒は本人の回だけ。
 */
export type BoardWriter =
  | { role: "student"; uid: string }
  | { role: "teacher" };

/**
 * 書ける回で、板にある小論文の項目か確かめる。
 * いま出している項目かどうかは見ない（下げた・切り替えた直後に飛ぶ最後の保存を断ると、
 * その文が消える）。
 */
function assertWritable(
  session: Session | null,
  boardData: unknown,
  writer: BoardWriter,
  itemId: string
): { item: BoardItem; studentId: string } {
  if (
    !session?.studentId ||
    (writer.role === "student" && session.studentId !== writer.uid)
  ) {
    throw new BoardError("セッションが見つかりません", 404);
  }
  const item = readBoardState(boardData)?.items.find((i) => i.id === itemId);
  if (!item) throw new BoardError("問題が見つかりません", 404);
  if (item.kind !== "essay") {
    throw new BoardError("この問題には答案を書けません", 400);
  }
  return { item, studentId: session.studentId };
}

export async function loadBoardText(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
): Promise<BoardText> {
  const [sessionSnap, boardSnap, textSnap] = await Promise.all([
    db.doc(`sessions/${sessionId}`).get(),
    boardStateRef(db, sessionId).get(),
    boardTextRef(db, sessionId, itemId).get(),
  ]);
  const session = sessionSnap.exists
    ? ({ id: sessionSnap.id, ...sessionSnap.data() } as Session)
    : null;
  assertWritable(session, boardSnap.data(), writer, itemId);
  return readBoardText(textSnap.data());
}

export type SaveBoardTextResult =
  | { ok: true; text: BoardText }
  | { ok: false; current: BoardText };

/**
 * 答案を保存する（生徒・講師とも）。正本（essayDrafts）と写し（boardTexts）を同じトランザクションで書く。
 * baseRev が今の版と違えば書かずに今の写しを返す（古い画面が新しい本文を消さないように）。
 */
export function saveBoardText(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string,
  text: string,
  baseRev: number
): Promise<SaveBoardTextResult> {
  const sessionRef = db.doc(`sessions/${sessionId}`);
  const textRef = boardTextRef(db, sessionId, itemId);
  return db.runTransaction(async (tx) => {
    const [sessionSnap, boardSnap, textSnap] = await Promise.all([
      tx.get(sessionRef),
      tx.get(boardStateRef(db, sessionId)),
      tx.get(textRef),
    ]);
    const session = sessionSnap.exists
      ? ({ id: sessionSnap.id, ...sessionSnap.data() } as Session)
      : null;
    const { item, studentId } = assertWritable(
      session,
      boardSnap.data(),
      writer,
      itemId
    );
    // 講師が直しても、正本は生徒の下書き
    const draftRef = db.doc(
      `users/${studentId}/essayDrafts/${boardDraftId(sessionId, itemId)}`
    );
    const current = readBoardText(textSnap.data());
    if (current.rev !== baseRev) return { ok: false, current };

    const now = Timestamp.now();
    const next: BoardText = {
      text: text.slice(0, BOARD_TEXT_MAX),
      rev: current.rev + 1,
      updatedAt: now.toDate().toISOString(),
      editor: writer.role,
    };
    // 正本は普通の下書きと同じ形にそろえる（updatedAt は Timestamp。CLAUDE.md §6.5）。
    // topic に問題文を入れておくと、下書きを読む他の経路でも題が無くならない
    tx.set(
      draftRef,
      {
        directText: next.text,
        topic: item.prompt,
        universityId: "",
        facultyId: "",
        selectedCompoundId: "",
        inputMode: "text",
        sessionId,
        boardItemId: itemId,
        rev: next.rev,
        updatedAt: now,
        ...(current.rev === 0 ? { createdAt: now } : {}),
      },
      { merge: true }
    );
    tx.set(textRef, next);
    return { ok: true, text: next };
  });
}
