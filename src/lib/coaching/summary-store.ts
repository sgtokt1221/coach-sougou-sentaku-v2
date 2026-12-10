import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { staleVersion, versionMillis } from "@/lib/api/version-guard";
import {
  COACHING_PROPOSED_FIELDS,
  COACHING_TEXT_FIELDS,
  emptyCoachingSummary,
  type CoachingHistoryEntry,
  type CoachingProposal,
  type CoachingProposedField,
  type CoachingSummary,
  type CoachingTextField,
  type CoachingVersion,
  type CoachingVersionedField,
} from "@/lib/types/coaching-summary";

/**
 * 指導のまとめの読み書き（users/{uid}/coachingSummary/current）。
 * 画面・API はここだけを通す。日付は ISO 文字列。
 */

const MAX_FIELD = 3000;
const MAX_HISTORY = 60;

export const summaryRef = (db: Firestore, uid: string) =>
  db.doc(`users/${uid}/coachingSummary/current`);
const versionsCol = (db: Firestore, uid: string) =>
  summaryRef(db, uid).collection("versions");
export const proposalRef = (db: Firestore, uid: string, sessionId: string) =>
  summaryRef(db, uid).collection("proposals").doc(sessionId);

const str = (v: unknown, max = MAX_FIELD) =>
  typeof v === "string" ? v.slice(0, max) : "";

function readHistory(v: unknown): CoachingHistoryEntry[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .map((e) => ({
      sessionId: str(e.sessionId, 200),
      date: str(e.date, 40),
      text: str(e.text, 600),
    }))
    .filter((e) => e.text.trim().length > 0);
}

export function readCoachingSummary(data: DocumentData | undefined): CoachingSummary {
  if (!data) return emptyCoachingSummary();
  const fv = (data.fieldVersions ?? {}) as Record<string, unknown>;
  const fieldVersions: CoachingSummary["fieldVersions"] = {};
  for (const k of [...COACHING_TEXT_FIELDS, "lessonHistory"] as const) {
    if (typeof fv[k] === "string") fieldVersions[k] = fv[k] as string;
  }
  return {
    canDo: str(data.canDo),
    nextSteps: str(data.nextSteps),
    workedWell: str(data.workedWell),
    didNotWork: str(data.didNotWork),
    lessonHistory: readHistory(data.lessonHistory),
    fieldVersions,
    ...(typeof data.updatedAt === "string" ? { updatedAt: data.updatedAt } : {}),
    ...(typeof data.updatedBy === "string" ? { updatedBy: data.updatedBy } : {}),
  };
}

export async function loadCoachingSummary(
  db: Firestore,
  uid: string
): Promise<CoachingSummary> {
  const snap = await summaryRef(db, uid).get();
  return readCoachingSummary(snap.data());
}

function snapshotOf(s: CoachingSummary): CoachingVersion["snapshot"] {
  return {
    canDo: s.canDo,
    nextSteps: s.nextSteps,
    workedWell: s.workedWell,
    didNotWork: s.didNotWork,
    lessonHistory: s.lessonHistory,
  };
}

const isEmpty = (s: CoachingSummary) =>
  !s.canDo.trim() &&
  !s.nextSteps.trim() &&
  !s.workedWell.trim() &&
  !s.didNotWork.trim() &&
  s.lessonHistory.length === 0;

/**
 * 1つの欄を、欄の版を確かめてから書く（講師の自動保存）。
 * 版は body.baseUpdatedAt。保存先の方が新しければ conflict。
 */
export async function writeCoachingField(
  db: Firestore,
  uid: string,
  field: CoachingTextField,
  value: string,
  body: Record<string, unknown>,
  by: string
): Promise<{ conflict: string } | { version: string }> {
  const ref = summaryRef(db, uid);
  return db.runTransaction(async (tx) => {
    const cur = readCoachingSummary((await tx.get(ref)).data());
    const conflict = staleVersion(body, cur.fieldVersions[field]);
    if (conflict) return { conflict };
    const now = new Date().toISOString();
    tx.set(
      ref,
      {
        [field]: value.slice(0, MAX_FIELD),
        fieldVersions: { [field]: now },
        updatedAt: now,
        updatedBy: by,
      },
      { merge: true }
    );
    return { version: now };
  });
}

