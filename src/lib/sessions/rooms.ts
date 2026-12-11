import type { Firestore } from "firebase-admin/firestore";

/** 呼んだ人の塾（未所属なら null） */
export async function callerOrgId(db: Firestore, uid: string): Promise<string | null> {
  const d = (await db.doc(`users/${uid}`).get()).data();
  return typeof d?.organizationId === "string" ? d.organizationId : null;
}

/** 部屋が呼んだ人の塾のもの（塾に入っていなければ自分が作ったもの）か */
export function ownsRoom(
  data: FirebaseFirestore.DocumentData,
  uid: string,
  orgId: string | null,
): boolean {
  if (orgId) return data.organizationId === orgId;
  return data.createdByAdminId === uid;
}

/**
 * 授業・毎週の授業に付ける部屋を決める。
 * 空はnull。オンラインは部屋を持たないので null。呼んだ人の塾の部屋でなければ 403。
 */
export async function resolveLessonRoom(
  db: Firestore,
  requester: { uid: string },
  roomId: unknown,
  format: "online" | "offline" | undefined,
): Promise<{ ok: true; roomId: string | null } | { ok: false; status: number; error: string }> {
  if (roomId === undefined || roomId === null || roomId === "" || format === "online") {
    return { ok: true, roomId: null };
  }
  if (typeof roomId !== "string") return { ok: false, status: 400, error: "部屋の指定が不正です" };
  const snap = await db.doc(`rooms/${roomId}`).get();
  if (!snap.exists || !ownsRoom(snap.data()!, requester.uid, await callerOrgId(db, requester.uid))) {
    return { ok: false, status: 403, error: "この部屋は使えません" };
  }
  return { ok: true, roomId };
}
