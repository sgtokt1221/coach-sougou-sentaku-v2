import type { EssayInlineComment, LanguageCorrection } from "./essay";
import type { AiGenerationMetadata } from "@/lib/types/ai";

export type DocumentType =
  | "志望理由書"
  | "学業活動報告書"
  | "研究計画書"
  | "自己推薦書"
  | "学びの設計書"
  /** 大学独自の書類。名前（customName）と設問（question）を生徒が入れる */
  | "独自書類";
export type DocumentStatus = "draft" | "in_review" | "reviewed" | "final";

/**
 * 管理者主導のレビュー状態（生徒の status とは別軸）。
 * approved=承認済み / revision_requested=差し戻し(要修正) / resubmitted=再確認待ち(差し戻し後に生徒が修正)
 */
export type DocumentReviewState =
  | "approved"
  | "revision_requested"
  | "resubmitted";

export interface DocumentReview {
  state: DocumentReviewState;
  /** 承認/差し戻しした管理者の uid・表示名（resubmitted は生徒編集起因のため省略可） */
  by?: string;
  byName?: string;
  at: string;
}

/**
 * レビューの操作履歴。review は最新状態しか持たないため、
 * 「いつ誰がどのコメントで承認/差し戻したか」を後から追えなかった。
 */
export interface DocumentReviewHistoryEntry {
  /** cleared = 承認/差し戻しの取り消し */
  action: DocumentReviewState | "cleared";
  by: string;
  byName: string;
  at: string;
  /** そのとき生徒へ送ったコメント本文（引用を含む） */
  comment?: string;
}

/** まとめて作る書類の1通分 */
export interface DocumentBundleItem {
  type: DocumentType;
  customName?: string;
  question?: string;
  targetWordCount: number;
}

/** 未完了ウィザードの復元用進行状態。ウィザード完走後は completed:true。 */
export interface DocumentWizardState {
  /** 0-4（書類タイプ/志望校/フレームワーク/活動実績/下書き生成） */
  currentStep: number;
  frameworkType?: string;
  selectedActivityIds: string[];
  targetWordCount: number;
  /** true以降は編集画面が主。false=ウィザード再開対象 */
  completed: boolean;
  /** 下書きの各セクション本文。再開時に本文(見出しなし)から復元できないため、ここから復元する。 */
  sections?: { id: string; content: string }[];
  /** 生徒が任意で書いた「特に熱く書いてほしい点」 */
  emphasis?: string;
  /** 生徒が任意で書いた「この大学・学部について調べて知ったこと」 */
  universityResearch?: string;
  /** 旧: 志望理由書と自己推薦書を2通まとめて作る（読むだけ。bundle が無ければ自己推薦書1通の束として扱う） */
  pairMode?: boolean;
  /** まとめて作る2通目以降（1通目は書類本体の type / customName / question） */
  bundle?: DocumentBundleItem[];
  /** 書き方（構造に沿って書く / 自由に書く） */
  writingMode?: string;
}

/**
 * AI で作った下書きの生成条件（2026-11-26〜）。編集画面の「別の案」を出すかの判定と、
 * 同じ条件で作り直すために残す。手で書いた書類には無い。
 */
export interface DocumentGeneration {
  /** statement: 自己分析から書く / draft: 型で書く */
  source: "statement" | "draft";
  frameworkType?: string;
  activityIds?: string[];
  emphasis?: string;
  /** 生徒が調べて書いた、この大学・学部のこと。「別の案」でも同じものを使う */
  universityResearch?: string;
  targetWordCount: number;
  createdAt: string;
}

