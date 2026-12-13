"use client";

import { useSyncExternalStore } from "react";

/**
 * PC の左メニューを畳んでいるか。端末（ブラウザ）ごとに覚え、次に開いたときも同じにする。
 * 左メニューと上の帯の開閉ボタンの両方から読むので、1か所で持つ。
 */
const KEY = "app-sidebar-collapsed";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setSidebarCollapsed(next: boolean) {
  try {
    window.localStorage.setItem(KEY, next ? "1" : "0");
  } catch {
    /* 保存できなくても、この画面の間は切り替える */
  }
  current = next;
  listeners.forEach((l) => l());
}

let current: boolean | null = null;

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (current ??= read()),
    () => false
  );
}
