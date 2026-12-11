/**
 * 授業の予定を作る・直す API の入力検査（サーバー専用）。
 *
 * POST /api/sessions と PATCH /api/sessions/[id] で同じ規則を使う。
 * 片方だけ緩いと、検査の無い方から他塾の講師を入れたり、形の違う日時を書いたりできる。
 */
import type { Firestore } from "firebase-admin/firestore";
import {
  getOrgMemberAdminUids,
  getUserOrgId,
  isSameOrgStaff,
} from "@/lib/api/organization-scope";

const SCHEDULED_AT_LOOSE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:00)?$/;

/** scheduledAt を "YYYY-MM-DDTHH:MM:00"（日本時間・ゾーン無し）にそろえる。形が違えば null */
export function normalizeScheduledAt(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = SCHEDULED_AT_LOOSE.exec(v);
  if (!m) return null;
  const [, hh, mm] = /T(\d{2}):(\d{2})/.exec(m[1]) ?? [];
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return `${m[1]}:00`;
}

export const LESSON_DURATION_MIN = 15;
export const LESSON_DURATION_MAX = 600;

/** 長さ（分）。null は「未設定」。不正なら undefined */
export function parseLessonDuration(v: unknown): number | null | undefined {
  if (v === null) return null;
  if (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= LESSON_DURATION_MIN &&
    v <= LESSON_DURATION_MAX
  ) {
    return v;
  }
  return undefined;
}

/** 1対1の回で作れる・持てる種類（グループ添削は別の経路） */
export const ONE_ON_ONE_SESSION_TYPES = [
  "general",
  "coaching",
  "mock_interview",
  "essay_review",
] as const;

/** 二重作成を防ぐための、画面が作る ID */
export const CLIENT_REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

type Requester = { uid: string; role: string };

/** 職員の表示名。管理者は name しか持たないことがある */
export function staffDisplayName(data: Record<string, unknown> | undefined): string {
  const d = data ?? {};
  if (typeof d.displayName === "string" && d.displayName) return d.displayName;
  if (typeof d.name === "string" && d.name) return d.name;
  return "";
}

/**
 * 講師を決める。空は「まだ決めていない」として通す。
 * 生徒と同じ塾の講師・管理者だけ許し、名前はサーバーで引き直す（画面から来た名前は使わない）。
 * 本部（superadmin）が入れるときも生徒の塾と比べる（呼んだ人の塾だけで見ると、
 * 本部は別の塾の講師を付けられ、その講師に生徒の回が見えてしまう）。
 */
export async function resolveLessonTeacher(
  db: Firestore,
  requester: Requester,
  teacherId: unknown,
  studentData: Record<string, unknown> | undefined
): Promise<
  | { ok: true; teacherId: string; teacherName: string }
  | { ok: false; status: number; error: string }
> {
  if (teacherId === "" || teacherId === null || teacherId === undefined) {
    return { ok: true, teacherId: "", teacherName: "" };
  }
  if (typeof teacherId !== "string") {
    return { ok: false, status: 400, error: "講師の指定が不正です" };
  }
  const snap = await db.doc(`users/${teacherId}`).get();
  const data = snap.data();
  const role = typeof data?.role === "string" ? data.role : "";
  if (!snap.exists || !["teacher", "admin", "superadmin"].includes(role)) {
    return { ok: false, status: 400, error: "講師が見つかりません" };
  }
  const denied = { ok: false as const, status: 403, error: "ほかの塾の人は講師にできません" };
  if (!(await isSameOrgStaff(db, requester, teacherId))) return denied;
  // 生徒のいない回（グループ添削）は呼んだ人の塾だけで見る
  if (!studentData) return { ok: true, teacherId, teacherName: staffDisplayName(data) };
  const managedBy = typeof studentData?.managedBy === "string" ? studentData.managedBy : "";
  const studentOrg = managedBy ? await getUserOrgId(db, managedBy) : undefined;
  const teacherOrg = typeof data?.organizationId === "string" ? data.organizationId : undefined;
  if (studentOrg ? teacherOrg !== studentOrg : teacherId !== managedBy && teacherId !== requester.uid) {
    return denied;
  }
  return { ok: true, teacherId, teacherName: staffDisplayName(data) };
}

/** この生徒の授業を入れてよいか（同じ塾の職員が担当している生徒なら可） */
export async function canScheduleForStudent(
  db: Firestore,
  requester: Requester,
  studentData: Record<string, unknown> | undefined
): Promise<boolean> {
  if (requester.role === "superadmin") return true;
  const managedBy = studentData?.managedBy;
  if (typeof managedBy !== "string" || !managedBy) return false;
  const members = await getOrgMemberAdminUids(db, requester.uid);
  return members.includes(managedBy);
}
