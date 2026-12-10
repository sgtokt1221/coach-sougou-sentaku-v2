import type { Firestore } from "firebase-admin/firestore";
import type { WeaknessRecord } from "@/lib/types/growth";
import { weaknessDocId } from "@/lib/growth/weakness-id";

/**
 * 弱点レコード（users/{uid}/weaknesses）の読み書きの正本。
 *
 * 以前は小論文・面接・スキルチェック・宿題・講座・ちょこ添削の8か所が、
 * それぞれ手で読み書きしていた。そのせいで次の沈黙失敗があった（2026-09-23 点検）:
 *   - 統合で吸収した元の文書を消さず、提出のたびに回数が合算され直した
 *     （本番で実際の11回が33回に。全体で1.29倍）
 *   - archivedAt / canonicalId を書いておらず、アーカイブが一度も保存されなかった
 *   - 解決済みの弱点を読まずに、同じ文書を回数1で上書きし得た
 *   - 文書 ID に弱点名をそのまま使う経路があった（"/" を含むと書き込みが落ちる）
 */

type DocData = Record<string, unknown>;

function toDate(v: unknown): Date | null {
  if (!v) return null;
  const t = v as { toDate?: () => Date };
  if (typeof t.toDate === "function") return t.toDate();
  if (v instanceof Date) return v;
  const d = new Date(v as string);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fromDoc(w: DocData): WeaknessRecord {
  return {
    area: String(w.area ?? ""),
    count: typeof w.count === "number" ? w.count : 1,
    firstOccurred: toDate(w.firstOccurred) ?? new Date(),
    lastOccurred: toDate(w.lastOccurred) ?? new Date(),
    improving: w.improving === true,
    resolved: w.resolved === true,
    source: (w.source as WeaknessRecord["source"]) ?? "essay",
    reminderDismissedAt: toDate(w.reminderDismissedAt),
    ...(w.categoryId
      ? { categoryId: w.categoryId as WeaknessRecord["categoryId"] }
      : {}),
    ...(typeof w.canonicalId === "string"
      ? { canonicalId: w.canonicalId }
      : {}),
    archivedAt: toDate(w.archivedAt),
    ...(typeof w.lastExample === "string"
      ? { lastExample: w.lastExample }
      : {}),
    ...(Array.isArray(w.recentHits)
      ? { recentHits: (w.recentHits as unknown[]).map((x) => (x ? 1 : 0)) }
      : {}),
    ...(typeof w.missStreak === "number" ? { missStreak: w.missStreak } : {}),
    ...readStudentQuote(w.studentQuote),
    ...readTeacherFields(w),
  };
}

function readStudentQuote(v: unknown): Pick<WeaknessRecord, "studentQuote"> {
  const q = v as { text?: unknown; essayId?: unknown; at?: unknown } | null;
  if (!q || typeof q.text !== "string" || !q.text) return {};
  return {
    studentQuote: {
      text: q.text,
      ...(typeof q.essayId === "string" ? { essayId: q.essayId } : {}),
      at: toDate(q.at) ?? new Date(),
    },
  };
}

const STAGES = new Set(["critical", "warning", "improving", "resolved"]);

function readTeacherFields(w: DocData): Partial<WeaknessRecord> {
  const o = w.stageOverride as
    | { stage?: unknown; setBy?: unknown; setAt?: unknown }
    | null
    | undefined;
  return {
    ...(typeof w.displayName === "string" && w.displayName
      ? { displayName: w.displayName }
      : {}),
    ...(o && typeof o.stage === "string" && STAGES.has(o.stage)
      ? {
          stageOverride: {
            stage: o.stage as NonNullable<WeaknessRecord["stageOverride"]>["stage"],
            setBy: String(o.setBy ?? ""),
            setAt: toDate(o.setAt) ?? new Date(),
          },
        }
      : {}),
    ...(toDate(w.hiddenAt) ? { hiddenAt: toDate(w.hiddenAt) } : {}),
    ...(toDate(w.teacherUpdatedAt)
      ? { teacherUpdatedAt: toDate(w.teacherUpdatedAt)! }
      : {}),
  };
}

/**
 * 講師の項目（呼び名・段階・非表示）。提出の保存では、既にある文書には書かない。
 * 提出が読んでから書くまでのあいだに講師が直すと、読んだときの古い値で
 * 上書きしてしまうため（merge なので書かなければ残る）。
 */
function teacherFieldsDoc(w: WeaknessRecord): DocData {
  return {
    ...(w.displayName ? { displayName: w.displayName } : {}),
    ...(w.stageOverride ? { stageOverride: w.stageOverride } : {}),
    ...(w.hiddenAt ? { hiddenAt: w.hiddenAt } : {}),
    ...(w.teacherUpdatedAt ? { teacherUpdatedAt: w.teacherUpdatedAt } : {}),
  };
}

/**
 * 1人分の弱点を**すべて**読む（解決済み・アーカイブ済みも含む）。
 *
 * 更新（updateWeaknessRecords）には全件を渡す。解決済みを除いて渡すと、
 * 再び指摘されたときに新規として作り、同じ文書を回数1で上書きしてしまう。
 * AI に渡す一覧は activeWeaknesses() で絞る。
 */
export interface LoadedWeaknesses {
  records: WeaknessRecord[];
  /**
   * 読んだ文書の ID。保存時に「今回の結果に無いもの」を消すのに使う。
   * 古い経路で作られた文書は ID と area がずれていることがあるので、
   * area から ID を作り直さず、実際の ID を持ち回る。
   */
  docIds: string[];
}

export async function loadWeaknessRecords(
  db: Firestore,
  uid: string
): Promise<LoadedWeaknesses> {
  const snap = await db.collection(`users/${uid}/weaknesses`).get();
  return {
    records: snap.docs.map((d) => fromDoc(d.data())),
    docIds: snap.docs.map((d) => d.id),
  };
}

/** AI への文脈・成長イベントに使う弱点（解決済み・アーカイブ済みを除く） */
export function activeWeaknesses(records: WeaknessRecord[]): WeaknessRecord[] {
  return records.filter((w) => !w.resolved && !w.archivedAt);
}

function toDoc(w: WeaknessRecord): DocData {
  // Firestore は undefined を含むと書き込み全体を拒否するので、値のあるものだけ載せる
  return {
    area: w.area,
    count: w.count,
    firstOccurred: w.firstOccurred,
    lastOccurred: w.lastOccurred,
    improving: w.improving,
    resolved: w.resolved,
    source: w.source,
    reminderDismissedAt: w.reminderDismissedAt ?? null,
    // null を明示して書く。書かないと merge で古いアーカイブが残る／新しいものが保存されない
    archivedAt: w.archivedAt ?? null,
    recentHits: w.recentHits ?? [],
    missStreak: w.missStreak ?? 0,
    ...(w.categoryId ? { categoryId: w.categoryId } : {}),
    ...(w.canonicalId ? { canonicalId: w.canonicalId } : {}),
    ...(w.lastExample ? { lastExample: w.lastExample } : {}),
    ...(w.studentQuote ? { studentQuote: w.studentQuote } : {}),
  };
}

/**
 * 更新後の弱点を保存する。
 *
 * before（読んだときの文書）にあって after に無い文書は消す。統合で吸収された
 * 元の文書を残すと、次の提出でまた吸収され、そのたびに回数が足される。
 * 講師が面談で入れた弱点（source="lesson"）も同じ。吸収されたときは回数が
 * 統合先に入っているので消してよい。吸収されなければ after に残るので消えない。
 */
export async function saveWeaknessRecords(
  db: Firestore,
  uid: string,
  before: LoadedWeaknesses,
  after: WeaknessRecord[]
): Promise<void> {
  const col = db.collection(`users/${uid}/weaknesses`);
  const batch = db.batch();
  const keep = new Set<string>();
  const existing = new Set(before.docIds);
  for (const w of after) {
    const id = weaknessDocId(w.area);
    keep.add(id);
    // 新しくできた文書（統合先・ID の作り直し）にだけ講師の項目を引き継ぐ
    const data = existing.has(id)
      ? toDoc(w)
      : { ...toDoc(w), ...teacherFieldsDoc(w) };
    batch.set(col.doc(id), data, { merge: true });
  }
  for (const id of before.docIds) {
    if (keep.has(id)) continue;
    batch.delete(col.doc(id));
  }
  await batch.commit();
}

/** 講師の画面から直せる項目。null は外す */
export interface WeaknessTeacherPatch {
  displayName?: string | null;
  stage?: NonNullable<WeaknessRecord["stageOverride"]>["stage"] | null;
  hidden?: boolean;
}

export type TeacherPatchResult =
  | { ok: true; version: string }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "conflict"; version: string | null };

