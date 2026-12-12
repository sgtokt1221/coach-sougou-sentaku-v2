"use client";

import { useMemo, useState } from "react";
import { MapPin, Plus, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays } from "@/lib/sessions/schedule";
import { splitScheduledAt } from "@/lib/sessions/schedule";
import { lessonTone } from "@/components/admin/lesson-ui";
import type { Session } from "@/lib/types/session";

interface Props {
  sessions: Session[];
  /** 今日（日本時間 "YYYY-MM-DD"） */
  today: string;
  onClickSession: (s: Session) => void;
  /** 「この日に入れる」 */
  onAddDate: (date: string) => void;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
/** 一度に出す日数。「もっと先」で同じだけ足す */
const DAYS = 14;

function dayLabel(date: string, today: string): string {
  const wd = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const md = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${wd})`;
  if (date === today) return `今日 ${md}`;
  if (date === addDays(today, 1)) return `明日 ${md}`;
  return md;
}

const needsTeacher = (s: Session) => !s.teacherId && s.type !== "group_review";
const needsPrep = (s: Session) =>
  s.status === "scheduled" && !!s.teacherId && s.type !== "group_review" && !s.prepPlan;

/**
 * スマホの授業の予定。今日から先を日ごとに並べ、回の無い日は「この日に入れる」。
 * カードは週の表と同じ色（面談＝緑・探究授業＝紫・講師がいない＝赤）。
 */
export default function AdminSessionList({ sessions, today, onClickSession, onAddDate }: Props) {
  const [days, setDays] = useState(DAYS);
  const last = addDays(today, days - 1);

  const byDate = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      const d = splitScheduledAt(s.scheduledAt);
      if (!d || d.date < today || d.date > last) continue;
      map.set(d.date, [...(map.get(d.date) ?? []), s]);
    }
    for (const list of map.values()) list.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    return map;
  }, [sessions, today, last]);

  const shown = [...byDate.values()].flat().filter((s) => s.status !== "cancelled");
  const prepCount = shown.filter(needsPrep).length;
  const teacherCount = shown.filter(needsTeacher).length;
  const dates = Array.from({ length: days }, (_, i) => addDays(today, i));

  return (
    <div className="flex flex-col gap-2.5">
      {(prepCount > 0 || teacherCount > 0) && (
        <div className="flex items-center gap-2 text-sm">
          {prepCount > 0 && (
            <span className="rounded-lg bg-[#fdf3e1] px-2.5 py-0.5 font-bold text-[#6e4b0e]">準備まだ {prepCount}</span>
          )}
          {teacherCount > 0 && (
            <span className="rounded-lg bg-[#fdecea] px-2.5 py-0.5 font-bold text-[#8a1c0e]">講師なし {teacherCount}</span>
          )}
        </div>
      )}

      {dates.map((date) => {
        const list = byDate.get(date) ?? [];
        return (
          <section key={date} className="flex flex-col gap-2">
            <h2 className="mt-1.5 text-[15px] font-bold text-muted-foreground">{dayLabel(date, today)}</h2>
            {list.length === 0 ? (
              <button
                type="button"
                onClick={() => onAddDate(date)}
                className="flex items-center gap-2 rounded-[14px] border-2 border-dashed border-primary/70 px-3.5 py-3 text-left font-bold text-primary"
              >
                <Plus className="size-4" />
                この日に入れる
              </button>
            ) : (
              list.map((s) => <LessonRow key={s.id} s={s} onClick={() => onClickSession(s)} />)
            )}
          </section>
        );
      })}

      <button
        type="button"
        onClick={() => setDays((n) => n + DAYS)}
        className="mt-2 h-11 rounded-xl border bg-card text-sm font-bold"
      >
        もっと先
      </button>
    </div>
  );
}

function LessonRow({ s, onClick }: { s: Session; onClick: () => void }) {
  const cancelled = s.status === "cancelled";
  const tone = lessonTone(s);
  const time = s.scheduledAt.slice(11, 16);
  const kind = s.type === "group_review" ? "グループ添削" : s.isResearch ? "探究授業" : "面談";
  const FormatIcon = s.format === "online" ? Video : MapPin;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex items-center gap-3 rounded-[14px] px-3.5 py-3 text-left",
        cancelled ? "bg-muted text-muted-foreground line-through" : tone.bg
      )}
    >
      <span className="w-[52px] shrink-0 text-[17px] font-bold tabular-nums">{time}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-bold">{s.type === "group_review" ? s.theme || "グループ添削" : s.studentName}</span>
        <span className={cn("flex items-center gap-1 truncate text-[13px]", !cancelled && tone.fg)}>
          <FormatIcon className="size-3 shrink-0" aria-hidden="true" />
          {kind}・{s.format === "online" ? "オンライン" : "対面"}
          {s.teacherName ? `・${s.teacherName}` : ""}
        </span>
      </span>
      {cancelled ? (
        <span className="shrink-0 text-[13px] no-underline">欠席</span>
      ) : needsTeacher(s) ? (
        <span className="shrink-0 rounded-md bg-[#b42318] px-1.5 text-[13px] font-bold text-white">講師を決める</span>
      ) : needsPrep(s) ? (
        <span className="shrink-0 rounded-md bg-[#b45309] px-1.5 text-[13px] font-bold text-white">準備まだ</span>
      ) : s.recurringTemplateId ? (
        <span className={cn("shrink-0 text-[13px]", tone.fg)}>毎週</span>
      ) : s.prepPlan ? (
        <span className={cn("shrink-0 text-[13px]", tone.fg)}>台本あり</span>
      ) : null}
    </button>
  );
}
