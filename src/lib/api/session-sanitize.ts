import type { Session } from "@/lib/types/session";
import { reportForStudent } from "@/lib/sessions/shared-report";

/**
 * 生徒に返す前に講師専用フィールドを落とす。
 * summary(指導報告書) は sharedWithStudent が true のときだけ残し、送ったときの写し
 * （sharedSummary）を返す。summary は講師が自動保存で直している途中の版なので、
 * そのまま返すと打ちかけの文字が生徒に見える。写しが無い回（この仕組みより前に
 * 共有した回）だけ summary を返す。
 * researchInputs 等の生徒画面で使うフィールドはそのまま残す。
 */
export function sanitizeForStudent(s: Session): Partial<Session> {
  const {
    notes: _notes,
    prepPlan: _prepPlan,
    practiceQuestions: _pq,
    debrief: _debrief,
    lessonTranscript: _lt,
    recordingUrl: _ru,
    recordingPath: _rp,
    recordingDurationSec: _rds,
    recordingSizeBytes: _rsb,
    createdByAdminId: _cba,
    fieldVersions: _fv,
    sharedSummary: _ss,
    sharedReport: _sr,
    ...rest
  } = s as Session & Record<string, unknown>;
  void _notes;
  void _prepPlan;
  void _pq;
  void _debrief;
  void _lt;
  void _ru;
  void _rp;
  void _rds;
  void _rsb;
  void _cba;
  void _fv;
  void _ss;
  void _sr;
  if (!s.sharedWithStudent) delete (rest as { summary?: unknown }).summary;
  else if (s.sharedSummary)
    (rest as { summary?: unknown }).summary = s.sharedSummary;
  // 生徒に届く報告は、許可した項目だけで組み立てた写しを返す
  const report = reportForStudent(s);
  if (report) (rest as { sharedReport?: unknown }).sharedReport = report;
  // 台本（prepPlan）のうち、ゴールだけは生徒の画面に出す。問いかけ・注意点は出さない
  const goal = s.prepPlan?.goal?.trim();
  if (goal) (rest as { lessonGoal?: string }).lessonGoal = goal;
  return rest as Partial<Session>;
}
