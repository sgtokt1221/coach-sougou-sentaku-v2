"use client";

import { DocumentBriefEditor } from "@/components/documents/DocumentBriefEditor";
import { documentTypeLabel } from "@/lib/documents/kind";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { formatVersionDate } from "@/lib/ui/format-version-date";
import { useRouter, useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { DocumentReviewProgress } from "@/components/documents/DocumentReviewProgress";
import { DocumentImprovements } from "@/components/documents/DocumentImprovements";
import { DocumentReviewView } from "@/components/documents/DocumentReviewView";
import { DocumentTotalScoreCard } from "@/components/documents/DocumentTotalScore";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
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
  History,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Wand2,
  Languages,
  MessageSquare,
  Pencil,
  Shuffle,
  Loader2,
  Check,
  Send,
} from "lucide-react";
import {
  ALTERNATIVE_DAILY_LIMIT,
  ALTERNATIVE_REASON_LABELS,
  alternativeRemaining,
} from "@/lib/documents/alternative";
import {
  ALTERNATIVE_REASONS,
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
  AI_LIKENESS_LEVEL_LABELS,
  AI_LIKENESS_SUBMIT_THRESHOLD,
} from "@/lib/types/document";
import { documentScoreLayout } from "@/lib/documents/score-axes";
import { axisPoints } from "@/lib/score-rank";
import type { EssayInlineComment } from "@/lib/types/essay";
import { DocumentReviewBadge } from "@/components/documents/DocumentReviewBadge";
import { MobileSlideOverPanel } from "@/components/shared/MobileSlideOverPanel";
import { useAutosave, type AutosaveStatus } from "@/hooks/useAutosave";
import { authFetch } from "@/lib/api/client";
import { toast } from "sonner";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

