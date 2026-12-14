"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { SegmentControl } from "@/components/shared/SegmentControl";
import {
  CheckCircle,
  AlertTriangle,
  ArrowLeft,
  RotateCcw,
  LayoutDashboard,
  TrendingUp,
  Sparkles,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  FileText,
  Mic,
  Video,
  Award,
  Target,
  User,
  BarChart3,
} from "lucide-react";
import type {
  InterviewScores,
  InterviewFeedback,
  InterviewMessage,
  InterviewMode,
  Transcription,
  VoiceAnalysis,
  VideoAnalysis,
  AppearanceAnalysis,
} from "@/lib/types/interview";
import {
  interviewModeLabel,
  type DocumentDefense,
} from "@/lib/types/interview";
import { DocumentDefenseSection } from "@/components/interview/DocumentDefenseSection";
import type { GrowthEvent } from "@/lib/types/essay";
import type { RepeatedIssue } from "@/lib/types/essay";
import type { SessionSummary } from "@/lib/types/session";
import { ResultLoading } from "@/components/motion/ResultLoading";
import { TranscriptionView } from "@/components/interview/TranscriptionView";
import { InterviewConversationLog } from "@/components/interview/InterviewConversationLog";
import { interviewTotalMax } from "@/lib/types/interview";
import VoiceAnalysisReport from "@/components/interview/VoiceAnalysisReport";
import VideoAnalysisReport from "@/components/interview/VideoAnalysisReport";
import AppearanceReport from "@/components/interview/AppearanceReport";
import { getRankFromPercentage, getScorePercentage } from "@/lib/score-rank";
import { nextRankGap } from "@/lib/essay/next-step";
import {
  NextFixCard,
  ResultHero,
  StrengthCard,
} from "@/components/essay/result/ResultParts";
import {
  interviewAxisLayout,
  interviewAxisLabel,
} from "@/lib/interview/axis-layout";

interface InterviewResult {
  documentGrill?: boolean;
  documentDefense?: DocumentDefense;
  id: string;
  universityName: string;
  facultyName: string;
  mode: InterviewMode;
  practicedAt: string;
  duration: number;
  scores: InterviewScores;
  feedback: InterviewFeedback;
  messages?: InterviewMessage[];
  growthEvents?: GrowthEvent[];
  transcription?: Transcription;
  voiceAnalysis?: VoiceAnalysis;
  videoAnalysis?: VideoAnalysis;
  appearanceAnalysis?: AppearanceAnalysis;
  summary?: SessionSummary;
}

/**
 * 面接の結果。生徒の結果ページと、授業中に先生が生徒の画面へ出したとき（embedded）に使う。
 * embedded では戻る・もう一度面接するを出さない（授業の画面から別の画面へ飛ばさない）。
 */