/**
 * 講師の項目だけを直す。トランザクションで版（teacherUpdatedAt）を確かめ、update() で書く。
 * 統合で文書が消えていたら not_found（set merge で空の文書を作り直さない）。
 */
export async function updateWeaknessTeacherFields(
  db: Firestore,
  uid: string,
  docId: string,
  patch: WeaknessTeacherPatch,
  base: { baseUpdatedAt?: unknown },
  setBy: string
): Promise<TeacherPatchResult> {
  const { staleVersion } = await import("@/lib/api/version-guard");
  const { FieldValue } = await import("firebase-admin/firestore");
  const ref = db.doc(`users/${uid}/weaknesses/${docId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, reason: "not_found" } as const;
    const current = snap.data()?.teacherUpdatedAt ?? null;
    const stale = staleVersion(base, current);
    if (stale !== null) {
      return { ok: false, reason: "conflict", version: stale } as const;
    }
    const now = new Date();
    const update: DocData = { teacherUpdatedAt: now };
    if (patch.displayName !== undefined) {
      const name = patch.displayName?.trim();
      update.displayName = name ? name : FieldValue.delete();
    }
    if (patch.stage !== undefined) {
      update.stageOverride = patch.stage
        ? { stage: patch.stage, setBy, setAt: now }
        : FieldValue.delete();
    }
    if (patch.hidden !== undefined) {
      update.hiddenAt = patch.hidden ? now : FieldValue.delete();
    }
    tx.update(ref, update);
    return { ok: true, version: now.toISOString() } as const;
  });
}

/**
 * 講師が授業で見つけた課題を1件入れる。同じ名前があれば回数を1つ足す。
 * 名前は講師が書いたまま使う（正規化で汎用の名前に寄せない）。
 */
export async function addLessonWeakness(
  db: Firestore,
  uid: string,
  area: string
): Promise<void> {
  const loaded = await loadWeaknessRecords(db, uid);
  const id0 = weaknessDocId(area);
  const now = new Date();
  let found = false;
  const after: WeaknessRecord[] = loaded.records.map((w) => {
    if (weaknessDocId(w.area) !== id0) return w;
    found = true;
    return {
      ...w,
      count: w.count + 1,
      lastOccurred: now,
      source: w.source === "lesson" ? "lesson" : "both",
    };
  });
  if (!found) {
    after.push({
      area,
      count: 1,
      firstOccurred: now,
      lastOccurred: now,
      improving: false,
      resolved: false,
      source: "lesson",
      reminderDismissedAt: null,
      archivedAt: null,
    });
  }
  await saveWeaknessRecords(db, uid, loaded, after);
}