export interface Document {
  id: string;
  userId: string;
  type: DocumentType;
  universityId: string;
  facultyId: string;
  universityName: string;
  facultyName: string;
  title: string;
  content: string;
  wordCount: number;
  targetWordCount?: number;
  versions: DocumentVersion[];
  status: DocumentStatus;
  /** 個別性・テンプレ表現チェックの最新結果（後方互換のフィールド名）。 */
  aiLikeness?: DocumentAiLikeness;
  /** 管理者による承認/差し戻しレビュー状態 */
  review?: DocumentReview;
  /** レビュー操作の履歴（新しいものを末尾に積む） */
  reviewHistory?: DocumentReviewHistoryEntry[];
  /** 直近のAI添削結果。版と違い、添削するたびに上書きする */
  feedback?: DocumentFeedback;
  /** その添削が対象にした本文。今の本文と違えば古い評価と分かる */
  feedbackContent?: string;
  /** 添削した時刻 (ISO) */
  feedbackAt?: string;
  deadline?: string;
  linkedActivities: string[];
  createdAt: string;
  updatedAt: string;
  /** 本文の版（整数）。本文を書くたびに 1 増える。無い書類は 0 */
  contentRev?: number;
  /** 未完了ウィザードの復元用。完走後は completed:true（または省略）。 */
  wizardState?: DocumentWizardState;
  /** 管理者/講師による範囲指定インラインコメント */
  inlineComments?: EssayInlineComment[];
  /** AI で作った下書きの生成条件。あれば「別の案」を作れる */
  generation?: DocumentGeneration;
  /** 「別の案」を作った回数（日本時間の日付ごと。サーバーだけが書く） */
  alternativeUsage?: { date: string; count: number };
  /**
   * 提出予定（2026-11-27〜）。同じ学部・同じ種類で1通だけ（付け替えると前の印は外れる）。
   * 志望理由書と自己推薦書の提出予定どうしが組になり、下書きと添削で書き分けを見る。
   */
  submissionPlanned?: boolean;
  /** 独自書類の名前（例: 活動報告書）。独自書類だけが持つ */
  customName?: string;
  /** 募集要項の設問・指示。独自書類は必須、ほかの種類は任意 */
  question?: string;
}

export interface DocumentVersion {
  id: string;
  content: string;
  wordCount: number;
  createdAt: string;
  feedback?: DocumentFeedback;
  /**
   * サーバーが自動で残した版。
   * before-large-deletion: 本文が半分未満に減る保存の前 / reviewed: 添削した本文
   * before-session: 授業の板で一緒に直す前の本文（書き直しを新しい書類に重ねて保存したときもこれ）
   */
  reason?: "before-large-deletion" | "reviewed" | "before-session";
}

/**
 * 書類の採点軸（v9 までの旧軸）。読み取り専用。v10 の軸・配点・合計の出し方は
 * src/lib/documents/score-axes.ts が正本。
 */
export type DocumentScoreAxis =
  | "apAlignment"
  | "structure"
  | "originality"
  | "learningPlan"
  | "expression";

/**
 * 改善点1件。どこを・何が問題で・どう直すか・直した文の例。
 * 以前は文字列1本で、「具体性を高めましょう」で終わる指摘が混ざっていた。
 */
export interface DocumentImprovement {
  location: string;
  problem: string;
  action: string;
  /** 直した文の例。削る・確認する類の指摘では無い場合がある */
  example?: string | null;
}

/** 添削の履歴1件。`documents/{id}/reviews` と、旧データから組み立てたもの */
export interface DocumentReviewRecord {
  id: string;
  /** 添削した本文 */
  content: string;
  feedback: DocumentFeedback;
  feedbackAt: string;
}

export interface DocumentPairOverlap {
  /** same_angle: 同じ経験を同じ切り口で書いている / same_sentence: ほぼ同じ文 / contradiction: 事実が食い違う */
  kind: "same_angle" | "same_sentence" | "contradiction";
  /** この書類の本文から一字一句 */
  thisQuote: string;
  /** 相手の書類の本文から一字一句 */
  otherQuote: string;
  advice: string;
  /** 相手の書類の id（v2〜。旧データは companionId の1通） */
  otherId?: string;
}

export interface DocumentPairCheck {
  companionId: string;
  companionType: string;
  companionTitle: string;
  overlaps: DocumentPairOverlap[];
  /** この書類が受け持つこと・ほかの書類に任せること（2文以内） */
  allocation: string;
  /** 並べて読んだ書類（v2〜）。companion* は1通目を入れ続ける。type は表示名 */
  others?: { id: string; type: string; title: string }[];
}

export interface DocumentFeedback {
  // ---- v10〜の軸（src/lib/documents/score-axes.ts が正本）----
  /** 筋（志望理由書なら「志望の筋」）。0-10。書きかけは null */
  coherenceScore?: number | null;
  /** 経験と思考の質。0-10 */
  insightScore?: number | null;
  /** 大学との対応。AP未取得・書きかけは null */
  fitScore?: number | null;
  /** 学びの計画。採点しない種類（学業活動報告書）・書きかけは null */
  planScore?: number | null;
  /** 読みやすさ。0-10 */
  readabilityScore?: number | null;
  /** 目標字数の5割未満で採点しなかった（書きかけ）。ランクも点も出さない */
  incomplete?: boolean;
  /** 目標字数に対する充足率(%)。サーバー計算値。目標が無ければ null */
  fillRate?: number | null;
  /**
   * 今回の課題。ほかの欄を書き終えてから総合した2文（v10〜）。
   * 旧データは overallFeedback（全体講評）を読む
   */
  priorityImprovement?: string;

