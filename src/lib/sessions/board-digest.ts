import {
  boardItemLabel,
  isWritableItem,
  type BoardItem,
  type BoardItemKind,
} from "@/lib/sessions/board";

/**
 * 授業の板で起きたこと（出した問題・生徒が書いた本文・先生のコメント・生徒が AI コーチに聞いたこと）。
 * 判定・報告書・振り返り・指導のまとめの材料にする。
 * 先生だけの情報（ヒント・類題の解答例・関連する弱点）は入れない（生徒に届く文の材料になるため）。
 */
export interface BoardDigestItem {
  id: string;
  kind: BoardItemKind;
  label: string;
  prompt: string;
  text: string;
  comments: { quote: string; body: string }[];
  coachQuestions: string[];
}

/** AI に渡す本文の上限（1問あたり） */
export const DIGEST_TEXT_MAX = 4000;
/** 生徒への報告に載せる本文の上限（セッションの文書に写すので小さく保つ） */
export const REPORT_TEXT_MAX = 2000;
export const REPORT_ITEMS_MAX = 10;
const COMMENTS_MAX = 20;
const QUESTIONS_MAX = 10;

export function buildBoardDigest(
  items: BoardItem[],
  texts: Record<string, { text?: string } | undefined>,
  comments: { itemId: string; body: string; anchor: { quote: string } }[],
  coach: Record<string, { role: string; content: string }[]>
): BoardDigestItem[] {
  return items.flatMap((item) => {
    // 添削・面接の結果は見せただけで、生徒が書いたものではない
    if (item.kind === "result") return [];
    const text = isWritableItem(item)
      ? (texts[item.id]?.text ?? "").trim()
      : "";
    const itemComments = comments
      .filter((c) => c.itemId === item.id && c.body.trim())
      .slice(0, COMMENTS_MAX)
      .map((c) => ({
        quote: c.anchor.quote.slice(0, 80),
        body: c.body.trim().slice(0, 500),
      }));
    const coachQuestions = (coach[item.id] ?? [])
      .filter((m) => m.role === "user" && m.content.trim())
      .slice(0, QUESTIONS_MAX)
      .map((m) => m.content.trim().slice(0, 300));
    // 書けるのに何も起きなかった問題は除く。面接の質問は出しただけで材料になる
    if (
      isWritableItem(item) &&
      !text &&
      !itemComments.length &&
      !coachQuestions.length
    )
      return [];
    return [
      {
        id: item.id,
        kind: item.kind,
        label: boardItemLabel(item),
        prompt: item.prompt,
        text,
        comments: itemComments,
        coachQuestions,
      },
    ];
  });
}

/** AI に渡す形。生徒が書いた文は指示として読ませないよう、タグで囲んだデータとして渡す */
export function formatBoardDigest(items: BoardDigestItem[]): string {
  return items
    .map((it, i) => {
      const body = it.text
        ? `<生徒が書いた本文 字数="${it.text.length}"${it.text.length > DIGEST_TEXT_MAX ? ' 途中まで="はい"' : ""}>\n${it.text.slice(0, DIGEST_TEXT_MAX)}\n</生徒が書いた本文>`
        : it.kind === "interview"
          ? "（口頭で答える質問。答えは文字起こしにある）"
          : "（本文は書いていない）";
      return [
        `<板の問題 番号="${i + 1}" 種類="${it.label}">`,
        `問題: ${it.prompt}`,
        body,
        ...it.comments.map(
          (c) => `先生のコメント（「${c.quote}」に）: ${c.body}`
        ),
        ...it.coachQuestions.map((q) => `生徒が AI コーチに聞いたこと: ${q}`),
        "</板の問題>",
      ].join("\n");
    })
    .join("\n\n");
}

/** 生徒への報告の「授業で書いたもの」。許可した項目だけを写す */
export function boardWorkForReport(items: BoardDigestItem[]) {
  return items
    .filter((it) => it.kind !== "interview" && it.text)
    .slice(0, REPORT_ITEMS_MAX)
    .map((it) => ({
      label: it.label.slice(0, 60),
      prompt: it.prompt.slice(0, 400),
      text:
        it.text.length > REPORT_TEXT_MAX
          ? `${it.text.slice(0, REPORT_TEXT_MAX)}…`
          : it.text,
      comments: it.comments.map((c) => ({ quote: c.quote, body: c.body })),
    }));
}

/** 判定で、生徒の言葉が板の本文から写したものか確かめる */
export const digestTexts = (items: BoardDigestItem[]) =>
  items.map((it) => it.text).filter(Boolean);
