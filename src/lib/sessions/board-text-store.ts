import { Timestamp, type Firestore } from "firebase-admin/firestore";
import type { Session } from "@/lib/types/session";
import {
  BOARD_TEXT_MAX,
  boardDraftId,
  readBoardState,
  isWritableItem,
  readBoardText,
  type BoardItem,
  type BoardText,
} from "@/lib/sessions/board";
import { BoardError, boardStateRef } from "@/lib/sessions/board-store";
import { writeDocumentContent } from "@/lib/documents/content-store";
import { newDocumentData } from "@/lib/documents/create";
import { ensureFacultyInfo } from "@/lib/universities/faculty-info-request";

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
  if (!isWritableItem(item)) {
    throw new BoardError("この問題には答案を書けません", 400);
  }
  return { item, studentId: session.studentId };
}

/** 「一緒に直す」書類なら書類の id。正本は documents/{id}.content */
const editDocumentId = (item: BoardItem) =>
  item.source.type === "document" && item.source.mode === "edit"
    ? item.source.documentId
    : null;

async function resolveItem(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
) {
  const [sessionSnap, boardSnap] = await Promise.all([
    db.doc(`sessions/${sessionId}`).get(),
    boardStateRef(db, sessionId).get(),
  ]);
  const session = sessionSnap.exists
    ? ({ id: sessionSnap.id, ...sessionSnap.data() } as Session)
    : null;
  return assertWritable(session, boardSnap.data(), writer, itemId);
}

/** 答案の欄のカーソルの位置。before は位置の直前の数文字（相手の画面で位置を合わせ直す目印） */
export interface BoardCursor {
  pos: number;
  before: string;
}

/**
 * 書いている人のカーソルの位置を、答案の写しの文書に置く（相手の画面が購読して描く）。
 * pos が -1 なら欄から離れた。版（rev）は変えないので、答案の同期には効かない。
 */
export async function saveBoardCursor(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string,
  cursor: BoardCursor
): Promise<void> {
  await resolveItem(db, sessionId, writer, itemId);
  await boardTextRef(db, sessionId, itemId).set(
    { cursors: { [writer.role]: { ...cursor, at: new Date().toISOString() } } },
    { merge: true }
  );
}

/**
 * 答案と、書いている人たちのカーソルの位置（cursors）。購読できない画面（担当でない管理者など）は
 * これを読み直して追うので、カーソルもここで返す。
 */
export async function loadBoardText(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string
): Promise<BoardText & { cursors?: unknown }> {
  const { item, studentId } = await resolveItem(db, sessionId, writer, itemId);
  const docId = editDocumentId(item);
  const [mirror, d] = await Promise.all([
    boardTextRef(db, sessionId, itemId).get(),
    docId ? db.doc(`documents/${docId}`).get() : Promise.resolve(null),
  ]);
  const cursors = mirror.data()?.cursors;
  const withCursors = <T extends BoardText>(t: T) =>
    cursors ? { ...t, cursors } : t;
  if (docId) {
    const data = d?.data();
    if (!data || data.userId !== studentId) {
      throw new BoardError("書類が見つかりません", 404);
    }
    return withCursors({
      text: typeof data.content === "string" ? data.content : "",
      rev: typeof data.contentRev === "number" ? data.contentRev : 0,
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    });
  }
  return withCursors(readBoardText(mirror.data()));
}

export type SaveBoardTextResult =
  | { ok: true; text: BoardText }
  | { ok: false; current: BoardText };

/**
 * 答案を保存する（生徒・講師とも）。baseRev が今の版と違えば書かずに今の文を返す
 * （古い画面が新しい本文を消さないように）。
 * - 「一緒に直す」書類: 正本は書類の本文。writeDocumentContent が写しも一緒に書く
 * - それ以外: 正本は essayDrafts。写し（boardTexts）と同じトランザクションで書く
 */
