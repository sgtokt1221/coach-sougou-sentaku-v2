/**
 * 授業の日時が変わった・取り消したことを生徒へ知らせる（サーバー専用）。
 *
 * 「予定を直す」は打つたびに自動保存するので、保存ごとに送ると1回の手直しで何通も届く。
 * 日時の通知は画面を閉じたとき（表のドラッグはその場で）に、開いたときの日時と比べて1通だけ送る。
 */
import { formatSessionTimeJst } from "@/lib/notifications/push-payload";
import { parseScheduledAt } from "@/lib/types/session";

/** もう終わった回の変更は知らせない（記録の手直し） */
function isUpcoming(...scheduledAts: string[]): boolean {
  const now = Date.now();
  return scheduledAts.some((s) => parseScheduledAt(s) > now);
}

export async function notifyLessonMoved(
  studentId: string,
  sessionId: string,
  previousScheduledAt: string,
  scheduledAt: string
): Promise<boolean> {
  if (!studentId || previousScheduledAt === scheduledAt) return false;
  if (!isUpcoming(previousScheduledAt, scheduledAt)) return false;
  const { sendFcmToUser } = await import("@/lib/chat/conversation");
  await sendFcmToUser(
    studentId,
    {
      title: "授業の日時が変わりました",
      body: `${formatSessionTimeJst(previousScheduledAt)} → ${formatSessionTimeJst(scheduledAt)}`,
      url: `/student/sessions/${sessionId}`,
    },
    "session"
  );
  return true;
}

export async function notifyLessonCancelled(
  studentId: string,
  scheduledAt: string
): Promise<boolean> {
  if (!studentId || !isUpcoming(scheduledAt)) return false;
  const { sendFcmToUser } = await import("@/lib/chat/conversation");
  await sendFcmToUser(
    studentId,
    {
      title: "授業が取り消されました",
      body: `${formatSessionTimeJst(scheduledAt)} の授業はなくなりました`,
      url: "/student/sessions",
    },
    "session"
  );
  return true;
}
