"use client";

import { DocumentBriefEditor } from "@/components/documents/DocumentBriefEditor";
import { documentTypeLabel } from "@/lib/documents/kind";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useRouter, useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowLeft,
  Save,
  Sparkles,
  MessageSquare,
  Pencil,
  Check,
  Send,
} from "lucide-react";
import {
  ALTERNATIVE_DAILY_LIMIT,
  ALTERNATIVE_REASON_LABELS,
  alternativeRemaining,
} from "@/lib/documents/alternative";
import {
  type AlternativeReason,
} from "@/lib/ai/prompts/statement";
import { jstDayKey } from "@/lib/utils/activity-heatmap";
import {
  DOCUMENT_TITLE_MAX,
  normalizeDocumentTitle,
} from "@/lib/documents/title";
import type {
  Document,
  DocumentFeedback,
  DocumentStatus,
  DocumentAiLikeness,
  DocumentReviewRecord,
} from "@/lib/types/document";
import {
  documentStatusLabel2,
  AI_LIKENESS_SUBMIT_THRESHOLD,
} from "@/lib/types/document";
import type { EssayInlineComment } from "@/lib/types/essay";
import { DocumentReviewBadge } from "@/components/documents/DocumentReviewBadge";
import { useAutosave, type AutosaveStatus } from "@/hooks/useAutosave";
import { authFetch } from "@/lib/api/client";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

import { useTextHistory } from "@/hooks/useTextHistory";
import { UndoRedoButtons } from "@/components/shared/UndoRedoButtons";
import { DocumentSectionCoachPanel } from "@/components/documents/DocumentSectionCoachPanel";
import { usePersistentDraft } from "@/hooks/usePersistentDraft";
import { DocumentToolWindow } from "@/components/documents/tools/DocumentToolWindow";
import { DocumentToolbar } from "@/components/documents/tools/DocumentToolbar";
import { ReviewTool } from "@/components/documents/tools/ReviewTool";
import { RewriteTool } from "@/components/documents/tools/RewriteTool";
import { NaturalizeTool } from "@/components/documents/tools/NaturalizeTool";
import { LikenessTool } from "@/components/documents/tools/LikenessTool";
import { HistoryTool } from "@/components/documents/tools/HistoryTool";
import {
  proposalTool,
  type DocumentToolKey,
  type RewriteProposal,
} from "@/components/documents/tools/types";
import {
  DOCUMENT_PROSE_STYLE_LABELS,
  guessProseStyle,
  totalFindingCount,
  type DocumentProseStyle,
} from "@/lib/documents/natural-japanese";
/** 2状態表示: draft=outline / それ以外(完成扱い)=default。 */
function statusVariant2(status: DocumentStatus): "outline" | "default" {
  return status === "draft" ? "outline" : "default";
}

/**
 * 軸ごとの点。分母はその軸の配点に揃える（0-10 の素点で出すと、すぐ上の
 * 総合点カードや合計と分母が食い違って見える）。
 */
type CoachApplyMode = "selection" | "replace" | "cursor" | "append";

const COACH_APPLY_LABELS: Record<CoachApplyMode, string> = {
  selection: "選んだ範囲と差し替える",
  replace: "本文と置き換える",
  cursor: "カーソルの位置に入れる",
  append: "末尾に足す",
};

const COACH_APPLY_DONE: Record<CoachApplyMode, string> = {
  selection: "選んだ範囲を差し替えました",
  replace: "本文を置き換えました。前の本文はバージョン履歴に残っています",
  cursor: "カーソルの位置に入れました",
  append: "本文の末尾に足しました",
};

