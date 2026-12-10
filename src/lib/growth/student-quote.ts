/**
 * 弱点ごとに「生徒本人の文」を答案から取る。
 *
 * 弱点DBの lastExample は AI の指摘文（「理由が抽象的」）で、生徒が書いた文ではない。
 * 講師の画面では本人の文を見せたい（ユーザー決定 2026-12-11、必須）。
 *
 * 取り方（どれも答案本文に含まれる文だけを返す。本文に無い文は保存しない）:
 *   1. 指摘文の「」の引用が本文にあれば、その引用を含む本文の1文
 *   2. 無い弱点だけ、本文を文に切って番号を付け、小さなモデルに番号で選ばせる
 *      （引用を書かせると本文に無い文を作ることがある。番号なら原文は必ず本文にある）
 *
 * 失敗しても添削は止めない（空の Map を返す）。呼び出し側は弱点の保存より前に await する。
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { AI_MODEL_FAST } from "@/lib/ai/prompt-versions";
import { summarizeUsage, type AiCallRecord } from "@/lib/ai/call-record";

export type StudentQuoteHints = Map<string, { text: string; essayId?: string }>;

/** 空白・改行・句読点の違いを無視して比べる（OCR の改行で一致しなくなるため） */
function norm(s: string): string {
  return s.replace(/[\s　、。，．,.「」『』]/g, "");
}

/**
 * 答案を文に切る。手書きの読み取りは行の途中で改行が入るので、行をつないでから切る
 * （段落で先に切ると、文が途中で割れて本人の文が半分になる）。
 */
function sentencesOf(text: string): { text: string }[] {
  const joined = text.replace(/\s*\n\s*/g, "");
  return (joined.match(/[^。！？!?]+[。！？!?]*/g) ?? [])
    .map((t) => ({ text: t.trim() }))
    .filter((t) => t.text.replace(/[。！？!?」』）)\s]/g, "").length >= 4);
}

/** 指摘文の「」の引用のうち、本文にある最初のものを、本文の1文として返す */
export function quoteFromMessage(
  message: string,
  essayText: string
): string | null {
  const body = norm(essayText);
  const sentences = sentencesOf(essayText);
  for (const m of message.matchAll(/「([^」]{6,})」/g)) {
    const q = norm(m[1]);
    if (q.length < 6 || !body.includes(q)) continue;
    // 引用を含む文を丸ごと出す（引用が文をまたぐときは引用そのもの）
    const sentence = sentences.find((s) => norm(s.text).includes(q));
    return sentence ? sentence.text : m[1].trim();
  }
  return null;
}

const PickSchema = z.object({
  picks: z
    .array(
      z.object({
        /** <issues> の番号 */
        issue: z.number().int().min(1),
        /** <sentences> の番号。当てはまる文が無ければ 0 */
        sentence: z.number().int().min(0),
      })
    )
    // 上限は受け取り後の検査で効く。超えると全体が捨てられるので広めに取る
    .max(40),
});

const SYSTEM_PROMPT = `高校生の小論文の答案と、先生がその答案に付けた指摘の一覧が渡されます。
指摘ごとに、その指摘がいちばんよく当てはまる答案の文を1つ、番号で選んでください。
- 選ぶのは <sentences> の番号だけです。文を書き写したり言い換えたりしないでください。
- 答案全体の構成についての指摘（段落の順番・字数など）で、特定の文を指せないときは 0 にします。
- 迷ったら、その弱点がいちばんはっきり表れている文を選びます。`;

/**
 * 弱点名（tags）→ 本人の文。detailHints（弱点名 → 指摘文）を手がかりにする。
 */
export async function pickStudentQuotes(args: {
  essayText: string;
  essayId?: string;
  tags: string[];
  detailHints?: Map<string, string>;
  client?: Anthropic;
  onCall?: (record: AiCallRecord) => void;
}): Promise<StudentQuoteHints> {
  const out: StudentQuoteHints = new Map();
  const text = args.essayText ?? "";
  if (!text.trim() || args.tags.length === 0) return out;
  const withId = (q: string) => ({
    text: q,
    ...(args.essayId ? { essayId: args.essayId } : {}),
  });

  const missing: { tag: string; message: string }[] = [];
  for (const tag of args.tags) {
    const message = args.detailHints?.get(tag) ?? "";
    const q = message ? quoteFromMessage(message, text) : null;
    if (q) out.set(tag, withId(q));
    else missing.push({ tag, message: message || tag });
  }
  if (missing.length === 0) return out;

  const sentences = sentencesOf(text);
  if (sentences.length === 0) return out;
  if (!args.client && !process.env.ANTHROPIC_API_KEY) return out;

  try {
    const client = args.client ?? new Anthropic();
    const response = await client.messages.parse({
      model: AI_MODEL_FAST,
      max_tokens: 2000,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: `<sentences>\n${sentences
            .map((s, i) => `${i + 1}. ${s.text}`)
            .join("\n")}\n</sentences>\n<issues>\n${missing
            .map((m, i) => `${i + 1}. ${m.tag}：${m.message}`)
            .join("\n")}\n</issues>`,
        },
      ],
      output_config: { format: zodOutputFormat(PickSchema) },
    });
    const ok =
      response.stop_reason !== "max_tokens" && Boolean(response.parsed_output);
    args.onCall?.({
      name: "studentQuote",
      model: response.model,
      stopReason: response.stop_reason,
      usage: summarizeUsage(response.usage),
      ok,
    });
    if (!ok || !response.parsed_output) return out;
    for (const p of response.parsed_output.picks) {
      const m = missing[p.issue - 1];
      const s = sentences[p.sentence - 1];
      if (!m || !s || out.has(m.tag)) continue;
      out.set(m.tag, withId(s.text));
    }
  } catch (err) {
    // 本人の文が取れなくても添削・弱点の保存は続ける
    console.warn("[student-quote] failed:", err);
  }
  return out;
}
