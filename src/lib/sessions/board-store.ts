import { randomUUID } from "crypto";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { Session } from "@/lib/types/session";
import type { PracticeQuestion } from "@/lib/types/growth-report";
import { documentTypeLabel } from "@/lib/documents/kind";
import { interviewModeLabel, type InterviewMode } from "@/lib/types/interview";
import {
  activeBoardItem,
  BOARD_ITEMS_MAX,
  BOARD_STATE_DOC,
  readBoardState,
  toBoardItem,
  toDocumentBoardItem,
  toResultBoardItem,
  isWritableItem,
  type BoardItem,
  type DocumentBoardMode,
  type SessionBoardState,
} from "@/lib/sessions/board";

/** 「一緒に直す」書類の項目なら書類の id */
const editDocumentId = (item: BoardItem) =>
  item.source.type === "document" && item.source.mode === "edit"
    ? item.source.documentId
    : null;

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

    // 「一緒に直す」書類の印の付け外し（読み込みは書き込みより前に済ませる）
    const before = activeBoardItem(current);
    const after = activeBoardItem(written);
    const leaving =
      before && before.id !== after?.id ? editDocumentId(before) : null;
    const entering = after ? editDocumentId(after) : null;
    const [leaveSnap, enterSnap] = await Promise.all([
      leaving ? tx.get(db.doc(`documents/${leaving}`)) : null,
      entering ? tx.get(db.doc(`documents/${entering}`)) : null,
    ]);

    tx.set(ref, written);
    if (leaving && leaveSnap?.exists && leaving !== entering) {
      const link = leaveSnap.data()?.boardLink as
        | { itemId?: string }
        | undefined;
      if (link?.itemId === before!.id) {
        tx.update(leaveSnap.ref, { boardLink: FieldValue.delete() });
      }
    }
    if (entering && after) {
      if (
        !enterSnap?.exists ||
        enterSnap.data()?.userId !== session.studentId
      ) {
        throw new BoardError("その書類は見つかりません", 404);
      }
      const doc = enterSnap.data() ?? {};
      const content = typeof doc.content === "string" ? doc.content : "";
      const rev = typeof doc.contentRev === "number" ? doc.contentRev : 0;
      const versions = Array.isArray(doc.versions) ? doc.versions : [];
      const updates: Record<string, unknown> = {
        boardLink: { sessionId, itemId: after.id, at: now },
      };
      // 授業で直す前の本文を版に残す（同じ本文が最後の版なら積まない）
      if (
        content.trim() &&
        versions[versions.length - 1]?.content !== content
      ) {
        updates.versions = FieldValue.arrayUnion({
          id: `v-${Date.now()}-session`,
          content,
          wordCount: content.length,
          createdAt: now,
          reason: "before-session",
        });
      }
      tx.update(enterSnap.ref, updates);
      // 写しを今の本文と版にそろえる（前の回の古い写しと版が食い違わないように）
      tx.set(db.doc(`sessions/${sessionId}/boardTexts/${after.id}`), {
        text: content,
        rev,
        updatedAt: now,
      });
    }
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
      (i) =>
        i.source.type === "practice" &&
        i.source.questionId === questionId &&
        i.prompt === prompt
    );
    if (existing) return { ...state, activeItemId: existing.id };
    if (state.items.length >= BOARD_ITEMS_MAX) {
      throw new BoardError("この授業で出せる問題の数を超えました", 400);
    }
    const item = toBoardItem(q, randomUUID(), now);
    return { ...state, items: [...state.items, item], activeItemId: item.id };
  });
}

/**
 * 今日使う類題を直したら、生徒の画面にいま出している類題の問題文もそろえる
 * （先生が出題中の問題を書き換えると、生徒の画面でもその場で変わる）。
 * 出していない類題・前に出した問題の写しは変えない。
 */
