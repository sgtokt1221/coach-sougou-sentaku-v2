import type { Firestore } from "firebase-admin/firestore";
import type { Session } from "@/lib/types/session";
import { recordAiTrace } from "@/lib/ai/trace";
import { stripMarkdown } from "@/lib/ai/plain-text";
import { AI_MODEL_SONNET } from "@/lib/ai/prompt-versions";
import {
  buildBoardCoachSystemPrompt,
  buildBoardHintPrompt,
  type BoardCoachPromptInput,
} from "@/lib/ai/prompts/board-coach";
import {
  BOARD_COACH_QUESTION_MAX,
  BOARD_COACH_TURNS_MAX,
  boardCharLimit,
  boardDraftId,
  isCoachPaused,
  isWritableItem,
  readBoardCoach,
  readBoardState,
  type BoardCoachMessage,
  type BoardItem,
} from "@/lib/sessions/board";
import { BoardError, boardStateRef } from "@/lib/sessions/board-store";
import { loadBoardText } from "@/lib/sessions/board-text-store";

export const COACH_PAUSED_MESSAGE = "授業中は先生が AI コーチを止めています";

const MODEL = AI_MODEL_SONNET;
const HISTORY_MESSAGES = 20;

export const boardCoachRef = (
  db: Firestore,
  sessionId: string,
  itemId: string
) => db.doc(`sessions/${sessionId}/boardCoach/${itemId}`);
const teacherBoardRef = (db: Firestore, sessionId: string) =>
  db.doc(`sessions/${sessionId}/teacherOnly/board`);

async function loadContext(db: Firestore, sessionId: string, itemId: string) {
  const [sessionSnap, boardSnap] = await Promise.all([
    db.doc(`sessions/${sessionId}`).get(),
    boardStateRef(db, sessionId).get(),
  ]);
  if (!sessionSnap.exists)
    throw new BoardError("セッションが見つかりません", 404);
  const session = { id: sessionSnap.id, ...sessionSnap.data() } as Session;
  const board = readBoardState(boardSnap.data());
  const item = board?.items.find((i) => i.id === itemId);
  if (!item) throw new BoardError("問題が見つかりません", 404);
  if (!isWritableItem(item)) {
    throw new BoardError("この問題では AI コーチを使えません", 400);
  }
  return { session, board, item };
}

function promptInput(item: BoardItem, text: string): BoardCoachPromptInput {
  return {
    kind: item.kind === "document" ? "document" : "essay",
    prompt: item.prompt,
    charLimit: boardCharLimit(item) ?? undefined,
    text,
  };
}

async function callClaude(
  feature: string,
  uid: string,
  system: string,
  messages: { role: "user" | "assistant"; content: string }[],
  maxTokens: number
) {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic();
  const startedAt = Date.now();
  try {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      messages,
    });
    // 先頭が thinking のことがあるので本文の塊を探す（content[0] だと空になる）
    const block = res.content.find((b) => b.type === "text");
    const reply = stripMarkdown(
      block?.type === "text" ? block.text : ""
    ).trim();
    void recordAiTrace({
      feature,
      model: MODEL,
      startedAt,
      usage: res.usage,
      uid,
      ok: true,
    });
    if (!reply) throw new BoardError("AI が返事を作れませんでした", 502);
    return reply;
  } catch (e) {
    if (e instanceof BoardError) throw e;
    void recordAiTrace({
      feature,
      model: MODEL,
      startedAt,
      uid,
      ok: false,
      errorMessage: e instanceof Error ? e.message : String(e),
    });
    throw new BoardError("AI の返事に失敗しました", 502);
  }
}

export async function loadBoardCoach(
  db: Firestore,
  sessionId: string,
  itemId: string
): Promise<BoardCoachMessage[]> {
  return readBoardCoach(
    (await boardCoachRef(db, sessionId, itemId).get()).data()
  );
}

/**
 * 生徒が授業中の AI コーチに聞く。本文と問題はサーバーが正本から読む。
 * 正本は essayCoachThreads（sessionId・mode: lesson）、画面が読む写しは boardCoach。
 * 先生が止めていれば断る。返事を作っている間に止められたら、質問も返事も残さない。
 */
