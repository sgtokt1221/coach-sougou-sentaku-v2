import { authFetch } from "@/lib/api/client";
import type { CoachingProposal } from "@/lib/types/coaching-summary";

export const coachingSummaryKey = (studentId: string) =>
  `/api/admin/students/${studentId}/coaching-summary`;

export const coachingProposalKey = (studentId: string, sessionId: string) =>
  `/api/admin/students/${studentId}/coaching-summary/proposals/${sessionId}`;

/** 授業のあとに書き換え案を作る（録音の処理の最後に呼ぶ）。失敗しても授業の流れは止めない */
export async function requestCoachingProposal(
  studentId: string,
  sessionId: string
) {
  const res = await authFetch(coachingProposalKey(studentId, sessionId), {
    method: "POST",
  });
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(d.error ?? "書き換え案を作れませんでした");
  }
  return ((await res.json()) as { proposal: CoachingProposal }).proposal;
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** 行ごとの差分（並びは今のまとめ → 案。消える行に打ち消し線、足す行に＋） */
export function lineDiff(before: string, after: string): DiffLine[] {
  const b = before
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const a = after
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const aSet = new Set(a);
  const bSet = new Set(b);
  return [
    ...b.map((t) => ({
      kind: aSet.has(t) ? ("same" as const) : ("del" as const),
      text: t,
    })),
    ...a
      .filter((t) => !bSet.has(t))
      .map((t) => ({ kind: "add" as const, text: t })),
  ];
}
