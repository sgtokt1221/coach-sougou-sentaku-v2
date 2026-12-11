"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Plus, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays, splitScheduledAt } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import { lessonTimeRange, lessonTone } from "@/components/admin/lesson-ui";

/** 1時間の高さ（px）。30分のます目はこの半分 */
const HOUR_PX = 64;
const DEFAULT_FROM = 10;
const DEFAULT_TO = 22;
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

interface Props {
  /** 週の月曜（YYYY-MM-DD） */
  weekStart: string;
  /** 日本時間の今日（YYYY-MM-DD） */
  today: string;
  /** この週の回 */
  sessions: Session[];
  onClickSession: (session: Session) => void;
  onClickEmptySlot: (date: string, time: string) => void;
  onMoveSession: (session: Session, date: string, time: string) => void;
  /** 保存して表を読み直すまで待つ */
  onResizeSession: (session: Session, duration: number) => Promise<unknown>;
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/**
 * 授業の予定の週の表（月曜始まり）。10〜22時を出し、外に回がある週だけ広げる。
 * 空いたます目を押すと「授業を入れる」、回を押すと「予定を直す」。回はつまんで動かし、下端で長さを変える。
 */
export default function SessionCalendar({
  weekStart,
  today,
  sessions,
  onClickSession,
  onClickEmptySlot,
  onMoveSession,
  onResizeSession,
}: Props) {
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  const placed = useMemo(
    () =>
      sessions
        .map((s) => {
          const d = splitScheduledAt(s.scheduledAt);
          if (!d) return null;
          const dayIndex = days.indexOf(d.date);
          if (dayIndex < 0) return null;
          const start = minutesOf(d.time);
          return { session: s, dayIndex, start, end: start + (s.duration ?? 60) };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .sort((a, b) => a.dayIndex - b.dayIndex || a.start - b.start || a.end - b.end),
    [sessions, days]
  );

  // 同じ時間に重なる回は横に並べる（重ねると下の回が隠れる）
  const lanes = useMemo(() => {
    const out = new Map<string, { lane: number; of: number }>();
    let group: { id: string; lane: number }[] = [];
    let groupEnd = -1;
    let groupDay = -1;
    let laneEnds: number[] = [];
    const flush = () => {
      const of = Math.max(1, laneEnds.length);
      for (const g of group) out.set(g.id, { lane: g.lane, of });
      group = [];
      laneEnds = [];
    };
    for (const p of placed) {
      if (p.dayIndex !== groupDay || p.start >= groupEnd) {
        flush();
        groupDay = p.dayIndex;
        groupEnd = -1;
      }
      let lane = laneEnds.findIndex((e) => e <= p.start);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(p.end);
      } else {
        laneEnds[lane] = p.end;
      }
      group.push({ id: p.session.id, lane });
      groupEnd = Math.max(groupEnd, p.end);
    }
    flush();
    return out;
  }, [placed]);

  // 表に出す時間の幅（範囲外の回がある週だけ広げる）
  const fromHour = Math.min(DEFAULT_FROM, ...placed.map((p) => Math.floor(p.start / 60)));
  const toHour = Math.min(
    24,
    Math.max(DEFAULT_TO, ...placed.map((p) => Math.ceil(p.end / 60)))
  );
  const hours = Array.from({ length: toHour - fromHour }, (_, i) => fromHour + i);
  const bodyHeight = hours.length * HOUR_PX;
  const topOf = (min: number) => ((min - fromHour * 60) / 60) * HOUR_PX;

  const [dragOver, setDragOver] = useState<string | null>(null);
  const [resize, setResize] = useState<{
    id: string;
    startY: number;
    startDuration: number;
    preview: number;
    max: number;
  } | null>(null);
  const resizingRef = useRef(false);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const nowJst = new Date(now + 9 * 3600_000);
  const nowMin = nowJst.getUTCHours() * 60 + nowJst.getUTCMinutes();
  const todayIndex = days.indexOf(today);
  const showNow = todayIndex >= 0 && nowMin >= fromHour * 60 && nowMin < toHour * 60;

  const slots = Array.from({ length: hours.length * 2 }, (_, i) => fromHour * 60 + i * 30);

  return (
    // 横にも縦にもページの側（外の箱）で送る。ここで overflow を付けると見出しが貼り付かない
    <div>
      <div className="grid min-w-[56rem] grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]">
        <div className="bg-card sticky top-0 z-30" />
        {days.map((d, i) => {
          const isToday = d === today;
          return (
            <div
              key={d}
              className={cn(
                "sticky top-0 z-30 border-l py-2.5 text-center text-sm",
                isToday ? "bg-foreground text-background" : "bg-card"
              )}
            >
              <div className="font-bold">{WEEKDAYS[i]}</div>
              <div className={isToday ? "" : "text-muted-foreground"}>
                {Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}
                {isToday && " 今日"}
              </div>
            </div>
          );
        })}

        {/* 本体。見出しの下で送るので、中の z-index が見出しの上へ出ないよう isolate */}
        <div className="text-muted-foreground relative isolate border-t text-[13px]" style={{ height: bodyHeight }}>
          {hours.map((h) => (
            <div key={h} className="px-2 pt-0.5" style={{ height: HOUR_PX }}>
              {h}:00
            </div>
          ))}
        </div>
        {days.map((d, dayIndex) => (
          <div
            key={d}
            className={cn("relative isolate border-t border-l", d === today && "bg-primary/[0.03]")}
            style={{ height: bodyHeight }}
          >
            {slots.map((min) => {
              const key = `${d}-${min}`;
              const time = hhmm(min);
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日 ${time}に授業を入れる`}
                  data-slot-time={`${d}T${time}`}
                  className={cn(
                    "group/slot absolute inset-x-0 flex items-center justify-center",
                    min % 60 === 0 ? "border-t" : "border-t border-dashed border-border/50",
                    dragOver === key && "bg-primary/15"
                  )}
                  style={{ top: topOf(min), height: HOUR_PX / 2 }}
                  onClick={() => onClickEmptySlot(d, time)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(key);
                  }}
                  onDragLeave={() => setDragOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(null);
                    const id = e.dataTransfer.getData("sessionId");
                    const s = sessions.find((x) => x.id === id);
                    if (s) onMoveSession(s, d, time);
                  }}
                >
                  <span className="text-primary hidden items-center gap-1 text-xs font-bold group-hover/slot:flex">
                    <Plus className="size-3.5" />
                    {time}
                  </span>
                </button>
              );
            })}

            {placed
              .filter((p) => p.dayIndex === dayIndex)
              .map(({ session: s, start }) => {
                const duration = resize?.id === s.id ? resize.preview : s.duration ?? 60;
                const tone = lessonTone(s);
                const cancelled = s.status === "cancelled";
                const scheduled = s.status === "scheduled";
                const noTeacher = !s.teacherId && s.type !== "group_review";
                const FormatIcon = s.format === "online" ? Video : MapPin;
                const lane = lanes.get(s.id) ?? { lane: 0, of: 1 };
                return (
                  <div
                    key={s.id}
                    role="button"
                    tabIndex={0}
                    draggable
                    data-session-id={s.id}
                    onDragStart={(e) => {
                      if (resizingRef.current) {
                        e.preventDefault();
                        return;
                      }
                      e.dataTransfer.setData("sessionId", s.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => onClickSession(s)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onClickSession(s);
                      }
                    }}
                    className={cn(
                      "group absolute z-10 flex cursor-pointer flex-col gap-px overflow-hidden rounded-[10px] px-2 py-1 leading-[1.35]",
                      cancelled ? "bg-muted text-muted-foreground" : tone.bg
                    )}
                    style={{
                      top: topOf(start) + 1,
                      height: (duration / 60) * HOUR_PX - 3,
                      left: `calc(${(lane.lane / lane.of) * 100}% + 4px)`,
                      width: `calc(${100 / lane.of}% - 8px)`,
                    }}
                  >
                    <span className={cn("truncate text-sm font-bold", cancelled && "line-through")}>
                      {s.type === "group_review" ? s.theme || "グループ添削" : s.studentName}
                    </span>
                    <span className={cn("flex items-center gap-1 truncate text-xs", !cancelled && tone.fg)}>
                      {!noTeacher && (
                        <FormatIcon
                          className="size-3 shrink-0"
                          aria-label={s.format === "online" ? "オンライン" : "対面"}
                        />
                      )}
                      {duration === 60 ? lessonTimeRange(s).split("〜")[0] : lessonTimeRange({ ...s, duration })}
                      {s.teacherName ? ` ${s.teacherName}` : ""}
                    </span>
                    {cancelled ? (
                      <span className="text-xs">欠席</span>
                    ) : noTeacher ? (
                      <span className="self-start whitespace-nowrap rounded-md bg-[#b42318] px-1.5 text-xs font-bold text-white">
                        講師を決める
                      </span>
                    ) : scheduled && s.type !== "group_review" ? (
                      s.prepPlan ? (
                        <span className={cn("truncate text-xs", tone.fg)}>台本あり</span>
                      ) : (
                        <span className="self-start whitespace-nowrap rounded-md bg-[#b45309] px-1.5 text-xs font-bold text-white">
                          準備まだ
                        </span>
                      )
                    ) : null}

                    {/* 下端をつまんで長さを変える（30分きざみ） */}
                    <div
                      className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize bg-black/20 opacity-0 transition-opacity group-hover:opacity-100"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        resizingRef.current = true;
                        (e.target as Element).setPointerCapture(e.pointerId);
                        const cur = s.duration ?? 60;
                        setResize({
                          id: s.id,
                          startY: e.clientY,
                          startDuration: cur,
                          preview: cur,
                          max: Math.min(600, toHour * 60 - start),
                        });
                      }}
                      onPointerMove={(e) => {
                        if (resize?.id !== s.id) return;
                        const steps = Math.round((e.clientY - resize.startY) / (HOUR_PX / 2));
                        const preview = Math.min(
                          Math.max(30, resize.startDuration + steps * 30),
                          resize.max
                        );
                        if (preview !== resize.preview) setResize({ ...resize, preview });
                      }}
                      onPointerUp={() => {
                        if (resize?.id !== s.id) return;
                        resizingRef.current = false;
                        if (resize.preview === resize.startDuration) {
                          setResize(null);
                          return;
                        }
                        // 保存と読み直しが終わってから外す（先に外すと一瞬元の高さに戻る）。失敗も外して元に戻す
                        void onResizeSession(s, resize.preview).then(() => setResize(null));
                      }}
                      onPointerCancel={() => {
                        resizingRef.current = false;
                        setResize(null);
                      }}
                    />
                  </div>
                );
              })}

            {showNow && dayIndex === todayIndex && (
              <div
                className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-rose-500"
                style={{ top: topOf(nowMin) }}
              >
                <div className="-mt-1 -ml-1 size-2 rounded-full bg-rose-500" />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
