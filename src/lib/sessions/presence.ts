import { parseScheduledAt, sessionEndTime, type SessionStatus } from "@/lib/types/session";

/**
 * 授業に「入っている」かどうか（先生・生徒がその回の授業の画面を開いているか）。
 *
 * 開いている側が一定の間隔で知らせ、相手の受け箱 `lessonPresence/{相手のuid}` に
 * 回ごとの最終時刻を書く。読む側は最終時刻が新しいものだけを「入っている」とみなす。
 * 閉じる・凍結される・電波が切れると知らせが止まり、しばらくして自然に消える。
 *
 * 受け箱は API（adminDb）だけで読み書きする。Firestore ルールには載せない。
 */

/** 開いている側が知らせる間隔 */
export const PRESENCE_BEAT_MS = 30_000;
/** 最後の知らせからこの時間を過ぎたら「入っていない」 */
export const PRESENCE_FRESH_MS = 90_000;
/** 授業の何分前から知らせるか（当日のその時間帯だけ。前もって準備で開いた画面は数えない） */
export const PRESENCE_LEAD_MS = 10 * 60_000;

export type PresenceRole = "teacher" | "student";

/** 受け箱の1件。キーは sessionId */
export interface LessonPresenceEntry {
  sessionId: string;
  /** 入っている相手 */
  fromRole: PresenceRole;
  fromName: string;
  /** 最後に知らせた時刻 (ms) */
  at: number;
  /** 授業の予定（日本時間の文字列、sessions.scheduledAt と同じ） */
  scheduledAt: string;
  /** 授業の終わり (ms)。過ぎた分は読む側でも捨てる */
  endAt: number;
  format: "online" | "offline";
}

/** その回が「入った」を知らせる時間帯か（10分前〜終わり、予定か実施中のときだけ） */
export function presenceWindowOpen(
  session: { scheduledAt?: string | null; duration?: number | null; status?: SessionStatus | string },
  now: number = Date.now()
): boolean {
  if (!session.scheduledAt) return false;
  if (session.status !== "scheduled" && session.status !== "in_progress") return false;
  const start = parseScheduledAt(session.scheduledAt);
  if (Number.isNaN(start)) return false;
  const end = sessionEndTime({ scheduledAt: session.scheduledAt, duration: session.duration });
  return now >= start - PRESENCE_LEAD_MS && now < end;
}

/** 受け箱の中から、いま入っている相手だけを予定の早い順に返す */
export function livePresence(
  entries: Record<string, LessonPresenceEntry> | null | undefined,
  now: number = Date.now()
): LessonPresenceEntry[] {
  return Object.values(entries ?? {})
    .filter((e) => e && now - e.at < PRESENCE_FRESH_MS && now < e.endAt)
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
}

/** 受け箱から消してよい（授業が終わった）回のキー */
export function stalePresenceKeys(
  entries: Record<string, LessonPresenceEntry> | null | undefined,
  now: number = Date.now()
): string[] {
  return Object.entries(entries ?? {})
    .filter(([, e]) => !e || now >= e.endAt)
    .map(([k]) => k);
}
