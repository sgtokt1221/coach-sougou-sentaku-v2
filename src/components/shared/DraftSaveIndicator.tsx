"use client";

import {
  AlertTriangle,
  Check,
  Cloud,
  Loader2,
  RefreshCw,
  Save,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DraftSyncStatus } from "@/hooks/usePersistentDraft";
import type { AutosaveStatus } from "@/hooks/useAutosave";

interface DraftSaveIndicatorProps {
  status: DraftSyncStatus | AutosaveStatus;
  restored?: boolean;
  lastSavedAt?: Date | null;
  onSaveNow?: () => void;
  /**
   * draft: 端末にも写しを残す下書き（usePersistentDraft）。
   * record: サーバーにだけ保存する記録（useAutosave）。失敗の文言と再試行が違う。
   */
  variant?: "draft" | "record";
  /** record で失敗したときの再試行 */
  onRetry?: () => void;
  /** 衝突したときに読み直す */
  onReload?: () => void;
  className?: string;
}

export function DraftSaveIndicator({
  status,
  restored = false,
  lastSavedAt,
  onSaveNow,
  variant = "draft",
  onRetry,
  onReload,
  className = "",
}: DraftSaveIndicatorProps) {
  const time = lastSavedAt?.toLocaleTimeString("ja-JP", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const content =
    status === "loading"
      ? { Icon: Loader2, text: "下書きを確認中", iconClass: "animate-spin" }
      : status === "saving"
        ? { Icon: Loader2, text: "途中保存中...", iconClass: "animate-spin" }
        : status === "conflict"
          ? {
              Icon: AlertTriangle,
              text: "別の画面でより新しい内容が保存されています",
              iconClass: "text-red-600",
            }
          : status === "invalid"
            ? {
                Icon: AlertTriangle,
                text: "未入力の項目があるため保存していません",
                iconClass: "text-amber-600",
              }
            : status === "error"
              ? {
                  Icon: AlertTriangle,
                  text:
                    variant === "record"
                      ? "保存できませんでした"
                      : "クラウド同期に失敗（入力はこの端末に保存されます）",
                  iconClass: "text-amber-600",
                }
              : restored
                ? {
                    Icon: Cloud,
                    text: "前回の続きから再開しました",
                    iconClass: "text-teal-600",
                  }
                : status === "saved"
                  ? {
                      Icon: Check,
                      text: time ? `${time} に自動保存済み` : "自動保存済み",
                      iconClass: "text-emerald-600",
                    }
                  : {
                      Icon: Cloud,
                      text: "入力内容は自動保存されます",
                      iconClass: "",
                    };

  return (
    <div
      className={`text-muted-foreground flex min-h-8 flex-wrap items-center justify-between gap-2 text-xs ${className}`}
      aria-live="polite"
    >
      <span className="flex items-center gap-1.5">
        <content.Icon className={`size-3.5 ${content.iconClass}`} />
        {content.text}
      </span>
      {status === "conflict" && onReload && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-2 text-xs"
          onClick={onReload}
        >
          <RefreshCw className="size-3.5" />
          読み込み直す
        </Button>
      )}
      {status === "error" && onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-2 text-xs"
          onClick={onRetry}
        >
          <RefreshCw className="size-3.5" />
          もう一度保存
        </Button>
      )}
      {onSaveNow && status !== "conflict" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-xs"
          onClick={onSaveNow}
          disabled={status === "loading" || status === "saving"}
        >
          <Save className="size-3.5" />
          今すぐ保存
        </Button>
      )}
    </div>
  );
}
