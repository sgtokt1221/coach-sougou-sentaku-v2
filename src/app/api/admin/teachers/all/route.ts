import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api/auth";
import { getStaffOrgFilter } from "@/lib/api/organization-scope";
import { adminDb } from "@/lib/firebase/admin";
import type { TeacherListItem } from "@/lib/types/admin";
import { staffDisplayName } from "@/lib/sessions/lesson-input";

const mockTeachers: TeacherListItem[] = [
  {
    uid: "teacher_001",
    displayName: "講師 花子",
    email: "teacher-hanako@example.com",
    studentCount: 8,
    createdAt: "2025-10-15T00:00:00.000Z",
  },
  {
    uid: "teacher_002",
    displayName: "講師 太郎",
    email: "teacher-taro@example.com",
    studentCount: 5,
    createdAt: "2026-01-20T00:00:00.000Z",
  },
  {
    uid: "teacher_003",
    displayName: "講師 美咲",
    email: "teacher-misaki@example.com",
    studentCount: 3,
    createdAt: "2026-02-10T00:00:00.000Z",
  },
];

/**
 * 授業の講師に選べる人: 同じ塾の講師と管理者。役割は画面で区別できるように返す。
 * 塾が無い人（本部・所属なし）は自分だけ。別の塾の人は出さない。
 * 役割は JS で絞る（organizationId だけの問い合わせなので追加のインデックスは要らない）。
 */
async function listLessonStaff(
  selfUid: string,
  organizationId: string | undefined
): Promise<TeacherListItem[]> {
  const toItem = (id: string, data: Record<string, unknown>): TeacherListItem => ({
    uid: id,
    displayName: staffDisplayName(data),
    email: typeof data.email === "string" ? data.email : "",
    studentCount: 0,
    // users.createdAt は Timestamp と文字列が混ざっている（CLAUDE.md §6.5）
    createdAt:
      (data.createdAt as { toDate?: () => Date } | undefined)?.toDate?.()?.toISOString() ??
      (typeof data.createdAt === "string" ? data.createdAt : ""),
    role: data.role === "teacher" ? "teacher" : "admin",
    isSelf: id === selfUid,
  });
  if (!organizationId) {
    const me = await adminDb!.doc(`users/${selfUid}`).get();
    return me.exists ? [toItem(me.id, me.data() ?? {})] : [];
  }
  const snap = await adminDb!
    .collection("users")
    .where("organizationId", "==", organizationId)
    .get();
  return snap.docs
    .filter((d) => d.data().role === "teacher" || d.data().role === "admin")
    .map((d) => toItem(d.id, d.data()))
    .sort((a, b) =>
      a.isSelf !== b.isSelf
        ? a.isSelf ? -1 : 1
        : a.role !== b.role
          ? a.role === "admin" ? -1 : 1
          : a.displayName.localeCompare(b.displayName, "ja")
    );
}

/** 全講師一覧（admin/superadmin用、セッション作成時の講師選択で使用） */
export async function GET(request: Request) {
  const authResult = await requireRole(request, ["admin", "superadmin"]);
  if (authResult instanceof NextResponse) return authResult;

  if (!adminDb) {
    if (process.env.NODE_ENV === "development") {
      console.warn("[teachers/all] adminDb missing — dev mock");
      return NextResponse.json(mockTeachers);
    }
    return NextResponse.json(
      { error: "Firestore に接続できません", detail: "adminDb is not initialized" },
      { status: 500 }
    );
  }

  try {
    // 自塾の講師だけ。以前は絞っておらず全塾の講師が返っていた。
    const filter = await getStaffOrgFilter(adminDb, authResult.uid, authResult.role);
    // 授業を入れる画面は管理者も講師に選ぶ（?withAdmins=1）。講師管理の画面は今までどおり講師だけ
    const withAdmins = new URL(request.url).searchParams.get("withAdmins") === "1";
    if (withAdmins) {
      return NextResponse.json(
        await listLessonStaff(authResult.uid, filter.scoped ? filter.organizationId : undefined)
      );
    }
    let q: FirebaseFirestore.Query = adminDb
      .collection("users")
      .where("role", "==", "teacher");
    if (filter.scoped) {
      if (!filter.organizationId) return NextResponse.json([]);
      q = q.where("organizationId", "==", filter.organizationId);
    }
    const snapshot = await q.get();

    const teachers: TeacherListItem[] = await Promise.all(
      snapshot.docs.map(async (doc) => {
        const data = doc.data();
        const studentsSnap = await adminDb!
          .collection("users")
          .where("role", "==", "student")
          .where("assignedTeacherIds", "array-contains", doc.id)
          .count()
          .get();
        return {
          uid: doc.id,
          displayName: data.displayName ?? "",
          email: data.email ?? "",
          studentCount: studentsSnap.data().count,
          createdAt:
            data.createdAt?.toDate?.()?.toISOString() ??
            new Date().toISOString(),
        };
      })
    );

    return NextResponse.json(teachers);
  } catch (error) {
    if (process.env.NODE_ENV === "development") {
      console.warn("[teachers/all] dev mock fallback for error:", error);
      return NextResponse.json(mockTeachers);
    }
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[teachers/all] error:", error);
    return NextResponse.json(
      { error: "講師一覧の取得に失敗しました", detail },
      { status: 500 }
    );
  }
}
