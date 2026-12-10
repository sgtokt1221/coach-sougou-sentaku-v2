import { authFetch } from "@/lib/api/client";
import type { Session } from "@/lib/types/session";

/** 講師の画面で、衝突したときにセッションを読み直す */
export async function fetchSessionForEdit(sessionId: string): Promise<Session> {
  const res = await authFetch(`/api/sessions/${sessionId}`);
  if (!res.ok) throw new Error(`セッションを読み込めませんでした（${res.status}）`);
  return (await res.json()) as Session;
}
