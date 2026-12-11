"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { MapPin, Video } from "lucide-react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { authFetch } from "@/lib/api/client";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { addDays, addMinutesToTime, lessonTimeOptions } from "@/lib/sessions/schedule";
import type { Session } from "@/lib/types/session";
import type { Room } from "@/lib/types/room";
import type { RecurringClassTemplate } from "@/lib/types/recurring-class";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";
import {
  lessonChip as chip,
  lessonControl as control,
  lessonFieldLabel as fieldLabel,
  lessonStaffLabel,
  lessonTone,
  ClashLines,
  roomFullLines,
  RoomPicker,
  useRooms,
} from "@/components/admin/lesson-ui";

/** 曜日（月始まりの並び。値は 0=日 .. 6=土） */
export const RECURRING_WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: "月" },
  { value: 2, label: "火" },
  { value: 3, label: "水" },
  { value: 4, label: "木" },
  { value: 5, label: "金" },
  { value: 6, label: "土" },
  { value: 0, label: "日" },
];
export const weekdayLabel = (w: number) => RECURRING_WEEKDAYS.find((d) => d.value === w)?.label ?? "";

/** 曜日の表に並べるための週（月曜）。日付は画面に出さない */
export const REF_MONDAY = "2001-01-01";
export const dateOfWeekday = (w: number) => addDays(REF_MONDAY, w === 0 ? 6 : w - 1);
export const weekdayOfDate = (date: string) => {
  const i = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${REF_MONDAY}T00:00:00Z`)) / 86_400_000);
  return i === 6 ? 0 : i + 1;
};

/** 毎週の授業を表の回の形にする（止めている登録は cancelled） */
export function templateAsSession(t: RecurringClassTemplate): Session {
  return {
    id: t.id,
    studentId: t.studentId,
    studentName: t.studentName,
    teacherId: t.teacherId ?? "",
    teacherName: t.teacherName ?? "",
    type: "general",
    isResearch: t.isResearch === true,
    status: t.active === false ? "cancelled" : "scheduled",
    format: t.format,
    roomId: t.roomId ?? null,
    scheduledAt: `${dateOfWeekday(t.weekday)}T${t.startTime}:00`,
    duration: t.duration ?? 60,
  } as Session;
}

/** 同じ曜日・時間に同じ部屋の毎週の授業が定員を超えるとき */
function weeklyRoomFull(form: Form, rooms: Room[], templates: RecurringClassTemplate[], excludeId?: string) {
  if (form.format === "online" || !form.roomId) return [];
  return roomFullLines(
    { scheduledAt: `${dateOfWeekday(form.weekday)}T${form.time}:00`, duration: form.duration },
    form.roomId,
    rooms,
    templates.map(templateAsSession),
    excludeId
  );
}

const DURATIONS = [60, 90, 120];

/** 足すときに決まっていること（表でなぞった曜日・時刻・長さ、生徒の「毎週を決める」） */
export interface RecurringCreateInitial {
  weekday?: number;
  time?: string;
  duration?: number;
  studentId?: string;
  /** 表の部屋の列で押したときのやり方と部屋 */
  format?: "online" | "offline";
  roomId?: string | null;
}

export type RecurringDialogTarget =
  | { mode: "create"; initial: RecurringCreateInitial }
  | { mode: "edit"; template: RecurringClassTemplate };

interface Form {
  studentId: string;
  teacherId: string;
  weekday: number;
  time: string;
  duration: number;
  research: boolean;
  format: "online" | "offline";
  /** 部屋（空は部屋なし）。対面のときだけ */
  roomId: string;
}

const EMPTY: Form = {
  studentId: "",
  teacherId: "",
  weekday: 1,
  time: "17:00",
  duration: 60,
  research: false,
  format: "offline",
  roomId: "",
};

interface Props {
  target: RecurringDialogTarget | null;
  onClose: () => void;
  /** 登録が変わった（読み直す） */
  onChanged: () => void;
  students: StudentListItem[];
  staff: TeacherListItem[];
  /** 定員を比べる相手（今の毎週の授業） */
  templates: RecurringClassTemplate[];
}

/**
 * 毎週の授業を足す・直す。足すときは書きかけを残し、直すときは変えた項目をその場で保存する。
 * 登録を直しても、もう作った回は変えない（変えるのは次に作る回から）。
 */
export default function RecurringLessonDialog({ target, onClose, onChanged, students, staff, templates }: Props) {
  if (target?.mode === "edit") {
    return (
      <EditDialog
        key={target.template.id}
        template={target.template}
        onClose={onClose}
        onChanged={onChanged}
        students={students}
        staff={staff}
        templates={templates}
      />
    );
  }
  return (
    <CreateDialog
      initial={target?.mode === "create" ? target.initial : null}
      onClose={onClose}
      onChanged={onChanged}
      students={students}
      staff={staff}
      templates={templates}
    />
  );
}

function useDefaultTeacher(students: StudentListItem[], staff: TeacherListItem[]) {
  const self = staff.find((s) => s.isSelf);
  return (studentId: string): string => {
    const st = students.find((s) => s.uid === studentId);
    const assigned = (st?.assignedTeacherIds ?? []).find((id) => staff.some((t) => t.uid === id));
    return assigned ?? self?.uid ?? "";
  };
}

/** 曜日・はじまり・長さ・講師・種類・やり方（足すと直すで同じ並び） */
function Fields({
  form,
  set,
  idPrefix,
  staff,
  assignedIds,
  rooms,
}: {
  form: Form;
  set: <K extends keyof Form>(k: K, v: Form[K]) => void;
  idPrefix: string;
  staff: TeacherListItem[];
  assignedIds?: string[];
  rooms: Room[];
}) {
  return (
    <>
      <div className="space-y-1.5">
        <span className={fieldLabel}>曜日</span>
        <div className="grid grid-cols-7 gap-1.5">
          {RECURRING_WEEKDAYS.map((d) => (
            <button
              key={d.value}
              type="button"
              aria-pressed={form.weekday === d.value}
              className={chip(form.weekday === d.value)}
              onClick={() => set("weekday", d.value)}
            >
              {d.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${idPrefix}-time`} className={fieldLabel}>
            はじまり
          </label>
          <select
            id={`${idPrefix}-time`}
            className={control}
            value={form.time}
            onChange={(e) => set("time", e.target.value)}
          >
            {lessonTimeOptions(form.time).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <span className={fieldLabel}>長さ</span>
          <div className="flex gap-1.5">
            {(DURATIONS.includes(form.duration) ? DURATIONS : [...DURATIONS, form.duration].sort((x, y) => x - y)).map(
              (n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={form.duration === n}
                  className={cn(chip(form.duration === n), "flex-1 text-sm")}
                  onClick={() => set("duration", n)}
                >
                  {n}分
                </button>
              )
            )}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-teacher`} className={fieldLabel}>
          講師
        </label>
        <select
          id={`${idPrefix}-teacher`}
          className={control}
          value={form.teacherId}
          onChange={(e) => set("teacherId", e.target.value)}
        >
          <option value="">まだ決めない</option>
          {staff.map((t) => (
            <option key={t.uid} value={t.uid}>
              {lessonStaffLabel(t, assignedIds)}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <span className={fieldLabel}>種類</span>
        <div className="flex gap-2">
          {[
            { v: false, label: "面談" },
            { v: true, label: "探究授業" },
          ].map((k) => (
            <button
              key={k.label}
              type="button"
              aria-pressed={form.research === k.v}
              className={cn(chip(form.research === k.v), "px-4")}
              onClick={() => set("research", k.v)}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className={fieldLabel}>やり方</span>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={form.format === "offline"}
            className={chip(form.format === "offline")}
            onClick={() => set("format", "offline")}
          >
            <MapPin className="size-4" />
            対面
          </button>
          <button
            type="button"
            aria-pressed={form.format === "online"}
            className={chip(form.format === "online")}
            onClick={() => set("format", "online")}
          >
            <Video className="size-4" />
            オンライン
          </button>
        </div>
        {form.format === "offline" && (
          <RoomPicker rooms={rooms} value={form.roomId || null} onChange={(v) => set("roomId", v ?? "")} />
        )}
      </div>
    </>
  );
}

function CreateDialog({
  initial,
  onClose,
  onChanged,
  students,
  staff,
  templates,
}: {
  initial: RecurringCreateInitial | null;
  onClose: () => void;
  onChanged: () => void;
  students: StudentListItem[];
  staff: TeacherListItem[];
  templates: RecurringClassTemplate[];
}) {
  const open = initial !== null;
  const rooms = useRooms();
  const [form, setForm] = useState<Form>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const defaultTeacherFor = useDefaultTeacher(students, staff);

  // 書きかけは閉じても残す（足したら消す）
  const draft = usePersistentDraft<Form>({
    key: "admin:recurring-create",
    value: form,
    onRestore: (d) => setForm({ ...EMPTY, ...d }),
    hasContent: (d) => !!d.studentId,
  });

  // 開いたときの曜日・時刻・生徒を入れる（同じ initial は一度だけ）
  const [appliedInitial, setAppliedInitial] = useState<RecurringCreateInitial | null>(null);
  if (open && initial && initial !== appliedInitial) {
    setAppliedInitial(initial);
    const next = { ...form };
    if (initial.weekday !== undefined) next.weekday = initial.weekday;
    if (initial.time) next.time = initial.time;
    if (initial.duration) next.duration = initial.duration;
    if (initial.format) next.format = initial.format;
    if (initial.roomId !== undefined) next.roomId = initial.roomId ?? "";
    if (initial.studentId && initial.studentId !== form.studentId) {
      next.studentId = initial.studentId;
      next.teacherId = defaultTeacherFor(initial.studentId);
    }
    setForm(next);
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const student = students.find((s) => s.uid === form.studentId);

  async function submit() {
    if (!form.studentId || submitting) return;
    setSubmitting(true);
    try {
      const res = await authFetch("/api/admin/recurring-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: form.studentId,
          teacherId: form.teacherId,
          weekday: form.weekday,
          startTime: form.time,
          duration: form.duration,
          isResearch: form.research,
          format: form.format,
          // 書きかけに残った部屋が消されていたら送らない
          roomId: form.format === "offline" && rooms.some((r) => r.id === form.roomId) ? form.roomId : null,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.error ?? "足せませんでした");
        return;
      }
      await draft.clearDraft();
      setForm(EMPTY);
      onChanged();
      onClose();
    } catch {
      toast.error("足せませんでした");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          void draft.saveNow();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-xl">毎週の授業を足す</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="recurring-student" className={fieldLabel}>
              生徒
            </label>
            <select
              id="recurring-student"
              className={control}
              value={form.studentId}
              onChange={(e) =>
                setForm((f) => ({ ...f, studentId: e.target.value, teacherId: defaultTeacherFor(e.target.value) }))
              }
            >
              <option value="">選ぶ</option>
              {students.map((s) => (
                <option key={s.uid} value={s.uid}>
                  {s.displayName}
                </option>
              ))}
            </select>
          </div>
          <Fields
            form={form}
            set={set}
            idPrefix="recurring"
            staff={staff}
            assignedIds={student?.assignedTeacherIds}
            rooms={rooms}
          />
          <ClashLines lines={weeklyRoomFull(form, rooms, templates)} />
        </DialogBody>
        <DialogFooter className="flex-row [&>button]:w-auto">
          <Button
            className="h-12 flex-1 rounded-xl text-base font-bold"
            disabled={!form.studentId || submitting}
            onClick={() => void submit()}
          >
            毎週 {weekdayLabel(form.weekday)}曜 {form.time} に足す
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function toForm(t: RecurringClassTemplate): Form {
  return {
    studentId: t.studentId,
    teacherId: t.teacherId ?? "",
    weekday: t.weekday,
    time: t.startTime,
    duration: t.duration ?? 60,
    research: t.isResearch === true,
    format: t.format === "online" ? "online" : "offline",
    roomId: t.format === "online" ? "" : (t.roomId ?? ""),
  };
}

const PATCH_KEY: Record<Exclude<keyof Form, "studentId">, string> = {
  teacherId: "teacherId",
  weekday: "weekday",
  time: "startTime",
  duration: "duration",
  research: "isResearch",
  format: "format",
  roomId: "roomId",
};

function EditDialog({
  template,
  onClose,
  onChanged,
  students,
  staff,
  templates,
}: {
  template: RecurringClassTemplate;
  onClose: () => void;
  onChanged: () => void;
  students: StudentListItem[];
  staff: TeacherListItem[];
  templates: RecurringClassTemplate[];
}) {
  const rooms = useRooms();
  const [current, setCurrent] = useState(template);
  const [form, setForm] = useState<Form>(() => toForm(template));
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 保存は順に1つずつ（速く押しても前の保存を追い越さない）
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  const student = students.find((s) => s.uid === template.studentId);

  function save(body: Record<string, unknown>) {
    chainRef.current = chainRef.current.then(async () => {
      try {
        const res = await authFetch(`/api/admin/recurring-templates?id=${template.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          toast.error(data?.error ?? "保存できませんでした");
          return;
        }
        setCurrent(data as RecurringClassTemplate);
        onChanged();
      } catch {
        toast.error("保存できませんでした");
      }
    });
    return chainRef.current;
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    // オンラインにすると部屋は外れる（サーバーも外す）
    setForm((f) => ({ ...f, [k]: v, ...(k === "format" && v === "online" ? { roomId: "" } : {}) }));
    if (k !== "studentId") void save({ [PATCH_KEY[k as Exclude<keyof Form, "studentId">]]: v });
  };

  async function close() {
    await chainRef.current;
    onClose();
  }

  async function remove() {
    await chainRef.current;
    try {
      const res = await authFetch(`/api/admin/recurring-templates?id=${template.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      onChanged();
      onClose();
    } catch {
      toast.error("消せませんでした");
    }
  }

  const tone = lessonTone({ teacherId: form.teacherId, isResearch: form.research, type: "general" });
  const stopped = current.active === false;

  return (
    <Dialog open onOpenChange={(o) => !o && void close()}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton>
        <DialogHeader className={cn("px-5 pt-5 pb-4", stopped ? "bg-muted" : tone.bg)}>
          <DialogTitle className="text-xl">{template.studentName || "生徒"}</DialogTitle>
          <p className={cn("text-sm", stopped ? "text-muted-foreground" : tone.fg)}>
            {stopped ? "止めている・" : ""}毎週 {weekdayLabel(form.weekday)}曜 {form.time}〜
            {addMinutesToTime(form.time, form.duration)}・{form.research ? "探究授業" : "面談"}
          </p>
        </DialogHeader>
        <DialogBody className="space-y-5 px-5 py-5">
          <Fields
            form={form}
            set={set}
            idPrefix="recurring-edit"
            staff={staff}
            assignedIds={student?.assignedTeacherIds}
            rooms={rooms}
          />
          <ClashLines lines={weeklyRoomFull(form, rooms, templates, template.id)} />
          <Button
            variant="outline"
            className="h-12 w-full rounded-xl text-base"
            onClick={() => void save({ active: stopped })}
          >
            {stopped ? "毎週を再開する" : "毎週を止める"}
          </Button>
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
              この毎週を消す
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
