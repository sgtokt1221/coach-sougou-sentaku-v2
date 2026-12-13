"use client";

import { ArrowUp, Loader2 } from "lucide-react";
import { useAutoGrowTextarea } from "@/hooks/useAutoGrowTextarea";
import { cn } from "@/lib/utils";

/**
 * AIコーチの欄の共通の見た目（書類・小論文・授業の板で同じにする）。
 * - CoachHeader: ロゴを真ん中に置いたティールの帯
 * - CoachIntro: まだ話していないときの大きなオーブと問いかけ・よく使う相談
 * - CoachComposer: 1行から改行で伸びる入力欄と送るボタン（話し始めたらオーブ）
 */

export function CoachHeader({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "bg-primary flex h-14 shrink-0 items-center justify-center px-4",
        className
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-on-teal.svg" alt="coach for 総合型選抜" className="h-9" />
    </div>
  );
}

export function CoachIntro({
  question,
  prompts,
  onPick,
  disabled,
}: {
  question: string;
  prompts?: readonly string[];
  onPick?: (prompt: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-5 px-4 py-8 text-center">
      <span aria-hidden="true" className="coach-orb coach-orb-halo size-28">
        <span className="coach-orb-swirl" />
      </span>
      <p className="max-w-xs text-base leading-relaxed font-bold whitespace-pre-wrap">
        {question}
      </p>
      {prompts && prompts.length > 0 && onPick && (
        <div className="flex max-w-sm flex-wrap justify-center gap-2">
          {prompts.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPick(p)}
              disabled={disabled}
              className="min-h-10 cursor-pointer rounded-full bg-teal-50 px-3.5 py-2 text-sm font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-50 dark:bg-teal-950 dark:text-teal-200"
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CoachComposer({
  id,
  value,
  onChange,
  onSend,
  sending,
  disabled,
  placeholder,
  maxLength,
  orb,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
  disabled?: boolean;
  placeholder: string;
  maxLength?: number;
  /** 送るボタンをオーブにする。大きなオーブを出している間は普通のボタン */
  orb: boolean;
}) {
  const ref = useAutoGrowTextarea<HTMLTextAreaElement>(value, 168);
  const canSend = !!value.trim() && !sending && !disabled;
  return (
    <div className="bg-background focus-within:ring-primary/30 flex items-end gap-2 rounded-[26px] border p-1 pl-4 focus-within:ring-2">
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <textarea
        id={id}
        ref={ref}
        rows={1}
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter は改行。送信はボタンか Cmd/Ctrl+Enter
          if (
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey) &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            if (canSend) onSend();
          }
        }}
        placeholder={placeholder}
        disabled={disabled || sending}
        // スマホは16px（それより小さいと iPhone が欄を押したときに画面を拡大する）
        className="placeholder:text-muted-foreground placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap min-h-11 min-w-0 flex-1 resize-none border-0 bg-transparent py-2.5 text-base leading-6 shadow-none transition-none outline-none focus-visible:shadow-none focus-visible:outline-none disabled:opacity-60 sm:text-sm sm:leading-6"
      />
      {orb ? (
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          aria-label={sending ? "考え中" : "送信"}
          className={cn(
            "coach-orb coach-orb-inline size-11",
            sending ? "coach-orb-busy" : !canSend && "coach-orb-rest"
          )}
        >
          <span aria-hidden="true" className="coach-orb-swirl" />
          {!sending && <ArrowUp className="size-5" strokeWidth={2.4} />}
        </button>
      ) : (
        <button
          type="button"
          onClick={onSend}
          disabled={!canSend}
          aria-label="送信"
          className="bg-primary text-primary-foreground flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:cursor-default disabled:opacity-40"
        >
          {sending ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <ArrowUp className="size-5" strokeWidth={2.4} />
          )}
        </button>
      )}
    </div>
  );
}
