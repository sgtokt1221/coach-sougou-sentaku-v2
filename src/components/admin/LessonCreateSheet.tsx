"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, MapPin, Video } from "lucide-react";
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
import { kindToTypeResearch, parseScheduledAt } from "@/lib/types/session";
import type { Session } from "@/lib/types/session";
import type { StudentListItem, TeacherListItem } from "@/lib/types/admin";
import { overlaps, splitScheduledAt, toScheduledAt } from "@/lib/sessions/schedule";

/** 開くときに決まっていること（表の空き枠・生徒のドロップ・ボタン） */
export interface LessonCreateInitial {
  date?: string;
  time?: string;
  studentId?: string;
}

interface Props {
  open: boolean;
  initial: LessonCreateInitial | null;
  onClose: () => void;
  /** 入れた回。goPrep は「入れて準備へ」を押したとき */
  onCreated: (session: Session, goPrep: boolean) => void;
  students: StudentListItem[];
  staff: TeacherListItem[];
  sessions: Session[];
}

type Kind = "general" | "research";
type Format = "offline" | "online";

interface Form {
  studentId: string;
  date: string;
  time: string;
  duration: number;
  teacherId: string;
  kind: Kind;
  format: Format;
  notes: string;
}

const EMPTY: Form = {
  studentId: "",
  date: "",
  time: "",
  duration: 60,
  teacherId: "",
  kind: "general",
  format: "offline",
  notes: "",
};

const DURATIONS = [60, 90, 120];

/** はじまりの候補（30分きざみ 8:00〜22:00） */
const TIME_OPTIONS = Array.from({ length: 29 }, (_, i) => {
  const m = 8 * 60 + i * 30;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
});

