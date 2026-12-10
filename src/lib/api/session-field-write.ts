import type { Firestore } from "firebase-admin/firestore";
import { staleVersion } from "@/lib/api/version-guard";
import type { Session, SessionVersionedField } from "@/lib/types/session";

/**
 * セッションの欄を、欄ごとの版（fieldVersions）を確かめてから書く。
 *
 * 読んで比べて書くまでを1つのトランザクションで行う（別々にすると、比べたあとに
 * 別の画面が書いた内容を黙って上書きする）。build には今の文書が渡るので、
 * 今の値を土台にして書く値を作る。
 *
 * @returns conflict: 保存先の方が新しい（409 にする） / version: 書いた版
 */
export async function writeSessionField(
  db: Firestore,
  sessionId: string,
  field: SessionVersionedField,
  body: Record<string, unknown>,
  build: (session: Session) => Record<string, unknown>
): Promise<
  | { conflict: string }
  | { version: string; written: Record<string, unknown> }
> {
  const ref = db.doc(`sessions/${sessionId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const session = { id: snap.id, ...snap.data() } as Session;
    const conflict = staleVersion(body, session.fieldVersions?.[field]);
    if (conflict) return { conflict };
    const now = new Date().toISOString();
    const written = build(session);
    tx.set(
      ref,
      { ...written, fieldVersions: { [field]: now }, updatedAt: now },
      { merge: true }
    );
    return { version: now, written };
  });
}

/**
 * 欄を書く経路（AI の下書きなど、版を確かめずに書くもの）が一緒に書く版。
 * set(..., { merge: true }) にそのまま混ぜる。
 */
export function bumpFieldVersions(
  fields: SessionVersionedField[],
  now = new Date().toISOString()
): { fieldVersions: Partial<Record<SessionVersionedField, string>> } {
  return {
    fieldVersions: Object.fromEntries(fields.map((f) => [f, now])),
  };
}

export const SESSION_CONFLICT_MESSAGE =
  "別の画面でより新しい内容が保存されています。読み込み直してください";
