import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { staleVersion } from "@/lib/api/version-guard";
import {
  JUDGMENT_VERDICTS,
  type JudgmentEdit,
  type JudgmentVerdict,
  type SessionJudgment,
  type SessionJudgmentAi,
} from "@/lib/types/session-judgment";

/** 授業の判定の読み書き（sessions/{id}/teacherOnly/judgment）。日付は ISO 文字列 */

export const judgmentRef = (db: Firestore, sessionId: string) =>
  db.doc(`sessions/${sessionId}/teacherOnly/judgment`);

const isVerdict = (v: unknown): v is JudgmentVerdict =>
  JUDGMENT_VERDICTS.includes(v as JudgmentVerdict);

export function readJudgment(data: DocumentData | undefined): SessionJudgment {
  if (!data) return { ai: null, edits: {} };
  const edits: Record<string, JudgmentEdit> = {};
  for (const [k, v] of Object.entries((data.edits ?? {}) as Record<string, Record<string, unknown>>)) {
    if (!v || typeof v !== "object" || typeof v.editedAt !== "string") continue;
    edits[k] = {
      ...(isVerdict(v.verdict) ? { verdict: v.verdict } : {}),
      ...(typeof v.advice === "string" ? { advice: v.advice } : {}),
      ...(typeof v.questionText === "string" ? { questionText: v.questionText } : {}),
      editedAt: v.editedAt,
      editedBy: typeof v.editedBy === "string" ? v.editedBy : "",
    };
  }
  return {
    ai: (data.ai as SessionJudgmentAi | undefined) ?? null,
    edits,
    ...(typeof data.updatedAt === "string" ? { updatedAt: data.updatedAt } : {}),
  };
}

export async function loadJudgment(db: Firestore, sessionId: string) {
  return readJudgment((await judgmentRef(db, sessionId).get()).data());
}

/** AI の判定だけを置き換える（講師の直しは残す） */
export async function saveJudgmentAi(db: Firestore, sessionId: string, ai: SessionJudgmentAi) {
  const now = new Date().toISOString();
  await judgmentRef(db, sessionId).set({ ai, updatedAt: now }, { merge: true });
  return now;
}

export interface JudgmentEditPatch {
  verdict?: JudgmentVerdict | null;
  advice?: string | null;
  questionText?: string;
}

/**
 * 1項目の講師の直しを書く。版は edits[key].editedAt（body.baseUpdatedAt と比べる）。
 * verdict / advice に null を送ると AI の値に戻す。
 */
export async function writeJudgmentEdit(
  db: Firestore,
  sessionId: string,
  key: string,
  patch: JudgmentEditPatch,
  body: Record<string, unknown>,
  by: string
): Promise<{ conflict: string } | { version: string }> {
  const ref = judgmentRef(db, sessionId);
  return db.runTransaction(async (tx) => {
    const cur = readJudgment((await tx.get(ref)).data());
    const prev = cur.edits[key];
    const conflict = staleVersion(body, prev?.editedAt);
    if (conflict) return { conflict };
    const now = new Date().toISOString();
    const next: JudgmentEdit = { ...(prev ?? {}), editedAt: now, editedBy: by };
    if (patch.verdict === null) delete next.verdict;
    else if (patch.verdict) next.verdict = patch.verdict;
    if (patch.advice === null) delete next.advice;
    else if (typeof patch.advice === "string") next.advice = patch.advice.slice(0, 600);
    if (patch.questionText) next.questionText = patch.questionText;
    tx.set(ref, { edits: { ...cur.edits, [key]: next }, updatedAt: now }, { merge: true });
    return { version: now };
  });
}