/** 1行を欄の末尾に足す（試した教え方を「うまくいった」等へ入れる） */
export async function appendCoachingLine(
  db: Firestore,
  uid: string,
  field: CoachingTextField,
  line: string,
  by: string
): Promise<{ version: string; value: string }> {
  const ref = summaryRef(db, uid);
  return db.runTransaction(async (tx) => {
    const cur = readCoachingSummary((await tx.get(ref)).data());
    const text = line.trim().slice(0, 300);
    const lines = cur[field].split("\n").map((l) => l.trim());
    const value = lines.includes(text)
      ? cur[field]
      : [cur[field].trimEnd(), text].filter(Boolean).join("\n");
    const now = new Date().toISOString();
    tx.set(
      ref,
      {
        [field]: value.slice(0, MAX_FIELD),
        fieldVersions: { [field]: now },
        updatedAt: now,
        updatedBy: by,
      },
      { merge: true }
    );
    return { version: now, value };
  });
}

export function readProposal(data: DocumentData | undefined): CoachingProposal | null {
  if (!data) return null;
  const pick = (o: unknown): Record<CoachingProposedField, string> => {
    const r = (o ?? {}) as Record<string, unknown>;
    return { canDo: str(r.canDo), nextSteps: str(r.nextSteps) };
  };
  const basedOnRaw = (data.basedOn ?? {}) as Record<string, unknown>;
  const basedOn: CoachingProposal["basedOn"] = {};
  for (const f of COACHING_PROPOSED_FIELDS) {
    basedOn[f] = typeof basedOnRaw[f] === "string" ? (basedOnRaw[f] as string) : null;
  }
  return {
    sessionId: str(data.sessionId, 200),
    createdAt: str(data.createdAt, 40),
    status:
      data.status === "applied" || data.status === "dismissed" ? data.status : "pending",
    basedOn,
    before: pick(data.before),
    proposed: pick(data.proposed),
    historyEntry: str(data.historyEntry, 600),
    triedMoves: Array.isArray(data.triedMoves)
      ? (data.triedMoves as Record<string, unknown>[]).map((m) => ({
          move: str(m?.move, 300),
          reaction: str(m?.reaction, 300),
        }))
      : [],
    changeReasons: Array.isArray(data.changeReasons)
      ? (data.changeReasons as unknown[]).map((r) => str(r, 300)).filter(Boolean)
      : [],
    truncated: data.truncated === true,
    ...(typeof data.appliedAt === "string" ? { appliedAt: data.appliedAt } : {}),
  };
}

export async function saveProposal(
  db: Firestore,
  uid: string,
  proposal: CoachingProposal
): Promise<void> {
  await proposalRef(db, uid, proposal.sessionId).set(proposal);
}

export interface ApplyChoice {
  /** 反映する欄と、その中身（講師が直した後の文） */
  fields: Partial<Record<CoachingProposedField, string>>;
  /** 今回の授業の1行（null なら足さない） */
  historyEntry: string | null;
  /** 授業の日（ISO） */
  sessionDate: string;
}

/**
 * 書き換え案を反映する。
 * - 案を作ったあとに欄が直されていたら（版が basedOn より新しい）断る（conflict）
 * - 直前のまとめを versions に残してから書く
 * - これまでの授業は同じ回の行を置き換える（二度押しで重ならない）
 */
export async function applyProposal(
  db: Firestore,
  uid: string,
  sessionId: string,
  choice: ApplyChoice,
  by: string
): Promise<
  | { ok: true; summary: CoachingSummary }
  | { ok: false; reason: "not_found" | "conflict" | "done" }
