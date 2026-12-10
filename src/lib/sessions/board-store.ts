import { randomUUID } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import type { Session } from "@/lib/types/session";
import {
  BOARD_ITEMS_MAX,
  BOARD_STATE_DOC,
  readBoardState,
  toBoardItem,
  type SessionBoardState,
} from "@/lib/sessions/board";

export const boardStateRef = (db: Firestore, sessionId: string) =>
  db.doc(`sessions/${sessionId}/board/${BOARD_STATE_DOC}`);

export async function loadBoard(db: Firestore, sessionId: string) {
  return readBoardState((await boardStateRef(db, sessionId).get()).data());
}

export class BoardError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/**
 * 写しを丸ごと置き換えて書く。merge すると、配列や下げた項目の古い値が残る。
 * 生徒・講師の id は親のセッションから毎回入れ直す。
 */
async function updateBoard(
  db: Firestore,
  sessionId: string,
  change: (
    state: SessionBoardState,
    session: Session,
    now: string
  ) => SessionBoardState
): Promise<SessionBoardState> {
  const sessionRef = db.doc(`sessions/${sessionId}`);
  const ref = boardStateRef(db, sessionId);
  return db.runTransaction(async (tx) => {
    const [sessionSnap, boardSnap] = await Promise.all([
      tx.get(sessionRef),
      tx.get(ref),
    ]);
    if (!sessionSnap.exists)
      throw new BoardError("セッションが見つかりません", 404);
    const session = { id: sessionSnap.id, ...sessionSnap.data() } as Session;
    const now = new Date().toISOString();
    const current: SessionBoardState = readBoardState(boardSnap.data()) ?? {
      studentId: "",
      teacherId: "",
      activeItemId: null,
      items: [],
      updatedAt: now,
    };
    const next = change(current, session, now);
    const written: SessionBoardState = {
      ...next,
      studentId: session.studentId ?? "",
      teacherId: session.teacherId ?? "",
      updatedAt: now,
    };
    tx.set(ref, written);
    return written;
  });
}

/**
 * 類題を生徒の画面に出す。問題文はクライアントから受け取らず、セッションの類題から写す。
 * 同じ類題を同じ文のまま出し直したときは、前の項目をもう一度出す（増やさない）。
 */
export function showPracticeQuestion(
  db: Firestore,
  sessionId: string,
  questionId: string
) {
  return updateBoard(db, sessionId, (state, session, now) => {
    const q = (session.practiceQuestions ?? []).find(
      (x) => x.id === questionId
    );
    if (!q || !q.title?.trim()) {
      throw new BoardError(
        "その類題は見つかりません。画面を読み込み直してください",
        404
      );
    }
    const prompt = q.title.trim();
    const existing = state.items.find(
      (i) => i.source.questionId === questionId && i.prompt === prompt
    );
    if (existing) return { ...state, activeItemId: existing.id };
    if (state.items.length >= BOARD_ITEMS_MAX) {
      throw new BoardError("この授業で出せる問題の数を超えました", 400);
    }
    const item = toBoardItem(q, randomUUID(), now);
    return { ...state, items: [...state.items, item], activeItemId: item.id };
  });
}

/** 前に出した問題をもう一度出す。null なら生徒の画面から下げる */
export function setActiveBoardItem(
  db: Firestore,
  sessionId: string,
  itemId: string | null
) {
  return updateBoard(db, sessionId, (state) => {
    if (itemId !== null && !state.items.some((i) => i.id === itemId)) {
      throw new BoardError(
        "その問題は見つかりません。画面を読み込み直してください",
        404
      );
    }
    return { ...state, activeItemId: itemId };
  });
}
