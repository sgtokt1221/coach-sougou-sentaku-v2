/**
 * AI の費用の記録。すべての AI 呼び出しはここを通す（`aiTraces` に1呼び出し1件）。
 *
 * - Claude は `createAnthropic(caller)` で作った client を使う。応答の usage を読んで自動で記録する
 *   （`new Anthropic()` を直に作ると記録されない。scripts/verify-ai-pricing.ts が見張る）
 * - 文字起こし・声の面接は `recordAiUsage` を直に呼ぶ
 * - 記録は await して書く（応答の後に投げると取りこぼす）。失敗しても AI の機能は落とさない
 *
 * 誰の費用か
 * - `{ feature, uid }`: 生徒1人のための仕事。講師が生徒の答案で作るときも生徒の uid
 * - `{ feature, system: true }`: 塾・全体のための仕事（学部の特色・合格者ラインなど）
 * - 環境変数 `AI_USAGE_SCOPE=eval` のときは評価スクリプトとして記録する（生徒の費用に入れない）
 */

import Anthropic from "@anthropic-ai/sdk";
import type { AiFeature } from "./features";
import {
  claudeCostUsd,
  transcribeCostUsd,
  usdToJpy,
  type ClaudeUsageAmounts,
} from "./pricing";

export type AiCaller =
  | { feature: AiFeature; uid: string }
  | { feature: AiFeature; system: true };

export type AiUsageScope = "student" | "system" | "eval";

export interface AiUsageRecord {
  provider: "anthropic" | "openai" | "google";
  feature: AiFeature;
  model: string;
  caller: AiCaller | undefined;
  costUsd: number | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  webSearches?: number;
  audioSeconds?: number;
  /** 指定すると同じ ID に上書きする（声の面接のように何度も送るもの） */
  docId?: string;
  meta?: Record<string, unknown>;
}

/** 書き込みを待つ上限。Firestore が詰まっても AI の応答を止めない */
const WRITE_TIMEOUT_MS = 3000;

export function aiUsageScopeOf(caller: AiCaller | undefined): AiUsageScope {
  if (process.env.AI_USAGE_SCOPE === "eval") return "eval";
  if (!caller || "system" in caller) return "system";
  return "student";
}

export async function recordAiUsage(r: AiUsageRecord): Promise<void> {
  try {
    const { adminDb } = await import("@/lib/firebase/admin");
    if (!adminDb) return;
    const { FieldValue } = await import("firebase-admin/firestore");
    const uid = r.caller && "uid" in r.caller ? r.caller.uid : null;
    const data: Record<string, unknown> = {
      provider: r.provider,
      feature: r.feature,
      model: r.model,
      scope: aiUsageScopeOf(r.caller),
      costUsd: r.costUsd,
      costJpy: usdToJpy(r.costUsd),
      inputTokens: r.inputTokens ?? 0,
      outputTokens: r.outputTokens ?? 0,
      cacheReadTokens: r.cacheReadTokens ?? 0,
      cacheWriteTokens: r.cacheWriteTokens ?? 0,
      webSearches: r.webSearches ?? 0,
      audioSeconds: r.audioSeconds ?? 0,
      ok: true,
      createdAt: FieldValue.serverTimestamp(),
    };
    if (uid) data.uid = uid;
    if (r.meta) data.meta = r.meta;
    const col = adminDb.collection("aiTraces");
    const write = r.docId ? col.doc(r.docId).set(data) : col.add(data);
    await Promise.race([
      write,
      new Promise((resolve) => setTimeout(resolve, WRITE_TIMEOUT_MS)),
    ]);
  } catch (err) {
    console.warn("[ai-usage] failed to record:", err);
  }
}

interface ClaudeUsageJson {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  } | null;
  server_tool_use?: { web_search_requests?: number } | null;
}

export function claudeAmountsOf(usage: ClaudeUsageJson): ClaudeUsageAmounts {
  const write1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const writeAll = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWrite5mTokens: Math.max(0, writeAll - write1h),
    cacheWrite1hTokens: write1h,
    webSearches: usage.server_tool_use?.web_search_requests ?? 0,
  };
}

/**
 * Claude の応答（JSON）1件を記録する。値段はリクエストで指定したモデル名で引く
 * （応答の model は日付付きの別名のことがある）。
 */
export async function recordClaudeUsage(
  caller: AiCaller | undefined,
  requestedModel: string | undefined,
  response: { model?: string; usage?: ClaudeUsageJson | null }
): Promise<void> {
  if (!response.usage) return;
  const model = requestedModel ?? response.model ?? "unknown";
  const a = claudeAmountsOf(response.usage);
  await recordAiUsage({
    provider: "anthropic",
    feature: caller?.feature ?? "script",
    model,
    caller,
    costUsd: claudeCostUsd(model, a),
    inputTokens: a.inputTokens,
    outputTokens: a.outputTokens,
    cacheReadTokens: a.cacheReadTokens,
    cacheWriteTokens: a.cacheWrite5mTokens + a.cacheWrite1hTokens,
    webSearches: a.webSearches,
  });
}

function urlOf(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** Messages API の成功応答を読んで記録する fetch。それ以外はそのまま通す */
function recordingFetch(caller: AiCaller | undefined): typeof fetch {
  return async (input, init) => {
    const res = await fetch(input, init);
    try {
      if (
        res.ok &&
        init?.method === "POST" &&
        /\/v1\/messages(\?|$)/.test(urlOf(input))
      ) {
        let requestedModel: string | undefined;
        if (typeof init.body === "string") {
          requestedModel = (JSON.parse(init.body) as { model?: string }).model;
        }
        const json = (await res.clone().json()) as {
          model?: string;
          usage?: ClaudeUsageJson;
        };
        await recordClaudeUsage(caller, requestedModel, json);
      }
    } catch (err) {
      console.warn("[ai-usage] could not read usage:", err);
    }
    return res;
  };
}

/**
 * 費用を記録する Claude の client。`new Anthropic()` の代わりに必ずこれを使う。
 * caller が無いとき（型検査の外のスクリプト）は「スクリプト」として全体の分に入れる。
 */
export function createAnthropic(
  caller: AiCaller,
  opts: { apiKey?: string } = {}
): Anthropic {
  return new Anthropic({
    ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
    fetch: recordingFetch(caller),
  });
}

/** OpenAI の文字起こし1回を記録する。秒数は応答の duration か音声の長さ */
export async function recordTranscription(
  caller: AiCaller,
  model: string,
  seconds: number
): Promise<void> {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  await recordAiUsage({
    provider: "openai",
    feature: caller.feature,
    model,
    caller,
    costUsd: transcribeCostUsd(model, seconds),
    audioSeconds: Math.round(seconds * 10) / 10,
  });
}
