/**
 * 古い画面からの上書きを断るための版の比較（サーバー側）。
 *
 * 画面は最後に読んだ・書いた版を baseUpdatedAt として送る。保存先の版の方が新しければ
 * 断る（409）。版の型はコレクションで違う（essayDrafts は Timestamp、sessions・documents は
 * ISO 文字列。CLAUDE.md §6.5）ので両方を読む。
 * - body に baseUpdatedAt のキーが無い: この仕組みより前の画面なので通す。
 * - baseUpdatedAt が null・読めない: 版が分からないので、既存の版がある文書には書かせない。
 */

/** Timestamp・Date・ISO 文字列・ミリ秒を ミリ秒に。読めなければ undefined。 */
export function versionMillis(v: unknown): number | undefined {
  if (v == null) return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") {
    const ms = Date.parse(v);
    return Number.isNaN(ms) ? undefined : ms;
  }
  if (v instanceof Date) return v.getTime();
  const t = v as { toMillis?: () => number };
  if (typeof t.toMillis === "function") return t.toMillis();
  return undefined;
}

/**
 * 保存してよいか。断るときは保存先の版（ISO 文字列）を返す。よければ null。
 * @param body リクエストの本文（baseUpdatedAt を見る）
 * @param currentVersion 保存先の今の版（無ければ undefined）
 */
export function staleVersion(
  body: Record<string, unknown>,
  currentVersion: unknown
): string | null {
  if (!("baseUpdatedAt" in body)) return null;
  const currentMs = versionMillis(currentVersion);
  if (currentMs === undefined) return null;
  const baseMs = versionMillis(body.baseUpdatedAt);
  if (baseMs === undefined || currentMs > baseMs) {
    return new Date(currentMs).toISOString();
  }
  return null;
}
