import { NextRequest, NextResponse } from "next/server";
import { requireFeature } from "@/lib/api/subscription";
import { requireRole } from "@/lib/api/auth";
import { adminDb } from "@/lib/firebase/admin";
import { findSubmissionSet } from "@/lib/documents/companion";

/**
 * 同じ大学・学部に出す、ほかの提出予定の書類（添削・コーチと同じ判定）。
 * 書類の画面で、もう一通を横に並べて読むために使う。本人の書類だけ。
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const gate = await requireFeature(request, "documentEditor");
  if (gate) return gate;

  const auth = await requireRole(request, ["student"]);
  if (auth instanceof NextResponse) return auth;

  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }

  const { id } = await params;
  const snap = await adminDb.doc(`documents/${id}`).get();
  const data = snap.data();
  if (!data) {
    return NextResponse.json(
      { error: "書類が見つかりません" },
      { status: 404 }
    );
  }
  if (data.userId !== auth.uid) {
    return NextResponse.json(
      { error: "この書類へのアクセス権がありません" },
      { status: 403 }
    );
  }

  const others = await findSubmissionSet({
    uid: auth.uid,
    universityId: data.universityId,
    facultyId: data.facultyId,
    type: data.type,
    customName: data.customName,
    excludeId: id,
  });
  return NextResponse.json({
    documents: others.map((o) => ({
      id: o.id,
      name: o.name,
      title: o.title,
      content: o.content,
    })),
  });
}
