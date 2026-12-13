"use client";

import type { ReactNode } from "react";
import { ThemeProvider } from "next-themes";
import { AuthProvider } from "@/contexts/AuthContext";
import { TutorialProvider } from "@/contexts/TutorialContext";
import { SwrCacheProvider } from "@/components/SwrCacheProvider";
import { LessonRecorderProvider } from "@/components/call/LessonRecorderHost";
import { CallDockProvider } from "@/components/call/CallDock";
import { Toaster } from "@/components/ui/sonner";
import { ForegroundNotifier } from "@/components/notifications/ForegroundNotifier";

/**
 * アプリ全体のプロバイダ。
 *
 * テーマはライト固定（`forcedTheme`）。テーマ切替UIが存在せず `.dark` が付く経路が
 * 無いため、実態を明示して localStorage の残留値などで意図せずダークにならないようにする。
 * ダークモードを正式対応する場合は、切替UIの追加と `dark:` 欠落箇所の洗い出しを
 * セットで行うこと（docs/ui-audit-fix-plan-2026-07-25.md B-5）。
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      forcedTheme="light"
      disableTransitionOnChange
    >
      <AuthProvider>
        {/* SWR キャッシュは AuthProvider の内側。uid を見て分離する */}
        <SwrCacheProvider>
          <TutorialProvider>
            {/* 授業の録音はここで持つ（画面を移っても止めない・二重に録らない） */}
            <LessonRecorderProvider>
              {/* 通話は小窓で持つ（画面を移っても切らない） */}
              <CallDockProvider>{children}</CallDockProvider>
            </LessonRecorderProvider>
            {/*
              通知の受け手はアプリ全体に置く。
              AppLayout の中に置いていたため、通話画面・ツアー・ログインなど
              AppLayout を通さない画面を開いている間は、FCM が「見えている
              ウィンドウがある」と判断して転送するのに受け手がおらず、
              OS通知もトーストも出ずに消えていた。
            */}
            <ForegroundNotifier />
            <Toaster />
          </TutorialProvider>
        </SwrCacheProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