export async function syncShownPracticePrompt(
  db: Firestore,
  sessionId: string,
  questions: Pick<PracticeQuestion, "id" | "type" | "title">[]
) {
  const board = await loadBoard(db, sessionId);
  const active = board ? activeBoardItem(board) : null;
  if (!active || active.source.type !== "practice") return;
  const questionId = active.source.questionId;
  const q = questions.find((x) => x.id === questionId);
  const prompt = q?.title.trim();
  if (!q || !prompt) return;
  const kind = q.type === "interview" ? "interview" : "essay";
  if (active.prompt === prompt && active.kind === kind) return;
  await updateBoard(db, sessionId, (state) => {
    if (state.activeItemId !== active.id) return state;
    return {
      ...state,
      items: state.items.map((i) =>
        i.id === active.id ? { ...i, prompt, kind } : i
      ),
    };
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

/**
 * 生徒の書類を生徒の画面に出す。書類の id はここでだけ受け取り、生徒本人の書類か確かめる。
 * 同じ書類を同じ出し方で出し直したときは、前の項目をもう一度出す。
 */
export async function showDocument(
  db: Firestore,
  sessionId: string,
  documentId: string,
  mode: DocumentBoardMode
) {
  const snap = await db.doc(`documents/${documentId}`).get();
  const doc = snap.data();
  return updateBoard(db, sessionId, (state, session, now) => {
    if (!snap.exists || !doc || doc.userId !== session.studentId) {
      throw new BoardError("その書類は見つかりません", 404);
    }
    const existing = state.items.find(
      (i) =>
        i.source.type === "document" &&
        i.source.documentId === documentId &&
        i.source.mode === mode
    );
    if (existing) return { ...state, activeItemId: existing.id };
    if (state.items.length >= BOARD_ITEMS_MAX) {
      throw new BoardError("この授業で出せる問題の数を超えました", 400);
    }
    const item = toDocumentBoardItem(
      {
        id: documentId,
        label: documentTypeLabel(doc),
        universityName: doc.universityName,
        facultyName: doc.facultyName,
        question: doc.question,
        targetWordCount: doc.targetWordCount,
      },
      mode,
      randomUUID(),
      now
    );
    return { ...state, items: [...state.items, item], activeItemId: item.id };
  });
}

/**
 * 添削・面接の結果を生徒の画面に出す。生徒本人の結果か確かめ、題名と id だけを置く。
 * 同じ結果をもう一度出したときは、前の項目を出し直す。
 */
export async function showResult(
  db: Firestore,
  sessionId: string,
  kind: "essay" | "interview",
  resultId: string
) {
  const snap = await db
    .doc(`${kind === "essay" ? "essays" : "interviews"}/${resultId}`)
    .get();
  const data = snap.data();
  const day = (v: unknown) => {
    const d =
      (v as { toDate?: () => Date })?.toDate?.() ??
      (typeof v === "string" ? new Date(v) : null);
    return d && !Number.isNaN(d.getTime())
      ? d.toLocaleDateString("ja-JP", {
          month: "numeric",
          day: "numeric",
          timeZone: "Asia/Tokyo",
        })
      : "";
  };
  return updateBoard(db, sessionId, (state, session, now) => {
    if (!snap.exists || !data || data.userId !== session.studentId) {
      throw new BoardError(
        kind === "essay"
          ? "その添削は見つかりません"
          : "その面接は見つかりません",
        404
      );
    }
    const source =
      kind === "essay"
        ? { type: "essayResult" as const, essayId: resultId }
        : { type: "interviewResult" as const, interviewId: resultId };
    const existing = state.items.find(
      (i) =>
        (i.source.type === "essayResult" &&
          source.type === "essayResult" &&
          i.source.essayId === resultId) ||
        (i.source.type === "interviewResult" &&
          source.type === "interviewResult" &&
          i.source.interviewId === resultId)
    );
    if (existing) return { ...state, activeItemId: existing.id };
    if (state.items.length >= BOARD_ITEMS_MAX) {
      throw new BoardError("この授業で出せる問題の数を超えました", 400);
    }
    const title =
      kind === "essay"
        ? [
            (typeof data.topic === "string" && data.topic.trim()
              ? data.topic.trim()
              : "小論文"
            ).slice(0, 120),
            day(data.submittedAt),
          ]
        : [
            [
              data.universityContext?.universityName,
              data.universityContext?.facultyName,
            ]
              .filter(Boolean)
              .join(" "),
            interviewModeLabel(
              (data.mode ?? "individual") as InterviewMode,
              data.documentGrill === true
            ),
            day(data.practicedAt ?? data.createdAt),
          ];
    const item = toResultBoardItem(
      source,
      title.filter(Boolean).join("・"),
      randomUUID(),
      now
    );
    return { ...state, items: [...state.items, item], activeItemId: item.id };
  });
}

/** 問題に制限時間を付ける（測り直す）。null なら外す */
export function setBoardTimer(
  db: Firestore,
  sessionId: string,
  itemId: string,
  minutes: number | null
) {
  return updateBoard(db, sessionId, (state, _session, now) => {
    const target = state.items.find((i) => i.id === itemId);
    if (!target) {
      throw new BoardError(
        "その問題は見つかりません。画面を読み込み直してください",
        404
      );
    }
    if (!isWritableItem(target)) {
      throw new BoardError("この問題には制限時間を付けられません", 400);
    }
    return {
      ...state,
      items: state.items.map((i) => {
        if (i.id !== itemId) return i;
        const { timer: _drop, ...rest } = i;
        void _drop;
        return minutes === null
          ? rest
          : { ...rest, timer: { minutes, startedAt: now } };
      }),
    };
  });
}

/** 授業中の AI コーチを止める・動かす。止めている間は、ふつうの小論文コーチ・書類コーチも止まる */
export function setCoachPaused(
  db: Firestore,
  sessionId: string,
  paused: boolean
) {
  return updateBoard(db, sessionId, (state, _session, now) => {
    const { coachPausedAt: _drop, ...rest } = state;
    void _drop;
    return paused ? { ...rest, coachPausedAt: now } : rest;
  });
}
