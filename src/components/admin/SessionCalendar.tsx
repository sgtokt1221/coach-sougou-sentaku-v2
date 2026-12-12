"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, Video } from "lucide-react";
import { cn } from "@/lib/utils";
import { addDays, splitScheduledAt } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import { lessonTimeRange } from "@/components/admin/lesson-ui";

/** 表示 100% のときの1時間の高さ（px）。30分のます目はこの半分 */
const BASE_HOUR_PX = 64;
const SLOT_MIN = 30;
const DEFAULT_FROM = 10;
const DEFAULT_TO = 22;
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];
/** これ以上動いたら「つまんで動かす」。それより小さければ押しただけ */
const DRAG_THRESHOLD_PX = 4;

/** 部屋の列。オンラインは部屋を持たない */
export type LessonPlace = {
  format: "online" | "offline";
  roomId: string | null;
};
type LaneKey = string; // 部屋の id / "none"（部屋なし）/ "online" / "all"（部屋が無い塾）

interface Props {
  /** 週の月曜（YYYY-MM-DD） */
  weekStart: string;
  /** 日本時間の今日（YYYY-MM-DD） */
  today: string;
  /** この週の回 */
  sessions: Session[];
  onClickSession: (session: Session) => void;
  /** 空いた所を押す・なぞる。長さ（分）は押しただけなら 60。部屋のある塾は列の部屋も */
  onClickEmptySlot: (
    date: string,
    time: string,
    duration: number,
    place?: LessonPlace
  ) => void;
  /** 保存して表を読み直すまで待つ。別の部屋の列へ動かしたら place も */
  onMoveSession: (
    session: Session,
    date: string,
    time: string,
    place?: LessonPlace
  ) => Promise<unknown>;
  /** 保存して表を読み直すまで待つ */
  onResizeSession: (session: Session, duration: number) => Promise<unknown>;
  /**
   * 毎週の授業（定期授業）の表。見出しは曜日だけ、回には種類とやり方を出す。
   * 止めている登録は status "cancelled" で渡す
   */
  weekly?: boolean;
  /** 塾の部屋（並び順）。あれば曜日の中を部屋の列に分ける */
  rooms?: { id: string; name: string }[];
  /** 表示の大きさ（%） */
  zoom?: number;
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** マウスでの操作（なぞって入れる・つまんで動かす・下端で長さ） */
type Op =
  | { kind: "create"; col: number; anchor: number; cur: number }
  | {
      kind: "move";
      session: Session;
      grab: number; // つまんだ位置と回のはじまりの差（分）
      startX: number;
      startY: number;
      moved: boolean;
      col: number;
      start: number;
    }
  | {
      kind: "resize";
      session: Session;
      startY: number;
      from: number;
      preview: number;
      max: number;
    };

/**
 * 授業の予定の週の表（月曜始まり）。10〜22時を出し、外に回がある週だけ広げる。
 * Apple カレンダーのように、空いた所をなぞると その長さで「授業を入れる」、回はつまんで別の日時へ、
 * 下端をつまんで長さを変える。押しただけなら「授業を入れる」（60分）／「予定を直す」。
 * タッチは押すだけ（なぞるとスクロールと取り合うため）。
 */
export default function SessionCalendar({
  weekStart,
  today,
  sessions,
  onClickSession,
  onClickEmptySlot,
  onMoveSession,
  onResizeSession,
  weekly = false,
  rooms = [],
  zoom = 100,
}: Props) {
  const HOUR_PX = Math.round(BASE_HOUR_PX * (zoom / 100));
  const SLOT_PX = HOUR_PX / 2;
  // 小さくしたときは名前だけ出す（行が入らない）
  const compact = zoom < 70;
  // 100% より小さいときは名前と時刻だけ（札に3行目が入らない）
  const full = zoom >= 100;

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  // 曜日の中の列: 部屋… / 部屋なし（その週に該当の回があるときだけ）/ オンライン
  const roomKey = rooms.map((r) => r.id).join(",");
  const laneOf = useMemo(() => {
    const ids = new Set(roomKey ? roomKey.split(",") : []);
    return (s: Session): LaneKey => {
      if (ids.size === 0) return "all";
      if (s.format === "online") return "online";
      return s.roomId && ids.has(s.roomId) ? s.roomId : "none";
    };
  }, [roomKey]);
  const laneKeys = useMemo<LaneKey[]>(() => {
    if (!roomKey) return ["all"];
    const hasNone = sessions.some((s) => {
      const d = splitScheduledAt(s.scheduledAt);
      return d && days.includes(d.date) && laneOf(s) === "none";
    });
    return [...roomKey.split(","), ...(hasNone ? ["none"] : []), "online"];
  }, [roomKey, sessions, days, laneOf]);
  const L = laneKeys.length;
  const laneName = (key: LaneKey) =>
    key === "online"
      ? "オンライン"
      : key === "none"
        ? "部屋なし"
        : (rooms.find((r) => r.id === key)?.name ?? "");
  const placeOf = (key: LaneKey): LessonPlace | undefined =>
    key === "all"
      ? undefined
      : key === "online"
        ? { format: "online", roomId: null }
        : { format: "offline", roomId: key === "none" ? null : key };
  const columns = days.flatMap((date, dayIndex) =>
    laneKeys.map((key, li) => ({ date, dayIndex, key, first: li === 0 }))
  );

  const placed = useMemo(
    () =>
      sessions
        .map((s) => {
          const d = splitScheduledAt(s.scheduledAt);
          if (!d) return null;
          const dayIndex = days.indexOf(d.date);
          if (dayIndex < 0) return null;
          const li = laneKeys.indexOf(laneOf(s));
          const start = minutesOf(d.time);
          return {
            session: s,
            col: dayIndex * laneKeys.length + Math.max(0, li),
            start,
            end: start + (s.duration ?? 60),
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .sort((a, b) => a.col - b.col || a.start - b.start || a.end - b.end),
    [sessions, days, laneKeys, laneOf]
  );

  // 同じ時間に重なる回は横に並べる（重ねると下の回が隠れる）
  const lanes = useMemo(() => {
    const out = new Map<string, { lane: number; of: number }>();
    let group: { id: string; lane: number }[] = [];
    let groupEnd = -1;
    let groupCol = -1;
    let laneEnds: number[] = [];
    const flush = () => {
      const of = Math.max(1, laneEnds.length);
      for (const g of group) out.set(g.id, { lane: g.lane, of });
      group = [];
      laneEnds = [];
    };
    for (const p of placed) {
      if (p.col !== groupCol || p.start >= groupEnd) {
        flush();
        groupCol = p.col;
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
  const fromHour = Math.min(
    DEFAULT_FROM,
    ...placed.map((p) => Math.floor(p.start / 60))
  );
  const toHour = Math.min(
    24,
    Math.max(DEFAULT_TO, ...placed.map((p) => Math.ceil(p.end / 60)))
  );
  const hours = Array.from(
    { length: toHour - fromHour },
    (_, i) => fromHour + i
  );
  const bodyHeight = hours.length * HOUR_PX;
  const fromMin = fromHour * 60;
  const toMin = toHour * 60;
  const topOf = (min: number) => ((min - fromMin) / 60) * HOUR_PX;

  const [op, setOp] = useState<Op | null>(null);
  // 保存が終わって表が読み直されるまで、動かした先・長さの見た目を残す（先に戻すと一瞬元の場所に戻る）
  const [pending, setPending] = useState<{
    id: string;
    col: number;
    start: number;
    duration: number;
  } | null>(null);
  // マウスで操作した直後の click を無視する（押して離すと click も来る）
  const swallowClickRef = useRef(false);
  const colRefs = useRef<(HTMLDivElement | null)[]>([]);

  /** 画面の座標 → 列（曜日×部屋）とます目のはじまり（分） */
  function locate(
    clientX: number,
    clientY: number
  ): { col: number; min: number } | null {
    // 消えた列（「部屋なし」が無くなった週）は React が null にする。今の列の数までだけ見る
    const cols = colRefs.current.slice(0, columns.length);
    let col = -1;
    let rect: DOMRect | null = null;
    for (let i = 0; i < cols.length; i++) {
      const r = cols[i]?.getBoundingClientRect();
      if (!r) continue;
      if (clientX >= r.left && clientX < r.right) {
        col = i;
        rect = r;
        break;
      }
    }
    if (col < 0 || !rect) {
      // 列の外へ出たら一番近い端の列
      const present = cols.map((el, i) => ({ el, i })).filter((c) => c.el);
      if (present.length === 0) return null;
      const first = present[0];
      const last = present[present.length - 1];
      const fr = first.el!.getBoundingClientRect();
      const pick = clientX < fr.left ? first : last;
      col = pick.i;
      rect = pick.el!.getBoundingClientRect();
    }
    const slot = Math.floor((clientY - rect.top) / SLOT_PX);
    const min =
      fromMin +
      Math.max(0, Math.min(slot, (toMin - fromMin) / SLOT_MIN - 1)) * SLOT_MIN;
    return { col, min };
  }

  // 操作中は画面全体でポインターを追う（列の外へ出ても続ける）
  const opRef = useRef(op);
  useEffect(() => {
    opRef.current = op;
  });
  const active = op !== null;
  useEffect(() => {
    if (!active) return;
    const onMove = (e: PointerEvent) => {
      const cur = opRef.current;
      if (!cur) return;
      if (cur.kind === "create") {
        const at = locate(e.clientX, e.clientY);
        if (at && at.min !== cur.cur) setOp({ ...cur, cur: at.min });
      } else if (cur.kind === "move") {
        const far =
          Math.abs(e.clientX - cur.startX) > DRAG_THRESHOLD_PX ||
          Math.abs(e.clientY - cur.startY) > DRAG_THRESHOLD_PX;
        if (!cur.moved && !far) return;
        const at = locate(e.clientX, e.clientY);
        if (!at) return;
        const duration = cur.session.duration ?? 60;
        const start = Math.max(
          fromMin,
          Math.min(
            at.min - cur.grab,
            toMin - Math.min(duration, toMin - fromMin)
          )
        );
        if (!cur.moved || start !== cur.start || at.col !== cur.col) {
          setOp({ ...cur, moved: true, start, col: at.col });
        }
      } else {
        const steps = Math.round((e.clientY - cur.startY) / SLOT_PX);
        const preview = Math.min(
          Math.max(SLOT_MIN, cur.from + steps * SLOT_MIN),
          cur.max
        );
        if (preview !== cur.preview) setOp({ ...cur, preview });
      }
    };
    const onUp = () => {
      const cur = opRef.current;
      setOp(null);
      if (!cur) return;
      if (cur.kind === "create") {
        const start = Math.min(cur.anchor, cur.cur);
        const end = Math.max(cur.anchor, cur.cur) + SLOT_MIN;
        const c = columns[cur.col];
        if (!c) return;
        // 1ます押しただけなら 60 分（前になぞった長さを残さない）
        onClickEmptySlot(
          c.date,
          hhmm(start),
          end - start > SLOT_MIN ? end - start : 60,
          placeOf(c.key)
        );
      } else if (cur.kind === "move") {
        if (!cur.moved) {
          onClickSession(cur.session);
          return;
        }
        const c = columns[cur.col];
        if (!c) return;
        const d = splitScheduledAt(cur.session.scheduledAt);
        const sameLane = laneOf(cur.session) === c.key;
        const same =
          d && d.date === c.date && minutesOf(d.time) === cur.start && sameLane;
        if (same) return;
        const id = cur.session.id;
        setPending({
          id,
          col: cur.col,
          start: cur.start,
          duration: cur.session.duration ?? 60,
        });
        void onMoveSession(
          cur.session,
          c.date,
          hhmm(cur.start),
          sameLane ? undefined : placeOf(c.key)
        ).finally(() => setPending((p) => (p?.id === id ? null : p)));
      } else if (cur.preview !== cur.from) {
        const pos = placed.find((p) => p.session.id === cur.session.id);
        const id = cur.session.id;
        if (pos)
          setPending({
            id,
            col: pos.col,
            start: pos.start,
            duration: cur.preview,
          });
        void onResizeSession(cur.session, cur.preview).finally(() =>
          setPending((p) => (p?.id === id ? null : p))
        );
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOp(null);
    };
    const onCancel = () => setOp(null);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
    };
    // 操作の始まりと終わりだけで付け外しする（中身は opRef で読む）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const nowJst = new Date(now + 9 * 3600_000);
  const nowMin = nowJst.getUTCHours() * 60 + nowJst.getUTCMinutes();
  const todayIndex = days.indexOf(today);
  const showNow = todayIndex >= 0 && nowMin >= fromMin && nowMin < toMin;

  const slots = Array.from(
    { length: hours.length * 2 },
    (_, i) => fromMin + i * SLOT_MIN
  );

  /** 回の今の見た目（動かしている途中・保存待ちはそちらを出す） */
  function shownPos(p: (typeof placed)[number]) {
    if (op?.kind === "move" && op.moved && op.session.id === p.session.id) {
      return {
        col: op.col,
        start: op.start,
        duration: p.session.duration ?? 60,
        lifted: true,
      };
    }
    if (op?.kind === "resize" && op.session.id === p.session.id) {
      return { col: p.col, start: p.start, duration: op.preview, lifted: true };
    }
    if (pending?.id === p.session.id) {
      return {
        col: pending.col,
        start: pending.start,
        duration: pending.duration,
        lifted: false,
      };
    }
    return {
      col: p.col,
      start: p.start,
      duration: p.session.duration ?? 60,
      lifted: false,
    };
  }

  const isMouse = (e: React.PointerEvent) =>
    e.pointerType === "mouse" && e.button === 0;

  return (
    // 横にも縦にもページの側（外の箱）で送る。ここで overflow を付けると見出しが貼り付かない
    <div
      className={cn(
        op && "select-none",
        op?.kind === "move" && op.moved && "cursor-grabbing"
      )}
    >
      <div
        className="grid"
        style={{
          gridTemplateColumns: `3.5rem repeat(${columns.length}, minmax(0, 1fr))`,
          // 列の幅は大きさに合わせるが、部屋の名前（「オンライン」）と生徒の名前が読める幅より狭くしない
          minWidth:
            56 +
            columns.length *
              Math.max(
                L > 1 ? 72 : 80,
                Math.round((L > 1 ? 84 : 120) * (zoom / 100))
              ),
        }}
      >
        <div className="bg-card sticky top-0 left-0 z-40" />
        {days.map((d, i) => {
          const isToday = d === today;
          return (
            <div
              key={d}
              className={cn(
                "sticky top-0 z-30 text-center text-sm",
                L > 1 ? "border-l-foreground/25 border-l-2" : "border-l",
                isToday ? "bg-foreground text-background" : "bg-card"
              )}
              style={{ gridColumn: `span ${L}` }}
            >
              <div className="py-2">
                <div className="font-bold">{WEEKDAYS[i]}</div>
                {!weekly && (
                  <div className={isToday ? "" : "text-muted-foreground"}>
                    {Number(d.slice(5, 7))}/{Number(d.slice(8, 10))}
                    {isToday && " 今日"}
                  </div>
                )}
              </div>
              {L > 1 && (
                <div
                  className="grid border-t text-xs"
                  style={{
                    gridTemplateColumns: `repeat(${L}, minmax(0, 1fr))`,
                  }}
                >
                  {laneKeys.map((key, li) => (
                    <div
                      key={key}
                      className={cn(
                        "truncate py-1",
                        !full ? "px-0.5 text-[11px]" : "px-1",
                        li > 0 && "border-l",
                        !isToday && "text-muted-foreground"
                      )}
                      title={laneName(key)}
                    >
                      {laneName(key)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {/* 本体。見出しの下で送るので、中の z-index が見出しの上へ出ないよう isolate */}
        <div
          className="bg-card text-muted-foreground sticky left-0 z-20 border-t text-[13px]"
          style={{ height: bodyHeight }}
        >
          {hours.map((h) => (
            <div
              key={h}
              className="px-2 pt-0.5 leading-none"
              style={{ height: HOUR_PX }}
            >
              {h}:00
            </div>
          ))}
        </div>
        {columns.map((c, colIndex) => {
          const d = c.date;
          const dayIndex = c.dayIndex;
          const lane = L > 1 ? laneName(c.key) : "";
          return (
            <div
              key={`${d}|${c.key}`}
              ref={(el) => {
                colRefs.current[colIndex] = el;
              }}
              data-col={`${d}|${c.key}`}
              className={cn(
                "relative isolate border-t",
                L > 1 && c.first
                  ? "border-l-foreground/25 border-l-2"
                  : "border-l",
                d === today && "bg-primary/[0.03]"
              )}
              style={{ height: bodyHeight }}
            >
              {slots.map((min) => {
                const time = hhmm(min);
                return (
                  <button
                    key={min}
                    type="button"
                    aria-label={
                      weekly
                        ? `${WEEKDAYS[dayIndex]}曜 ${time}${lane ? ` ${lane}` : ""}に毎週の授業を足す`
                        : `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日 ${time}${lane ? ` ${lane}` : ""}に授業を入れる`
                    }
                    data-slot-time={`${d}T${time}`}
                    className={cn(
                      "hover:bg-primary/5 absolute inset-x-0 cursor-default",
                      min % 60 === 0
                        ? "border-border border-t"
                        : "border-border/40 border-t border-dashed"
                    )}
                    style={{ top: topOf(min), height: SLOT_PX }}
                    onPointerDown={(e) => {
                      if (!isMouse(e)) return;
                      e.preventDefault();
                      swallowClickRef.current = true;
                      setOp({
                        kind: "create",
                        col: colIndex,
                        anchor: min,
                        cur: min,
                      });
                    }}
                    onClick={() => {
                      // マウスはなぞりの終わりで開く。タッチ・キーボードはここで開く
                      if (swallowClickRef.current) {
                        swallowClickRef.current = false;
                        return;
                      }
                      onClickEmptySlot(d, time, 60, placeOf(c.key));
                    }}
                  />
                );
              })}

              {/* なぞっている範囲 */}
              {op?.kind === "create" &&
                op.col === colIndex &&
                (() => {
                  const start = Math.min(op.anchor, op.cur);
                  const end = Math.max(op.anchor, op.cur) + SLOT_MIN;
                  return (
                    <div
                      className="border-primary bg-primary/10 text-primary pointer-events-none absolute inset-x-1 z-20 flex items-start overflow-hidden rounded-[10px] border-2 border-dashed px-2 py-1 text-sm font-bold"
                      style={{
                        top: topOf(start) + 1,
                        height: ((end - start) / 60) * HOUR_PX - 3,
                      }}
                    >
                      {hhmm(start)}〜{hhmm(end)}
                    </div>
                  );
                })()}

              {placed
                .filter((p) => shownPos(p).col === colIndex)
                .map((p) => {
                  const s = p.session;
                  const pos = shownPos(p);
                  const duration = pos.duration;
                  const tone = calendarTone(s);
                  const cancelled = s.status === "cancelled";
                  const scheduled = s.status === "scheduled";
                  const noTeacher = !s.teacherId && s.type !== "group_review";
                  const FormatIcon = s.format === "online" ? Video : MapPin;
                  // 動かしている途中は列の幅いっぱいで出す（並びの計算は元の場所のもの）
                  const lane =
                    pos.lifted || pending?.id === s.id
                      ? { lane: 0, of: 1 }
                      : (lanes.get(s.id) ?? { lane: 0, of: 1 });
                  const shown = {
                    ...s,
                    scheduledAt: `${d}T${hhmm(pos.start)}:00`,
                    duration,
                  };
                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      data-session-id={s.id}
                      onPointerDown={(e) => {
                        if (!isMouse(e)) return;
                        e.preventDefault();
                        swallowClickRef.current = true;
                        const at = locate(e.clientX, e.clientY);
                        setOp({
                          kind: "move",
                          session: s,
                          grab: at ? Math.max(0, at.min - p.start) : 0,
                          startX: e.clientX,
                          startY: e.clientY,
                          moved: false,
                          col: p.col,
                          start: p.start,
                        });
                      }}
                      onClick={() => {
                        if (swallowClickRef.current) {
                          swallowClickRef.current = false;
                          return;
                        }
                        onClickSession(s);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onClickSession(s);
                        }
                      }}
                      className={cn(
                        // 行は縮めない（縮むと名前の行が潰れて消える）。入らない行は下で切れる
                        "group absolute z-10 flex cursor-grab flex-col gap-px overflow-hidden leading-[1.35] [&>span]:shrink-0",
                        compact
                          ? "rounded-md px-1 py-0"
                          : !full
                            ? "rounded-lg px-1.5 py-0.5"
                            : "rounded-[10px] px-2 py-1",
                        cancelled ? "bg-muted text-muted-foreground" : tone.bg,
                        pos.lifted && "ring-primary/40 z-30 shadow-lg ring-2"
                      )}
                      style={{
                        top: topOf(pos.start) + 1,
                        height: (duration / 60) * HOUR_PX - 3,
                        left: `calc(${(lane.lane / lane.of) * 100}% + ${compact ? 2 : 4}px)`,
                        width: `calc(${100 / lane.of}% - ${compact ? 4 : 8}px)`,
                      }}
                    >
                      <span
                        className={cn(
                          "truncate font-bold",
                          compact
                            ? "text-[11px]"
                            : !full
                              ? "text-xs"
                              : "text-sm",
                          cancelled && "line-through"
                        )}
                      >
                        {s.type === "group_review"
                          ? s.theme || "グループ添削"
                          : s.studentName}
                      </span>
                      {/* 何の授業か（今日のテーマがあればそれ、無ければ種類） */}
                      <span
                        className={cn(
                          "truncate font-medium",
                          compact ? "text-[11px]" : "text-xs",
                          !cancelled && tone.fg
                        )}
                      >
                        {lessonNameOf(s)}
                      </span>
                      {!compact && (
                        <>
                          <span
                            className={cn(
                              "flex items-center gap-1 truncate text-xs",
                              !cancelled && tone.fg
                            )}
                          >
                            {!noTeacher && (
                              <FormatIcon
                                className="size-3 shrink-0"
                                aria-label={
                                  s.format === "online" ? "オンライン" : "対面"
                                }
                              />
                            )}
                            {duration === 60
                              ? lessonTimeRange(shown).split("〜")[0]
                              : lessonTimeRange(shown)}
                            {s.teacherName ? ` ${s.teacherName}` : ""}
                          </span>
                          {full && weekly ? (
                            <span
                              className={cn(
                                "truncate text-xs",
                                !cancelled && tone.fg
                              )}
                            >
                              {cancelled
                                ? "止めている"
                                : s.format === "online"
                                  ? "オンライン"
                                  : "対面"}
                            </span>
                          ) : null}
                          {!full ? null : weekly ? (
                            noTeacher && !cancelled ? (
                              <span className="self-start rounded-md bg-[#b42318] px-1.5 text-xs font-bold whitespace-nowrap text-white">
                                講師を決める
                              </span>
                            ) : null
                          ) : cancelled ? (
                            <span className="text-xs">欠席</span>
                          ) : noTeacher ? (
                            <span className="self-start rounded-md bg-[#b42318] px-1.5 text-xs font-bold whitespace-nowrap text-white">
                              講師を決める
                            </span>
                          ) : scheduled && s.type !== "group_review" ? (
                            s.prepPlan ? (
                              <span className={cn("truncate text-xs", tone.fg)}>
                                台本あり
                              </span>
                            ) : (
                              <span className="self-start rounded-md bg-[#b45309] px-1.5 text-xs font-bold whitespace-nowrap text-white">
                                準備まだ
                              </span>
                            )
                          ) : null}
                        </>
                      )}

                      {/* 下端をつまんで長さを変える（30分きざみ） */}
                      <div
                        data-resize-handle
                        className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize bg-black/20 opacity-0 transition-opacity group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => {
                          if (!isMouse(e)) return;
                          e.preventDefault();
                          e.stopPropagation();
                          swallowClickRef.current = true;
                          const cur = s.duration ?? 60;
                          setOp({
                            kind: "resize",
                            session: s,
                            startY: e.clientY,
                            from: cur,
                            preview: cur,
                            max: Math.min(600, toMin - p.start),
                          });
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
          );
        })}
      </div>
    </div>
  );
}

/** カレンダーの授業カードの色。白地の表の上で見分けられるよう、塗りつぶしにする */
function calendarTone(s: Pick<Session, "teacherId" | "isResearch" | "type">) {
  if (!s.teacherId && s.type !== "group_review") {
    return {
      bg: "bg-[#fdecea] text-[#8a1c0e] ring-1 ring-inset ring-[#b42318]/50 dark:bg-red-950 dark:text-red-100",
      fg: "text-[#8a1c0e] dark:text-red-200",
    };
  }
  if (s.type === "group_review") {
    return { bg: "bg-[#9a5b0b] text-white", fg: "text-white/90" };
  }
  if (s.isResearch) {
    return { bg: "bg-[#5b4bb7] text-white", fg: "text-white/90" };
  }
  return { bg: "bg-[#0f766e] text-white", fg: "text-white/90" };
}

/** 授業カードの2行目に出す「何の授業か」 */
function lessonNameOf(
  s: Pick<Session, "type" | "isResearch" | "prepPlan">
): string {
  if (s.type === "group_review") return "グループ添削";
  return s.prepPlan?.theme?.trim() || (s.isResearch ? "探究授業" : "面談");
}