import { useTextHistory } from "@/hooks/useTextHistory";
import { UndoRedoButtons } from "@/components/shared/UndoRedoButtons";
import { DocumentSectionCoachPanel } from "@/components/documents/DocumentSectionCoachPanel";
import {
  DOCUMENT_PROSE_STYLE_LABELS,
  detectUnnaturalJapanese,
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
function ScoreBar({
  label,
  score,
  weight,
}: {
  label: string;
  score: number;
  /** その軸の配点 */
  weight: number;
}) {
  const pct = Math.round(score * 10);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-sm">
        <span>{label}</span>
        <span className="font-medium tabular-nums">
          {axisPoints(score, weight).toFixed(1)}/{weight}
        </span>
      </div>
      <div className="bg-muted h-2 w-full rounded-full">
        <div
          className="bg-primary h-2 rounded-full transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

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
    void authFetch(`/api/documents/${id}/comments/read`, {
      method: "POST",
    }).catch(() => {});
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
  /** 本文の欄に出すもの。「添削を見る」は添削した本文に指摘の印を付けて出す */
  /** 添削を読むモーダル。本文の欄とは別に開く */
  const [reviewOpen, setReviewOpen] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  /**
   * ツールバーの道具を開き、その道具のカードまで送る。
   * 以前はどのボタンも同じ引き出しを先頭で開くだけで、バージョン履歴や
   * 日本語を整えるカードまで自分でスクロールする必要があった。
   */
  function openTool(tool: DocumentToolKey) {
    if (tool === "versions") setShowVersions(true);
    setToolsOpen(true);
    // 引き出しは開く動きの途中で中身が描画される。見えている方のカードが現れて
    // 位置が落ち着くまで待ってから送る（すぐ送ると開く動きに打ち消された）
    let tries = 0;
    let lastTop: number | null = null;
    const tick = () => {
      const target = Array.from(
        document.querySelectorAll<HTMLElement>(`[data-tool="${tool}"]`)
      ).find((el) => el.offsetParent !== null);
      const top = target
        ? Math.round(target.getBoundingClientRect().left)
        : null;
      if (target && top === lastTop) {
        target.scrollIntoView({ block: "start" });
        return;
      }
      lastTop = top;
      if (++tries < 20) window.setTimeout(tick, 80);
    };
    window.setTimeout(tick, 80);
  }
  const [aiLikeness, setAiLikeness] = useState<DocumentAiLikeness | null>(null);

  const [aiChecking, setAiChecking] = useState(false);
  const [submitGateOpen, setSubmitGateOpen] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<DocumentStatus | null>(
    null
  );

  const [rewriteInstruction, setRewriteInstruction] = useState("");
  const [rewriting, setRewriting] = useState(false);
  /** AIが書き換えた本文の案。生徒が「置き換える」を押すまで本文には入れない */
  const [rewritten, setRewritten] = useState<string | null>(null);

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
          setReviewOpen(false);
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
        const data = (await res
          .clone()
          .json()
          .catch(() => null)) as { contentRev?: number } | null;
        if (typeof data?.contentRev === "number")
          contentRevRef.current = data.contentRev;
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
        setReviewOpen(true);
        setToolsOpen(false);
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
  async function handleRewrite(instructionOverride?: string) {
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
        setRewritten(data.rewritten ?? null);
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
   * コーチは左、書き換え案は右の道具パネルにあるので、気づかれないまま
   * 眠らないよう、こちらから開く。
   */
  async function handleCoachRewrite(instruction: string) {
    setToolsOpen(true);
    await handleRewrite(instruction);
    toast.info("書き換え案を出しました。確かめてから置き換えてください");
  }

  /** 書き換え案を閉じる。本文には影響しない */
  function discardRewrite() {
    setRewritten(null);
    setNaturalizeNotes(null);
  }

  /**
   * 「自然な日本語に整える」。意味を変えずに決まり文句・翻訳調・比喩などを直した案を出す。
   * 案は書き換え案と同じ表示・同じ置き換え（前の本文は版に残る）を通る。
   */
  const [naturalizing, setNaturalizing] = useState(false);
  const [naturalizeNotes, setNaturalizeNotes] =
    useState<NaturalizeNotes | null>(null);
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
      setRewritten(data.rewritten ?? null);
      setNaturalizeNotes({
        changes: data.changes ?? [],
        questions: data.questions ?? [],
        beforeCount: totalFindingCount(data.before ?? []),
        afterCount: totalFindingCount(data.after ?? []),
        notice: data.notice,
      });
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
      setRewritten(data.draft ?? null);
      setNaturalizeNotes(null);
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
    if (!rewritten) return;
    setSaving(true);
    try {
      if (content.trim()) {
        const keep = await putContent({ content });
        if (!keep.ok) throw new Error();
      }
      const res = await putContent({ content: rewritten });
      if (!res.ok) throw new Error();
      setContent(rewritten);
      setRewritten(null);
      setNaturalizeNotes(null);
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

  const reviewStale = reviewedContent !== null && reviewedContent !== content;
  /** 添削した本文が今の本文と違うとき、添削結果の上に出す帯 */
  const staleReviewedAt = reviewStale
    ? (reviews.find((r) => r.content === reviewedContent)?.feedbackAt ??
      doc.feedbackAt ??
      null)
    : null;
  /** 引き出しには「AI添削を実行」がすぐ上にあるので、帯にボタンは付けない */
  const staleNotice = reviewStale ? (
    <StaleReviewNotice
      reviewedAt={staleReviewedAt}
      reviewedChars={reviewedContent.length}
    />
  ) : null;
  /** 差し戻しの理由。チャットに届いた文と同じものを履歴から引く */
  const revisionComment =
    doc.review?.state === "revision_requested"
      ? ([...(doc.reviewHistory ?? [])]
          .reverse()
          .find((h) => h.action === "revision_requested")?.comment ?? null)
      : null;
  /** 本文の欄に出す「添削を見る」。添削した本文が分かるときだけ出す */
  const reviewViewProps = {
    onOpenReview:
      feedback && reviewedContent !== null
        ? () => setReviewOpen(true)
        : undefined,
  };
  const reviewView =
    feedback && reviewedContent !== null ? (
      <DocumentReviewView
        documentType={doc.type}
        reviewedText={reviewedContent}
        feedback={feedback}
        currentContent={content}
        onApply={(next) => {
          setContent(next);
          toast.success("本文に入れました");
        }}
        onGenerateQuestions={async () => {
          const res = await authFetch(
            `/api/documents/${id}/interview-questions`,
            { method: "POST" }
          );
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            toast.error(err?.error || "質問を作れませんでした");
            return null;
          }
          const { questions } = await res.json();
          setFeedback((prev) =>
            prev ? { ...prev, interviewQuestions: questions } : prev
          );
          return questions;
        }}
        practiceHref="/student/interview/new"
        digest
        companionHref={(companionId) => `/student/documents/${companionId}`}
      />
    ) : null;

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
  async function saveBrief(patch: {
    customName?: string;
    question: string;
  }): Promise<boolean> {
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
          {doc.submissionPlanned ? (
            <Check className="size-4" />
          ) : (
            <Send className="size-4" />
          )}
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
          <span>
            別の画面でより新しい内容が保存されています。この画面の本文は保存されていません。
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadDocument({ exact: true })}
          >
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

      <TeacherComments inlineComments={doc.inlineComments} content={content} />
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
          {...reviewViewProps}
          /**
           * モバイルにも道具の入口を出す。以前はここにツールバーが無く、
           * バージョン履歴（＝過去の版に戻す操作）へ辿り着けなかった。
           */
          toolbar={
            <DocumentToolbar
              onOpen={openTool}
              hasFeedback={!!feedback}
              versionCount={doc.versions?.length ?? 0}
            />
          }
        />
      </div>

      {/* モバイル: AI添削（共通の段階スナップ式スライドパネル）。 */}
      <MobileSlideOverPanel label="AI添削" title="AI添削">
        <ReviewPanel
          documentType={doc.type}
          feedback={feedback}
          reviewing={reviewing}
          onReview={handleReview}
          contentEmpty={!content.trim()}
          versions={doc.versions}
          reviews={reviews}
          onRestoreVersion={handleRestoreVersion}
          showVersions={showVersions}
          setShowVersions={setShowVersions}
          aiLikeness={aiLikeness}
          aiChecking={aiChecking}
          onAiCheck={handleAiCheck}
          currentWordCount={wordCount}
          staleNotice={staleNotice}
          rewriteInstruction={rewriteInstruction}
          setRewriteInstruction={setRewriteInstruction}
          rewriting={rewriting}
          rewritten={rewritten}
          currentContent={content}
          onApplyRewrite={applyRewrite}
          onRewrite={handleRewrite}
          onDiscardRewrite={discardRewrite}
          naturalizing={naturalizing}
          naturalizeNotes={naturalizeNotes}
          onNaturalize={handleNaturalize}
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
          onShowInText={
            reviewedContent !== null ? () => setReviewOpen(true) : undefined
          }
        />
      </MobileSlideOverPanel>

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
            {...reviewViewProps}
            toolbar={
              <DocumentToolbar
                onOpen={openTool}
                hasFeedback={!!feedback}
                versionCount={doc.versions?.length ?? 0}
              />
            }
          />
        </div>
      </div>

      {/* AIの道具一式。開いている間も本文が見えるよう、背景は暗転させない */}
      <Dialog open={reviewOpen && !!reviewView} onOpenChange={setReviewOpen}>
        {/* スマホは全画面。コーチのつまみ（z-60）より上に出す */}
        <DialogContent className="bg-muted z-[70] h-[var(--vvh,100dvh)] max-h-none max-w-full rounded-none p-0 pt-[var(--app-safe-top)] sm:h-[calc(var(--vvh,100dvh)-2rem)] sm:max-w-5xl sm:rounded-xl sm:pt-0">
          <DialogHeader className="px-4 pt-4 pr-12 sm:px-6">
            <DialogTitle className="flex flex-wrap items-baseline gap-x-3 text-base font-bold">
              {typeLabel}の添削
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4 px-4 pb-6 sm:px-6">
            {reviewStale && (
              <StaleReviewNotice
                reviewedAt={staleReviewedAt}
                reviewedChars={reviewedContent.length}
                review={{ reviewing, onReview: handleReview }}
              />
            )}
            {reviewView}
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Sheet open={toolsOpen} onOpenChange={setToolsOpen}>
        <SheetContent
          side="right"
          className="w-full data-[side=right]:sm:max-w-md"
        >
          <SheetHeader>
            <SheetTitle>AIツール</SheetTitle>
          </SheetHeader>
          <div className="space-y-4 px-4 pb-6">
            <ReviewPanel
              documentType={doc.type}
              feedback={feedback}
              reviewing={reviewing}
              onReview={handleReview}
              contentEmpty={!content.trim()}
              versions={doc.versions}
              reviews={reviews}
              onRestoreVersion={handleRestoreVersion}
              showVersions={showVersions}
              setShowVersions={setShowVersions}
              aiLikeness={aiLikeness}
              aiChecking={aiChecking}
              onAiCheck={handleAiCheck}
              currentWordCount={wordCount}
              staleNotice={staleNotice}
              rewriteInstruction={rewriteInstruction}
              setRewriteInstruction={setRewriteInstruction}
              rewriting={rewriting}
              rewritten={rewritten}
              currentContent={content}
              onApplyRewrite={applyRewrite}
              onRewrite={handleRewrite}
              onDiscardRewrite={discardRewrite}
              naturalizing={naturalizing}
              naturalizeNotes={naturalizeNotes}
              onNaturalize={handleNaturalize}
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
              onShowInText={
                reviewedContent !== null
                  ? () => {
                      setReviewOpen(true);
                      setToolsOpen(false);
                    }
                  : undefined
              }
            />
          </div>
        </SheetContent>
      </Sheet>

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

function ReviewPanel({
  documentType,
  feedback,
  reviewing,
  onReview,
  contentEmpty,
  versions,
  reviews,
  onRestoreVersion,
  showVersions,
  setShowVersions,
  aiLikeness,
  aiChecking,
  onAiCheck,
  currentWordCount,
  staleNotice,
  rewriteInstruction,
  setRewriteInstruction,
  rewriting,
  rewritten,
  currentContent,
  onApplyRewrite,
  onRewrite,
  onDiscardRewrite,
  naturalizing,
  naturalizeNotes,
  onNaturalize,
  onShowInText,
  alternative,
}: {
  /** 書類の種類。点の軸の名前が種類で変わる */
  documentType?: string;
  feedback: DocumentFeedback | null;
  reviewing: boolean;
  onReview: () => void;
  contentEmpty: boolean;
  versions: Document["versions"];
  /** 添削の履歴（新しい順）。本文が同じ版に添えて出す */
  reviews: DocumentReviewRecord[];
  /** その版の本文に戻す。現在の本文は履歴に残るので失われない */
  onRestoreVersion: (version: Document["versions"][number]) => void;
  showVersions: boolean;
  setShowVersions: (v: boolean) => void;
  aiLikeness: DocumentAiLikeness | null;
  aiChecking: boolean;
  onAiCheck: () => void;
  currentWordCount: number;
  /** 前の本文の添削を出しているときの帯 */
  staleNotice: React.ReactNode;
  rewriteInstruction: string;
  setRewriteInstruction: (v: string) => void;
  rewriting: boolean;
  /** AIが書き換えた本文の案（置き換えるまで本文には入らない） */
  rewritten: string | null;
  /** 今の本文。書き換え案と見比べるために出す */
  currentContent: string;
  onApplyRewrite: () => void;
  /** 講師からの範囲コメント（本文が編集用テキストエリアのため一覧で見せる） */
  onRewrite: () => void;
  onDiscardRewrite: () => void;
  naturalizing: boolean;
  /** 「自然な日本語に整える」の結果。あるとき、案はこちらのカードに出す */
  naturalizeNotes: NaturalizeNotes | null;
  onNaturalize: (style: DocumentProseStyle) => void;
  /** 改善点・赤ペン・APとの対応を本文の上で見る。添削した本文が分かるときだけ */
  onShowInText?: () => void;
  /** 「別の案」。AI で作った下書きのときだけ渡す */
  alternative?: AlternativeControls | null;
}) {
  /** 中身を開いている版。1つずつ開く */
  const [openVersionId, setOpenVersionId] = useState<string | null>(null);
  const scoreLayout = documentScoreLayout(feedback, documentType);
  /**
   * バージョン履歴の行。版ごとに、本文が同じ添削（いちばん新しいもの）を添える。
   * 版に無い本文への添削（版を積む前の旧データ）も1行として混ぜ、新しい順に並べる
   */
  const historyRows = useMemo(() => {
    const rows: {
      version: Document["versions"][number];
      review: DocumentReviewRecord | undefined;
    }[] = (versions ?? []).map((v) => ({
      version: v,
      review: reviews.find((r) => r.content === v.content),
    }));
    for (const r of reviews) {
      if (rows.some((row) => row.version.content === r.content)) continue;
      rows.push({
        version: {
          id: `review-${r.id}`,
          content: r.content,
          wordCount: r.content.length,
          createdAt: r.feedbackAt,
        },
        review: r,
      });
    }
    return rows.sort((a, b) =>
      b.version.createdAt.localeCompare(a.version.createdAt)
    );
  }, [versions, reviews]);
  return (
    <div className="space-y-4">
      {/* AI Review */}
      <Card data-tool="review">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Sparkles className="size-4" />
            AI添削
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-muted-foreground text-xs">
            本人固有の経験や判断が伝わるかを確認します。AI利用の有無や不正を判定する機能ではありません。
          </p>
          <Button
            className="w-full"
            onClick={onReview}
            disabled={reviewing || contentEmpty}
          >
            <Sparkles className="mr-2 size-4" />
            {reviewing ? "添削中..." : "AI添削を実行"}
          </Button>

          <DocumentReviewProgress active={reviewing} />

          {feedback && (
            <>
              <Separator />
              {staleNotice}
              {/* 軸ごとの点だけだと「結局どうなのか」が読めないので、
                  総合点と判定を先に出す */}
              <DocumentTotalScoreCard
                scores={feedback}
                documentType={documentType}
                showAxes={false}
              />
              {!scoreLayout.incomplete && (
                <div className="space-y-3">
                  {scoreLayout.axes.map((axis) =>
                    axis.score === null ? (
                      <div
                        key={axis.key}
                        className="text-muted-foreground flex items-center justify-between text-sm"
                      >
                        <span>{axis.label}</span>
                        <span>未評価</span>
                      </div>
                    ) : (
                      <ScoreBar
                        key={axis.key}
                        label={axis.label}
                        score={axis.score}
                        weight={axis.weight}
                      />
                    )
                  )}
                </div>
              )}

              {(feedback.priorityImprovement || feedback.overallFeedback) && (
                <>
                  <Separator />
                  <div className="space-y-2 rounded-lg bg-amber-50 p-3 dark:bg-amber-950/30">
                    <p className="text-sm font-bold text-amber-800 dark:text-amber-300">
                      {feedback.priorityImprovement ? "今回の課題" : "総合評価"}
                    </p>
                    <p className="text-sm leading-relaxed">
                      {feedback.priorityImprovement ?? feedback.overallFeedback}
                    </p>
                  </div>
                </>
              )}

              {/* 改善点などは本文の上で読む（ここに同じものを二重に並べない） */}
              {onShowInText ? (
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={onShowInText}
                >
                  本文で見る
                </Button>
              ) : (
                <>
                  {(feedback.improvementDetails?.length ||
                    feedback.improvements.length) > 0 && (
                    <>
                      <Separator />
                      <div className="space-y-2">
                        <p className="text-sm font-medium">改善点</p>
                        <DocumentImprovements
                          improvements={feedback.improvements}
                          details={feedback.improvementDetails}
                        />
                      </div>
                    </>
                  )}

                  {feedback.apSpecificNotes && (
                    <>
                      <Separator />
                      <div className="space-y-2">
                        <p className="text-sm font-medium">APに関する注意</p>
                        <p className="text-muted-foreground text-sm">
                          {feedback.apSpecificNotes}
                        </p>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* AIで書き直す（指示どおりの書き換えと、理由を選ぶ「別の案」を1つにまとめた） */}
      <Card data-tool="rewrite">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Wand2 className="size-4" />
            AIで書き直す
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            aria-label="書き直しの指示"
            placeholder="例: もっと具体的なエピソードを入れて簡潔にまとめて"
            value={rewriteInstruction}
            onChange={(e) => {
              setRewriteInstruction(e.target.value);
              if (e.target.value.trim()) alternative?.setReason(null);
            }}
            className="min-h-20"
          />
          {alternative && (
            <div
              className="flex flex-wrap gap-2"
              role="radiogroup"
              aria-label="別の案の作り方"
            >
              {ALTERNATIVE_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  role="radio"
                  aria-checked={alternative.reason === r}
                  onClick={() =>
                    alternative.setReason(alternative.reason === r ? null : r)
                  }
                  className={`min-h-11 rounded-full px-4 text-sm font-bold transition-colors ${
                    alternative.reason === r
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-foreground hover:bg-muted/70"
                  }`}
                >
                  {ALTERNATIVE_REASON_LABELS[r]}
                </button>
              ))}
            </div>
          )}
          {alternative?.reason ? (
            <Button
              className="w-full"
              onClick={alternative.onCreate}
              disabled={alternative.busy || alternative.remaining <= 0}
            >
              {alternative.busy ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Shuffle className="mr-2 size-4" />
              )}
              {alternative.busy
                ? "別の案を書いています…"
                : `別の案を作る（今日あと${alternative.remaining}回）`}
            </Button>
          ) : (
            <Button
              className="w-full"
              onClick={() => onRewrite()}
              disabled={rewriting || contentEmpty || !rewriteInstruction.trim()}
            >
              <Wand2 className="mr-2 size-4" />
              {rewriting ? "書き直しています..." : "書き直す"}
            </Button>
          )}

          {rewritten && !naturalizeNotes && (
            <RewritePreview
              rewritten={rewritten}
              currentContent={currentContent}
              onApply={onApplyRewrite}
              onDiscard={onDiscardRewrite}
            />
          )}
        </CardContent>
      </Card>

      <NaturalizeCard
        currentContent={currentContent}
        contentEmpty={contentEmpty}
        naturalizing={naturalizing}
        notes={naturalizeNotes}
        rewritten={rewritten}
        onNaturalize={onNaturalize}
        onApply={onApplyRewrite}
        onDiscard={onDiscardRewrite}
      />

      {/* 個別性・テンプレ表現チェック */}
      <Card data-tool="likeness">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4" />
            個別性・テンプレ表現チェック
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button
            className="w-full"
            variant="outline"
            onClick={onAiCheck}
            disabled={aiChecking || contentEmpty}
          >
            <ShieldCheck className="mr-2 size-4" />
            {aiChecking ? "チェック中..." : "個別性をチェック"}
          </Button>

          {aiLikeness && (
            <>
              <Separator />
              {aiLikeness.checkedWordCount !== currentWordCount && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  本文が変わりました。もう一度チェックしてください。
                </p>
              )}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span>要具体化スコア</span>
                  <span className="font-medium">
                    {aiLikeness.score}/100（
                    {AI_LIKENESS_LEVEL_LABELS[aiLikeness.level]}）
                  </span>
                </div>
                <div className="bg-muted h-2 w-full rounded-full">
                  <div
                    className={
                      "h-2 rounded-full transition-all " +
                      (aiLikeness.level === "high"
                        ? "bg-rose-500"
                        : aiLikeness.level === "medium"
                          ? "bg-amber-500"
                          : "bg-emerald-500")
                    }
                    style={{ width: `${aiLikeness.score}%` }}
                  />
                </div>
              </div>

              {aiLikeness.reasons.length > 0 && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <p className="text-sm font-medium">個別性を補いたい理由</p>
                    <ul className="space-y-1">
                      {aiLikeness.reasons.map((item, i) => (
                        <li
                          key={i}
                          className="text-muted-foreground flex gap-2 text-sm"
                        >
                          <span className="shrink-0 text-rose-500">-</span>
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}

              {aiLikeness.suggestions.length > 0 && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <p className="text-sm font-medium">人間らしくする直し方</p>
                    <ul className="space-y-1">
                      {aiLikeness.suggestions.map((item, i) => (
                        <li
                          key={i}
                          className="text-muted-foreground flex gap-2 text-sm"
                        >
                          <span className="shrink-0 text-emerald-500">+</span>
                          {item}
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Version History */}
      {historyRows.length > 0 && (
        <Card data-tool="versions">
          <CardHeader className="pb-3">
            <button
              className="flex w-full items-center justify-between"
              onClick={() => setShowVersions(!showVersions)}
            >
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="size-4" />
                バージョン履歴 ({historyRows.length})
              </CardTitle>
              {showVersions ? (
                <ChevronUp className="size-4" />
              ) : (
                <ChevronDown className="size-4" />
              )}
            </button>
          </CardHeader>
          {showVersions && (
            <CardContent className="space-y-2">
              {historyRows.map(({ version: v, review }) => {
                const open = openVersionId === v.id;
                return (
                  <div key={v.id} className="rounded border text-xs">
                    <div className="flex items-center gap-1 pr-1">
                      <button
                        type="button"
                        className="hover:bg-muted/40 flex min-w-0 flex-1 items-center justify-between gap-2 p-2 text-left"
                        onClick={() => setOpenVersionId(open ? null : v.id)}
                      >
                        <span className="min-w-0">
                          {/* 版のIDは生徒には意味が無い。いつ・どれくらいの版かで選ぶ */}
                          <span className="font-medium">
                            {formatVersionDate(v.createdAt)}
                          </span>
                          <span className="text-muted-foreground ml-2">
                            {v.wordCount} 文字
                          </span>
                          {review && (
                            <Badge
                              variant="secondary"
                              className="ml-2 text-[10px]"
                            >
                              添削済み
                            </Badge>
                          )}
                          {v.reason === "before-large-deletion" && (
                            <Badge
                              variant="secondary"
                              className="ml-2 text-[10px]"
                            >
                              大きく減る前
                            </Badge>
                          )}
                          {v.reason === "before-session" && (
                            <Badge
                              variant="secondary"
                              className="ml-2 text-[10px]"
                            >
                              授業の前
                            </Badge>
                          )}
                        </span>
                        <ChevronDown
                          className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
                        />
                      </button>
                      {/* 中身を開かなくても戻せるように、行にも置く（開いた中にしか無く見つからなかった） */}
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 shrink-0 gap-1 px-2 text-xs"
                        onClick={() => onRestoreVersion(v)}
                      >
                        <History className="size-3.5" />
                        この版に戻す
                      </Button>
                    </div>
                    {open && (
                      <div className="space-y-2 border-t p-2">
                        {review ? (
                          // その版の本文に、その版への添削の印を付けて出す（読むだけ）
                          <div className="text-sm">
                            <DocumentReviewView
                              documentType={documentType}
                              reviewedText={review.content}
                              feedback={review.feedback}
                            />
                          </div>
                        ) : (
                          <div className="bg-muted/40 max-h-60 overflow-y-auto rounded p-2 leading-relaxed whitespace-pre-wrap">
                            {v.content || "（本文なし）"}
                          </div>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 w-full gap-1 px-2 text-xs"
                          onClick={() => onRestoreVersion(v)}
                        >
                          <History className="size-3.5" />
                          この版に戻す
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          )}
        </Card>
      )}
    </div>
  );
}

/** 本文の上に置く、AIの道具を開くボタン群。名前はホバーで出す（幅を食わせない） */
type DocumentToolKey =
  | "review"
  | "rewrite"
  | "naturalize"
  | "likeness"
  | "versions";

function DocumentToolbar({
  onOpen,
  hasFeedback,
  versionCount,
}: {
  onOpen: (target: DocumentToolKey) => void;
  hasFeedback: boolean;
  versionCount: number;
}) {
  const items = [
    {
      key: "review" as const,
      icon: Sparkles,
      label: "AI添削",
      dot: hasFeedback,
    },
    { key: "rewrite" as const, icon: Wand2, label: "AIで書き直す", dot: false },
    {
      key: "naturalize" as const,
      icon: Languages,
      label: "日本語を整える",
      dot: false,
    },
    {
      key: "likeness" as const,
      icon: ShieldCheck,
      label: "個別性チェック",
      dot: false,
    },
    {
      key: "versions" as const,
      icon: History,
      label: `バージョン履歴${versionCount > 0 ? `（${versionCount}）` : ""}`,
      dot: false,
    },
  ];
  return (
    <div className="flex items-center gap-1">
      {items.map((it) => (
        <Button
          key={it.key}
          type="button"
          variant="ghost"
          size="sm"
          title={it.label}
          aria-label={it.label}
          onClick={() => onOpen(it.key)}
          className="text-muted-foreground hover:text-foreground relative gap-1.5 px-2"
        >
          <it.icon className="size-4" />
          <span className="hidden text-xs xl:inline">{it.label}</span>
          {it.dot && (
            <span className="bg-primary absolute top-1 right-1 size-1.5 rounded-full" />
          )}
        </Button>
      ))}
    </div>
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
    () =>
      new Set((inlineComments ?? []).filter((c) => !c.read).map((c) => c.id))
  );
  const list = inlineComments ?? [];
  if (list.length === 0) return null;

  /** 引用した箇所を本文の欄で選ぶ。直して引用が無くなっていれば何もしない */
  function locate(quote: string) {
    const start = content.indexOf(quote);
    if (start < 0) return;
    const el = Array.from(
      document.querySelectorAll<HTMLTextAreaElement>(
        "textarea[data-document-body]"
      )
    ).find((t) => t.offsetParent !== null);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    // 欄の中も送る。選択だけでは欄の中は動かないので、同じ幅・文字の写しで
    // 引用の手前までの高さを測り、その少し上を欄の先頭にする
    const style = window.getComputedStyle(el);
    const mirror = document.createElement("div");
    for (const k of [
      "fontFamily",
      "fontSize",
      "lineHeight",
      "letterSpacing",
      "paddingLeft",
      "paddingRight",
      "paddingTop",
      "borderLeftWidth",
      "borderRightWidth",
      "boxSizing",
    ] as const) {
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
    <section
      data-tool="comments"
      className="space-y-2 rounded-xl bg-teal-50 p-3 dark:bg-teal-950/30"
    >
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
                    <span
                      className="size-2 rounded-full bg-rose-500"
                      aria-label="未読"
                    />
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
                    found
                      ? "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"
                      : "bg-muted text-muted-foreground line-through"
                  }`}
                >
                  「{c.quote}」
                </span>
                <span className="mt-1.5 block text-sm whitespace-pre-wrap">
                  {c.comment}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface NaturalizeNotes {
  changes: string[];
  questions: string[];
  beforeCount: number;
  afterCount: number;
  notice?: string;
}

/**
 * 自然な日本語に整える。出典: nanaism/yomiyasu・coji/natural-japanese（MIT）の観点を
 * src/lib/documents/natural-japanese.ts に移したもの。押す前に引っかかった表現を数えて見せる。
 */
function NaturalizeCard({
  currentContent,
  contentEmpty,
  naturalizing,
  notes,
  rewritten,
  onNaturalize,
  onApply,
  onDiscard,
}: {
  currentContent: string;
  contentEmpty: boolean;
  naturalizing: boolean;
  notes: NaturalizeNotes | null;
  rewritten: string | null;
  onNaturalize: (style: DocumentProseStyle) => void;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const [style, setStyle] = useState<DocumentProseStyle>(() =>
    guessProseStyle(currentContent)
  );
  const findings = detectUnnaturalJapanese(currentContent, style);
  return (
    <Card data-tool="naturalize">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Languages className="size-4" />
          自然な日本語に整える
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-muted-foreground text-sm">
          意味と事実は変えずに、決まり文句・翻訳調・大げさな言葉・長すぎる文などを読みやすく直した案を出します。本文に無い出来事や数字は足しません。
        </p>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">文体</span>
          {(
            Object.keys(DOCUMENT_PROSE_STYLE_LABELS) as DocumentProseStyle[]
          ).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStyle(s)}
              className={`rounded-full border px-3 py-1 text-xs ${
                style === s
                  ? "border-primary bg-primary text-primary-foreground"
                  : "hover:bg-muted"
              }`}
            >
              {DOCUMENT_PROSE_STYLE_LABELS[s]}
            </button>
          ))}
        </div>
        {!contentEmpty && (
          <div className="bg-muted/40 rounded-md p-2 text-xs">
            {findings.length === 0 ? (
              <p className="text-muted-foreground">
                機械的に引っかかる表現はありません（読みにくい文だけを直します）
              </p>
            ) : (
              <ul className="space-y-1">
                {findings.map((f) => (
                  <li key={f.id}>
                    <span className="font-medium">{f.label}</span>
                    <span className="text-muted-foreground"> {f.count}件</span>
                    {f.samples[0] && (
                      <span className="text-muted-foreground">
                        （「{f.samples[0]}」など）
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <Button
          className="w-full"
          variant="outline"
          onClick={() => onNaturalize(style)}
          disabled={naturalizing || contentEmpty}
        >
          <Languages className="mr-2 size-4" />
          {naturalizing ? "整えています..." : "整えた案を作る"}
        </Button>

        {notes && rewritten && (
          <>
            <div className="space-y-2 text-xs">
              <p>
                引っかかった表現: {notes.beforeCount}件 → {notes.afterCount}件
              </p>
              {notes.notice && (
                <p className="rounded-md bg-amber-50 p-2 text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                  {notes.notice}
                </p>
              )}
              {notes.changes.length > 0 && (
                <div>
                  <p className="font-medium">変えたところ</p>
                  <ul className="text-muted-foreground list-disc space-y-0.5 pl-4">
                    {notes.changes.map((c, i) => (
                      <li key={i}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
              {notes.questions.length > 0 && (
                <div>
                  <p className="font-medium">書き足すと伝わるところ</p>
                  <ul className="text-muted-foreground list-disc space-y-0.5 pl-4">
                    {notes.questions.map((q, i) => (
                      <li key={i}>{q}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <RewritePreview
              rewritten={rewritten}
              currentContent={currentContent}
              onApply={onApply}
              onDiscard={onDiscard}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * AIの書き換え案。今の本文と見比べてから置き換える。
 * 本文は「この内容で置き換える」を押すまで変わらない。
 */
function RewritePreview({
  rewritten,
  currentContent,
  onApply,
  onDiscard,
}: {
  rewritten: string;
  currentContent: string;
  onApply: () => void;
  onDiscard: () => void;
}) {
  const [showCurrent, setShowCurrent] = useState(false);
  return (
    <>
      <Separator />
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">書き換え案</p>
          <span className="text-muted-foreground text-xs tabular-nums">
            {currentContent.length}字 → {rewritten.length}字
          </span>
        </div>
        <div className="bg-muted/50 max-h-80 overflow-y-auto rounded-md p-3 text-sm leading-relaxed whitespace-pre-wrap">
          {rewritten}
        </div>
        <button
          type="button"
          onClick={() => setShowCurrent((v) => !v)}
          className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-2"
        >
          {showCurrent ? "今の本文を閉じる" : "今の本文と比べる"}
        </button>
        {showCurrent && (
          <div className="max-h-60 overflow-y-auto rounded-md border p-3 text-xs leading-relaxed whitespace-pre-wrap">
            {currentContent}
          </div>
        )}
        <div className="flex gap-2">
          <Button size="sm" className="flex-1" onClick={onApply}>
            この内容で置き換える
          </Button>
          <Button size="sm" variant="outline" onClick={onDiscard}>
            やめる
          </Button>
        </div>
      </div>
    </>
  );
}

interface AlternativeControls {
  reason: AlternativeReason | null;
  setReason: (r: AlternativeReason | null) => void;
  busy: boolean;
  /** 今日あと何回作れるか */
  remaining: number;
  onCreate: () => void;
}

/** 前の本文の添削を出しているときの帯。今の本文で添削し直せる */
function StaleReviewNotice({
  reviewedAt,
  reviewedChars,
  review,
}: {
  reviewedAt: string | null;
  reviewedChars: number;
  review?: { reviewing: boolean; onReview: () => void };
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-amber-100 px-3 py-2.5 text-amber-950 dark:bg-amber-900/40 dark:text-amber-100">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold">前の本文の添削です</p>
        <p className="text-xs">
          {reviewedAt ? `${formatVersionDate(reviewedAt)}・` : ""}
          {reviewedChars}字
        </p>
      </div>
      {review && (
        <Button size="sm" onClick={review.onReview} disabled={review.reviewing}>
          <Sparkles className="mr-1.5 size-4" />
          {review.reviewing ? "添削中..." : "今の本文で添削する"}
        </Button>
      )}
    </div>
  );
}
