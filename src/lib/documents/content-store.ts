import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { DocumentReview } from "@/lib/types/document";
import type { BoardTextEditor } from "@/lib/sessions/board";

/**
 * 授業の板に出ている書類の印（documents/{id}.boardLink）。
 * 講師が下げずに授業を終えても残らないよう、立ててから BOARD_LINK_TTL_MS で無いものとみなす
 * （残ると版を送らない保存＝作成ウィザードがその書類でずっと断られる）。
 */
export interface DocumentBoardLink {
  sessionId: string;
  itemId: string;
  /** 立てた時刻（ISO） */
  at: string;
}
export const BOARD_LINK_TTL_MS = 3 * 60 * 60 * 1000;

export function activeBoardLink(
  raw: unknown,
  now: string
): DocumentBoardLink | null {
  const r = raw as Partial<DocumentBoardLink> | undefined;
  if (
    typeof r?.sessionId !== "string" ||
    typeof r.itemId !== "string" ||
    typeof r.at !== "string"
  ) {
    return null;
  }
  const age = Date.parse(now) - Date.parse(r.at);
  return Number.isFinite(age) && age < BOARD_LINK_TTL_MS
    ? { sessionId: r.sessionId, itemId: r.itemId, at: r.at }
    : null;
}

/**
 * 書類の本文（documents/{id}.content）を書く唯一の経路。
 *
 * - 本文の版は整数の `contentRev`（無い書類は 0）。`baseRev` を受けたら、今の版と同じときだけ書く。
 *   授業で講師と生徒が同じ書類を直すと2人がほぼ同時に保存するので、時刻でなく整数で比べる。
 * - 授業の板に出ている書類（`boardLink` あり）は、版を送らない保存を断る。
 *   別タブで開いたままの古い画面が、一緒に直した文を黙って消すのを防ぐ。
 * - 本文が半分未満に減る保存では、減る前の本文を版に残す（2026-10-06 に全文が消えた事故の対策）。
 * - 本文を直したら、承認・差し戻し済みのレビュー状態は「再確認待ち」に戻す。
 * - `extra` は同じトランザクションで一緒に書く（題・状態など。呼び出し側が検査済みのもの）。
 * - 板に出ている間は、どの画面から保存しても板の写し（sessions/{id}/boardTexts/{itemId}）を
 *   同じトランザクションで書く（書類エディタで直した分も授業の画面に届く）。
 */
export type WriteContentResult =
  | { ok: true; rev: number; updates: Record<string, unknown> }
  | { ok: false; reason: "not_found" | "forbidden" }
  | { ok: false; reason: "conflict"; rev: number; content: string };

export async function writeDocumentContent(
  db: Firestore,
  docId: string,
  input: {
    content: string;
    /** 画面が読んだときの版。省くと版を見ない（板に出ている書類では断る） */
    baseRev?: number;
    /** 自動保存は版（versions）を積まない */
    autosave?: boolean;
    /** この uid の書類のときだけ書く */
    ownerUid?: string;
    /** 一緒に書くほかの項目 */
    extra?: Record<string, unknown>;
    /** 授業の板から書くとき。下げた直後でも写しを書く */
    board?: { sessionId: string; itemId: string; editor: BoardTextEditor };
    /** 今の本文を必ず版に残してから書く（授業で白紙から書き直した文を反映するとき） */
    keepBefore?: boolean;
  },
  now = new Date().toISOString()
): Promise<WriteContentResult> {
  const ref = db.doc(`documents/${docId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, reason: "not_found" } as const;
    const data = snap.data() ?? {};
    if (input.ownerUid && data.userId !== input.ownerUid) {
      return { ok: false, reason: "forbidden" } as const;
    }
    const currentRev =
      typeof data.contentRev === "number" ? data.contentRev : 0;
    const prev = typeof data.content === "string" ? data.content : "";
    const link = activeBoardLink(data.boardLink, now);
    const stale =
      input.baseRev === undefined ? !!link : input.baseRev !== currentRev;
    if (stale) {
      return {
        ok: false,
        reason: "conflict",
        rev: currentRev,
        content: prev,
      } as const;
    }

    const content = input.content;
    const updates: Record<string, unknown> = {
      ...(input.extra ?? {}),
      content,
      wordCount: content.length,
      contentRev: currentRev + 1,
      updatedAt: now,
    };

    const added: Record<string, unknown>[] = [];
    const prevVersions = (
      Array.isArray(data.versions) ? data.versions : []
    ) as {
      content?: string;
    }[];
    const lastVersion = prevVersions[prevVersions.length - 1]?.content;
    if (input.keepBefore && prev.trim() && lastVersion !== prev) {
      added.push({
        id: `v-${Date.now()}-session`,
        content: prev,
        wordCount: prev.length,
        createdAt: now,
        reason: "before-session",
      });
    } else if (
      prev.length >= 200 &&
      content.length < prev.length * 0.5 &&
      lastVersion !== prev
    ) {
      added.push({
        id: `v-${Date.now()}-before`,
        content: prev,
        wordCount: prev.length,
        createdAt: now,
        reason: "before-large-deletion",
      });
    }
    if (!input.autosave) {
      added.push({
        id: `v-${Date.now()}`,
        content,
        wordCount: content.length,
        createdAt: now,
      });
    }
    if (added.length > 0) updates.versions = FieldValue.arrayUnion(...added);

    const review = data.review as DocumentReview | undefined;
    if (review && review.state !== "resubmitted") {
      updates.review = { state: "resubmitted", at: now };
    }

    tx.update(ref, updates);

    const mirror = input.board ?? link;
    if (mirror) {
      tx.set(
        db.doc(`sessions/${mirror.sessionId}/boardTexts/${mirror.itemId}`),
        {
          text: content,
          rev: currentRev + 1,
          updatedAt: now,
          editor: input.board?.editor ?? "student",
        },
        // カーソルの位置（cursors）は残す
        { merge: true }
      );
    }
    return { ok: true, rev: currentRev + 1, updates } as const;
  });
}
