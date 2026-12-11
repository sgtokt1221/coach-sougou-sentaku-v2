import { createHash } from "node:crypto";
import type { Session, SessionSummary } from "@/lib/types/session";
import type { ReportVerdict, SharedSessionReport } from "@/lib/types/session-report";
import { effectiveJudgment, type SessionJudgment } from "@/lib/types/session-judgment";
import { boardWorkForReport, type BoardDigestItem } from "@/lib/sessions/board-digest";

/** 次の授業までにやることの ID（文が同じなら同じ ID。送り直してもチェックが残る） */
export function todoId(task: string): string {
  return createHash("sha1").update(task.trim()).digest("hex").slice(0, 12);
}

const isReportVerdict = (v: string): v is ReportVerdict =>
  v === "ok" || v === "partial" || v === "ng";

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.trim().slice(0, n) : "");

/**
 * 生徒に送る写しを組み立てる。許可した項目だけを書き写す（講師用の項目を足しても漏れない）。
 * - 判定は講師の直しを重ねたもの。聞いていない・分からない問いは載せない
 * - 生徒の発言は文字起こしで確かめられたものだけ
 */
export function buildSharedReport(
  summary: SessionSummary | undefined,
  judgment: SessionJudgment | null,
  now = new Date().toISOString(),
  board: BoardDigestItem[] = []
): SharedSessionReport {
  const view = judgment ? effectiveJudgment(judgment) : null;
  const goal =
    view?.goal && isReportVerdict(view.goal.verdict)
      ? {
          text: clip(view.goal.text, 400),
          verdict: view.goal.verdict,
          elements: view.goal.elements
            .filter((e) => isReportVerdict(e.verdict))
            .map((e) => ({ label: clip(e.label, 60), verdict: e.verdict as ReportVerdict })),
          advice: clip(view.goal.advice, 400),
        }
      : null;
  const answers = (view?.questions ?? [])
    .filter((q) => isReportVerdict(q.verdict))
    .map((q) => ({
      question: clip(q.text, 300),
      verdict: q.verdict as ReportVerdict,
      studentQuote: q.quoteVerified ? clip(q.studentQuote, 160) : "",
      advice: clip(q.advice, 400),
    }));
  const seen = new Set<string>();
  const todos = (summary?.actionItems ?? [])
    .filter((a) => a.assignee === "student" && clip(a.task, 300))
    .map((a) => ({
      id: todoId(a.task),
      task: clip(a.task, 300),
      ...(a.deadline ? { deadline: clip(a.deadline, 40) } : {}),
    }))
    .filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
  const hasJudgment = !!goal || answers.length > 0;
  return {
    sharedAt: now,
    overview: clip(summary?.overview, 1200),
    goal,
    answers,
    strengths: hasJudgment ? [] : (summary?.strengths ?? []).map((s) => clip(s, 300)).filter(Boolean),
    improvements: hasJudgment
      ? []
      : (summary?.improvements ?? []).map((s) => clip(s, 300)).filter(Boolean),
    todos,
    boardWork: boardWorkForReport(board),
  };
}

/**
 * 生徒に見せる報告。新しい写し（sharedReport）→ 旧い写し（sharedSummary）→ 報告書（summary）の順に読む。
 * 共有していなければ null。
 */
export function reportForStudent(s: Session): SharedSessionReport | null {
  if (!s.sharedWithStudent) return null;
  if (s.sharedReport) return s.sharedReport;
  const old = s.sharedSummary ?? s.summary;
  if (!old) return null;
  return buildSharedReport(old, null, s.updatedAt ?? new Date().toISOString());
}
