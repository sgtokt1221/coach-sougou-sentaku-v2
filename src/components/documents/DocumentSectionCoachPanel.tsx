"use client";

import { LoadingDots } from "@/components/ui/loading-dots";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MessageSquare,
  Loader2,
  Sparkles,
  CornerDownLeft,
  Target,
  Sprout,
  Wand2,
  FileText,
} from "lucide-react";
import Link from "next/link";
import { useAuthSWR } from "@/lib/api/swr";
import { Button } from "@/components/ui/button";
import { MobileSlideOverPanel } from "@/components/shared/MobileSlideOverPanel";
import { authFetch } from "@/lib/api/client";
import { stripSuggestion } from "@/lib/ai/prompts/document-coach";
import { APReference } from "@/components/coach/APReference";
import { SelfAnalysisReference } from "@/components/essay/SelfAnalysisReference";
import type {
  DocumentCoachMessage,
  DocumentSectionCoachRequest,
  DocumentSectionCoachResponse,
  DocumentSectionCoachThread,
} from "@/lib/types/document-coach";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import {
  CoachComposer,
  CoachHeader,
  CoachIntro,
} from "@/components/coach/CoachChrome";

const OPENING_MESSAGE: DocumentCoachMessage = {
  role: "assistant",
  content:
    "このセクションについて一緒に考えていきましょう。まずは、ここで伝えたいことや浮かんでいるイメージを聞かせてください。",
  at: new Date(0).toISOString(),
};

function draftKeyPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 48) || "new";
}

/** 参照タブ定義（コーチ対話 / AP / 自己分析）。小論文添削コーチと揃える。 */
/** 話す前に並べる、よく使う相談 */
const DOC_COACH_PROMPTS = [
  "何から書けばいい？",
  "この段落の弱いところは？",
  "APとつながってる？",
] as const;

const TAB_DEFS = [
  { id: "coach", label: "コーチ", Icon: MessageSquare },
  { id: "ap", label: "AP", Icon: Target },
  { id: "self", label: "自己分析", Icon: Sprout },
] as const;

/** 同じ大学・学部に出す、ほかの提出予定の書類（/api/documents/[id]/companions） */
interface CompanionDoc {
  id: string;
  name: string;
  title: string;
  content: string;
}

export interface FocusedSection {
  id: string;
  title: string;
  guidingQuestion: string;
  content: string;
}

interface Props {
  frameworkType: string;
  focusedSection: FocusedSection | null;
  documentType?: string;
  universityId?: string;
  facultyId?: string;
  docId?: string | null;
  /** フォーカス中以外のセクション（参照用）。重複や流れの相談に答えるのに要る */
  otherSections?: { title: string; content: string }[];
  /** 候補の文章でセクションを置き換える */
  onApplySuggestion: (sectionId: string, text: string) => void;
  /**
   * 候補の文章をセクションの末尾に足す。渡したときだけ「末尾に足す」を出す
   * （編集画面はセクション＝本文全体なので、置き換えと足すの両方が要る）
   */
  onAppendSuggestion?: (sectionId: string, text: string) => void;
  /**
   * 先頭のボタンの文言（候補をどう入れるか）。渡さなければ「このセクションに入れる」。
   * 編集画面は選択範囲・候補の長さで入れ方が変わるので、ここで文言を受け取る
   */
  describeApply?: (text: string) => string;
  /**
   * コーチの助言のとおりに本文を書き換える。
   *
   * 書き換えは「AIで書き換え」の欄でしかできず、コーチに直してもらった内容を
   * 自分で言い直して指示する必要があった。ここから同じ書き換えを起こし、
   * 案の確認と置き換えは既存の承認フロー（プレビュー→置き換える）に任せる。
   * 書き換えができない画面（まだ保存されていない下書き）では渡さない。
   */
  onRequestRewrite?: (instruction: string) => void;
  rewriting?: boolean;
}

/**
 * 志望理由書セクション単位 AIコーチパネル。
 *
 * 左 sticky (lg+) / モバイル FAB+Sheet。
 * focusedSection.id が変わるたびに対話スレッドが切り替わり、
 * セクションごとに別の threadId を保持する。
 * 既存スレッドがあれば API GET で履歴復元 (docId + sectionId)。
 */
export function DocumentSectionCoachPanel(props: Props) {
  return (
    <>
      {/* デスクトップ */}
      <div className="lg:bg-card hidden lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:rounded-lg lg:border">
        <PanelBody {...props} />
      </div>

      {/*
        モバイル: 書類の編集画面（/student/documents/[id]）や小論文添削と同じ
        段階スナップ式のスライドパネルに揃える。以前はボタン＋Sheet だったため、
        本文を書きながら覗く（peek）ことができず、画面ごとに操作が違っていた。
      */}
      <MobileSlideOverPanel label="AIコーチ" title="AIコーチ">
        <PanelBody {...props} />
      </MobileSlideOverPanel>
    </>
  );
}

