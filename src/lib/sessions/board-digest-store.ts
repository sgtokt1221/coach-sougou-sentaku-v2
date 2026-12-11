import type { Firestore } from "firebase-admin/firestore";
import { readBoardCoach } from "@/lib/sessions/board";
import {
  readBoardComment,
  type BoardComment,
} from "@/lib/sessions/board-comment";
import { loadBoard } from "@/lib/sessions/board-store";
import { loadBoardTexts } from "@/lib/sessions/board-text-store";
import {
  buildBoardDigest,
  type BoardDigestItem,
} from "@/lib/sessions/board-digest";

/** 授業の板のまとめを読む。板を使っていなければ空。読めなくても空（材料が減るだけにする） */
export async function loadBoardDigest(
  db: Firestore,
  sessionId: string
): Promise<BoardDigestItem[]> {
  try {
    const board = await loadBoard(db, sessionId);
    if (!board?.items.length) return [];
    const [texts, commentSnap, coachSnap] = await Promise.all([
      loadBoardTexts(db, sessionId),
      db.collection(`sessions/${sessionId}/boardComments`).get(),
      db.collection(`sessions/${sessionId}/boardCoach`).get(),
    ]);
    const comments = commentSnap.docs
      .map((d) => readBoardComment(d.id, d.data()))
      .filter((c): c is BoardComment => c !== null)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const coach = Object.fromEntries(
      coachSnap.docs.map((d) => [d.id, readBoardCoach(d.data())])
    );
    return buildBoardDigest(board.items, texts, comments, coach);
  } catch (e) {
    console.warn("[board-digest] 板を読めませんでした:", e);
    return [];
  }
}
