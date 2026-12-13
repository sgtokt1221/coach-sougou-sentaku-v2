import type { Firestore } from "firebase-admin/firestore";
import { documentTypeLabel, submissionSlotKey } from "@/lib/documents/kind";
import { documentScoreLayout, documentTotal } from "@/lib/documents/score-axes";
import type { DocumentFeedback } from "@/lib/types/document";

/** 台本に渡す書類の最大数（提出予定を先に、新しい順） */
const MAX_DOCS = 4;

const OVERLAP_LABEL = {
  same_angle: "同じ切り口",
  same_sentence: "同じ文",
  contradiction: "食い違い",
} as const;

/**
 * 授業台本の AI に渡す出願書類（2026-12-13）。
 * 提出予定の書類と、前回の授業以降に直した書類（recentIds）。本文の冒頭・最新の添削の点と
 * 最優先の課題・書き分けの結果を1通ずつ短く書く。無ければ undefined。
 * 以前は種類と状態だけを、しかも使われていない users/{生徒}/documents から読んでいて、いつも0件だった。
 */
export async function buildLessonPlanDocuments(
  adminDb: Firestore,
  studentId: string,
  recentIds: Set<string>
): Promise<string | undefined> {
  const snap = await adminDb
    .collection("documents")
    .where("userId", "==", studentId)
    .get();
  const picked = snap.docs
    .map(
      (d) =>
        ({ ...d.data(), id: d.id }) as Record<string, unknown> & { id: string }
    )
    .filter(
      (d) =>
        typeof d.content === "string" &&
        d.content.trim() &&
        (d.submissionPlanned === true || recentIds.has(d.id))
    )
    .sort(
      (a, b) =>
        Number(b.submissionPlanned === true) -
          Number(a.submissionPlanned === true) ||
        String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? ""))
    )
    .slice(0, MAX_DOCS);
  if (picked.length === 0) return undefined;

  // 同じ大学・学部に提出予定が2通以上あるか（書き分けを授業で扱える）
  const plannedByFaculty = new Map<string, Set<string>>();
  for (const d of snap.docs) {
    const x = d.data();
    if (x.submissionPlanned !== true) continue;
    const key = `${x.universityId}:${x.facultyId}`;
    const set = plannedByFaculty.get(key) ?? new Set<string>();
    set.add(submissionSlotKey(x));
    plannedByFaculty.set(key, set);
  }

  return picked
    .map((d) => {
      const content = String(d.content);
      const name = documentTypeLabel({ type: d.type, customName: d.customName });
      const where = [d.universityName, d.facultyName].filter(Boolean).join(" ");
      const planned = d.submissionPlanned === true;
      const lines = [
        `- ${where ? `${where} / ` : ""}${name}${planned ? "（提出予定）" : ""} ${content.length}字`,
        `  冒頭: ${content.replace(/\s+/g, " ").slice(0, 120)}…`,
      ];
      const fb = d.feedback as DocumentFeedback | undefined;
      if (fb) {
        const t = documentTotal(documentScoreLayout(fb, String(d.type ?? "")));
        const stale =
          typeof d.feedbackContent === "string" &&
          d.feedbackContent !== content;
        if (t.max > 0) {
          lines.push(
            `  添削: ${t.total}/${t.max}点${stale ? "（添削のあとに書き換えあり）" : ""}`
          );
        }
        if (fb.priorityImprovement) {
          lines.push(
            `  最優先で直すところ: ${fb.priorityImprovement.slice(0, 200)}`
          );
        }
        const pair = fb.pairCheck;
        if (pair && (pair.allocation || pair.overlaps.length > 0)) {
          const overlaps = pair.overlaps
            .slice(0, 3)
            .map(
              (o) =>
                `${OVERLAP_LABEL[o.kind] ?? o.kind}「${o.thisQuote.slice(0, 40)}」→ ${o.advice.slice(0, 100)}`
            )
            .join(" / ");
          lines.push(
            `  ほかの提出書類との書き分け: ${pair.allocation.slice(0, 200)}${overlaps ? ` / ${overlaps}` : ""}`
          );
        }
      }
      if (
        planned &&
        (plannedByFaculty.get(`${d.universityId}:${d.facultyId}`)?.size ?? 0) >=
          2
      ) {
        lines.push(
          "  同じ大学・学部に提出予定の書類がほかにもある（書き分けを扱える）"
        );
      }
      return lines.join("\n");
    })
    .join("\n");
}