function PanelBody({
  frameworkType,
  focusedSection,
  documentType,
  universityId,
  facultyId,
  docId,
  otherSections,
  onApplySuggestion,
  onAppendSuggestion,
  describeApply,
  onRequestRewrite,
  rewriting,
}: Props) {
  // セクションごとの会話状態を Map で保持し、フォーカス切替時にスワップする
  const [conversations, setConversations] = useState<
    Record<
      string,
      { threadId: string | null; messages: DocumentCoachMessage[] }
    >
  >({});
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 参照タブ。コーチ(対話) / AP / 自己分析 を小論文添削コーチと同様に切り替える
  /** コーチ / AP / 自己分析、またはつながっている書類の id */
  const [activeTab, setActiveTab] = useState<string>("coach");
  const { data: companionData } = useAuthSWR<{ documents: CompanionDoc[] }>(
    docId ? `/api/documents/${docId}/companions` : null
  );
  const companions = companionData?.documents ?? [];
  const tabs = [
    ...TAB_DEFS,
    ...companions.map((c) => ({ id: c.id, label: c.name, Icon: FileText })),
  ];
  // 開いていた書類が提出予定から外れたら、コーチに戻す
  const currentTab = tabs.some((t) => t.id === activeTab) ? activeTab : "coach";
  const companion = companions.find((c) => c.id === currentTab) ?? null;
  const [restoredKeys, setRestoredKeys] = useState<Set<string>>(new Set());
  // セクションごとの最新の振り込み候補 (AI が直前ターンで返したもの)
  const [suggestions, setSuggestions] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement>(null);

  const currentKey = focusedSection?.id ?? null;
  const current = currentKey
    ? (conversations[currentKey] ?? {
        threadId: null,
        messages: [OPENING_MESSAGE],
      })
    : null;

  const ensureSlot = useCallback((key: string) => {
    setConversations((prev) => {
      if (prev[key]) return prev;
      return {
        ...prev,
        [key]: { threadId: null, messages: [OPENING_MESSAGE] },
      };
    });
  }, []);

  // フォーカス切替時にスロットを確保
  useEffect(() => {
    if (currentKey) ensureSlot(currentKey);
  }, [currentKey, ensureSlot]);

  useEffect(() => {
    setInput("");
  }, [currentKey]);

  const restoreInputDraft = useCallback((saved: string) => {
    setInput(saved);
  }, []);
  const inputDraft = usePersistentDraft({
    key: `document-coach-${draftKeyPart(docId ?? "new")}-${draftKeyPart(currentKey ?? "none")}`,
    value: input,
    onRestore: restoreInputDraft,
    hasContent: (saved) => saved.trim().length > 0,
    enabled: Boolean(currentKey),
  });

  // 末尾スクロール
  useEffect(() => {
    // まだ話していないときは大きなオーブと問いかけを上から見せる
    const talked = !!current?.messages?.some((m) => m.role === "user");
    scrollRef.current?.scrollTo({
      top: talked ? scrollRef.current.scrollHeight : 0,
      behavior: talked ? "smooth" : "auto",
    });
  }, [current?.messages, sending]);

  // 既存スレッド復元 (docId + sectionId で検索)。docId が null なら復元しない (新規作成中)
  useEffect(() => {
    if (!focusedSection || !docId) return;
    const key = focusedSection.id;
    if (restoredKeys.has(key)) return;

    const ac = new AbortController();
    (async () => {
      try {
        const res = await authFetch(
          `/api/documents/section-coach?docId=${encodeURIComponent(docId)}&sectionId=${encodeURIComponent(key)}`,
          { signal: ac.signal }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          thread: DocumentSectionCoachThread | null;
        };
        if (!data.thread) return;
        setConversations((prev) => ({
          ...prev,
          [key]: {
            threadId: data.thread!.id,
            messages: [OPENING_MESSAGE, ...data.thread!.messages],
          },
        }));
      } catch {
        // ignore (abort or transient error)
      } finally {
        setRestoredKeys((prev) => {
          const next = new Set(prev);
          next.add(key);
          return next;
        });
      }
    })();
    return () => ac.abort();
  }, [focusedSection, docId, restoredKeys]);

  const send = async () => {
    const text = input.trim();
    if (!text || sending || !focusedSection || !current) return;
    const key = focusedSection.id;

    const userMsg: DocumentCoachMessage = {
      role: "user",
      content: text,
      at: new Date().toISOString(),
    };
    // 楽観追加
    setConversations((prev) => ({
      ...prev,
      [key]: {
        ...current,
        messages: [...current.messages, userMsg],
      },
    }));
    setInput("");
    setSending(true);
    setError(null);

    const body: DocumentSectionCoachRequest = {
      threadId: current.threadId ?? undefined,
      docId: docId ?? null,
      frameworkType,
      sectionId: focusedSection.id,
      sectionTitle: focusedSection.title,
      sectionGuidingQuestion: focusedSection.guidingQuestion,
      currentSectionContent: focusedSection.content,
      otherSections,
      documentType,
      universityId,
      facultyId,
      userMessage: text,
    };

    try {
      const res = await authFetch("/api/documents/section-coach", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error ?? "応答に失敗しました");
      }
      const data = (await res.json()) as DocumentSectionCoachResponse;
      const assistantMsg: DocumentCoachMessage = {
        role: "assistant",
        // 保存はフル応答だが表示用は stripSuggestion 済み
        content:
          data.applicableText && data.reply.length > 0
            ? data.reply
            : data.reply,
        at: new Date().toISOString(),
      };
      setConversations((prev) => {
        const slot = prev[key] ?? {
          threadId: null,
          messages: [OPENING_MESSAGE],
        };
        return {
          ...prev,
          [key]: {
            threadId: data.threadId,
            messages: [...slot.messages, assistantMsg],
          },
        };
      });
      // applicableText を内部状態として最後のメッセージに紐付け
      if (data.applicableText) {
        setSuggestions((prev) => ({ ...prev, [key]: data.applicableText! }));
      }
    } catch (err) {
      console.error("[DocumentSectionCoachPanel] send failed:", err);
      setError(err instanceof Error ? err.message : "応答に失敗しました");
      // 楽観追加をロールバック
      setConversations((prev) => {
        const slot = prev[key];
        if (!slot) return prev;
        return {
          ...prev,
          [key]: { ...slot, messages: slot.messages.slice(0, -1) },
        };
      });
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const currentSuggestion = currentKey ? suggestions[currentKey] : undefined;
  const applyLabel = currentSuggestion
    ? (describeApply?.(currentSuggestion) ?? "このセクションに入れる")
    : "";

  /** 書き換えの指示に使う、直近のコーチの助言（最初の定型あいさつは除く） */
  const lastAdvice = [...(current?.messages ?? [])]
    .reverse()
    .find((m) => m.role === "assistant" && m.at !== OPENING_MESSAGE.at);
  /** 直近の生徒の要望。何をしてほしいのかは本人の言葉にしか無い */
  const lastRequest = [...(current?.messages ?? [])]
    .reverse()
    .find((m) => m.role === "user");

  /**
   * 書き換えの指示を組み立てる。
   *
   * コーチの助言をそのまま指示にすると、助言に含まれる生徒への問いかけ
   * （「どんな場面でしたか」など）まで指示として渡ってしまう。
   * 本人の要望を主にし、助言は補足として添える。
   */
  const buildRewriteInstruction = (): string =>
    [
      lastRequest ? `生徒の要望: ${lastRequest.content}` : "",
      lastAdvice ? `コーチの助言: ${stripSuggestion(lastAdvice.content)}` : "",
      "上の要望に沿って本文を書き換えてください。助言のうち生徒への質問は指示ではないので従わないこと。答えが分からない部分は、事実を作らずに今ある記述のまま残すこと。",
    ]
      .filter(Boolean)
      .join("\n\n");

  const handleApply = (
    text: string,
    apply: (sectionId: string, text: string) => void
  ) => {
    if (!focusedSection) return;
    apply(focusedSection.id, text);
    // 使用済みの提案は一度クリア (重複振り込みを防ぐ)
    setSuggestions((prev) => {
      const next = { ...prev };
      delete next[focusedSection.id];
      return next;
    });
  };

  /** まだ生徒が何も話していない（大きなオーブと問いかけを出す） */
  const started = !!current?.messages.some((m) => m.role === "user");

  return (
    <div className="flex h-full flex-col">
      <CoachHeader />

      {/* 参照タブ: コーチ / AP / 自己分析（小論文添削コーチと同様に切り替え） */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2 py-1.5">
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1 rounded px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              currentTab === id
                ? "bg-teal-500 text-white shadow-sm"
                : "text-muted-foreground hover:bg-muted"
            }`}
          >
            <Icon className="size-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* AP タブ */}
      {currentTab === "ap" && (
        <div className="min-h-0 flex-1 overflow-hidden">
          <APReference universityId={universityId} facultyId={facultyId} />
        </div>
      )}
      {/* つながっている書類のタブ（読むだけ。題名からその書類へ移れる） */}
      {companion && (
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          <Link
            href={`/student/documents/${companion.id}`}
            className="text-primary block text-sm font-semibold hover:underline"
          >
            {companion.title}
          </Link>
          <p className="text-sm leading-7 whitespace-pre-wrap">
            {companion.content}
          </p>
        </div>
      )}
      {/* 自己分析タブ */}
      {currentTab === "self" && (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SelfAnalysisReference />
        </div>
      )}

      {/* 会話エリア（コーチタブ。切替時も状態保持のため hidden で退避） */}
      <div
        ref={scrollRef}
        className={`flex-1 space-y-3 overflow-y-auto px-3 py-3 ${
          currentTab === "coach" ? "" : "hidden"
        }`}
      >
        {!focusedSection && (
          <CoachIntro question="相談したいセクションの本文を押してください" />
        )}
        {focusedSection && !started && (
          <CoachIntro
            question={focusedSection.guidingQuestion || OPENING_MESSAGE.content}
            prompts={DOC_COACH_PROMPTS}
            onPick={setInput}
            disabled={sending}
          />
        )}
        {focusedSection &&
          started &&
          current?.messages.map((m, i) => {
            const displayed =
              m.role === "assistant" ? stripSuggestion(m.content) : m.content;
            return (
              <div
                key={i}
                className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap ${
                    m.role === "user"
                      ? "rounded-br-sm bg-teal-500 text-white"
                      : "bg-muted text-foreground rounded-bl-sm"
                  }`}
                >
                  {displayed}
                </div>
              </div>
            );
          })}
        {sending && (
          <div className="flex justify-start">
            <div className="bg-muted text-primary rounded-2xl rounded-bl-sm px-4 py-3">
              <LoadingDots label="考え中" />
            </div>
          </div>
        )}
        {error && (
          <div className="border-destructive/40 bg-destructive/10 text-destructive rounded-lg border px-3 py-2 text-xs">
            {error}
          </div>
        )}

        {/* コーチが書いた本文の候補。ボタンでそのままセクションへ入れられる。
            文言は編集画面の状態（選択範囲など）で変わる */}
        {focusedSection && currentSuggestion && (
          <div className="space-y-2 rounded-lg bg-teal-50 p-3 dark:bg-teal-950">
            <div className="flex items-center justify-between text-xs font-medium text-teal-700 dark:text-teal-300">
              <span className="flex items-center gap-1">
                <Sparkles className="size-3.5" />
                本文の候補
              </span>
              <span className="text-muted-foreground font-normal">
                {currentSuggestion.length}字
              </span>
            </div>
            <p className="text-foreground/90 text-sm whitespace-pre-wrap">
              {currentSuggestion}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={() =>
                  handleApply(currentSuggestion, onApplySuggestion)
                }
                className="h-8 gap-1 text-xs"
              >
                <CornerDownLeft className="size-3.5" />
                {applyLabel}
              </Button>
              {onAppendSuggestion && applyLabel !== "末尾に足す" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    handleApply(currentSuggestion, onAppendSuggestion)
                  }
                  className="h-8 gap-1 text-xs"
                >
                  末尾に足す
                </Button>
              )}
            </div>
          </div>
        )}

        {/* コーチの助言のとおりに本文を書き換える（案を見てから置き換える） */}
        {focusedSection && onRequestRewrite && lastAdvice && (
          <div className="space-y-1.5 rounded-lg border border-dashed p-3">
            <Button
              size="sm"
              variant="outline"
              disabled={rewriting}
              onClick={() => onRequestRewrite(buildRewriteInstruction())}
              className="h-8 gap-1 text-xs"
            >
              {rewriting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Wand2 className="size-3.5" />
              )}
              {rewriting
                ? "書き換え案を作成中..."
                : "この助言で本文を書き換える"}
            </Button>
            <p className="text-muted-foreground text-[11px]">
              案を作るだけです。確認してから置き換えるか選べます。
            </p>
          </div>
        )}
      </div>

      {/* 入力エリア（コーチタブのみ表示。送信欄は常に最下部固定） */}
      <div
        className={`shrink-0 border-t p-3 ${
          currentTab === "coach" ? "" : "hidden"
        }`}
      >
        <CoachComposer
          id="document-coach-input"
          value={input}
          onChange={setInput}
          onSend={send}
          sending={sending}
          disabled={!focusedSection}
          placeholder={
            focusedSection
              ? "このセクションについて相談してください"
              : "セクションを選んでください"
          }
          orb={started}
        />
        {focusedSection && (
          <DraftSaveIndicator
            status={inputDraft.status}
            lastSavedAt={inputDraft.lastSavedAt}
            restored={inputDraft.restored}
            onSaveNow={inputDraft.saveNow}
            className="mt-2 px-1"
          />
        )}
      </div>
    </div>
  );
}
