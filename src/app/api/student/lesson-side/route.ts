import { NextRequest, NextResponse } from "next/server";
import { verifyAuthToken, adminDb } from "@/lib/firebase/admin";
import { withTeacherEdits } from "@/lib/essay/teacher-edits";
import { calculateRank } from "@/lib/skill-check/rank";
import { normalizedEssayTotal, type TeacherEdits } from "@/lib/types/essay";
import { documentTypeLabel } from "@/lib/documents/kind";
import { documentScoreLayout, documentTotal } from "@/lib/documents/score-axes";

/**
 * GET /api/student/lesson-side
 * 授業の画面の左の欄に出す、本人の書類・添削・自己分析の写し（先生が出さなくても見られるもの）。
 * 本人の分だけを返す。志望校・ランク・弱点は既存の API を画面側で使う。
 */
export async function GET(request: NextRequest) {
  const auth = await verifyAuthToken(request);
  if (!auth) {
    return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
  }
  if (!adminDb) {
    return NextResponse.json({ error: "サーバー設定エラー" }, { status: 500 });
  }
  const db = adminDb;
  const uid = auth.uid;

  const essaysQuery = async () => {
    const base = db
      .collection("essays")
      .where("userId", "==", uid)
      .where("status", "==", "reviewed");
    const fields = [
      "topic",
      "submittedAt",
      "scores",
      "feedback",
      "teacherEdits",
    ];
    try {
      return (
        await base
          .orderBy("submittedAt", "desc")
          .limit(4)
          .select(...fields)
          .get()
      ).docs;
    } catch {
      // インデックスが無いときは並べ替えを手元でする（/api/essay/history と同じ）
      const all = (await base.select(...fields).get()).docs;
      return all
        .sort(
          (a, b) =>
            (b.get("submittedAt")?.toMillis?.() ?? 0) -
            (a.get("submittedAt")?.toMillis?.() ?? 0)
        )
        .slice(0, 4);
    }
  };

  const [essayDocs, docSnap, selfSnap] = await Promise.all([
    essaysQuery(),
    db
      .collection("documents")
      .where("userId", "==", uid)
      .orderBy("updatedAt", "desc")
      .limit(4)
      .select(
        "type",
        "customName",
        "universityName",
        "facultyName",
        "content",
        "status",
        "updatedAt",
        "feedback",
        "versions"
      )
      .get()
      .catch(() => null),
    db.doc(`selfAnalysis/${uid}`).get(),
  ]);

  const essays = essayDocs.map((d, i) => {
    const data = d.data();
    const total =
      typeof data.scores?.total === "number"
        ? (data.scores.total as number)
        : null;
    const max =
      typeof data.feedback?.scoreMaximum === "number"
        ? (data.feedback.scoreMaximum as number)
        : 50;
    // 先生が外した指摘は出さない
    const feedback = data.feedback
      ? withTeacherEdits(
          data.feedback,
          data.teacherEdits as TeacherEdits | undefined
        )
      : null;
    return {
      id: d.id,
      topic: (data.topic as string) || "小論文",
      submittedAt: data.submittedAt?.toDate?.()?.toISOString() ?? null,
      total,
      max,
      rank:
        total !== null ? calculateRank(normalizedEssayTotal(total, max)) : null,
      // 直すところは一番新しい答案の分だけ
      improvements:
        i === 0 && feedback ? (feedback.improvements ?? []).slice(0, 3) : [],
    };
  });

  const documents = (docSnap?.docs ?? []).map((d) => {
    const data = d.data();
    const score = data.feedback
      ? documentTotal(documentScoreLayout(data.feedback, data.type))
      : null;
    const content = typeof data.content === "string" ? data.content : "";
    return {
      id: d.id,
      label: documentTypeLabel(data),
      universityName: (data.universityName as string) ?? "",
      facultyName: (data.facultyName as string) ?? "",
      updatedAt: (data.updatedAt as string) ?? null,
      versionCount: Array.isArray(data.versions) ? data.versions.length : 0,
      snippet: content.slice(0, 160),
      total: score && score.max > 0 && !score.incomplete ? score.total : null,
      max: score && score.max > 0 ? score.max : null,
    };
  });

  const sa = selfSnap.exists ? selfSnap.data() : null;
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string" && !!x.trim())
      : [];
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const selfAnalysis = sa
    ? {
        statement:
          text(sa.synthesis?.selfStatement) || text(sa.identity?.selfStatement),
        strengths: list(sa.strengths?.strengths).slice(0, 3),
        values: list(sa.values?.coreValues).slice(0, 3),
        interests: list(sa.interests?.fields).slice(0, 3),
        goal: text(sa.vision?.shortTermGoal),
      }
    : null;
  const hasSelf =
    !!selfAnalysis &&
    (!!selfAnalysis.statement ||
      selfAnalysis.strengths.length > 0 ||
      selfAnalysis.values.length > 0 ||
      selfAnalysis.interests.length > 0 ||
      !!selfAnalysis.goal);

  return NextResponse.json({
    essays,
    documents,
    selfAnalysis: hasSelf ? selfAnalysis : null,
  });
}
