"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { useLessonPresence } from "@/lib/hooks/useLessonPresence";
import { useSessionCall } from "@/lib/hooks/useSessionCall";
import type { LessonPresenceEntry } from "@/lib/sessions/presence";

/** 授業に入っている相手のしるし（点滅する丸）。帯と授業の画面で同じものを使う */
export function PresenceDot({ className = "bg-white" }: { className?: string }) {
  return (
    <span className="relative flex size-2.5 shrink-0">
      <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-75 ${className}`} />
      <span className={`relative inline-flex size-2.5 rounded-full ${className}`} />
    </span>
  );
}

export function presenceLabel(e: LessonPresenceEntry): string {
  return e.fromRole === "teacher" ? `${e.fromName} 先生が入りました` : `${e.fromName}さんが入りました`;
}

/**
 * 相手が授業に入ったら、どの画面でも上に帯を出し、そこから授業へ入れるようにする。
 * その授業の画面にいるときは出さない（画面の中のしるしで分かる）。
 */
export function LessonPresenceBanner() {
  const entries = useLessonPresence();
  const pathname = usePathname();
  const entry = entries.find((e) => !pathname?.endsWith(`/sessions/${e.sessionId}`));
  if (!entry) return null;
  return <Banner entry={entry} />;
}

function Banner({ entry }: { entry: LessonPresenceEntry }) {
  const { user } = useAuth();
  const toStudent = entry.fromRole === "teacher";
  // 先生は、オンラインの回で通話が始まっていれば通話へそのまま入る。
  // 生徒は先に授業の画面へ入れ、通話はそこの「通話に参加」から別タブで開く（同じタブで通話に入ると、板に戻った時点で切れる）
  const call = useSessionCall(!toStudent && entry.format === "online" ? user?.uid : null, entry.sessionId);
  const href = toStudent
    ? `/student/sessions/${entry.sessionId}`
    : call
      ? `/call/${call.id}`
      : `/admin/sessions/${entry.sessionId}`;
  const time = entry.scheduledAt.slice(11, 16);

  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 bg-emerald-600 px-4 py-2 text-white"
    >
      <PresenceDot />
      <p className="min-w-0 flex-1 truncate text-sm font-semibold">
        {presenceLabel(entry)}
        <span className="ml-2 hidden font-normal text-emerald-50 sm:inline">{time}〜の授業</span>
      </p>
      <Link
        href={href}
        className="shrink-0 rounded-md bg-white px-3 py-1 text-sm font-bold text-emerald-700 hover:bg-emerald-50"
      >
        入る
      </Link>
    </div>
  );
}
