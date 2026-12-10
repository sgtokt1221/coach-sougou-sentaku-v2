import { authFetch } from "@/lib/api/client";
import { AutosaveConflictError } from "@/lib/autosave/controller";

/** 最後に読んだ・書いた版。null は「版が分からない」（サーバーは既存の文書へ書かない）。 */
export interface VersionRef {
  current: string | null;
}

/**
 * 版を付けて保存する（自動保存の saveFn から呼ぶ）。
 * - body に baseUpdatedAt を足す。サーバーの方が新しければ 409 → AutosaveConflictError。
 * - 成功したら応答の updatedAt を次の版として version に入れる。
 * - 応答の中身で入力欄を置き換えないこと（打っている途中の文字が巻き戻る）。
 */
export async function versionedSave<R = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
  version: VersionRef,
  method: "PATCH" | "PUT" | "POST" = "PATCH"
): Promise<R> {
  const res = await authFetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, baseUpdatedAt: version.current }),
  });
  const data = (await res.json().catch(() => ({}))) as R & {
    error?: string;
    updatedAt?: unknown;
  };
  if (res.status === 409) {
    throw new AutosaveConflictError(
      typeof data.error === "string" ? data.error : undefined
    );
  }
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string"
        ? data.error
        : `保存できませんでした（${res.status}）`
    );
  }
  if (typeof data.updatedAt === "string") version.current = data.updatedAt;
  return data;
}
