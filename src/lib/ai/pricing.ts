/**
 * AI の単価の正本。費用の記録（usage.ts）と検査（scripts/verify-ai-pricing.ts）がここだけを見る。
 *
 * 単価は 1M トークンあたりの USD。キャッシュの書き込みは input の 1.25 倍（5分）/ 2 倍（1時間）。
 * 値は Anthropic の料金表（2026-11 時点）。モデルを足したら必ずここにも足す
 * （表に無いモデルは費用が null になり、本部の画面に「値段の分からない呼び出し」として出る）。
 */

export const USD_TO_JPY = 155;

interface ClaudePrice {
  input: number;
  output: number;
  cacheRead: number;
}

const CLAUDE_PRICES: Record<string, ClaudePrice> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-sonnet-4": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

/** Web 検索ツール 1回あたり（$10 / 1,000回） */
export const WEB_SEARCH_USD = 0.01;

/**
 * モデル名から単価を引く。日付付きの名前（claude-haiku-4-5-20251001）は日付を落として引く。
 * 表に無ければ null（0円扱いにしない）。
 */
export function claudePriceOf(model: string): ClaudePrice | null {
  if (CLAUDE_PRICES[model]) return CLAUDE_PRICES[model];
  const undated = model.replace(/-\d{8}$/, "");
  return CLAUDE_PRICES[undated] ?? null;
}

export interface ClaudeUsageAmounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  webSearches: number;
}

export function claudeCostUsd(model: string, u: ClaudeUsageAmounts): number | null {
  const p = claudePriceOf(model);
  if (!p) return null;
  return (
    (u.inputTokens * p.input +
      u.outputTokens * p.output +
      u.cacheReadTokens * p.cacheRead +
      u.cacheWrite5mTokens * p.input * 1.25 +
      u.cacheWrite1hTokens * p.input * 2) /
      1_000_000 +
    u.webSearches * WEB_SEARCH_USD
  );
}

/** OpenAI の文字起こし（1分あたりの USD） */
const TRANSCRIBE_USD_PER_MIN: Record<string, number> = {
  "whisper-1": 0.006,
  "gpt-4o-transcribe": 0.006,
};

export function transcribeCostUsd(model: string, seconds: number): number | null {
  const perMin = TRANSCRIBE_USD_PER_MIN[model];
  if (perMin == null) return null;
  return (seconds / 60) * perMin;
}

/**
 * Gemini Live（声の面接、gemini-4-live）。1M トークンあたりの USD（2026-12 の公式の料金表、有料枠）。
 * 出力の値段は思考のトークンを含む。
 */
const GEMINI_LIVE_USD_PER_M = {
  audioIn: 3,
  textIn: 0.75,
  audioOut: 12,
  textOut: 4.5,
};

export interface GeminiLiveAmounts {
  audioIn: number;
  textIn: number;
  audioOut: number;
  textOut: number;
}

export function geminiLiveCostUsd(a: GeminiLiveAmounts): number {
  const p = GEMINI_LIVE_USD_PER_M;
  return (
    (a.audioIn * p.audioIn +
      a.textIn * p.textIn +
      a.audioOut * p.audioOut +
      a.textOut * p.textOut) /
    1_000_000
  );
}

export function usdToJpy(usd: number | null): number | null {
  return usd == null ? null : Math.round(usd * USD_TO_JPY * 10000) / 10000;
}

/** 検査用: 表にあるモデル名 */
export const PRICED_CLAUDE_MODELS = Object.keys(CLAUDE_PRICES);