export default function DocumentEditorPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;

  const [doc, setDoc] = useState<Document | null>(null);
  /** 先生のコメントを開いたら既読にする（1回だけ）。印はこの画面では残し、次に開いたとき消える */
  const commentsMarkedRef = useRef(false);
  useEffect(() => {
    if (!doc || commentsMarkedRef.current) return;
    if (!(doc.inlineComments ?? []).some((c) => !c.read)) return;
    commentsMarkedRef.current = true;
    void authFetch(`/api/documents/${id}/comments/read`, { method: "POST" }).catch(
      () => {}
    );
  }, [doc, id]);
  /** 画面が読んだ本文の版（contentRev）。本文を送るときに添え、古い画面の上書きを断らせる */
  const contentRevRef = useRef(0);
  const [contentConflict, setContentConflict] = useState(false);
  const [loading, setLoading] = useState(true);
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  /**
   * 書類のタイトル。生徒が付ける（同じ大学・種類の書類が並ぶと見分けられないため）。
   * 管理者の画面にも出る。
   */
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [feedback, setFeedback] = useState<DocumentFeedback | null>(null);
  /**
   * 添削した時点の本文。指摘の印はこちらに付ける（編集中の本文は動くので）。
   * 版から拾った旧データのように、どの本文への添削か分からないときは null
   */
  const [reviewedContent, setReviewedContent] = useState<string | null>(null);
  /** 添削の履歴（新しい順）。バージョン履歴で版の本文と一緒に出す */
  const [reviews, setReviews] = useState<DocumentReviewRecord[]>([]);
  /**
   * いま開いている道具。どの道具も同じ窓のタブで開き、左に本文・右に道具を並べる
   * （以前は右の引き出しに全部を積んでいて、書き換え案と今の本文を横に並べて読めなかった）
   */
  const [activeTool, setActiveTool] = useState<DocumentToolKey | null>(null);
  const [aiLikeness, setAiLikeness] = useState<DocumentAiLikeness | null>(null);

  const [aiChecking, setAiChecking] = useState(false);
  const [submitGateOpen, setSubmitGateOpen] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<DocumentStatus | null>(
    null
  );

  const [rewriteInstruction, setRewriteInstruction] = useState("");
  /** 書き直しの指示の書きかけ。窓を閉じても読み込み直しても残す */
  const instructionDraft = usePersistentDraft({
    key: `document-rewrite-${id}`,
    value: rewriteInstruction,
    onRestore: setRewriteInstruction,
    hasContent: (v) => v.trim().length > 0,
  });
  const [rewriting, setRewriting] = useState(false);
  /** AIの書き換え案。生徒が「置き換える」を押すまで本文には入れない */
  const [proposal, setProposal] = useState<RewriteProposal | null>(null);
  /** 「日本語を整える」の文体。選ぶまでは本文から推し量る */
  const [proseStyle, setProseStyle] = useState<DocumentProseStyle | null>(null);

  /**
   * 書類と添削の履歴を読み、AI添削の欄に出す添削を選ぶ。
   * 今の本文への添削があればそれ。無ければ直前の添削を「古い」の印付きで出す。
   * 版に戻した直後（exact）は、その版への添削が無ければ何も出さない。
   */
  const loadDocument = useCallback(
    async (opts?: { exact?: boolean }) => {
      setLoading(true);
      try {
        const [res, reviewsRes] = await Promise.all([
          authFetch(`/api/documents/${id}`),
          authFetch(`/api/documents/${id}/reviews`).catch(() => null),
        ]);
        if (!res.ok) throw new Error();
        const data: Document = await res.json();
        const history: DocumentReviewRecord[] = reviewsRes?.ok
          ? ((await reviewsRes.json()).reviews ?? [])
          : [];
        setDoc(data);
        setContent(data.content);
        contentRevRef.current = data.contentRev ?? 0;
        setContentConflict(false);
        setAiLikeness(data.aiLikeness ?? null);
        setReviews(history);
        // 直近の添削は書類直下の方が新しい（面接の質問を後から足している）
        const withLatest = (r: DocumentReviewRecord) =>
          r.feedbackAt === data.feedbackAt && data.feedback
            ? data.feedback
            : r.feedback;
        const current = history.find((r) => r.content === data.content);
        const shown = current ?? (opts?.exact ? undefined : history[0]);
        if (shown) {
          setFeedback(withLatest(shown));
          setReviewedContent(shown.content);
        } else if (!reviewsRes?.ok && !opts?.exact) {
          // 履歴が読めなかったときは、これまでどおり書類直下の添削を出す
          setFeedback(data.feedback ?? null);
          setReviewedContent(
            data.feedback && data.feedbackContent ? data.feedbackContent : null
          );
        } else {
          setFeedback(null);
          setReviewedContent(null);
        }
      } catch {
        setDoc(null);
      } finally {
        setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  /**
   * 本文を含む保存は必ずここを通す。読んだときの版を添え、別の画面で新しく保存されていたら
   * 上書きせずに断られる（409）。そのときは「読み込み直す」を出す。
   */
  const putContent = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, baseRev: contentRevRef.current }),
      });
      if (res.status === 409) setContentConflict(true);
      if (res.ok) {
        const data = (await res.clone().json().catch(() => null)) as { contentRev?: number } | null;
        if (typeof data?.contentRev === "number") contentRevRef.current = data.contentRev;
      }
      return res;
    },
    [id]
  );

  async function handleSave() {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await putContent({ content });
      if (res.ok) {
        await loadDocument();
      }
    } catch {
      // silent
    } finally {
      setSaving(false);
    }
  }

  /**
   * 目標文字数を変更して保存する。0 以下・非数値はクリア（未設定）扱い。
   * @param next 入力された目標文字数
   */
  async function handleTargetChange(next: number) {
    if (!doc) return;
    const value = Number.isFinite(next) && next > 0 ? Math.round(next) : null;
    if (value === (doc.targetWordCount ?? null)) return;
    try {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetWordCount: value }),
      });
      if (res.ok) {
        setDoc({ ...doc, targetWordCount: value ?? undefined });
      }
    } catch {
      // silent
    }
  }

  /**
   * 本文を自動保存する（版を積まない autosave）。
   * 明示保存の handleSave は content のみを送って版を積む一方、こちらは autosave:true を付与する。
   * @param v useAutosave が渡す最新の本文
   */
  const saveContent = useCallback(
    async (v: string) => {
      const res = await putContent({ content: v, autosave: true });
      if (!res.ok) throw new Error("本文の自動保存に失敗しました");
    },
    [putContent]
  );

  const {
    status: saveStatus,
    lastSavedAt,
    flush,
  } = useAutosave(content, saveContent, {
    delay: 1500,
    enabled: !loading && !!doc,
  });

  /**
   * タブを離れる（非表示になる）際に保留中の自動保存を確定する。
   * beforeunload + keepalive は認証トークン取得が非同期で信頼できないため、
   * より確実に発火する visibilitychange を採用する（ウィザードと同方式）。
   */
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flush]);

  async function handleReview() {
    if (!doc || !content.trim()) return;
    setReviewing(true);
    try {
      const res = await authFetch(`/api/documents/${id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content,
          universityName: doc.universityName,
          facultyName: doc.facultyName,
          universityId: doc.universityId,
          facultyId: doc.facultyId,
          documentType: doc.type,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setFeedback(data.feedback);
        // 終わったらそのまま本文の上で指摘を読ませる
        setReviewedContent(content);
        setReviews((prev) => [
          {
            id: `new-${data.feedbackAt}`,
            content,
            feedback: data.feedback,
            feedbackAt: data.feedbackAt,
          },
          ...prev,
        ]);
        // 添削した本文は版に積まれる（自動保存の本文でも履歴から辿れるように）
        if (!doc.versions?.some((v) => v.content === content)) {
          setDoc((prev) =>
            prev
              ? {
                  ...prev,
                  versions: [
                    ...(prev.versions ?? []),
                    {
                      id: `v-reviewed-${data.feedbackAt}`,
                      content,
                      wordCount: content.length,
                      createdAt: data.feedbackAt,
                      reason: "reviewed",
                    },
                  ],
                }
              : prev
          );
        }
        setActiveTool("review");
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || "AI添削に失敗しました");
      }
    } catch {
      toast.error("AI添削に失敗しました");
    } finally {
      setReviewing(false);
    }
  }

  async function handleAiCheck() {
    if (!doc || !content.trim()) return;
    setAiChecking(true);
    try {
      const res = await authFetch(`/api/documents/${id}/ai-check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (res.ok) {
        const data = await res.json();
        setAiLikeness(data.aiLikeness);
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || "個別性チェックに失敗しました");
      }
    } catch {
      toast.error("個別性チェックに失敗しました");
    } finally {
      setAiChecking(false);
    }
  }

  /**
   * 生徒の指示に沿って、AIに本文を書き換えた案を作らせる。
   * 案は画面に出すだけで、本文は生徒が「この内容で置き換える」を押したときに変わる。
   * （一時期は「どこをどう直すか」だけを返していたが、名前どおり書き換える形に戻した）
   */
  async function handleRewrite(instructionOverride?: string, label?: string) {
    const instruction = (instructionOverride ?? rewriteInstruction).trim();
    if (!doc || !content.trim() || !instruction) return;
    setRewriting(true);
    try {
      const res = await authFetch(`/api/documents/${id}/rewrite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, instruction }),
      });
      if (res.ok) {
        const data = (await res.json()) as { rewritten: string };
        setProposal(
          data.rewritten
            ? { source: "rewrite", text: data.rewritten, label: `指示：${label ?? instruction}` }
            : null
        );
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || "書き換えに失敗しました");
      }
    } catch {
      toast.error("書き換えに失敗しました");
    } finally {
      setRewriting(false);
    }
  }

  /**
   * AIコーチの助言のとおりに書き換える。
   * 書き換え案は道具の窓に出るので、気づかれないまま眠らないよう、こちらから開く。
   */
  async function handleCoachRewrite(instruction: string) {
    setActiveTool("rewrite");
    await handleRewrite(instruction, "AIコーチの助言");
  }

  /** 書き換え案を閉じる。本文には影響しない */
  function discardRewrite() {
    setProposal(null);
  }

  /**
   * 「自然な日本語に整える」。意味を変えずに決まり文句・翻訳調・比喩などを直した案を出す。
   * 案は書き換え案と同じ表示・同じ置き換え（前の本文は版に残る）を通る。
   */
  const [naturalizing, setNaturalizing] = useState(false);
  async function handleNaturalize(style: DocumentProseStyle) {
    if (!doc || !content.trim()) return;
    setNaturalizing(true);
    try {
      const res = await authFetch(`/api/documents/${id}/naturalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, style }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || "整えられませんでした");
        return;
      }
      setProposal(
        data.rewritten
          ? {
              source: "naturalize",
              text: data.rewritten,
              label: `${DOCUMENT_PROSE_STYLE_LABELS[style]}で整えた案`,
              notes: {
                changes: data.changes ?? [],
                questions: data.questions ?? [],
                beforeCount: totalFindingCount(data.before ?? []),
                afterCount: totalFindingCount(data.after ?? []),
                notice: data.notice,
              },
            }
          : null
      );
    } catch {
      toast.error("整えられませんでした");
    } finally {
      setNaturalizing(false);
    }
  }

  /**
   * 「別の案」（AI で作った下書きだけ）。保存した生成条件で作り直し、前の案と理由を渡す。
   * 案は書き換え案と同じ表示・同じ置き換え（前の本文は版に残る）を通る。1日3回まで。
   */
  /** 選んだ「別の案」の理由。指示を打つと外れ、指示どおりの書き直しになる */
  const [alternativeReason, setAlternativeReason] =
    useState<AlternativeReason | null>(null);
  const [alternativeBusy, setAlternativeBusy] = useState(false);
  async function handleAlternative() {
    if (!doc || alternativeBusy || !alternativeReason) return;
    setAlternativeBusy(true);
    try {
      const res = await authFetch(`/api/documents/${id}/alternative`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: alternativeReason, content }),
      });
      const data = await res.json().catch(() => ({}));
      if (typeof data?.remaining === "number") {
        const count = ALTERNATIVE_DAILY_LIMIT - data.remaining;
        setDoc((prev) =>
          prev
            ? {
                ...prev,
                alternativeUsage: { date: jstDayKey(Date.now()), count },
              }
            : prev
        );
      }
      if (!res.ok) {
        toast.error(data?.error || "別の案を作れませんでした");
        return;
      }
      setProposal(
        data.draft
          ? {
              source: "alternative",
              text: data.draft,
              label: `作り直し：${ALTERNATIVE_REASON_LABELS[alternativeReason]}`,
            }
          : null
      );
    } catch {
      toast.error("別の案を作れませんでした");
    } finally {
      setAlternativeBusy(false);
    }
  }

  /**
   * 書き換え案で本文を置き換える。置き換える前の本文は版として残すので、
   * バージョン履歴からいつでも戻せる（版に戻す処理と同じ2段）。
   */
  /** 本文の選択範囲・カーソル位置（編集欄の onSelect で更新） */
  const [selection, setSelection] = useState<{
    start: number;
    end: number;
  } | null>(null);

  /**
   * AIコーチの候補をどう入れるか。
   * - 本文を選んでいれば、その範囲と差し替える
   * - 本文が空か、候補が本文の6割以上（直した全文や、戻した版）なら全体を置き換える
   * - それ以外はカーソルの位置に入れる（位置が分からなければ末尾）
   */
  function coachApplyMode(text: string): CoachApplyMode {
    if (selection && selection.end > selection.start) return "selection";
    if (!content.trim() || text.length >= content.length * 0.6)
      return "replace";
    return selection ? "cursor" : "append";
  }

  async function applyCoachCandidate(text: string) {
    const mode = coachApplyMode(text);
    if (mode === "replace" && content.trim()) {
      // 置き換える前の本文を版に残す。「前の文に戻して」で戻せるようにする
      const keep = await putContent({ content }).catch(() => null);
      if (!keep?.ok) {
        toast.error("今の本文を残せなかったので、置き換えをやめました");
        return;
      }
    }
    if (mode === "replace") {
      setContent(text);
    } else if (mode === "append") {
      setContent(content.trim() ? `${content.trimEnd()}\n\n${text}` : text);
    } else {
      const { start, end } = selection!;
      setContent(content.slice(0, start) + text + content.slice(end));
    }
    setSelection(null);
    toast.success(COACH_APPLY_DONE[mode]);
  }

  async function applyRewrite() {
    if (!proposal) return;
    const rewritten = proposal.text;
    setSaving(true);
    try {
      if (content.trim()) {
        const keep = await putContent({ content });
        if (!keep.ok) throw new Error();
      }
      const res = await putContent({ content: rewritten });
      if (!res.ok) throw new Error();
      setContent(rewritten);
      setProposal(null);
      if (proposal.source === "rewrite") {
        setRewriteInstruction("");
        void instructionDraft.clearDraft();
      }
      setActiveTool(null);
      await loadDocument();
      toast.success("書き換えました。前の本文はバージョン履歴に残っています");
    } catch {
      toast.error("置き換えられませんでした。もう一度お試しください");
    } finally {
      setSaving(false);
    }
  }

  async function commitStatus(status: DocumentStatus) {
    if (!doc) return;
    try {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        setDoc({ ...doc, status });
      }
    } catch {
      // silent
    }
  }

  /**
   * ステータス変更。draft→final（完成）のときだけ個別性不足をソフト警告する。
   * 未チェック / 本文がチェック後に変わった / スコアが閾値以上 のいずれかで確認ダイアログを出す。
   */
  async function handleStatusChange(next: DocumentStatus) {
    if (!doc) return;
    if (doc.status === "draft" && next === "final") {
      const stale =
        aiLikeness != null && aiLikeness.checkedWordCount !== content.length;
      const risky =
        aiLikeness == null ||
        stale ||
        aiLikeness.score >= AI_LIKENESS_SUBMIT_THRESHOLD;
      if (risky) {
        setPendingStatus(next);
        setSubmitGateOpen(true);
        return;
      }
    }
    await commitStatus(next);
  }

  /**
   * 編集画面は本文が1つなので、全体を1セクションとしてAIコーチへ渡す。
   * 作成ウィザードはセクション単位だが、こちらは書き上げた本文への相談が主。
   * docId を渡すので、会話は書類に紐づいて管理者側からも辿れる。
   */
  const typeLabel = doc ? documentTypeLabel(doc) : "書類";
  const coachSection = useMemo(
    () => ({
      id: "whole",
      title: `${typeLabel}の本文`,
      guidingQuestion: "この本文について、どこをどう直すとよいか相談できます。",
      content,
    }),
    [typeLabel, content]
  );

  /**
   * 過去の版の本文に戻す。
   *
   * 版は手動保存でしか積まれないため、先に今の本文を保存して版に残してから
   * 戻す。そうしないと自動保存しかしていない本文が戻した瞬間に消える。
   */
  const handleRestoreVersion = async (v: Document["versions"][number]) => {
    if (v.content === content) {
      toast.info("この版は今の本文と同じです");
      return;
    }
    if (
      !window.confirm(
        `${v.wordCount}文字のこの版に戻します。今の本文（${content.length}文字）は履歴に残るので、戻した後でもやり直せます。`
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      // 1) 今の本文を版として残す
      if (content.trim()) {
        const keep = await putContent({ content });
        if (!keep.ok) throw new Error();
      }
      // 2) 選んだ版へ戻して確定する
      const res = await putContent({ content: v.content });
      if (!res.ok) throw new Error();
      setContent(v.content);
      setActiveTool(null);
      await loadDocument({ exact: true });
      toast.success("この版に戻しました");
    } catch {
      toast.error("戻せませんでした。通信環境を確認してもう一度お試しください");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 lg:py-8">
        <Skeleton className="h-8 w-48" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Skeleton className="h-96 lg:col-span-2" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 text-center">
        <p className="text-muted-foreground">書類が見つかりません</p>
        <Button variant="ghost" className="mt-4" onClick={() => router.back()}>
          <ArrowLeft className="mr-2 size-4" />
          戻る
        </Button>
      </div>
    );
  }

  /** 差し戻しの理由。チャットに届いた文と同じものを履歴から引く */
  const revisionComment =
    doc.review?.state === "revision_requested"
      ? [...(doc.reviewHistory ?? [])]
          .reverse()
          .find((h) => h.action === "revision_requested")?.comment ?? null
      : null;

  async function saveTitle() {
    setEditingTitle(false);
    const title = normalizeDocumentTitle(titleDraft);
    if (!doc || !title || title === doc.title) return;
    const prev = doc.title;
    setDoc({ ...doc, title });
    try {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setDoc((d) => (d ? { ...d, title: prev } : d));
      toast.error("タイトルを保存できませんでした");
    }
  }

  /** 独自の書類の名前と、募集要項の設問を保存する。下書き・添削・書き分けはこの設問に沿う */
  async function saveBrief(patch: { customName?: string; question: string }): Promise<boolean> {
    if (!doc) return false;
    try {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error();
      setDoc((d) => (d ? { ...d, ...patch } : d));
      return true;
    } catch {
      toast.error("設問を保存できませんでした");
      return false;
    }
  }

  /** 提出予定の付け外し。同じ学部・同じ枠のほかの書類の印はサーバーで外れる */
  async function toggleSubmissionPlanned() {
    if (!doc) return;
    const next = !doc.submissionPlanned;
    setDoc({ ...doc, submissionPlanned: next });
    try {
      const res = await authFetch(`/api/documents/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionPlanned: next }),
      });
      if (!res.ok) throw new Error();
    } catch {
      setDoc((d) => (d ? { ...d, submissionPlanned: !next } : d));
      toast.error("提出予定を変えられませんでした");
    }
  }

  const wordCount = content.length;
  const style = proseStyle ?? guessProseStyle(content);
  const proposalActions = {
    proposal,
    saving,
    onApply: () => void applyRewrite(),
    onDiscard: discardRewrite,
  };
  const toolDots: Partial<Record<DocumentToolKey, boolean>> = {
    review: !!feedback,
    ...(proposalTool(proposal) ? { [proposalTool(proposal)!]: true } : {}),
  };
  const toolbar = (
    <DocumentToolbar
      onOpen={setActiveTool}
      dots={toolDots}
      versionCount={doc.versions?.length ?? 0}
    />
  );

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-5 lg:py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="size-4" />
        </Button>
        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              maxLength={DOCUMENT_TITLE_MAX}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void saveTitle()}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void saveTitle();
                } else if (e.key === "Escape") {
                  setEditingTitle(false);
                }
              }}
              aria-label="書類のタイトル"
              placeholder="タイトル（例: 第一志望・最終版）"
              className="bg-background focus:ring-ring w-full rounded-md border px-2 py-1 text-lg font-bold focus:ring-2 focus:outline-none"
            />
          ) : (
            <div className="flex min-w-0 items-center gap-1">
              <h1 className="truncate text-lg font-bold">{doc.title}</h1>
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(doc.title);
                  setEditingTitle(true);
                }}
                aria-label="タイトルを変更"
                className="text-muted-foreground hover:text-foreground shrink-0 rounded p-1"
              >
                <Pencil className="size-3.5" />
              </button>
            </div>
          )}
          <div className="mt-1 flex min-w-0 items-center gap-2">
            <Badge variant={statusVariant2(doc.status)} className="shrink-0">
              {documentStatusLabel2(doc.status)}
            </Badge>
            <span className="shrink-0">
              <DocumentReviewBadge state={doc.review?.state} />
            </span>
            <span className="text-muted-foreground min-w-0 truncate text-xs">
              {doc.universityName} {doc.facultyName}
            </span>
          </div>
        </div>
        {/* 同じ学部・同じ書類のうち、どれを出すかの印。付けるとほかの書類の印は外れる */}
        <Button
          type="button"
          variant={doc.submissionPlanned ? "default" : "outline"}
          onClick={toggleSubmissionPlanned}
          aria-pressed={!!doc.submissionPlanned}
          className="min-h-11 w-full shrink-0 gap-1.5 sm:w-auto"
        >
          {doc.submissionPlanned ? <Check className="size-4" /> : <Send className="size-4" />}
          {doc.submissionPlanned ? "提出予定" : "提出予定にする"}
        </Button>
      </div>

      <DocumentBriefEditor
        type={doc.type}
        customName={doc.customName}
        question={doc.question}
        onSave={saveBrief}
      />

      {contentConflict && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-100 p-3 text-sm text-amber-900">
          <span>別の画面でより新しい内容が保存されています。この画面の本文は保存されていません。</span>
          <Button size="sm" variant="outline" onClick={() => void loadDocument({ exact: true })}>
            読み込み直す
          </Button>
        </div>
      )}

      {/* 差し戻し時の案内バナー（差し戻し理由の本文はチャットに届く） */}
      {doc.review?.state === "revision_requested" && (
        <div className="space-y-2 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
          <p className="font-bold">
            {doc.review.byName ?? "コーチ"}から差し戻されました
          </p>
          {revisionComment && (
            <p className="max-h-60 overflow-y-auto whitespace-pre-wrap">
              {revisionComment}
            </p>
          )}
        </div>
      )}

      <TeacherComments
        inlineComments={doc.inlineComments}
        content={content}
      />
      {doc.review?.state === "approved" && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
          この書類はコーチに承認されました。
        </div>
      )}

      {/* Main content - responsive layout (mobile only) */}
      {/* モバイル: AI添削パネルが覗き表示のとき、その幅ぶん左に余白を取り
          エディタを右側で縮めて表示する（パネルに隠れず見ながら書ける）。 */}
      <div
        className="space-y-4 lg:hidden"
        style={{
          paddingLeft: "var(--mobile-panel-offset, 0px)",
          transition: "padding-left 0.25s ease",
        }}
      >
        <EditorPanel
          content={content}
          setContent={setContent}
          wordCount={wordCount}
          targetWordCount={doc.targetWordCount}
          onTargetChange={handleTargetChange}
          status={doc.status}
          onStatusChange={handleStatusChange}
          onSave={handleSave}
          saving={saving}
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          onSelectionChange={(start, end) => setSelection({ start, end })}
          onOpenReview={feedback ? () => setActiveTool("review") : undefined}
          /**
           * モバイルにも道具の入口を出す。以前はここにツールバーが無く、
           * バージョン履歴（＝過去の版に戻す操作）へ辿り着けなかった。
           */
          toolbar={toolbar}
        />
      </div>


      {/* Desktop layout: 左にAIコーチ、右にエディタ。AI添削などの道具は
          右のシートに畳み、書く場所を広く取る（3列は詰まりすぎた） */}
      <div className="hidden gap-6 lg:grid lg:grid-cols-3">
        <div className="lg:h-[calc(100dvh-12rem)]">
          <DocumentSectionCoachPanel
            frameworkType={doc?.type ?? "free"}
            focusedSection={coachSection}
            documentType={doc?.type}
            universityId={doc?.universityId}
            facultyId={doc?.facultyId}
            docId={id}
            onRequestRewrite={handleCoachRewrite}
            rewriting={rewriting}
            // 入れ方は候補と本文の状態で決める（coachApplyMode）。以前は
            // 「本文と置き換える」が先頭のボタンで、1段落の候補でも全文が消えた
            describeApply={(text) => COACH_APPLY_LABELS[coachApplyMode(text)]}
            onApplySuggestion={(_sectionId, text) => {
              void applyCoachCandidate(text);
            }}
            onAppendSuggestion={(_sectionId, text) => {
              setContent((prev) =>
                prev.trim() ? `${prev.trimEnd()}\n\n${text}` : text
              );
              toast.success("本文の末尾に足しました。位置は自由に動かせます");
            }}
          />
        </div>
        <div className="lg:col-span-2">
          <EditorPanel
            content={content}
            setContent={setContent}
            wordCount={wordCount}
            targetWordCount={doc.targetWordCount}
            onTargetChange={handleTargetChange}
            status={doc.status}
            onStatusChange={handleStatusChange}
            onSave={handleSave}
            saving={saving}
            saveStatus={saveStatus}
            lastSavedAt={lastSavedAt}
            onSelectionChange={(start, end) => setSelection({ start, end })}
            onOpenReview={feedback ? () => setActiveTool("review") : undefined}
            toolbar={toolbar}
          />
        </div>
      </div>

      <DocumentToolWindow
        tool={activeTool}
        onTool={setActiveTool}
        onClose={() => setActiveTool(null)}
        title={doc.title}
        dots={toolDots}
        panels={{
          review: (
            <ReviewTool
              documentType={doc.type}
              feedback={feedback}
              reviewedContent={reviewedContent}
              content={content}
              reviewing={reviewing}
              onReview={handleReview}
              onApply={(next) => {
                setContent(next);
                toast.success("本文に入れました");
              }}
              onGenerateQuestions={async () => {
                const res = await authFetch(`/api/documents/${id}/interview-questions`, {
                  method: "POST",
                });
                if (!res.ok) {
                  const err = await res.json().catch(() => ({}));
                  toast.error(err?.error || "質問を作れませんでした");
                  return null;
                }
                const { questions } = await res.json();
                setFeedback((prev) => (prev ? { ...prev, interviewQuestions: questions } : prev));
                return questions;
              }}
              practiceHref="/student/interview/new"
              companionHref={(companionId) => `/student/documents/${companionId}`}
            />
          ),
          rewrite: (
            <RewriteTool
              content={content}
              instruction={rewriteInstruction}
              setInstruction={setRewriteInstruction}
              rewriting={rewriting}
              onRewrite={() => void handleRewrite()}
              alternative={
                doc.generation
                  ? {
                      reason: alternativeReason,
                      setReason: setAlternativeReason,
                      busy: alternativeBusy,
                      remaining: alternativeRemaining(doc.alternativeUsage),
                      onCreate: handleAlternative,
                    }
                  : null
              }
              actions={proposalActions}
            />
          ),
          naturalize: (
            <NaturalizeTool
              content={content}
              style={style}
              setStyle={setProseStyle}
              naturalizing={naturalizing}
              onNaturalize={() => void handleNaturalize(style)}
              actions={proposalActions}
            />
          ),
          likeness: (
            <LikenessTool
              content={content}
              aiLikeness={aiLikeness}
              checking={aiChecking}
              onCheck={handleAiCheck}
            />
          ),
          versions: (
            <HistoryTool
              content={content}
              documentType={doc.type}
              versions={doc.versions}
              reviews={reviews}
              saving={saving}
              onRestore={handleRestoreVersion}
            />
          ),
        }}
      />

      <Dialog open={submitGateOpen} onOpenChange={setSubmitGateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>このまま提出しますか？</DialogTitle>
            <DialogDescription>
              本人固有の具体性が不足しているか、まだ未チェックです。自分の体験や判断を加えてから提出することをおすすめします。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setSubmitGateOpen(false);
                setPendingStatus(null);
              }}
            >
              戻って直す
            </Button>
            <Button
              onClick={() => {
                setSubmitGateOpen(false);
                if (pendingStatus) void commitStatus(pendingStatus);
                setPendingStatus(null);
              }}
            >
              このまま提出
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EditorPanel({
  content,
  setContent,
  wordCount,
  targetWordCount,
  onTargetChange,
  status,
  onStatusChange,
  onSave,
  saving,
  saveStatus,
  lastSavedAt,
  toolbar,
  onSelectionChange,
  onOpenReview,
}: {
  content: string;
  setContent: (v: string) => void;
  wordCount: number;
  targetWordCount?: number;
  onTargetChange: (n: number) => void;
  status: DocumentStatus;
  onStatusChange: (s: DocumentStatus) => void;
  onSave: () => void;
  saving: boolean;
  saveStatus: AutosaveStatus;
  lastSavedAt: Date | null;
  /** 本文の上に並べる操作（AI添削などのシートを開くボタン群） */
  toolbar?: React.ReactNode;
  /** 選択範囲・カーソル位置。AIコーチの候補を入れる場所に使う */
  onSelectionChange?: (start: number, end: number) => void;
  /** 添削のモーダルを開く。添削が無いときは undefined（ボタンを出さない） */
  onOpenReview?: () => void;
}) {
  // AIの書き換えや下書き復元で本文を丸ごと差し替えるため、
  // ブラウザ標準の取り消しでは戻れない。履歴をアプリ側で持つ
  const history = useTextHistory(content, setContent);
  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {toolbar ?? <span />}
          <div className="flex items-center gap-2">
            {onOpenReview && (
              <Button size="sm" className="min-h-9" onClick={onOpenReview}>
                <Sparkles className="mr-1.5 size-4" />
                添削を見る
              </Button>
            )}
            <UndoRedoButtons
              undo={history.undo}
              redo={history.redo}
              canUndo={history.canUndo}
              canRedo={history.canRedo}
            />
          </div>
        </div>
        <textarea
          data-document-body
          className="bg-background focus:ring-ring min-h-[clamp(16rem,45dvh,28rem)] w-full resize-y rounded-md border p-3 text-base focus:ring-2 focus:outline-none lg:min-h-[400px] lg:text-sm"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onSelect={(e) =>
            onSelectionChange?.(
              e.currentTarget.selectionStart,
              e.currentTarget.selectionEnd
            )
          }
          placeholder="書類の内容を入力してください..."
        />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* 情報行: 文字数・保存状態（モバイルでは1段目、長い状態文でも横溢れしない） */}
          <div className="text-muted-foreground flex min-w-0 items-center gap-3 text-sm">
            <span className="flex shrink-0 items-center gap-1">
              <span
                className={
                  targetWordCount && wordCount > targetWordCount
                    ? "text-amber-500"
                    : ""
                }
              >
                {wordCount} 文字
              </span>
              <span>/ 目標</span>
              {/* 目標文字数を編集（未設定可）。onBlur で保存。 */}
              {/*
                type="number" だと、日本語入力のまま打った全角の数字が空として扱われ、
                欄を離れた瞬間に目標字数が「未設定」で保存されていた。文字で受けて全角も読む。
              */}
              <input
                inputMode="numeric"
                defaultValue={targetWordCount ?? ""}
                placeholder="未設定"
                aria-label="目標文字数"
                className="bg-background h-6 w-16 rounded border px-1 text-base lg:text-xs"
                onBlur={(e) =>
                  onTargetChange(
                    Number(
                      e.target.value
                        .replace(/[０-９]/g, (d) =>
                          String.fromCharCode(d.charCodeAt(0) - 0xfee0)
                        )
                        .replace(/[^0-9]/g, "")
                    )
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <span>字</span>
            </span>
            <span className="text-muted-foreground min-w-0 truncate text-xs">
              {saveStatus === "saving" && "保存中…"}
              {saveStatus === "saved" &&
                lastSavedAt &&
                `保存済み ${lastSavedAt.toLocaleTimeString("ja-JP", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`}
              {saveStatus === "error" && "保存に失敗（自動再試行）"}
            </span>
          </div>
          {/* 操作行: ステータスSelect・保存ボタン（モバイルでは2段目・全幅） */}
          <div className="flex items-center gap-2">
            <Select
              value={status}
              onValueChange={(v) => onStatusChange(v as DocumentStatus)}
            >
              <SelectTrigger className="h-8 w-auto flex-1 text-xs sm:w-[140px] sm:flex-none">
                {/* SelectContent は開くまで遅延マウントされ、SelectValue が項目テキストを拾えず
                    生値("draft")を表示するため、ラベルを明示的に子として描画する。 */}
                <SelectValue>{documentStatusLabel2(status)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">下書き</SelectItem>
                <SelectItem value="final">完成</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              onClick={onSave}
              disabled={saving}
              className="shrink-0"
            >
              <Save className="mr-1 size-4" />
              {saving ? "保存中..." : "保存"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** 版の見出し。生徒が選べるよう日付と時刻で示す */
/**
 * 講師からの範囲コメント。
 *
 * 以前は AI添削パネルの中にあったため、2列レイアウトで「AIツール」の
 * シートを開かないと読めなかった。先生からの指摘は本文の隣に常に出す。
 */
function TeacherComments({
  inlineComments,
  content,
}: {
  inlineComments?: EssayInlineComment[];
  content: string;
}) {
  /** 開いた時点で未読だったもの。既読にしたあと読み直しても、この画面では印を残す */
  const [unread] = useState(
    () => new Set((inlineComments ?? []).filter((c) => !c.read).map((c) => c.id))
  );
  const list = inlineComments ?? [];
  if (list.length === 0) return null;

  /** 引用した箇所を本文の欄で選ぶ。直して引用が無くなっていれば何もしない */
  function locate(quote: string) {
    const start = content.indexOf(quote);
    if (start < 0) return;
    const el = Array.from(
      document.querySelectorAll<HTMLTextAreaElement>("textarea[data-document-body]")
    ).find((t) => t.offsetParent !== null);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    // 欄の中も送る。選択だけでは欄の中は動かないので、同じ幅・文字の写しで
    // 引用の手前までの高さを測り、その少し上を欄の先頭にする
    const style = window.getComputedStyle(el);
    const mirror = document.createElement("div");
    for (const k of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "paddingLeft", "paddingRight", "paddingTop", "borderLeftWidth", "borderRightWidth", "boxSizing"] as const) {
      mirror.style[k] = style[k];
    }
    mirror.style.width = `${el.clientWidth}px`;
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.overflowWrap = "break-word";
    mirror.style.position = "absolute";
    mirror.style.visibility = "hidden";
    mirror.textContent = content.slice(0, start);
    document.body.appendChild(mirror);
    const offset = mirror.scrollHeight;
    mirror.remove();
    el.focus({ preventScroll: true });
    el.setSelectionRange(start, start + quote.length);
    el.scrollTop = Math.max(0, offset - el.clientHeight / 3);
  }

  return (
    <section data-tool="comments" className="space-y-2 rounded-xl bg-teal-50 p-3 dark:bg-teal-950/30">
      <h2 className="flex items-center gap-2 text-sm font-bold text-teal-800 dark:text-teal-200">
        <MessageSquare className="size-4" />
        先生からのコメント
        <span className="font-normal tabular-nums">{list.length}件</span>
      </h2>
      <ul className="space-y-2">
        {list.map((c) => {
          const found = c.quote !== "" && content.includes(c.quote);
          return (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => locate(c.quote)}
                disabled={!found}
                className="bg-card hover:bg-card/80 w-full rounded-lg p-3 text-left transition-colors disabled:cursor-default"
              >
                <span className="flex items-center gap-2 text-xs font-semibold text-teal-700 dark:text-teal-300">
                  {unread.has(c.id) && (
                    <span className="size-2 rounded-full bg-rose-500" aria-label="未読" />
                  )}
                  {c.createdByName}
                  {!found && (
                    <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-normal">
                      直したところ
                    </span>
                  )}
                </span>
                <span
                  className={`mt-1 line-clamp-2 block rounded px-2 py-1 text-xs ${
                    found ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100" : "bg-muted text-muted-foreground line-through"
                  }`}
                >
                  「{c.quote}」
                </span>
                <span className="mt-1.5 block text-sm whitespace-pre-wrap">{c.comment}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