  // ---- v9 以前の軸（読み取り専用。v10 の添削では書かない）----
  /** AP未取得時は採点せずnull。 */
  apAlignmentScore?: number | null;
  apAlignmentAssessability?: "assessable" | "insufficient_context";
  structureScore?: number;
  originalityScore?: number;
  /**
   * 学びの計画・将来像（v9 で追加。旧データには無い）。
   * 学業活動報告書では採点せず null
   */
  learningPlanScore?: number | null;
  /** 日本語の正確さと読みやすさ（v4 で追加。旧データには無い） */
  expressionScore?: number;
  /** 全体講評（v9 まで）。v10 は priorityImprovement に置き換えた */
  overallFeedback?: string;
  /** AP についての補足（v9 まで） */
  apSpecificNotes?: string;

  /**
   * 改善点（1行にまとめたもの）。v7以前のデータはこれしか無いので残す。
   * v8以降は improvementDetails から組み立てて両方保存する。
   */
  improvements: string[];
  /** 改善点の内訳（v8 で追加。旧データには無い） */
  improvementDetails?: DocumentImprovement[];
  /** 点の根拠の引用。v10 は新しい軸のキー、v9 までは旧軸のキー */
  scoreEvidence?: Record<string, string[]>;
  /** 日本語の直し（赤ペン）。v4 で追加。旧データには無い */
  languageCorrections?: LanguageCorrection[];
  /**
   * APの要素ごとの対応（2026-10-11 追加）。旧データ・AP未取得・判定失敗は無いか null。
   * 本体の添削とは別の呼び出しで作る（src/lib/documents/ap-map-judge.ts）
   */
  apMap?: DocumentApMapItem[] | null;
  /** apMap を作った呼び出しの版とモデル */
  apMapMetadata?: AiGenerationMetadata | null;
  /** 同じ学部の提出予定のもう一通（志望理由書⇔自己推薦書）との書き分け。点には入れない */
  pairCheck?: DocumentPairCheck | null;
  pairCheckMetadata?: AiGenerationMetadata | null;
  /**
   * 前回の添削の指摘が直ったか（2026-10-11 追加）。前回の添削が無い・本文が
   * 変わっていない・判定に失敗したときは無い（src/lib/documents/progress.ts）
   */
  progress?: DocumentReviewProgress | null;
  progressMetadata?: AiGenerationMetadata | null;
  /**
   * 面接で突っ込まれそうな箇所。押したときだけ作る（添削のたびには作らない）。
   * 再添削で feedback ごと上書きされるので、そのときは作り直しになる
   */
  interviewQuestions?: DocumentInterviewQuestion[];
  interviewQuestionsMetadata?: AiGenerationMetadata | null;
  aiMetadata?: AiGenerationMetadata;
}

/** APの要素1つと、本文がそれに応えているか */
export interface DocumentApMapItem {
  /** APが求めることの短い要約 */
  element: string;
  /** APからの引用 */
  apQuote: string;
  status: "met" | "partial" | "missing";
  /** 本文からの引用。本文に完全一致しないものは保存時に null にする */
  evidence: string | null;
  /** 一部だけ・欠けているとき、何を書けば応えられるか */
  advice: string | null;
}

/** 前回の添削からの変化 */
export interface DocumentReviewProgress {
  /** 前回の添削の時刻 (ISO) */
  previousAt: string | null;
  /** 前回の5軸の点（v9 までの記録。v10 は previousTotal を使う） */
  previousScores?: Partial<Record<DocumentScoreAxis, number | null>>;
  /**
   * 前回の合計。軸の版が違う合計は比べられないので、版も持つ（v10〜）。
   * 書きかけだった回は null
   */
  previousTotal?: {
    version: "v10" | "legacy";
    total: number;
    max: number;
    percentage: number;
    /** 前回の軸ごとの点（0-10、採点しない軸は null）。チャートに前回の形を重ねる。2026-11-26 から */
    axes?: Record<string, number | null>;
  } | null;
  items: DocumentProgressItem[];
}

