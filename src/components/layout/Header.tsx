"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useAuth } from "@/contexts/AuthContext";
import { signOutUser } from "@/lib/firebase/auth";
import { MobileMenuContent } from "./MobileMenuContent";
import { setSidebarCollapsed, useSidebarCollapsed } from "@/lib/ui/sidebar-collapsed";

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const sidebarCollapsed = useSidebarCollapsed();
  const { user, userProfile } = useAuth();
  const pathname = usePathname();
  // スーパー管理者が管理者になり替わる導線は廃止した。
  // 塾ごとの担当分離が崩れ、別法人の生徒が見えてしまう事故につながる。

  const initials =
    userProfile?.displayName
      ?.split(" ")
      .map((n) => n[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() ?? "?";

  // 簡易パンくず生成
  const getPageTitle = (pathname: string): string => {
    if (pathname.startsWith("/student/essay/choco")) return "小論文 / ちょこ添削";
    if (pathname.startsWith("/student/essay/new")) return "小論文 / 新規作成";
    if (pathname.startsWith("/student/essay")) return "小論文";
    if (pathname.startsWith("/student/interview/new")) return "面接 / 新規作成";
    if (pathname.startsWith("/student/interview")) return "面接";
    if (pathname.startsWith("/student/activities")) return "活動実績";
    if (pathname.startsWith("/student/documents")) return "出願書類";
    if (pathname.startsWith("/student/universities")) return "大学検索";
    if (pathname.startsWith("/student/sessions")) return "面談記録";
    if (pathname.startsWith("/student/dashboard")) return "ダッシュボード";
    if (pathname.startsWith("/admin/students")) return "生徒管理";
    if (pathname.startsWith("/admin/alerts")) return "通知";
    if (pathname.startsWith("/admin/reports")) return "レポート";
    if (pathname === "/admin/sessions") return "授業の予定";
    if (pathname.startsWith("/admin/sessions")) return "授業";
    if (pathname.startsWith("/admin/universities")) return "大学管理";
    if (pathname.startsWith("/admin/dashboard")) return "管理者ダッシュボード";
    if (pathname.startsWith("/superadmin/admins")) return "管理者管理";
    if (pathname.startsWith("/superadmin/students")) return "生徒管理";
    if (pathname.startsWith("/superadmin/teachers")) return "講師管理";
    if (pathname.startsWith("/superadmin/dashboard")) return "スーパーダッシュボード";
    if (pathname.startsWith("/superadmin/ai-costs")) return "AIの費用";
    return "ホーム";
  };

  return (
    <header
      data-app-chrome="header"
      className="relative flex h-[var(--app-header-height)] items-center justify-between border-b border-border/60 bg-background px-4 gap-2"
    >
      <Button
        variant="ghost"
        size="icon"
        className="lg:hidden"
        onClick={() => setMenuOpen(true)}
        aria-label="メニューを開く"
      >
        <Menu className="size-5" />
      </Button>
      {/* PC: 左メニューを畳んで画面を広く使う */}
      <Button
        variant="ghost"
        size="icon"
        className="hidden size-11 lg:inline-flex"
        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
        aria-label={sidebarCollapsed ? "メニューを開く" : "メニューを閉じる"}
        title={sidebarCollapsed ? "メニューを開く" : "メニューを閉じる"}
      >
        {sidebarCollapsed ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
      </Button>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" showCloseButton className="w-[85vw] sm:w-[360px] p-0">
          <MobileMenuContent onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>

      {/* スマホ専用: 中央にロゴ */}
      <Link
        href={
          // スーパー管理者は自分のダッシュボードへ。管理者側へは入らない
          userProfile?.role === "superadmin"
            ? "/superadmin/dashboard"
            : userProfile?.role === "admin"
              ? "/admin/dashboard"
              : userProfile?.role === "teacher"
                ? "/teacher/dashboard"
                : "/student/dashboard"
        }
        className="lg:hidden absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center"
        aria-label="ホームへ"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.svg" alt="coach for 総合型選抜" className="h-9 lg:h-6 dark:hidden" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-dark.svg" alt="coach for 総合型選抜" className="h-9 lg:h-6 hidden dark:block" />
      </Link>

      {/* PC以上: タイトル領域（<1024px は中央ロゴを出すため非表示） */}
      {/* 右の名前の幅に引っ張られないよう、ヘッダー全体の中央に置く */}
      <h1 className="hidden lg:block absolute left-1/2 top-1/2 max-w-[40%] -translate-x-1/2 -translate-y-1/2 truncate text-lg font-semibold text-foreground">
        {getPageTitle(pathname)}
      </h1>

      <div className="flex-1" />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button className="flex items-center gap-2.5 rounded-full px-2 py-1 min-h-[44px] min-w-[44px] outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring" />
          }
        >
          <span className="hidden max-w-[9rem] truncate text-sm font-medium sm:block">
            {userProfile?.displayName ?? "User"}
          </span>
          <Avatar size="default">
            <AvatarImage
              src={userProfile?.photoURL ?? user?.photoURL ?? undefined}
              alt={userProfile?.displayName ?? "User"}
            />
            <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
              {initials}
            </AvatarFallback>
          </Avatar>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="bottom" sideOffset={8}>
          <div className="px-2 py-1.5">
            <p className="text-sm font-medium">
              {userProfile?.displayName ?? "User"}
            </p>
            <p className="text-xs text-muted-foreground">
              {userProfile?.email}
            </p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => signOutUser()}>
            ログアウト
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
