// src/lib/types/recurring-class.ts
import type { SessionType } from "@/lib/types/session";

/**
 * 毎週の授業（定期授業）の登録。Firestore: recurringClassTemplates/{id}
 * ここから毎月の回を作る。作った回には recurringTemplateId / occurrenceDate を付ける。
 */
export interface RecurringClassTemplate {
  id: string;
  studentId: string;
  studentName: string;
  /** 空なら講師を決めていない（作った回に「講師を決める」が出る） */
  teacherId: string;
  teacherName: string;
  /** 以前の登録は coaching。作る回はどれも「面談」（general）にする */
  type: SessionType;
  /** 探究授業 */
  isResearch?: boolean;
  /** 作らない日（作った回を消した日。消した回を次の一括作成で作り直さないため） */
  skippedDates?: string[];
  weekday: number; // 0=日 .. 6=土
  startTime: string; // "HH:MM"
  duration?: number | null;
  format?: "online" | "offline";
  /** 部屋（rooms）。対面のときだけ */
  roomId?: string | null;
  active: boolean;
  createdByAdminId: string;
  organizationId?: string;
  createdAt: string;
  updatedAt: string;
}

/** 休校日。Firestore: closureDays/{id}（組織別） */
export interface ClosureDay {
  id: string;
  organizationId: string;
  date: string; // "YYYY-MM-DD"
  note?: string;
  createdByAdminId: string;
  createdAt: string;
}

/** 生成の元になるスロット */
export interface GenSlot {
  templateId: string;
  isResearch: boolean;
  skippedDates: string[];
  studentId: string;
  studentName: string;
  teacherId: string;
  teacherName: string;
  type: SessionType;
  weekday: number;
  startTime: string;
  duration?: number | null;
  format?: "online" | "offline";
  roomId?: string | null;
}

export interface GenPreviewItem {
  studentId: string;
  studentName: string;
  teacherName: string;
  type: SessionType;
  scheduledAt: string; // `${date}T${startTime}:00`
  occurrenceDate: string;
  slot: GenSlot;
}

export interface GenResult {
  toCreate: GenPreviewItem[];
  skippedClosure: GenPreviewItem[];
  /** 消した回の週（登録の skippedDates） */
  skippedDeleted: GenPreviewItem[];
  skippedDuplicate: GenPreviewItem[];
}

/** 1:1 の種別（group_review を除く） */
export const ONE_ON_ONE_TYPES: SessionType[] = [
  "coaching",
  "mock_interview",
  "essay_review",
  "general",
];
