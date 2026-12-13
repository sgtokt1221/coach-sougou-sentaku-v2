"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "./Sidebar";
import { Header } from "./Header";
import { BottomNav } from "./BottomNav";
import { KeyboardInsetManager } from "./KeyboardInsetManager";
import { IncomingCallModal } from "@/components/call/IncomingCallModal";
import { LessonPresenceBanner } from "@/components/sessions/LessonPresenceBanner";
import { LessonRecorderSlot } from "@/components/call/LessonRecorderHost";
import { getAppLayoutMode } from "@/lib/ui/app-layout-mode";
import { cn } from "@/lib/utils";
import { ArrowLeftToLine, ArrowRightToLine } from "lucide-react";
import { setSidebarCollapsed, useSidebarCollapsed } from "@/lib/ui/sidebar-collapsed";

export function AppLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const mode = getAppLayoutMode(pathname);
  const mainRef = useRef<HTMLElement>(null);
  const sidebarCollapsed = useSidebarCollapsed();

  // スクロールするのは window でなく main。main は画面をまたいで残るので、
  // Next.js の遷移では前の画面のスクロール位置がそのまま残り、次の画面が途中から
  // 開く（答案を出した画面の下の方から結果画面が開いていた）。画面が変わったら先頭に戻す
  useLayoutEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    // 高さは可視ビューポート(--vvh)に追従。スマホでキーボードが出ると shell が縮み、
    // チャット入力欄が可視領域(キーボード直上)に収まる。未対応/PCは 100dvh フォールバック。
    <div
      data-app-layout
      data-mobile-bottom-nav={mode.hideMobileBottomNav ? "hidden" : "visible"}
      className="fixed inset-x-0 top-0 flex overflow-hidden lg:static"
      style={
        {
          height: "var(--vvh, 100dvh)",
          "--app-bottom-nav-offset": mode.hideMobileBottomNav
            ? "0px"
            : "var(--app-bottom-nav-height)",
        } as CSSProperties
      }
    >
      <KeyboardInsetManager />
      {/* 通知の受け手は Providers に移した（AppLayout を通さない画面でも受けるため） */}
      {/* 着信。アプリを開いている間はここで鳴る（プッシュ通知は閉じているときの補助） */}
      <IncomingCallModal />
      <Sidebar />
      {/* PC: 左メニューの境目に置く開閉のつまみ。畳むと画面の左端に残る */}
      <button
        type="button"
        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        aria-label={sidebarCollapsed ? "メニューを開く" : "メニューを閉じる"}
        title={sidebarCollapsed ? "メニューを開く" : "メニューを閉じる"}
        className={cn(
          "bg-card text-muted-foreground hover:text-foreground hover:bg-accent fixed top-1/2 z-30 hidden h-11 w-6 -translate-y-1/2 items-center justify-center border shadow-sm transition-colors lg:flex",
          sidebarCollapsed ? "left-0 rounded-r-md border-l-0" : "left-64 -translate-x-1/2 rounded-md"
        )}
      >
        {sidebarCollapsed ? <ArrowRightToLine className="size-3.5" /> : <ArrowLeftToLine className="size-3.5" />}
      </button>
      {/* min-h-0 / min-w-0 で overflow がこのコンテナ〜main へ確実に伝播するようにする */}
      <div
        data-app-scroll
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* 面接など hideMobileHeader ルートはモバイルのみ共通 Header を隠す（PC は常に表示） */}
        <div
          className={mode.hideMobileHeader ? "hidden lg:contents" : "contents"}
        >
          <Header />
        </div>
        {/* 相手が授業に入ったら、どの画面でも出す */}
        <LessonPresenceBanner />
        {/* 授業の画面を離れても、録音中・保存中の授業はここに出す（録音は止めない） */}
        <LessonRecorderSlot className="bg-card flex shrink-0 flex-col gap-2 border-b px-4 py-2 empty:hidden" />
        {/* scrollOwner:
            - "main"  : 通常ページ。main が縦スクロールを所有。
                        常時スクロールバー(overflow-y-scroll)は PC のみ（スマホで不要な 4px 幅を出さない）。
            - "page"  : チャット・面接などの没入画面。main は overflow-hidden、ページ内部がスクロールを所有。
            下部インセットは両モード共通で確保（BottomNav 背面に主要操作が入らないように）。 */}
        <main
          ref={mainRef}
          className={cn(
            "bg-mesh min-h-0 min-w-0 flex-1 pb-[var(--app-mobile-bottom-inset)] lg:pb-8",
            mode.scrollOwner === "main"
              ? "overflow-x-hidden overflow-y-auto lg:overflow-y-scroll lg:[scrollbar-gutter:stable]"
              : "overflow-hidden"
          )}
        >
          {children}
        </main>
      </div>
      {!mode.hideMobileBottomNav && <BottomNav />}
    </div>
  );
}
