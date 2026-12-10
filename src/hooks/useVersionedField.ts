"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAutosave, type UseAutosaveOptions } from "@/hooks/useAutosave";
import type { VersionRef } from "@/lib/api/versioned-save";

/**
 * サーバーの1つの欄を、版を付けて自動保存する入力の状態。
 *
 * - 入力は手元の value に持ち、打ち終わりで save(value, version) を呼ぶ。
 * - 保存の応答で入力欄を置き換えない（打っている途中の文字が巻き戻るため）。
 * - サーバーの版（serverVersion）が自分の書いた版と違うもの（AI の下書き・別の画面の保存）に
 *   変わったら、未保存の変更が無いときだけ取り込む。打っている途中なら取り込まず、
 *   次の保存が 409（衝突）になって「読み込み直す」が出る。
 *
 * @param serverValue サーバーの今の値（毎回作り直してよい。取り込むときだけ読む）
 * @param serverVersion サーバーの今の版（sessions.fieldVersions の該当欄）
 * @param save 保存。version を versionedSave に渡す
 * @param reload 衝突したときにサーバーの値と版を読み直す
 */
export function useVersionedField<T>(
  serverValue: T,
  serverVersion: string | undefined,
  save: (value: T, version: VersionRef) => Promise<void>,
  reload: () => Promise<{ value: T; version?: string }>,
  opts?: UseAutosaveOptions<T>
) {
  const [value, setValue] = useState<T>(serverValue);
  const versionRef = useRef<VersionRef>({ current: serverVersion ?? null });
  const serverValueRef = useRef(serverValue);
  useEffect(() => {
    serverValueRef.current = serverValue;
  });

  const autosave = useAutosave(
    value,
    useCallback((v: T) => save(v, versionRef.current), [save]),
    opts
  );
  const { dirty, resetBaseline } = autosave;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  });

  /** サーバーの値を保存済みとして取り込む */
  const adopt = useCallback(
    (next: T, version: string | undefined) => {
      versionRef.current.current = version ?? null;
      resetBaseline(next);
      setValue(next);
    },
    [resetBaseline]
  );

  // AI の下書き・別の画面の保存が届いたら、打っている途中でなければ取り込む
  useEffect(() => {
    if ((serverVersion ?? null) === versionRef.current.current) return;
    if (dirtyRef.current) return;
    adopt(serverValueRef.current, serverVersion);
  }, [serverVersion, adopt]);

  const getVersion = useCallback(() => versionRef.current, []);

  /** 衝突したときに読み直す（打っていた内容は捨てて、サーバーの内容にする） */
  const reloadFromServer = useCallback(async () => {
    const fresh = await reload();
    adopt(fresh.value, fresh.version);
  }, [reload, adopt]);

  return {
    value,
    setValue,
    autosave,
    reload: reloadFromServer,
    /** 同じ版を使うほかの操作（段階の変更など）を versionedSave で送るときに渡す。操作の中で呼ぶ */
    getVersion,
  };
}
