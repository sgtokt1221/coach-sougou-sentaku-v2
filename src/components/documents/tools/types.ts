/** 書類の編集画面の「AIの道具」。どれも同じ窓のタブで開く */
export type DocumentToolKey = "review" | "rewrite" | "naturalize" | "likeness" | "versions";

export const DOCUMENT_TOOL_LABELS: Record<DocumentToolKey, string> = {
  review: "AI添削",
  rewrite: "AIで書き直す",
  naturalize: "日本語を整える",
  likeness: "個別性チェック",
  versions: "履歴",
};

export const DOCUMENT_TOOL_ORDER: DocumentToolKey[] = [
  "review",
  "rewrite",
  "naturalize",
  "likeness",
  "versions",
];

export interface NaturalizeNotes {
  changes: string[];
  questions: string[];
  beforeCount: number;
  afterCount: number;
  notice?: string;
}

/**
 * AIの書き換え案。生徒が「この内容で置き換える」を押すまで本文には入らない。
 * 案は1つだけ持つ（新しく作ると前の案を置き換える）。
 */
export interface RewriteProposal {
  source: "rewrite" | "alternative" | "naturalize";
  text: string;
  /** 下の帯に出す「指示」。指示文・「AIコーチの助言」・作り直しの理由・文体 */
  label: string;
  notes?: NaturalizeNotes;
}

/** 案を持つタブ */
export function proposalTool(p: RewriteProposal | null): DocumentToolKey | null {
  if (!p) return null;
  return p.source === "naturalize" ? "naturalize" : "rewrite";
}

/** 指示を書かずに作り直す（AIで作った下書きだけ） */
export interface AlternativeControls {
  reason: import("@/lib/ai/prompts/statement").AlternativeReason | null;
  setReason: (r: import("@/lib/ai/prompts/statement").AlternativeReason | null) => void;
  busy: boolean;
  /** 今日あと何回作れるか */
  remaining: number;
  onCreate: () => void;
}

/** 案の操作（書き直す・整えるで共通） */
export interface ProposalActions {
  proposal: RewriteProposal | null;
  /** 置き換えの保存中 */
  saving: boolean;
  onApply: () => void;
  onDiscard: () => void;
}