export function InterviewResultView({
  id,
  embedded = false,
}: {
  id: string;
  embedded?: boolean;
}) {
  const router = useRouter();

  const [result, setResult] = useState<InterviewResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"overview" | "qa" | "voice" | "video">(
    "overview"
  );
  const [detailOpen, setDetailOpen] = useState(false);
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);

      // 1. Try sessionStorage first (freshly completed interview)
      // 授業の画面では読まない（読むと消えて、面接直後の結果ページが空になる）
      const cached = embedded
        ? null
        : sessionStorage.getItem(`interview_result_${id}`);
      if (cached) {
        try {
          const data = JSON.parse(cached);
          setResult({
            id: data.interviewId ?? id,
            universityName: data.universityName ?? "",
            facultyName: data.facultyName ?? "",
            mode: data.mode ?? "individual",
            documentGrill: data.documentGrill === true,
            documentDefense: data.documentDefense,
            practicedAt: data.practicedAt ?? new Date().toISOString(),
            duration: data.duration ?? 0,
            scores: data.scores,
            feedback: data.feedback,
            messages: data.messages,
            growthEvents: data.growthEvents,
            voiceAnalysis: data.voiceAnalysis,
            videoAnalysis: data.videoAnalysis,
            appearanceAnalysis: data.appearanceAnalysis,
            transcription: data.transcription,
            summary: data.summary,
          });
          sessionStorage.removeItem(`interview_result_${id}`);
          setLoading(false);
          return;
        } catch {
          /* fall through to API */
        }
      }

      // 2. Fetch from Firestore via API
      try {
        const { authFetch } = await import("@/lib/api/client");
        const res = await authFetch(`/api/interview/${id}`);
        if (!res.ok) throw new Error();
        const data = await res.json();
        // 保存されているのは universityContext の中。古いデータはフラットな
        // 名前を持たないため、ここで補う（履歴から開くと大学名が空欄だった）
        setResult({
          ...data,
          universityName:
            data.universityName ?? data.universityContext?.universityName ?? "",
          facultyName:
            data.facultyName ?? data.universityContext?.facultyName ?? "",
        });
      } catch {
        setResult(null);
      } finally {
        setLoading(false);
      }
    }
    if (id) load();
  }, [id, embedded]);

  if (loading) {
    return <ResultLoading />;
  }

  if (!result) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-5 lg:px-6 lg:py-8">
        <Card>
          <CardContent className="py-8 text-center">
            <p className="text-destructive">データが見つかりません</p>
            {!embedded && (
              <Button className="mt-4" onClick={() => router.back()}>
                戻る
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  /**
   * 軸の並びと「合計外」の判定は axis-layout.ts が正本（管理者の詳細と同じ）。
   * 口頭試問は版で合計に入る軸が違い、v5 では熱意が一貫性に替わっている。
   */
  const axes = interviewAxisLayout(result.mode, result.scores);
  const totalMax = interviewTotalMax(result.scores);
  const percentage = getScorePercentage(result.scores.total, totalMax);
  const rank = getRankFromPercentage(percentage);
  const gap = nextRankGap(result.scores.total, totalMax);
  // チャートは合計に入る軸だけ。一番低い軸（＝満点との差が最大）を黄色にする
  const totalAxes = axes.filter((a) => a.inTotal);
  const lowest = Math.min(...totalAxes.map((a) => result.scores[a.key] ?? 10));
  const chartAxes = totalAxes.map((a) => ({
    short: interviewAxisLabel(a),
    value: result.scores[a.key] ?? 0,
    highlight: (result.scores[a.key] ?? 10) === lowest && lowest < 10,
  }));
  const toggleDetail = () => {
    const opening = !detailOpen;
    setDetailOpen(opening);
    if (opening) {
      // 開いた詳細の頭へ送る（ボタンの下に開くので、そのままだと画面の外になる）
      requestAnimationFrame(() =>
        detailRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        })
      );
    }
  };

  return (
    <div
      className={
        embedded
          ? ""
          : "min-h-screen bg-gradient-to-br from-slate-50 via-white to-indigo-50/30 pb-20 lg:pb-8"
      }
    >
      {/* 節を上から順に浮き上がらせて出す（reveal-stagger） */}
      <div
        className={
          embedded
            ? "reveal-stagger"
            : "reveal-stagger mx-auto max-w-6xl px-4 py-6 lg:px-6 lg:py-8"
        }
      >
        {/* Header */}
        <div className={embedded ? "hidden" : "mb-8"}>
          <div className="mb-4 flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground transition-all hover:bg-white/60 hover:shadow-sm"
              onClick={() => router.back()}
            >
              <ArrowLeft className="size-4" />
            </Button>
            <div className="flex-1">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 lg:text-2xl">
                面接結果
              </h1>
              <p className="text-muted-foreground mt-1 text-sm">
                {result.universityName} {result.facultyName}
                <span className="mx-2 text-slate-300">•</span>
                <span className="font-medium text-slate-600">
                  {interviewModeLabel(result.mode, result.documentGrill)}
                </span>
                <span className="mx-2 text-slate-300">•</span>
                <span className="text-slate-500">
                  {Math.floor(result.duration / 60)}分{result.duration % 60}秒
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* ダイジェスト: 今どこ（チャート付き）／次に直すこと／良かった所 */}
        <div className="mb-6 grid gap-4">
          <ResultHero
            rank={rank}
            total={result.scores.total}
            max={totalMax}
            axes={chartAxes}
            next={gap ? { rank: gap.nextRank, needed: gap.needed } : null}
            chips={[]}
          />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
            {result.feedback.improvements[0] && (
              <NextFixCard text={result.feedback.improvements[0]} />
            )}
            <div className="grid gap-4">
              {result.feedback.goodPoints[0] && (
                <StrengthCard text={result.feedback.goodPoints[0]} />
              )}
              <div className={embedded ? "grid" : "grid grid-cols-2 gap-3"}>
                {!embedded && (
                  <Button
                    onClick={() => router.push("/student/interview/new")}
                    className="h-12 rounded-2xl text-base font-bold"
                  >
                    <RotateCcw className="size-4" />
                    もう一度面接する
                  </Button>
                )}
                <Button
                  variant="outline"
                  onClick={toggleDetail}
                  aria-expanded={detailOpen}
                  className="h-12 rounded-2xl text-base font-bold"
                >
                  {detailOpen ? (
                    <ChevronUp className="size-4" />
                  ) : (
                    <ChevronDown className="size-4" />
                  )}
                  {detailOpen ? "詳細を閉じる" : "詳しく見る"}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {detailOpen && (
          <div ref={detailRef} className="scroll-mt-4">
            {/* 書類を渡した個人面接: 突かれた書類の文ごとの結果 */}
            {result.documentDefense &&
              result.documentDefense.items.length > 0 && (
                <div className="mb-8">
                  <DocumentDefenseSection defense={result.documentDefense} />
                </div>
              )}

            {/* 繰り返し弱点を目立たせるカード */}
            {result.feedback.repeatedIssues.length > 0 && (
              <Card className="mb-8 border-0 border-rose-200 bg-gradient-to-r from-rose-50 to-rose-100/60 shadow-lg">
                <CardHeader className="pb-4">
                  <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-rose-700">
                    <AlertTriangle className="size-5" />
                    注目すべき弱点パターン
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {result.feedback.repeatedIssues
                    .slice(0, 3)
                    .map((item: RepeatedIssue, i: number) => {
                      const isCritical = item.count >= 5;
                      const isWarning = item.count >= 3 && item.count < 5;
                      return (
                        <div
                          key={i}
                          className={[
                            "flex items-center justify-between gap-3 rounded-xl border p-4 transition-all hover:shadow-md",
                            isCritical
                              ? "border-rose-200 bg-gradient-to-r from-rose-50 to-rose-100/60"
                              : isWarning
                                ? "border-amber-200 bg-gradient-to-r from-amber-50 to-amber-100/60"
                                : "border-slate-200 bg-white/60",
                          ].join(" ")}
                        >
                          <div>
                            <p className="text-lg leading-relaxed font-semibold text-slate-900">
                              {item.area}
                            </p>
                            <p className="text-muted-foreground mt-1 text-sm">
                              {isCritical
                                ? "最重要改善ポイント"
                                : isWarning
                                  ? "要注意領域"
                                  : "継続改善領域"}
                            </p>
                          </div>
                          <div className="text-right">
                            <div className="text-2xl font-bold text-slate-800 tabular-nums">
                              {item.count}
                            </div>
                            <div className="text-muted-foreground text-xs">
                              回指摘
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </CardContent>
              </Card>
            )}

            {/* タブ式コンテンツエリア - PC では 2カラム */}
            <div className="lg:grid lg:grid-cols-[280px_1fr] lg:gap-8">
              {/* PC用ナビゲーション */}
              <div className="hidden lg:block">
                <div className="sticky top-8 space-y-2">
                  <div className="space-y-1">
                    <button
                      onClick={() =>
                        document
                          .getElementById("overview-section")
                          ?.scrollIntoView({ behavior: "smooth" })
                      }
                      className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium tracking-tight text-slate-700 transition-all hover:bg-slate-100"
                    >
                      概要
                    </button>
                    <button
                      onClick={() =>
                        document
                          .getElementById("qa-section")
                          ?.scrollIntoView({ behavior: "smooth" })
                      }
                      className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium tracking-tight text-slate-700 transition-all hover:bg-slate-100"
                    >
                      QA履歴
                    </button>
                    <button
                      onClick={() =>
                        document
                          .getElementById("voice-section")
                          ?.scrollIntoView({ behavior: "smooth" })
                      }
                      className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium tracking-tight text-slate-700 transition-all hover:bg-slate-100"
                    >
                      音声分析
                    </button>
                    <button
                      onClick={() =>
                        document
                          .getElementById("video-section")
                          ?.scrollIntoView({ behavior: "smooth" })
                      }
                      className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium tracking-tight text-slate-700 transition-all hover:bg-slate-100"
                    >
                      映像分析
                    </button>
                  </div>
                </div>
              </div>

              {/* コンテンツ */}
              <div className="lg:hidden">
                <div className="space-y-6">
                  <SegmentControl
                    value={tab}
                    onChange={setTab}
                    fullWidth
                    size="sm"
                    options={[
                      { id: "overview", label: "概要" },
                      { id: "qa", label: "QA" },
                      { id: "voice", label: "音声" },
                      { id: "video", label: "映像" },
                    ]}
                  />

                  {tab === "overview" && (
                    <div id="overview-section">
                      {/* 全体講評 */}
                      <Card className="border-0 bg-gradient-to-br from-indigo-50 via-sky-50 to-purple-50 shadow-lg">
                        <CardHeader className="pb-4">
                          <CardTitle className="flex items-center gap-2 text-xl tracking-tight text-slate-800">
                            <MessageSquare className="size-6 text-indigo-600" />
                            全体講評
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <div className="rounded-xl border border-indigo-200 bg-white/70 p-6">
                            <p className="text-sm leading-relaxed font-medium text-slate-800">
                              {result.feedback.overall}
                            </p>
                          </div>
                        </CardContent>
                      </Card>

                      {/* 2カラムレイアウト: 良い点 & 改善点 */}
                      <div className="grid gap-6 lg:grid-cols-2">
                        {/* 良い点 */}
                        {result.feedback.goodPoints.length > 0 && (
                          <Card className="border-0 bg-gradient-to-br from-emerald-50 to-emerald-100/60 shadow-md">
                            <CardHeader className="pb-4">
                              <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-emerald-700">
                                <CheckCircle className="size-5" />
                                良い点
                              </CardTitle>
                            </CardHeader>
                            <CardContent>
                              <ul className="space-y-3">
                                {result.feedback.goodPoints.map(
                                  (point: string, i: number) => (
                                    <li
                                      key={i}
                                      className="flex items-start gap-3"
                                    >
                                      <div className="mt-0.5 rounded-full bg-emerald-200 p-1">
                                        <CheckCircle className="size-3 text-emerald-700" />
                                      </div>
                                      <span className="text-sm leading-relaxed text-slate-800">
                                        {point}
                                      </span>
                                    </li>
                                  )
                                )}
                              </ul>
                            </CardContent>
                          </Card>
                        )}

                        {/* 改善点 */}
                        {result.feedback.improvements.length > 0 && (
                          <Card className="border-0 bg-gradient-to-br from-amber-50 to-amber-100/60 shadow-md">
                            <CardHeader className="pb-4">
                              <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-amber-700">
                                <AlertTriangle className="size-5" />
                                改善点
                              </CardTitle>
                            </CardHeader>
                            <CardContent>
                              <ul className="space-y-3">
                                {result.feedback.improvements.map(
                                  (point: string, i: number) => (
                                    <li
                                      key={i}
                                      className="flex items-start gap-3"
                                    >
                                      <div className="mt-0.5 rounded-full bg-amber-200 p-1">
                                        <AlertTriangle className="size-3 text-amber-700" />
                                      </div>
                                      <span className="text-sm leading-relaxed text-slate-800">
                                        {point}
                                      </span>
                                    </li>
                                  )
                                )}
                              </ul>
                            </CardContent>
                          </Card>
                        )}
                      </div>
                    </div>
                  )}

                  {tab === "qa" && (
                    <div id="qa-section">
                      {/* あなたへの個別アドバイス */}
                      {result.feedback.personalizedAdvice &&
                        result.feedback.personalizedAdvice.length > 0 && (
                          <Card className="border-0 border-sky-200 bg-sky-50 shadow-md">
                            <CardHeader className="pb-4">
                              <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-sky-800">
                                <Sparkles className="size-5" />
                                あなたへの個別アドバイス
                              </CardTitle>
                            </CardHeader>
                            <CardContent>
                              <ul className="space-y-3">
                                {result.feedback.personalizedAdvice.map(
                                  (advice: string, i: number) => (
                                    <li
                                      key={i}
                                      className="flex items-start gap-3 text-sm text-sky-900"
                                    >
                                      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-200 text-xs font-bold text-sky-800 tabular-nums">
                                        {i + 1}
                                      </span>
                                      <span className="leading-relaxed">
                                        {advice}
                                      </span>
                                    </li>
                                  )
                                )}
                              </ul>
                            </CardContent>
                          </Card>
                        )}

                      {/* 前回からの改善点 */}
                      {result.feedback.improvementsSinceLast.length > 0 && (
                        <Card className="border-0 border-emerald-200 bg-gradient-to-br from-emerald-50 via-emerald-50 to-teal-50 shadow-md">
                          <CardHeader className="pb-4">
                            <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-emerald-800">
                              <Award className="size-5" />
                              前回からの改善点
                            </CardTitle>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            {result.feedback.improvementsSinceLast.map(
                              (item, i) => (
                                <div
                                  key={i}
                                  className="rounded-lg border border-emerald-200 bg-white/60 p-4 transition-all hover:shadow-md"
                                >
                                  <div className="space-y-2">
                                    <div className="flex items-start gap-2">
                                      <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-600">
                                        改善前
                                      </span>
                                      <p className="text-muted-foreground flex-1 text-sm line-through">
                                        {item.before}
                                      </p>
                                    </div>
                                    <div className="flex items-start gap-2">
                                      <CheckCircle className="mt-0.5 size-4 shrink-0 text-emerald-600" />
                                      <div className="flex-1">
                                        <span className="mr-2 rounded-full bg-emerald-100 px-2 py-1 text-xs font-medium text-emerald-600">
                                          改善後
                                        </span>
                                        <span className="text-sm font-medium text-emerald-800">
                                          {item.after}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              )
                            )}
                          </CardContent>
                        </Card>
                      )}

                      {/* 成長フィードバック */}
                      {result.growthEvents &&
                        result.growthEvents.length > 0 && (
                          <Card className="border-0 bg-white/70 shadow-md backdrop-blur-sm">
                            <CardHeader className="pb-4">
                              <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-sky-700">
                                <TrendingUp className="size-5" />
                                成長フィードバック
                              </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-3">
                              {result.growthEvents.map(
                                (event: GrowthEvent, i: number) => {
                                  const bgClass =
                                    event.type === "praise"
                                      ? "bg-gradient-to-r from-emerald-50 to-emerald-100/60 border-emerald-200"
                                      : event.type === "warning"
                                        ? "bg-gradient-to-r from-rose-50 to-rose-100/60 border-rose-200"
                                        : "bg-gradient-to-r from-sky-50 to-indigo-100/60 border-sky-200";
                                  const Icon =
                                    event.type === "praise"
                                      ? Sparkles
                                      : event.type === "warning"
                                        ? AlertCircle
                                        : AlertTriangle;
                                  const iconColor =
                                    event.type === "praise"
                                      ? "text-emerald-600"
                                      : event.type === "warning"
                                        ? "text-rose-600"
                                        : "text-sky-600";
                                  return (
                                    <div
                                      key={i}
                                      className={`flex items-start gap-3 rounded-xl border p-4 ${bgClass} shadow-sm transition-all hover:shadow-md`}
                                    >
                                      <div className="rounded-full bg-white/70 p-1.5">
                                        <Icon
                                          className={`size-4 ${iconColor}`}
                                        />
                                      </div>
                                      <p className="text-sm leading-relaxed font-medium text-slate-800">
                                        {event.message}
                                      </p>
                                    </div>
                                  );
                                }
                              )}
                            </CardContent>
                          </Card>
                        )}

                      {/* やりとり（モバイル・デスクトップで同じものを描く） */}
                      <InterviewConversationLog messages={result.messages} />
                    </div>
                  )}

                  {tab === "voice" && (
                    <div id="voice-section">
                      {/* 音声分析 */}
                      {result.voiceAnalysis && (
                        <div className="border-0">
                          <VoiceAnalysisReport
                            analysis={result.voiceAnalysis}
                          />
                        </div>
                      )}

                      {/* トランスクリプション */}
                      {result.transcription && (
                        <TranscriptionView
                          transcription={result.transcription}
                        />
                      )}

                      {/* 分析データがない場合 */}
                      {!result.voiceAnalysis && !result.transcription && (
                        <Card className="border-0 bg-gradient-to-br from-sky-50 to-indigo-100/60 shadow-md">
                          <CardContent className="p-8 text-center">
                            <Mic className="mx-auto mb-3 size-12 text-indigo-500" />
                            <h3 className="mb-2 text-lg font-semibold tracking-tight text-indigo-800">
                              音声分析
                            </h3>
                            <p className="text-sm text-indigo-700">
                              この面接では音声分析は行われませんでした。テキスト面接のフィードバックをご確認ください。
                            </p>
                          </CardContent>
                        </Card>
                      )}
                    </div>
                  )}

                  {tab === "video" && (
                    <div id="video-section">
                      {/* 映像分析 */}
                      {result.videoAnalysis && (
                        <div className="border-0">
                          <VideoAnalysisReport
                            analysis={result.videoAnalysis}
                          />
                        </div>
                      )}

                      {/* 身だしなみチェック */}
                      {result.appearanceAnalysis && (
                        <div className="border-0">
                          <AppearanceReport
                            analysis={result.appearanceAnalysis}
                          />
                        </div>
                      )}

                      {/* 分析データがない場合 */}
                      {!result.videoAnalysis && !result.appearanceAnalysis && (
                        <Card className="border-0 bg-gradient-to-br from-sky-50 to-indigo-100/60 shadow-md">
                          <CardContent className="p-8 text-center">
                            <Video className="mx-auto mb-3 size-12 text-indigo-500" />
                            <h3 className="mb-2 text-lg font-semibold tracking-tight text-indigo-800">
                              映像分析
                            </h3>
                            <p className="text-sm text-indigo-700">
                              この面接では映像分析は行われませんでした。テキスト面接のフィードバックをご確認ください。
                            </p>
                          </CardContent>
                        </Card>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* PC用レイアウト - 全セクションが見える形 */}
              <div className="hidden space-y-8 lg:block">
                {/* 概要セクション */}
                <section id="overview-section" className="scroll-mt-8">
                  {/* 全体講評 */}
                  <Card className="border-0 bg-gradient-to-br from-indigo-50 via-sky-50 to-purple-50 shadow-lg">
                    <CardHeader className="pb-4">
                      <CardTitle className="flex items-center gap-2 text-xl tracking-tight text-slate-800">
                        <MessageSquare className="size-6 text-indigo-600" />
                        全体講評
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="rounded-xl border border-indigo-200 bg-white/70 p-6">
                        <p className="text-sm leading-relaxed font-medium text-slate-800">
                          {result.feedback.overall}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </section>

                <Separator className="my-8 opacity-30" />

                {/* QA履歴セクション */}
                <section id="qa-section" className="scroll-mt-8">
                  {/* 2カラムレイアウト: 良い点 & 改善点 */}
                  <div className="grid gap-6 lg:grid-cols-2">
                    {/* 良い点 */}
                    {result.feedback.goodPoints.length > 0 && (
                      <Card className="border-0 bg-gradient-to-br from-emerald-50 to-emerald-100/60 shadow-md">
                        <CardHeader className="pb-4">
                          <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-emerald-700">
                            <CheckCircle className="size-5" />
                            良い点
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <ul className="space-y-3">
                            {result.feedback.goodPoints.map(
                              (point: string, i: number) => (
                                <li key={i} className="flex items-start gap-3">
                                  <div className="mt-0.5 rounded-full bg-emerald-200 p-1">
                                    <CheckCircle className="size-3 text-emerald-700" />
                                  </div>
                                  <span className="text-sm leading-relaxed text-slate-800">
                                    {point}
                                  </span>
                                </li>
                              )
                            )}
                          </ul>
                        </CardContent>
                      </Card>
                    )}

                    {/* 改善点 */}
                    {result.feedback.improvements.length > 0 && (
                      <Card className="border-0 bg-gradient-to-br from-amber-50 to-amber-100/60 shadow-md">
                        <CardHeader className="pb-4">
                          <CardTitle className="flex items-center gap-2 text-lg tracking-tight text-amber-700">
                            <AlertTriangle className="size-5" />
                            改善点
                          </CardTitle>
                        </CardHeader>
                        <CardContent>
                          <ul className="space-y-3">
                            {result.feedback.improvements.map(
                              (point: string, i: number) => (
                                <li key={i} className="flex items-start gap-3">
                                  <div className="mt-0.5 rounded-full bg-amber-200 p-1">
                                    <AlertTriangle className="size-3 text-amber-700" />
                                  </div>
                                  <span className="text-sm leading-relaxed text-slate-800">
                                    {point}
                                  </span>
                                </li>
                              )
                            )}
                          </ul>
                        </CardContent>
                      </Card>
                    )}
                  </div>

                  {/* 面接サマリー */}
                  {result.summary && (
                    <Card className="mt-6 border-0 bg-white/70 shadow-md backdrop-blur-sm">
                      <CardHeader className="pb-4">
                        <CardTitle className="text-lg tracking-tight">
                          面接サマリー
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                          <p className="text-sm leading-relaxed text-slate-800">
                            {result.summary.overview}
                          </p>
                        </div>
                        {result.summary.topicsDiscussed.length > 0 && (
                          <div>
                            <h4 className="mb-2 text-sm font-semibold tracking-tight text-slate-800">
                              議論されたトピック
                            </h4>
                            <ul className="space-y-1 text-sm">
                              {result.summary.topicsDiscussed.map((t, i) => (
                                <li
                                  key={i}
                                  className="flex items-start gap-2 text-slate-600"
                                >
                                  <span className="mt-1 text-slate-400">•</span>
                                  {t}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {result.summary.actionItems.length > 0 && (
                          <div>
                            <h4 className="mb-2 text-sm font-semibold tracking-tight text-slate-800">
                              アクションアイテム
                            </h4>
                            <ul className="space-y-2 text-sm">
                              {result.summary.actionItems.map((a, i) => (
                                <li key={i} className="flex items-center gap-3">
                                  <Badge
                                    variant={
                                      a.assignee === "student"
                                        ? "default"
                                        : "secondary"
                                    }
                                    className="text-xs"
                                  >
                                    {a.assignee === "student" ? "生徒" : "講師"}
                                  </Badge>
                                  <span className="text-slate-700">
                                    {a.task}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  )}

                  {/* やりとり（モバイル側と同じものを描く） */}
                  <div className="mt-6">
                    <InterviewConversationLog messages={result.messages} />
                  </div>
                </section>

                <Separator className="my-8 opacity-30" />

                {/* 音声分析セクション */}
                <section id="voice-section" className="scroll-mt-8">
                  {result.voiceAnalysis ? (
                    <div className="border-0">
                      <VoiceAnalysisReport analysis={result.voiceAnalysis} />
                    </div>
                  ) : (
                    <Card className="border-0 bg-gradient-to-br from-sky-50 to-indigo-100/60 shadow-md">
                      <CardContent className="p-8 text-center">
                        <Mic className="mx-auto mb-3 size-12 text-indigo-500" />
                        <h3 className="mb-2 text-lg font-semibold tracking-tight text-indigo-800">
                          音声分析
                        </h3>
                        <p className="text-sm text-indigo-700">
                          この面接では音声分析は行われませんでした。テキスト面接のフィードバックをご確認ください。
                        </p>
                      </CardContent>
                    </Card>
                  )}
                </section>

                <Separator className="my-8 opacity-30" />

                {/* 映像分析セクション */}
                <section id="video-section" className="scroll-mt-8">
                  <div className="space-y-6">
                    {/* 映像分析 */}
                    {result.videoAnalysis && (
                      <div className="border-0">
                        <VideoAnalysisReport analysis={result.videoAnalysis} />
                      </div>
                    )}

                    {/* 身だしなみチェック */}
                    {result.appearanceAnalysis && (
                      <div className="border-0">
                        <AppearanceReport
                          analysis={result.appearanceAnalysis}
                        />
                      </div>
                    )}

                    {/* 分析データがない場合 */}
                    {!result.videoAnalysis && !result.appearanceAnalysis && (
                      <Card className="border-0 bg-gradient-to-br from-sky-50 to-indigo-100/60 shadow-md">
                        <CardContent className="p-8 text-center">
                          <Video className="mx-auto mb-3 size-12 text-indigo-500" />
                          <h3 className="mb-2 text-lg font-semibold tracking-tight text-indigo-800">
                            映像分析
                          </h3>
                          <p className="text-sm text-indigo-700">
                            この面接では映像分析は行われませんでした。テキスト面接のフィードバックをご確認ください。
                          </p>
                        </CardContent>
                      </Card>
                    )}
                  </div>
                </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