> {
  const ref = summaryRef(db, uid);
  const pRef = proposalRef(db, uid, sessionId);
  return db.runTransaction(async (tx) => {
    const [sSnap, pSnap] = await Promise.all([tx.get(ref), tx.get(pRef)]);
    const proposal = readProposal(pSnap.data());
    if (!proposal) return { ok: false as const, reason: "not_found" as const };
    if (proposal.status !== "pending") return { ok: false as const, reason: "done" as const };
    const cur = readCoachingSummary(sSnap.data());

    for (const f of Object.keys(choice.fields) as CoachingProposedField[]) {
      const now = versionMillis(cur.fieldVersions[f]);
      const base = versionMillis(proposal.basedOn[f] ?? undefined);
      if (now !== undefined && (base === undefined || now > base)) {
        return { ok: false as const, reason: "conflict" as const };
      }
    }

    const now = new Date().toISOString();
    if (!isEmpty(cur)) {
      tx.set(versionsCol(db, uid).doc(), {
        savedAt: now,
        savedBy: by,
        reason: "apply",
        snapshot: snapshotOf(cur),
      });
    }

    const next: CoachingSummary = { ...cur, fieldVersions: { ...cur.fieldVersions } };
    const touched: CoachingVersionedField[] = [];
    for (const [f, v] of Object.entries(choice.fields) as [CoachingProposedField, string][]) {
      next[f] = v.slice(0, MAX_FIELD);
      touched.push(f);
    }
    if (choice.historyEntry && choice.historyEntry.trim()) {
      const entry: CoachingHistoryEntry = {
        sessionId,
        date: choice.sessionDate,
        text: choice.historyEntry.trim().slice(0, 600),
      };
      next.lessonHistory = [entry, ...cur.lessonHistory.filter((e) => e.sessionId !== sessionId)]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, MAX_HISTORY);
      touched.push("lessonHistory");
    }
    for (const f of touched) next.fieldVersions[f] = now;
    next.updatedAt = now;
    next.updatedBy = by;

    tx.set(ref, next);
    tx.set(pRef, { status: "applied", appliedAt: now }, { merge: true });
    return { ok: true as const, summary: next };
  });
}

export async function dismissProposal(
  db: Firestore,
  uid: string,
  sessionId: string
): Promise<void> {
  await proposalRef(db, uid, sessionId).set({ status: "dismissed" }, { merge: true });
}

export async function listCoachingVersions(
  db: Firestore,
  uid: string,
  limit = 20
): Promise<CoachingVersion[]> {
  const snap = await versionsCol(db, uid).orderBy("savedAt", "desc").limit(limit).get();
  return snap.docs.map((d) => {
    const data = d.data();
    const s = readCoachingSummary(data.snapshot);
    return {
      id: d.id,
      savedAt: str(data.savedAt, 40),
      savedBy: str(data.savedBy, 200),
      reason: data.reason === "restore" ? "restore" : "apply",
      snapshot: snapshotOf(s),
    };
  });
}

/** 前の版に戻す。今の内容も versions に残すので、戻したことも取り消せる */
export async function restoreCoachingVersion(
  db: Firestore,
  uid: string,
  versionId: string,
  by: string
): Promise<CoachingSummary | null> {
  const ref = summaryRef(db, uid);
  const vRef = versionsCol(db, uid).doc(versionId);
  return db.runTransaction(async (tx) => {
    const [sSnap, vSnap] = await Promise.all([tx.get(ref), tx.get(vRef)]);
    if (!vSnap.exists) return null;
    const cur = readCoachingSummary(sSnap.data());
    const target = readCoachingSummary(vSnap.data()?.snapshot);
    const now = new Date().toISOString();
    if (!isEmpty(cur)) {
      tx.set(versionsCol(db, uid).doc(), {
        savedAt: now,
        savedBy: by,
        reason: "restore",
        snapshot: snapshotOf(cur),
      });
    }
    const fieldVersions = Object.fromEntries(
      [...COACHING_TEXT_FIELDS, "lessonHistory"].map((f) => [f, now])
    ) as CoachingSummary["fieldVersions"];
    const next: CoachingSummary = {
      ...snapshotOf(target),
      fieldVersions,
      updatedAt: now,
      updatedBy: by,
    };
    tx.set(ref, next);
    return next;
  });
}
