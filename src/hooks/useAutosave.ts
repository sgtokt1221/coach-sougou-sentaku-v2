"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AutosaveController,
  serializeAutosaveValue,
  type AutosaveStatus,
} from "@/lib/autosave/controller";

export type { AutosaveStatus } from "@/lib/autosave/controller";
export { AutosaveConflictError } from "@/lib/autosave/controller";

export interface UseAutosaveResult<T> {
  status: AutosaveStatus;
  lastSavedAt: Date | null;
  /** 未保存の変更があるか */
  dirty: boolean;
  /** 保留中のデバウンスを無視して即時保存する（タブ切り替え・ダイアログを閉じるときなど） */
  flush: () => Promise<void>;
  /** 失敗で止まった保存をやり直す */
  retry: () => Promise<void>;
  /** この値を保存済みとして取り込む（読み直した値・AIが書いた値。衝突もこれで解ける） */
  resetBaseline: (value: T) => void;
}

export interface UseAutosaveOptions<T> {
  /** デバウンス(ms)。既定 1500 */
  delay?: number;
  /** false の間は保存しない。データの読み込みが終わるまでは false にする。既定 true */
  enabled?: boolean;
  /** 画面から外れるとき（アプリ内の移動・タブの取り外し）に未保存分を送る。既定 true */
  flushOnUnmount?: boolean;
  /** ブラウザのタブが隠れる・ページを閉じるときに未保存分を送る。既定 true */
  flushOnHide?: boolean;
  /** false を返す値は保存しない（必須の欄が空など）。status は "invalid" になる */
  isValid?: (value: T) => boolean;
  /** 保存上の中身。これが同じなら変更とみなさない（空白だけの違いで保存しないなど） */
  saveKey?: (value: T) => unknown;
}

/**
 * value の変更をデバウンスして saveFn を呼ぶ自動保存フック。
 * 保存の直列化・衝突・再試行は AutosaveController が持つ。
 * - 初めて enabled になった描画の値を保存済みとみなす（読み込んだ値を変更扱いしない）。
 * - saveFn が AutosaveConflictError を投げたら status は "conflict" になり、
 *   resetBaseline で読み直した値を取り込むまで保存しない。
 */
export function useAutosave<T>(
  value: T,
  saveFn: (v: T) => Promise<void>,
  opts?: UseAutosaveOptions<T>
): UseAutosaveResult<T> {
  const delay = opts?.delay ?? 1500;
  const enabled = opts?.enabled ?? true;
  const flushOnUnmount = opts?.flushOnUnmount ?? true;
  const flushOnHide = opts?.flushOnHide ?? true;

  const [status, setStatus] = useState<AutosaveStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [dirty, setDirty] = useState(false);

  const valueRef = useRef(value);
  const saveFnRef = useRef(saveFn);
  const isValidRef = useRef(opts?.isValid);
  const saveKeyRef = useRef(opts?.saveKey);
  const enabledRef = useRef(enabled);
  const flushOnUnmountRef = useRef(flushOnUnmount);
  const armedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controllerRef = useRef<AutosaveController<T> | null>(null);

  useEffect(() => {
    valueRef.current = value;
    saveFnRef.current = saveFn;
    isValidRef.current = opts?.isValid;
    saveKeyRef.current = opts?.saveKey;
    enabledRef.current = enabled;
    flushOnUnmountRef.current = flushOnUnmount;
  });

  const getController = useCallback((): AutosaveController<T> => {
    if (!controllerRef.current) {
      controllerRef.current = new AutosaveController<T>(valueRef.current, {
        save: (v) => saveFnRef.current(v),
        getValue: () => valueRef.current,
        isValid: (v) => (isValidRef.current ? isValidRef.current(v) : true),
        key: (v) => (saveKeyRef.current ? saveKeyRef.current(v) : v),
        onStatus: (s, savedAt) => {
          setStatus(s);
          if (savedAt) setLastSavedAt(savedAt);
        },
        onDirty: setDirty,
      });
    }
    return controllerRef.current;
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flush = useCallback(async () => {
    clearTimer();
    if (!enabledRef.current) return;
    await getController().run();
  }, [clearTimer, getController]);

  const retry = useCallback(async () => {
    clearTimer();
    await getController().retry();
  }, [clearTimer, getController]);

  const resetBaseline = useCallback(
    (v: T) => {
      clearTimer();
      valueRef.current = v;
      getController().setBaseline(v);
    },
    [clearTimer, getController]
  );

  useEffect(() => {
    const controller = getController();
    // 無効中: 今の値を保存済みに同期するだけ（保存しない）。
    if (!enabled) {
      armedRef.current = false;
      controller.setBaseline(value);
      return;
    }
    // 初めて有効化された描画: 今の値を保存済みにする（読み込んだ値を変更とみなさない）。
    if (!armedRef.current) {
      armedRef.current = true;
      controller.setBaseline(value);
      return;
    }
    if (!controller.noteChange(value)) return;
    clearTimer();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void controller.run();
    }, delay);
    return clearTimer;
  }, [value, enabled, delay, getController, clearTimer]);

  // ブラウザのタブが隠れる・ページを閉じるときに送る
  useEffect(() => {
    if (!flushOnHide) return;
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const onPageHide = () => void flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [flushOnHide, flush]);

  // 画面から外れるとき（アプリ内の移動では visibilitychange が出ない）に送る
  useEffect(() => {
    return () => {
      clearTimer();
      const controller = controllerRef.current;
      if (!controller) return;
      if (
        flushOnUnmountRef.current &&
        enabledRef.current &&
        armedRef.current &&
        !controller.hasConflict &&
        controller.isDirty(valueRef.current)
      ) {
        void controller.run();
      }
      // 失敗後の自動再試行は画面を離れても残す（入力を失わせないため）
    };
  }, [clearTimer]);

  return { status, lastSavedAt, dirty, flush, retry, resetBaseline };
}

/** 2つの値が保存上同じか（呼び出し側で「中身を変えたか」を見るときに使う） */
export function sameAutosaveValue(a: unknown, b: unknown): boolean {
  return serializeAutosaveValue(a) === serializeAutosaveValue(b);
}