export async function askBoardCoach(
  db: Firestore,
  sessionId: string,
  uid: string,
  itemId: string,
  rawQuestion: string
): Promise<BoardCoachMessage[]> {
  const question = rawQuestion.trim();
  if (!question || question.length > BOARD_COACH_QUESTION_MAX) {
    throw new BoardError(
      `質問は${BOARD_COACH_QUESTION_MAX}字までで書いてください`,
      400
    );
  }
  const { session, board, item } = await loadContext(db, sessionId, itemId);
  if (session.studentId !== uid)
    throw new BoardError("セッションが見つかりません", 404);
  if (isCoachPaused(board)) throw new BoardError(COACH_PAUSED_MESSAGE, 403);

  const history = await loadBoardCoach(db, sessionId, itemId);
  if (
    history.filter((m) => m.role === "user").length >= BOARD_COACH_TURNS_MAX
  ) {
    throw new BoardError("この問題で AI コーチに聞ける回数を超えました", 429);
  }
  const { text } = await loadBoardText(
    db,
    sessionId,
    { role: "student", uid },
    itemId
  );
  const reply = await callClaude(
    "board-coach",
    uid,
    buildBoardCoachSystemPrompt(promptInput(item, text)),
    [
      ...history
        .slice(-HISTORY_MESSAGES)
        .map((m) => ({ role: m.role, content: m.content })),
      { role: "user" as const, content: question },
    ],
    600
  );

  const threadRef = db.doc(
    `users/${uid}/essayCoachThreads/${boardDraftId(sessionId, itemId)}`
  );
  const copyRef = boardCoachRef(db, sessionId, itemId);
  return db.runTransaction(async (tx) => {
    const [boardSnap, copySnap, threadSnap] = await Promise.all([
      tx.get(boardStateRef(db, sessionId)),
      tx.get(copyRef),
      tx.get(threadRef),
    ]);
    if (isCoachPaused(readBoardState(boardSnap.data()))) {
      throw new BoardError(COACH_PAUSED_MESSAGE, 403);
    }
    const at = new Date().toISOString();
    const messages: BoardCoachMessage[] = [
      ...readBoardCoach(copySnap.data()),
      { role: "user", content: question, at },
      { role: "assistant", content: reply, at: new Date().toISOString() },
    ];
    const snapshot =
      text.length <= 1100
        ? text
        : `${text.slice(0, 500)}\n\n……\n\n${text.slice(-500)}`;
    // ほかの経路（会話一覧・答案に紐づく会話）が読む形にそろえる。日付は ISO 文字列
    tx.set(threadRef, {
      id: threadRef.id,
      studentId: uid,
      topic: item.prompt,
      messages,
      draftLength: text.length,
      draftSnapshot: snapshot,
      sessionId,
      boardItemId: itemId,
      mode: "lesson",
      createdAt: (threadSnap.data()?.createdAt as string | undefined) ?? at,
      updatedAt: at,
    });
    tx.set(copyRef, { messages, updatedAt: at });
    return messages;
  });
}

export interface BoardTeacherHint {
  text: string;
  at: string;
  /** ヒントを作ったときの本文の字数（古くなったかの目安） */
  textLength: number;
}

export async function loadTeacherHint(
  db: Firestore,
  sessionId: string,
  itemId: string
): Promise<BoardTeacherHint | null> {
  const h = (await teacherBoardRef(db, sessionId).get()).data()?.hints?.[
    itemId
  ];
  return h && typeof h.text === "string"
    ? {
        text: h.text,
        at: String(h.at ?? ""),
        textLength: Number(h.textLength ?? 0),
      }
    : null;
}

/**
 * 先生へのヒント。先生が押したときだけ作る。teacherOnly/board に置く（生徒は読めない）。
 * 類題の解答例・弱点は先生だけの情報なので、ここでだけ使う。
 */
export async function makeTeacherHint(
  db: Firestore,
  sessionId: string,
  teacherUid: string,
  itemId: string
): Promise<BoardTeacherHint> {
  const { session, item } = await loadContext(db, sessionId, itemId);
  const [{ text }, coach] = await Promise.all([
    loadBoardText(db, sessionId, { role: "teacher" }, itemId),
    loadBoardCoach(db, sessionId, itemId),
  ]);
  const practice =
    item.source.type === "practice"
      ? (session.practiceQuestions ?? []).find(
          (q) => q.id === (item.source as { questionId: string }).questionId
        )
      : undefined;
  const system = buildBoardHintPrompt({
    ...promptInput(item, text),
    questions: coach
      .filter((m) => m.role === "user")
      .slice(-5)
      .map((m) => m.content.slice(0, 200)),
    modelAnswer: practice?.modelAnswer,
    relatedWeakness: practice?.relatedWeakness,
  });
  const reply = await callClaude(
    "board-teacher-hint",
    teacherUid,
    system,
    [{ role: "user", content: "先生へのヒントを出してください。" }],
    800
  );
  const hint: BoardTeacherHint = {
    text: reply,
    at: new Date().toISOString(),
    textLength: text.length,
  };
  await teacherBoardRef(db, sessionId).set(
    { hints: { [itemId]: hint } },
    { merge: true }
  );
  return hint;
}

/**
 * 進行中の授業で先生が AI コーチを止めているか（ふつうの小論文コーチ・書類コーチ用）。
 * 調べられなかったときは止めない（コーチがずっと使えなくなるより、授業中に使える方がまし）。
 */
export async function coachPausedForStudent(db: Firestore, uid: string) {
  try {
    const snap = await db
      .collection("sessions")
      .where("studentId", "==", uid)
      .where("status", "==", "in_progress")
      .limit(5)
      .get();
    const boards = await Promise.all(
      snap.docs.map((d) => boardStateRef(db, d.id).get())
    );
    return boards.some((b) => isCoachPaused(readBoardState(b.data())));
  } catch (e) {
    console.warn("[board-coach] 止めているか調べられませんでした:", e);
    return false;
  }
}