function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function endTime(time: string, duration: number): string {
  const [h, m] = time.split(":").map(Number);
  const t = h * 60 + m + duration;
  return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

const fieldLabel = "text-sm font-bold text-foreground/80";
const control =
  "h-12 w-full rounded-xl border border-input bg-background px-3 text-base";

function chip(on: boolean) {
  return cn(
    "flex h-12 items-center justify-center gap-2 rounded-xl text-base transition-colors",
    on
      ? "bg-foreground font-bold text-background"
      : "border border-input bg-background hover:bg-muted"
  );
}

export default function LessonCreateSheet({
  open,
  initial,
  onClose,
  onCreated,
  students,
  staff,
  sessions,
}: Props) {
  const [form, setForm] = useState<Form>(EMPTY);
  const [submitting, setSubmitting] = useState(false);
  const requestIdRef = useRef<string>(newRequestId());

  // 書きかけは閉じても残す（入れたら消す）。入力はすべて自動で残す決まり
  const draft = usePersistentDraft<Form>({
    key: "admin:lesson-create",
    value: form,
    onRestore: (d) => setForm({ ...EMPTY, ...d }),
    hasContent: (d) => !!d.studentId || !!d.notes,
  });

  const self = staff.find((s) => s.isSelf);
  const defaultTeacherFor = (studentId: string): string => {
    const st = students.find((s) => s.uid === studentId);
    const assigned = (st?.assignedTeacherIds ?? []).find((id) =>
      staff.some((t) => t.uid === id)
    );
    return assigned ?? self?.uid ?? "";
  };

  // 開いたとき: 表の枠の日時・ドロップした生徒を書きかけに重ねる（開くたびに1回）
  const [appliedInitial, setAppliedInitial] = useState<LessonCreateInitial | null>(null);
  if (open && initial && initial !== appliedInitial) {
    setAppliedInitial(initial);
    const next = { ...form };
    if (initial.date) next.date = initial.date;
    if (initial.time !== undefined) next.time = initial.time;
    if (initial.studentId && initial.studentId !== form.studentId) {
      next.studentId = initial.studentId;
      next.teacherId = defaultTeacherFor(initial.studentId);
    }
    setForm(next);
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const student = students.find((s) => s.uid === form.studentId);
  const scheduledAt = form.date && form.time ? toScheduledAt(form.date, form.time) : null;

  // 生徒の横の一行: 学年・志望・前回
  const studentLine = useMemo(() => {
    if (!student) return "";
    const parts: string[] = [];
    if (student.isRonin) parts.push("既卒");
    else if (student.grade) parts.push(`高${student.grade}`);
    const uni = student.resolvedUniversities?.[0];
    if (uni) parts.push(`${uni.universityName} ${uni.facultyName}`);
    else if (student.targetUniversities[0]) parts.push(student.targetUniversities[0]);
    const now = Date.now();
    const last = sessions
      .filter(
        (s) =>
          s.studentId === student.uid &&
          s.status !== "cancelled" &&
          parseScheduledAt(s.scheduledAt) < now
      )
      .sort((a, b) => parseScheduledAt(b.scheduledAt) - parseScheduledAt(a.scheduledAt))[0];
    if (last) {
      const d = splitScheduledAt(last.scheduledAt);
      if (d) parts.push(`前回 ${Number(d.date.slice(5, 7))}/${Number(d.date.slice(8, 10))}`);
    }
    return parts.join("・");
  }, [student, sessions]);

  // 重なり: 講師と生徒それぞれ。止めはせず、赤で出す
  const clashes = useMemo(() => {
    if (!scheduledAt) return [];
    const slot = { scheduledAt, duration: form.duration };
    const out: string[] = [];
    const live = sessions.filter((s) => s.status !== "cancelled");
    const range = (s: Session) => {
      const d = splitScheduledAt(s.scheduledAt);
      return d ? `${d.time}〜${endTime(d.time, s.duration ?? 60)}` : "";
    };
    if (form.teacherId) {
      const hit = live.find((s) => s.teacherId === form.teacherId && overlaps(slot, s));
      if (hit) {
        const name = staff.find((t) => t.uid === form.teacherId)?.displayName ?? "講師";
        out.push(`${name}は ${range(hit)} に${hit.studentName || "別"}の授業があります`);
      }
    }
    if (form.studentId) {
      const hit = live.find((s) => s.studentId === form.studentId && overlaps(slot, s));
      if (hit) {
        out.push(`${student?.displayName ?? "生徒"}は ${range(hit)} に授業があります`);
      }
    }
    return out;
  }, [scheduledAt, form.duration, form.teacherId, form.studentId, sessions, staff, student]);

  const timeOptions = form.time && !TIME_OPTIONS.includes(form.time)
    ? [...TIME_OPTIONS, form.time].sort()
    : TIME_OPTIONS;

  const staffLabel = (t: TeacherListItem) => {
    const parts: string[] = [];
    if (t.role === "admin") parts.push(t.isSelf ? "管理者・自分" : "管理者");
    else if (t.isSelf) parts.push("自分");
    const assigned = student?.assignedTeacherIds?.includes(t.uid);
    return `${t.displayName || "名前なし"}${parts.length ? `（${parts.join("・")}）` : ""}${assigned ? "・担当" : ""}`;
  };

  const canSubmit = !!form.studentId && !!scheduledAt && !submitting;

  async function submit(goPrep: boolean) {
    if (!canSubmit || !scheduledAt) return;
    setSubmitting(true);
    const { type, isResearch } = kindToTypeResearch(form.kind);
    try {
      const res = await authFetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId: form.studentId,
          scheduledAt,
          duration: form.duration,
          teacherId: form.teacherId,
          type,
          isResearch,
          format: form.format,
          notes: form.notes.trim() || undefined,
          clientRequestId: requestIdRef.current,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        // 断られた（権限・入力）ときは同じ要求をくり返しても通らない
        if (res.status >= 400 && res.status < 500) {
          toast.error(data?.error ?? "入れられませんでした");
          return;
        }
        throw new Error(data?.error ?? "入れられませんでした");
      }
      const created = (await res.json()) as Session;
      requestIdRef.current = newRequestId();
      setForm(EMPTY);
      await draft.clearDraft();
      onCreated(created, goPrep);
    } catch {
      // 通信の失敗は同じ要求IDで「もう一度」。二重にはならない
      toast.error("入れられませんでした。通信を確かめてください", {
        action: { label: "もう一度", onClick: () => void submit(goPrep) },
        duration: 15000,
      });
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
          <DialogTitle className="text-xl">授業を入れる</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <div className="space-y-1.5">
            <label htmlFor="lesson-student" className={fieldLabel}>
              生徒
            </label>
            <select
              id="lesson-student"
              className={control}
              value={form.studentId}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  studentId: e.target.value,
                  teacherId: defaultTeacherFor(e.target.value),
                }))
              }
            >
              <option value="">選ぶ</option>
              {students.map((s) => (
                <option key={s.uid} value={s.uid}>
                  {s.displayName}
                </option>
              ))}
            </select>
            {studentLine && <p className="text-sm text-muted-foreground">{studentLine}</p>}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label htmlFor="lesson-date" className={fieldLabel}>
                日
              </label>
              <input
                id="lesson-date"
                type="date"
                className={control}
                value={form.date}
                onChange={(e) => set("date", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="lesson-time" className={fieldLabel}>
                はじまり
              </label>
              <select
                id="lesson-time"
                className={control}
                value={form.time}
                onChange={(e) => set("time", e.target.value)}
              >
                <option value="">選ぶ</option>
                {timeOptions.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <span className={fieldLabel}>長さ</span>
              <div className="flex gap-1.5">
                {DURATIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={form.duration === n}
                    className={cn(chip(form.duration === n), "flex-1 text-sm")}
                    onClick={() => set("duration", n)}
                  >
                    {n}分
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lesson-teacher" className={fieldLabel}>
              講師
            </label>
            <select
              id="lesson-teacher"
              className={control}
              value={form.teacherId}
              onChange={(e) => set("teacherId", e.target.value)}
            >
              <option value="">まだ決めない</option>
              {staff.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {staffLabel(t)}
                </option>
              ))}
            </select>
            {clashes.map((c) => (
              <p
                key={c}
                className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-950 dark:text-red-200"
              >
                {c}
              </p>
            ))}
          </div>

          <div className="space-y-1.5">
            <span className={fieldLabel}>種類</span>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["general", "面談"],
                  ["research", "探究授業"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={form.kind === k}
                  className={cn(chip(form.kind === k), "px-4")}
                  onClick={() => set("kind", k)}
                >
                  {label}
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
          </div>

          <div className="space-y-1.5">
            <label htmlFor="lesson-notes" className={fieldLabel}>
              メモ
            </label>
            <textarea
              id="lesson-notes"
              rows={3}
              className="w-full resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-base"
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>
        </DialogBody>
        <DialogFooter className="flex-row gap-2.5 [&>button]:w-auto">
          <Button
            variant="outline"
            className="h-12 rounded-xl px-5"
            disabled={!canSubmit}
            onClick={() => void submit(false)}
          >
            入れる
          </Button>
          <Button
            className="h-12 flex-1 rounded-xl text-base font-bold"
            disabled={!canSubmit}
            onClick={() => void submit(true)}
          >
            入れて準備へ
            <ArrowRight className="size-4" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