export interface DocumentProgressItem {
  kind: "language" | "improvement" | "ap";
  /** 前回の指摘の文面（前回の結果は上書きで消えるので写して残す） */
  label: string;
  status: "resolved" | "improved" | "unchanged";
  note: string | null;
}

/** 面接で突っ込まれそうな箇所1件 */
export interface DocumentInterviewQuestion {
  /** 本文からの引用（完全一致するものだけ残す） */
  quote: string;
  question: string;
  /** 面接官がこの質問で確かめたいこと */
  intent: string;
  /** 答える準備 */
  prep: string;
}

export interface DocumentCreateRequest {
  type: DocumentType;
  universityId: string;
  facultyId: string;
  universityName: string;
  facultyName: string;
  targetWordCount?: number;
  deadline?: string;
  frameworkType?: string;
  templateId?: string;
  initialContent?: string;
  /** 早期作成時のウィザード進行状態 */
  wizardState?: DocumentWizardState;
  /** まとめて作るとき、最初から提出予定にする */
  submissionPlanned?: boolean;
  customName?: string;
  question?: string;
}

/**
 * 新しく作れる書類の種類（2026-10-09〜）。ほかの種類（学業活動報告書・研究計画書・
 * 学びの設計書）は既存の書類を開いて直せるように型には残すが、作成画面には出さない。
 */
export const CREATABLE_DOCUMENT_TYPES = ["志望理由書", "自己推薦書", "独自書類"] as const;
export type CreatableDocumentType = (typeof CREATABLE_DOCUMENT_TYPES)[number];

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  志望理由書: "志望理由書",
  学業活動報告書: "学業活動報告書",
  研究計画書: "研究計画書",
  自己推薦書: "自己推薦書",
  学びの設計書: "学びの設計書",
  独自書類: "独自の書類",
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  draft: "下書き",
  in_review: "レビュー中",
  reviewed: "レビュー済み",
  final: "完成",
};

/** 2状態表示ラベル: draft→下書き / それ以外(in_review/reviewed/final)→完成。 */
export function documentStatusLabel2(status: DocumentStatus): string {
  return status === "draft" ? "下書き" : "完成";
}

/** 2状態判定: 完成（＝下書きでない）か。旧 in_review/reviewed も完成扱い。 */
export function isDocumentComplete(status: DocumentStatus): boolean {
  return status !== "draft";
}

export const DOCUMENT_REVIEW_LABELS: Record<DocumentReviewState, string> = {
  approved: "承認済み",
  revision_requested: "差し戻し（要修正）",
  resubmitted: "再確認待ち",
};

export type DocumentAiLikenessLevel = "low" | "medium" | "high";

/**
 * 下書きの個別性・テンプレ表現チェック結果（最新1件のみ保持）。
 * 後方互換のためフィールド名は aiLikeness のまま維持する。
 */
export interface DocumentAiLikenessSpot {
  quote: string;
  reason: string;
  suggestion: string;
}

export interface DocumentAiLikeness {
  /** 0-100。高いほど抽象的・定型的で、本人固有の情報が不足している。 */
  score: number;
  /** low 0-39 / medium 40-69 / high 70-100 */
  level: DocumentAiLikenessLevel;
  /** 個別性が不足していると判断した根拠（生徒向けの平易な日本語） */
  reasons: string[];
  /** 人間らしくする具体的な直し方 */
  suggestions: string[];
  /**
   * どこでも書ける言い方の箇所（v3 から）。quote は本文からの引用で、編集画面で本文に印を付ける。
   * 古い結果には無い
   */
  spots?: DocumentAiLikenessSpot[];
  /** 判定実行時刻（ISO文字列） */
  checkedAt: string;
  /** 判定時の本文文字数。現在の wordCount と異なれば「再チェック推奨」を出す */
  checkedWordCount: number;
  aiMetadata?: AiGenerationMetadata;
}

/** score からテンプレ表現レベルを導出する。境界: 40, 70。 */
export function aiLikenessLevel(score: number): DocumentAiLikenessLevel {
  if (score >= 70) return "high";
  if (score >= 40) return "medium";
  return "low";
}

/** 提出時に個別性の見直しを促すスコア閾値。 */
export const AI_LIKENESS_SUBMIT_THRESHOLD = 60;

export const AI_LIKENESS_LEVEL_LABELS: Record<DocumentAiLikenessLevel, string> =
  {
    low: "個別性あり",
    medium: "要具体化",
    high: "テンプレ表現が多い",
  };
