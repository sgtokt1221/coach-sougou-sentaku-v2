"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRight, Check, MapPin, Video } from "lucide-react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authFetch } from "@/lib/api/client";
import { SESSION_KIND_LABELS, typeResearchToKind } from "@/lib/types/session";
import type { Session } from "@/lib/types/session";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";
import {
  findClashes,
  lessonTimeOptions,
  splitScheduledAt,
  toScheduledAt,
} from "@/lib/sessions/schedule";
import {
  CalendarAdded,
  CalendarConnectLink,
  useGoogleCalendarConnected,
  ClashLines,
  clashMessages,
  roomFullLines,
  RoomPicker,
  useRooms,
  lessonChip,
  lessonControl,
  lessonFieldLabel,
  lessonStaffLabel,
  lessonTimeRange,
  lessonTone,
} from "@/components/admin/lesson-ui";

interface Props {
  session: Session | null;
  onClose: () => void;
  /** 保存・削除のあとに表を読み直す */
  onChanged: () => void;
  staff: TeacherListItem[];
  students: StudentListItem[];
  sessions: Session[];
}

const DURATIONS = [30, 45, 60, 90, 120, 150, 180];
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

type SaveState = "idle" | "saving" | "saved" | "error";

function dayLabel(date: string): string {
  const w = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${WEEKDAYS[w]})`;
}

/**
 * 予定を直す。変えた項目だけ自動で保存する（保存ボタンは無い）。
 * 日時は打ち終わりで保存し、生徒への「日時が変わりました」は閉じたときに1通だけ送る。
 */
export default function LessonEditDialog({
  session,
  onClose,
  onChanged,
  staff,
  students,
  sessions,
}: Props) {
  const router = useRouter();
  const [current, setCurrent] = useState<Session | null>(session);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 開いたときの日時。閉じるときに比べて、変わっていれば生徒へ1通
  const openedAtRef = useRef<string | null>(null);
  const openedDurationRef = useRef<number>(60);
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  /** 最後に保存できた回（閉じるときに開いたときの日時と比べる） */
  const latestRef = useRef<Session | null>(session);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 開いた回が替わったら入力を作り直す
  const [openedId, setOpenedId] = useState<string | null>(null);
  if ((session?.id ?? null) !== openedId) {
    setOpenedId(session?.id ?? null);
    setCurrent(session);
    const d = session ? splitScheduledAt(session.scheduledAt) : null;
    setDate(d?.date ?? "");
    setTime(d?.time ?? "");
    setSaveState("idle");
    setConfirmDelete(false);
  }
  useEffect(() => {
    openedAtRef.current = session?.scheduledAt ?? null;
    openedDurationRef.current = session?.duration ?? 60;
    latestRef.current = session;
    closingRef.current = false;
  }, [session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 保存は1本の列に並べる（日時の打ち直しと講師の変更が前後しないように） */
  function save(patch: Record<string, unknown>): Promise<boolean> {
    const id = current?.id;
    if (!id) return Promise.resolve(false);
    setSaveState("saving");
    const run = chainRef.current.then(async () => {
      try {
        const res = await authFetch(`/api/sessions/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          toast.error(data?.error ?? "保存できませんでした");
          setSaveState("error");
          return false;
        }
        const updated = (await res.json()) as Session;
        // 閉じるときの比較に使う。state の反映を待たずに控える（打ってすぐ閉じると古い値で比べた）
        latestRef.current = { ...(latestRef.current ?? updated), ...updated };
        setCurrent((c) => (c && c.id === updated.id ? { ...c, ...updated } : c));
        setSaveState("saved");
        onChanged();
        return true;
      } catch {
        toast.error("保存できませんでした。通信を確かめてください");
        setSaveState("error");
        return false;
      }
    });
    chainRef.current = run;
    return run;
  }

  /** 日時は打ち終わりで保存する */
  function scheduleDateTimeSave(nextDate: string, nextTime: string) {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void flushDateTime(nextDate, nextTime);
    }, 700);
  }

  async function flushDateTime(d = date, t = time) {
    const at = d && t ? toScheduledAt(d, t) : null;
    if (!at || !current || at === current.scheduledAt) return;
    await save({ scheduledAt: at });
  }

  // 閉じる処理は1回だけ（Esc の連打や準備を開くの2度押しで通知が2通にならないように）
  const closingRef = useRef(false);
  async function close() {
    if (closingRef.current) return;
    closingRef.current = true;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      await flushDateTime();
    }
    await chainRef.current;
    const opened = openedAtRef.current;
    const id = current?.id;
    // 最後に保存できた日時・長さと開いたときを比べる（保存に失敗した値では送らない）。
    // 生徒への通知（日時）と Google カレンダーの書き換え（日時・長さ）をここで1回だけ
    const saved = latestRef.current?.scheduledAt;
    const durationChanged = (latestRef.current?.duration ?? 60) !== openedDurationRef.current;
    if (id && opened && saved && (saved !== opened || durationChanged)) {
      void authFetch(`/api/sessions/${id}/schedule-changed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previousScheduledAt: opened }),
      }).catch(() => undefined);
    }
    onClose();
  }


  const calendarConnected = useGoogleCalendarConnected();
  const [addingCalendar, setAddingCalendar] = useState(false);
  async function addToCalendar() {
    if (!current) return;
    // 書きかけの日時を先に保存してから入れる（古い日時で招待が届かないように）
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      await flushDateTime();
    }
    await chainRef.current;
    setAddingCalendar(true);
    try {
      const res = await authFetch(`/api/admin/sessions/${current.id}/calendar-event`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "Google カレンダーに入れられませんでした");
        return;
      }
      setCurrent((c) => (c ? { ...c, calendarEventId: data.calendarEventId } : c));
      onChanged();
    } catch {
      toast.error("Google カレンダーに入れられませんでした");
    } finally {
      setAddingCalendar(false);
    }
  }

  async function remove() {
    if (!current) return;
    try {
      const res = await authFetch(`/api/sessions/${current.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      onChanged();
      onClose();
    } catch {
      toast.error("消せませんでした。通信を確かめてください");
    }
  }

  const student = students.find((s) => s.uid === current?.studentId);
  const pendingAt = date && time ? toScheduledAt(date, time) : null;
  const rooms = useRooms();
  const clashes = useMemo(() => {
    if (!current || !pendingAt) return [];
    const slot = { scheduledAt: pendingAt, duration: current.duration ?? 60 };
    return [
      ...clashMessages(
        findClashes(
          slot,
          { teacherId: current.teacherId, studentId: current.studentId, excludeId: current.id },
          sessions
        ),
        staff.find((t) => t.uid === current.teacherId)?.displayName ?? current.teacherName ?? "講師",
        current.studentName || "生徒"
      ),
      ...(current.format === "online" ? [] : roomFullLines(slot, current.roomId, rooms, sessions, current.id)),
    ];
  }, [current, pendingAt, sessions, staff, rooms]);

  if (!current) {
    return <Dialog open={false} />;
  }

  const tone = lessonTone(current);
  const noTeacher = !current.teacherId;
  const kindLabel = SESSION_KIND_LABELS[typeResearchToKind(current.type, current.isResearch)];
  const d = splitScheduledAt(current.scheduledAt);
  const formatLocked = current.status !== "scheduled";
  const durations = DURATIONS.includes(current.duration ?? 60)
    ? DURATIONS
    : [...DURATIONS, current.duration ?? 60].sort((a, b) => a - b);
  // 講師の候補に今の講師がいない（別の塾へ移った等）ときも、今の値は出しておく
  const staffOptions =
    current.teacherId && !staff.some((t) => t.uid === current.teacherId)
      ? [...staff, { uid: current.teacherId, displayName: current.teacherName, email: "", studentCount: 0, createdAt: "" }]
      : staff;

  return (
    <Dialog
      open={session !== null}
      onOpenChange={(o) => {
        if (!o) void close();
      }}
    >
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-lg" showCloseButton>
        <div className={cn("flex items-start gap-3 px-5 pt-5 pb-4", tone.bg)}>
          <div className="min-w-0 flex-1 space-y-1">
            <DialogTitle className="text-xl font-bold">{current.studentName || "グループ"}</DialogTitle>
            <p className={cn("text-sm", tone.fg)}>
              {d ? `${dayLabel(d.date)} ${lessonTimeRange(current)}` : ""}・{kindLabel}
            </p>
          </div>
          {noTeacher && (
            <span className="mr-8 shrink-0 rounded-lg bg-[#b42318] px-2.5 py-1 text-sm font-bold text-white">
              講師を決める
            </span>
          )}
        </div>
        <DialogBody className="space-y-4 px-5 py-5">
          <div className="space-y-1.5">
            <label htmlFor="edit-teacher" className={lessonFieldLabel}>
              講師
            </label>
            <select
              id="edit-teacher"
              className={cn(lessonControl, noTeacher && "border-2 border-[#b42318]")}
              value={current.teacherId ?? ""}
              onChange={(e) => {
                const v = e.target.value;
                setCurrent({ ...current, teacherId: v });
                void save({ teacherId: v });
              }}
            >
              <option value="">選ぶ</option>
              {staffOptions.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {lessonStaffLabel(t, student?.assignedTeacherIds)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="edit-date" className={lessonFieldLabel}>
                日
              </label>
              <input
                id="edit-date"
                type="date"
                className={cn(lessonControl, "px-2")}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  scheduleDateTimeSave(e.target.value, time);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-time" className={lessonFieldLabel}>
                はじまり
              </label>
              <select
                id="edit-time"
                className={cn(lessonControl, "px-2")}
                value={time}
                onChange={(e) => {
                  setTime(e.target.value);
                  scheduleDateTimeSave(date, e.target.value);
                }}
              >
                {lessonTimeOptions(time).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="edit-duration" className={lessonFieldLabel}>
                長さ
              </label>
              <select
                id="edit-duration"
                className={cn(lessonControl, "px-2")}
                value={current.duration ?? 60}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setCurrent({ ...current, duration: v });
                  void save({ duration: v });
                }}
              >
                {durations.map((n) => (
                  <option key={n} value={n}>
                    {n}分
                  </option>
                ))}
              </select>
            </div>
          </div>
          <ClashLines lines={clashes} />

          {current.type !== "group_review" && (
            <div className="space-y-1.5">
              <span className={lessonFieldLabel}>やり方</span>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ["offline", "対面", MapPin],
                    ["online", "オンライン", Video],
                  ] as const
                ).map(([f, label, Icon]) => {
                  const on = (current.format ?? "offline") === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={on}
                      disabled={formatLocked && !on}
                      className={lessonChip(on)}
                      onClick={() => {
                        if (on) return;
                        setCurrent({ ...current, format: f, roomId: f === "online" ? null : current.roomId });
                        void save({ format: f });
                      }}
                    >
                      <Icon className="size-4" />
                      {label}
                    </button>
                  );
                })}
              </div>
              {(current.format ?? "offline") === "offline" && (
                <RoomPicker
                  rooms={rooms}
                  value={current.roomId ?? null}
                  onChange={(v) => {
                    setCurrent({ ...current, roomId: v });
                    void save({ roomId: v });
                  }}
                />
              )}
              {current.calendarEventId ? (
                <CalendarAdded />
              ) : (current.format ?? "offline") === "online" && current.status === "scheduled" ? (
                calendarConnected === false ? (
                  <CalendarConnectLink />
                ) : calendarConnected ? (
                  <Button
                    variant="outline"
                    className="h-12 w-full rounded-xl text-base"
                    disabled={addingCalendar}
                    onClick={() => void addToCalendar()}
                  >
                    Google カレンダーに入れて生徒を招く
                  </Button>
                ) : null
              ) : null}
            </div>
          )}

          <p className="flex h-5 items-center gap-1.5 text-sm" role="status">
            {saveState === "saving" && <span className="text-muted-foreground">保存しています</span>}
            {saveState === "saved" && (
              <span className="flex items-center gap-1.5 text-[#0b5a53] dark:text-teal-300">
                <Check className="size-4" />
                保存しました
              </span>
            )}
            {saveState === "error" && <span className="text-[#b42318]">保存できませんでした</span>}
          </p>
        </DialogBody>
        <DialogFooter className="mx-0 mb-0 flex-row items-center gap-2.5 px-5 [&>button]:w-auto">
          {confirmDelete ? (
            <>
              <Button variant="destructive" className="h-11 rounded-xl" onClick={() => void remove()}>
                消す
              </Button>
              <Button variant="ghost" className="h-11 rounded-xl" onClick={() => setConfirmDelete(false)}>
                やめる
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              className="h-11 rounded-xl px-2 font-medium text-[#b42318] hover:text-[#b42318]"
              onClick={() => setConfirmDelete(true)}
            >
              この回を消す
            </Button>
          )}
          <span className="flex-1" />
          <Button
            className="h-12 rounded-xl px-5 text-base font-bold"
            onClick={() => {
              const id = current.id;
              void close().then(() => router.push(`/admin/sessions/${id}`));
            }}
          >
            準備を開く
            <ArrowRight className="size-4" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
