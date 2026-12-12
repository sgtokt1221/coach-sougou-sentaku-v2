/**
 * AI の費用を記録するときの機能名と、本部の画面に出す名前・区分の正本。
 *
 * 区分
 * - practice: AI練習（2,000円のプランに入る範囲）
 * - lesson: 授業（4,000円のプランで増える範囲）
 * - system: 生徒1人に結びつかない仕事（学部の特色・合格者ラインなど）
 */

export type AiFeatureGroup = "practice" | "lesson" | "system";

export const AI_FEATURES = {
  "essay-review": { label: "小論文の添削", group: "practice" },
  "essay-ocr": { label: "答案の読み取り", group: "practice" },
  "essay-coach": { label: "小論文のコーチ", group: "practice" },
  "essay-brushup": { label: "小論文の書き直し", group: "practice" },
  "essay-anchors": { label: "指摘の位置合わせ", group: "practice" },
  "essay-lecture": { label: "講座の文の判定", group: "practice" },
  "oral-exam": { label: "口頭試問の問題づくり", group: "practice" },
  "logic-drill": { label: "論理ドリル", group: "practice" },
  "summary-drill": { label: "要約ドリル", group: "practice" },
  choco: { label: "ちょこ添削", group: "practice" },
  dictation: { label: "音声入力", group: "practice" },
  "interview-start": { label: "面接の始まり", group: "practice" },
  "interview-message": { label: "面接の応答", group: "practice" },
  "interview-voice": { label: "声の面接", group: "practice" },
  "interview-transcribe": { label: "面接の文字起こし", group: "practice" },
  "interview-score": { label: "面接の採点", group: "practice" },
  "interview-drill": { label: "面接ドリル", group: "practice" },
  "interview-appearance": { label: "身だしなみの確認", group: "practice" },
  "interview-presentation": { label: "発表資料の読み取り", group: "practice" },
  "interview-questions": { label: "書類からの想定質問", group: "practice" },
  "document-review": { label: "書類の添削", group: "practice" },
  "document-draft": { label: "書類の下書き", group: "practice" },
  "document-rewrite": { label: "書類の書き直し", group: "practice" },
  "document-naturalize": { label: "書類の言い回し", group: "practice" },
  "document-coach": { label: "書類のコーチ", group: "practice" },
  "story-check": { label: "書類どうしの食い違い", group: "practice" },
  "activity-interview": { label: "活動の聞き取り", group: "practice" },
  "activity-optimize": { label: "活動の書き方", group: "practice" },
  "self-analysis": { label: "自己分析", group: "practice" },
  "growth-report": { label: "成長レポート", group: "practice" },
  "university-explore": { label: "志望校探索", group: "practice" },
  "study-plan": { label: "学習計画", group: "practice" },
  research: { label: "自己探究", group: "practice" },
  "lesson-plan": { label: "授業の計画", group: "lesson" },
  "lesson-reflection": { label: "授業のふりかえり", group: "lesson" },
  "lesson-summary": { label: "授業のまとめ", group: "lesson" },
  "lesson-judge": { label: "授業の判定", group: "lesson" },
  "lesson-coaching": { label: "コーチングのまとめ", group: "lesson" },
  "lesson-transcribe": { label: "録音の文字起こし", group: "lesson" },
  "lesson-talk-summary": { label: "話の要約", group: "lesson" },
  "board-coach": { label: "板のAI", group: "lesson" },
  "board-teacher-hint": { label: "先生へのヒント", group: "lesson" },
  "board-teacher-consult": { label: "先生のAI相談", group: "lesson" },
  "feedback-draft": { label: "先生の返信の下書き", group: "lesson" },
  "student-report": { label: "生徒のレポート", group: "lesson" },
  "faculty-info": { label: "学部の特色", group: "system" },
  "past-question-source": { label: "過去問の出題文", group: "system" },
  "passer-benchmark": { label: "合格者ライン", group: "system" },
  script: { label: "スクリプト", group: "system" },
} as const satisfies Record<string, { label: string; group: AiFeatureGroup }>;

export type AiFeature = keyof typeof AI_FEATURES;

/** 過去の記録（2026-12 以前の手書きの記録）の名前も表示名に寄せる */
const LEGACY_FEATURES: Record<string, AiFeature> = {
  "interview-stt-turn": "interview-transcribe",
  "interview-transcript-correct": "interview-transcribe",
};

export function aiFeatureInfo(name: string): { key: string; label: string; group: AiFeatureGroup } {
  const key = LEGACY_FEATURES[name] ?? name;
  const f = (AI_FEATURES as Record<string, { label: string; group: AiFeatureGroup }>)[key];
  return f ? { key, ...f } : { key, label: name, group: "practice" };
}