export async function saveBoardText(
  db: Firestore,
  sessionId: string,
  writer: BoardWriter,
  itemId: string,
  text: string,
  baseRev: number
): Promise<SaveBoardTextResult> {
  const { item, studentId } = await resolveItem(db, sessionId, writer, itemId);
  const docId = editDocumentId(item);
  if (!docId) {
    return saveDraftText(db, sessionId, writer, itemId, text, baseRev);
  }
  const r = await writeDocumentContent(db, docId, {
    content: text.slice(0, BOARD_TEXT_MAX),
    baseRev,
    autosave: true,
    ownerUid: studentId,
    board: { sessionId, itemId, editor: writer.role },
  });
  if (!r.ok) {
    if (r.reason === "conflict") {
      return {
        ok: false,
        current: { text: r.content, rev: r.rev, updatedAt: "" },
      };
    }
    throw new BoardError("書類が見つかりません", 404);
  }
  return {
    ok: true,
    text: {
      text: r.updates.content as string,
      rev: r.rev,
      updatedAt: r.updates.updatedAt as string,
      editor: writer.role,
    },
  };
}

function saveDraftText(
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
        // 白紙から書き直す書類。本物の書類は変えず、保存するときに新しい書類を作る
        ...(item.source.type === "document"
          ? { kind: "documentRewrite", documentId: item.source.documentId }
          : {}),
        rev: next.rev,
        updatedAt: now,
        ...(current.rev === 0 ? { createdAt: now } : {}),
      },
      { merge: true }
    );
    // カーソルの位置（cursors）は残す
    tx.set(textRef, next, { merge: true });
    return { ok: true, text: next };
  });
}

/**
 * 白紙から書き直した文から、新しい書類を作る（講師だけ）。元の書類は変えない。
 * 種類・大学・学部・独自書類の名前と設問・目標字数・締切は元の書類からそろえ、
 * 生徒が作るときと同じ newDocumentData を通す。
 * 文はクライアントから受け取らず、正本の下書きから読む。空なら断る。
 * もう一度押したときは、前に作った新しい書類の本文を直す（書類を増やさない。前の本文は版に残す）。
 */
export async function createDocumentFromRewrite(
  db: Firestore,
  sessionId: string,
  itemId: string
): Promise<{ documentId: string; created: boolean }> {
  const { item, studentId } = await resolveItem(
    db,
    sessionId,
    { role: "teacher" },
    itemId
  );
  if (item.source.type !== "document" || item.source.mode !== "rewrite") {
    throw new BoardError("書き直しの項目ではありません", 400);
  }
  const draftRef = db.doc(
    `users/${studentId}/essayDrafts/${boardDraftId(sessionId, itemId)}`
  );
  const draft = (await draftRef.get()).data();
  const text = typeof draft?.directText === "string" ? draft.directText : "";
  if (!text.trim()) throw new BoardError("書き直した文が空です", 400);

  const madeId =
    typeof draft?.createdDocumentId === "string"
      ? draft.createdDocumentId
      : null;
  if (madeId) {
    const made = await db.doc(`documents/${madeId}`).get();
    if (made.exists && made.data()?.userId === studentId) {
      const baseRev = made.data()?.contentRev ?? 0;
      const r = await writeDocumentContent(db, madeId, {
        content: text,
        baseRev: typeof baseRev === "number" ? baseRev : 0,
        ownerUid: studentId,
        keepBefore: true,
      });
      if (!r.ok) {
        throw new BoardError(
          r.reason === "conflict"
            ? "書類がちょうど直されました。もう一度押してください"
            : "書類が見つかりません",
          r.reason === "conflict" ? 409 : 404
        );
      }
      return { documentId: madeId, created: false };
    }
  }

  const orig = (
    await db.doc(`documents/${item.source.documentId}`).get()
  ).data();
  if (!orig || orig.userId !== studentId) {
    throw new BoardError("元の書類が見つかりません", 404);
  }
  const data = newDocumentData(
    studentId,
    {
      type: orig.type,
      universityId: orig.universityId,
      facultyId: orig.facultyId,
      universityName: orig.universityName,
      facultyName: orig.facultyName,
      targetWordCount: orig.targetWordCount,
      deadline: orig.deadline,
      customName: orig.customName,
      question: orig.question,
      initialContent: text,
    },
    new Date().toISOString()
  );
  const ref = await db.collection("documents").add(data);
  await draftRef.set({ createdDocumentId: ref.id }, { merge: true });
  await ensureFacultyInfo(orig.universityId, orig.facultyId);
  return { documentId: ref.id, created: true };
}
