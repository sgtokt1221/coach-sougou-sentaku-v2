/**
 * AI の費用の記録の検査（validate:data）。
 * - 値段の計算（キャッシュ・Web 検索・文字起こし・声の面接）
 * - ソースにある Claude のモデル名がすべて値段の表にあること
 * - 記録を通らない AI の呼び出し（new Anthropic(・生の api.anthropic.com / api.openai.com）が無いこと
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  claudeCostUsd,
  claudePriceOf,
  geminiLiveCostUsd,
  transcribeCostUsd,
  usdToJpy,
} from "../src/lib/ai/pricing";
import { aiUsageScopeOf, claudeAmountsOf } from "../src/lib/ai/usage";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) {
    failed++;
    console.error(`NG ${name} ${detail}`);
  }
}
const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 1e-9;

// 値段の計算
const a = claudeAmountsOf({
  input_tokens: 1_000_000,
  output_tokens: 1_000_000,
  cache_read_input_tokens: 1_000_000,
  cache_creation_input_tokens: 2_000_000,
  cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 },
  server_tool_use: { web_search_requests: 3 },
});
// sonnet-4-6: 3 + 15 + 0.3 + 3*1.25 + 3*2 + 0.03
check("sonnet-4-6 の計算", near(claudeCostUsd("claude-sonnet-4-6", a), 3 + 15 + 0.3 + 3.75 + 6 + 0.03));
check("日付付きの名前", claudePriceOf("claude-haiku-4-5-20251001") != null);
check("sonnet-4 の日付付き", claudePriceOf("claude-sonnet-4-20250514") != null);
check("表に無いモデルは null", claudeCostUsd("claude-unknown-9", a) === null);
check("キャッシュ書き込みの古い形", claudeAmountsOf({ cache_creation_input_tokens: 10 }).cacheWrite5mTokens === 10);
check("文字起こし 90秒", near(transcribeCostUsd("whisper-1", 90), 0.009));
check("文字起こし 表に無い", transcribeCostUsd("x", 60) === null);
check(
  "声の面接",
  near(geminiLiveCostUsd({ audioIn: 1e6, textIn: 1e6, audioOut: 1e6, textOut: 1e6 }), 3 + 0.75 + 12 + 4.5)
);
check("円", usdToJpy(1) === 155);

// 誰の費用か
check("生徒", aiUsageScopeOf({ feature: "essay-review", uid: "u" }) === "student");
check("全体", aiUsageScopeOf({ feature: "faculty-info", system: true }) === "system");
check("指定なしは全体", aiUsageScopeOf(undefined) === "system");
process.env.AI_USAGE_SCOPE = "eval";
check("評価", aiUsageScopeOf({ feature: "essay-review", uid: "u" }) === "eval");
delete process.env.AI_USAGE_SCOPE;

// ソースの見張り
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const files = walk("src");
for (const f of files) {
  const s = readFileSync(f, "utf8");
  for (const m of s.matchAll(/["'`](claude-(?:opus|sonnet|haiku|fable|mythos)[a-z0-9-]*)["'`]/g)) {
    check("値段の表", claudePriceOf(m[1]) != null, `${f}: ${m[1]}`);
  }
  if (f !== "src/lib/ai/usage.ts" && /new Anthropic\(/.test(s)) {
    check("new Anthropic( は usage.ts だけ", false, f);
  }
  if (/api\.anthropic\.com/.test(s) && !/recordClaudeUsage/.test(s)) {
    check("生の Claude 呼び出しは記録する", false, f);
  }
  if (/api\.openai\.com/.test(s) && !/recordAiUsage|recordTranscription/.test(s)) {
    check("OpenAI の呼び出しは記録する", false, f);
  }
}

if (failed) {
  console.error(`verify-ai-pricing: ${failed} 件 NG`);
  process.exit(1);
}
console.log("verify-ai-pricing: OK");
