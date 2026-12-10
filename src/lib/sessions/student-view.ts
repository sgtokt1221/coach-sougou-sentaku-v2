import type { Firestore, WriteBatch } from "firebase-admin/firestore";
import type { SessionRecordingState } from "@/lib/types/session";

/**
 * 生徒の画面が Firestore から直接読む、セッションの小さな写し。
 *
 * 生徒は sessions/{id} を直接は読めない（講師のメモ・台本・振り返り・文字起こし・
 * 送る前の報告書が入っているため。生徒に見せる内容は API が選んで返す）。
 * 生徒の画面がリアルタイムに知る必要があるのは録音の状態だけなので、
 * recordingState を書く経路は必ずここにも同じ値を書く（書き忘れると生徒に
 * 録音の案内が出ず、講師が授業を終えても生徒の録音が止まらない）。
 */
export const STUDENT_VIEW_DOC = "live";

export interface SessionStudentView {
  studentId: string;
  teacherId: string;
  recordingState: SessionRecordingState | null;
  updatedAt: string;
}

export function studentViewRef(db: Firestore, sessionId: string) {
  return db.doc(`sessions/${sessionId}/studentView/${STUDENT_VIEW_DOC}`);
}

/** recordingState の写しを書く。丸ごと置き換える（入れ子の古い項目を残さない） */
export function writeStudentView(
  batch: WriteBatch,
  db: Firestore,
  sessionId: string,
  session: { studentId?: string; teacherId?: string },
  recordingState: SessionRecordingState | null,
  now: string
) {
  const view: SessionStudentView = {
    studentId: session.studentId ?? "",
    teacherId: session.teacherId ?? "",
    recordingState,
    updatedAt: now,
  };
  batch.set(studentViewRef(db, sessionId), view);
}
