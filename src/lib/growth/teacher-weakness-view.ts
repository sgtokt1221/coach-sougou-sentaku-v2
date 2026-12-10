import {
  effectiveWeaknessStage,
  getWeaknessReminderLevel,
  type WeaknessRecord,
  type WeaknessReminderLevel,
} from "@/lib/types/growth";
import { weaknessDocId } from "@/lib/growth/weakness-id";

/** 講師の画面に出す課題1件（API の応答・画面の型） */
export interface TeacherWeaknessItem {
  id: string;
  /** 数えるための名前（正規ラベル） */
  area: string;
  /** 画面に出す名前（講師の呼び名があればそれ） */
  name: string;
  displayName: string | null;
  stage: WeaknessReminderLevel | null;
  computedStage: WeaknessReminderLevel | null;
  overridden: boolean;
  hidden: boolean;
  /** 直近の提出で指摘されたか（古い順）。null は記録なし（旧データ・授業で入れた課題） */
  recentHits: number[] | null;
  count: number;
  /** 生徒本人の文。null はまだ無い */
  studentQuote: { text: string; at: string } | null;
  /** AI の指摘文（本人の文ではない） */
  lastExample: string | null;
  source: WeaknessRecord["source"];
  lastOccurred: string;
  /** 講師の項目の版。PATCH の baseUpdatedAt に送る */
  version: string | null;
}

const iso = (d: Date | string | undefined | null) =>
  d ? new Date(d).toISOString() : null;

export function toTeacherWeaknessItem(
  w: WeaknessRecord,
  id = weaknessDocId(w.area)
): TeacherWeaknessItem {
  return {
    id,
    area: w.area,
    name: w.displayName || w.area,
    displayName: w.displayName ?? null,
    stage: effectiveWeaknessStage(w),
    computedStage: getWeaknessReminderLevel(w),
    overridden: Boolean(w.stageOverride),
    hidden: Boolean(w.hiddenAt),
    recentHits: w.recentHits && w.recentHits.length > 0 ? w.recentHits : null,
    count: w.count,
    studentQuote: w.studentQuote
      ? { text: w.studentQuote.text, at: iso(w.studentQuote.at)! }
      : null,
    lastExample: w.lastExample ?? null,
    source: w.source,
    lastOccurred: iso(w.lastOccurred)!,
    version: iso(w.teacherUpdatedAt),
  };
}

const ORDER: Record<string, number> = {
  critical: 0,
  warning: 1,
  improving: 2,
  none: 3,
  resolved: 4,
};

/** 重要 → 注意 → 改善中 → 段階なし → 解決、同じ段階は新しい順 */
export function sortTeacherWeaknesses(items: TeacherWeaknessItem[]) {
  return [...items].sort(
    (a, b) =>
      ORDER[a.stage ?? "none"] - ORDER[b.stage ?? "none"] ||
      b.lastOccurred.localeCompare(a.lastOccurred)
  );
}
