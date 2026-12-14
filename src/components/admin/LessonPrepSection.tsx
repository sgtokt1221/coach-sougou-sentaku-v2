"use client";

import { useCallback, useState } from "react";
import {
  NotebookPen,
  Sparkles,
  RefreshCw,
  Loader2,
  Pencil,
  Check,
  AlertTriangle,
  Printer,
} from "lucide-react";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { authFetch } from "@/lib/api/client";
import { DraftSaveIndicator } from "@/components/shared/DraftSaveIndicator";
import { useVersionedField } from "@/hooks/useVersionedField";
import { versionedSave, type VersionRef } from "@/lib/api/versioned-save";
import { fetchSessionForEdit } from "@/lib/sessions/edit-client";
import type { LessonPrepPlan } from "@/lib/types/session";
import type { PracticeQuestion } from "@/lib/types/growth-report";
import { LogoLoader } from "@/components/shared/StartupLoader";

interface Props {
  sessionId: string;
  plan?: LessonPrepPlan;
  /** sessions.fieldVersions.prepPlan */
  version?: string;
  /** AI で作り直したとき。台本・類題と、それぞれの版を親へ伝える */
  onGenerated?: (result: {
    prepPlan: LessonPrepPlan;
    practiceQuestions: PracticeQuestion[];
    updatedAt?: string;
  }) => void;
  /** 類題があるときだけ、問題用紙を開くボタンを見出しに出す */
  hasPracticeQuestions?: boolean;
}

/** 保存する中身。空行・前後の空白だけの違いは同じとみなす */
function toPayload(p?: LessonPrepPlan) {
  const clean = (xs: string[] = []) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    theme: (p?.theme ?? "").trim(),
    goal: (p?.goal ?? "").trim(),
    questions: clean(p?.questions),
    cautions: clean(p?.cautions),
  };
}

/**
 * セッション画面の「レッスン台本」セクション。
 * 「編集」で入力欄を開き、打ち終わりで自動保存する（保存ボタンは無い）。
 */
export function LessonPrepSection({
  sessionId,
  plan: serverPlan,
  version,
  onGenerated,
  hasPracticeQuestions = false,
}: Props) {
  const [busy, setBusy] = useState<"generating" | null>(null);
  const [editing, setEditing] = useState(false);
  const [pqWarning, setPqWarning] = useState<string | null>(null);

  const save = useCallback(
    async (p: LessonPrepPlan | undefined, v: VersionRef) => {
      if (!p) return;
      await versionedSave(
        `/api/admin/sessions/${sessionId}/prep-plan`,
        toPayload(p),
        v
      );
    },
    [sessionId]
  );
  const reload = useCallback(async () => {
    const s = await fetchSessionForEdit(sessionId);
    return { value: s.prepPlan, version: s.fieldVersions?.prepPlan };
  }, [sessionId]);
  const {
    value: draft,
    setValue: setDraft,
    autosave,
    reload: reloadFromServer,
  } = useVersionedField<LessonPrepPlan | undefined>(
    serverPlan,
    version,
    save,
    reload,
    { saveKey: toPayload, enabled: Boolean(serverPlan) }
  );
  const plan = draft;

  const generate = async (regenerate = false) => {
    setBusy("generating");
    try {
      const res = await authFetch(
        `/api/admin/sessions/${sessionId}/generate-plan`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ regenerate }),
        },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? "生成に失敗");
      }
      const { prepPlan, practiceQuestions, practiceQuestionsError, updatedAt } =
        (await res.json()) as {
          prepPlan: LessonPrepPlan;
          practiceQuestions?: PracticeQuestion[];
          practiceQuestionsError?: string;
          updatedAt?: string;
        };
      setEditing(false);
      // 親が新しい版を渡し直すので、入力欄はそこで取り込まれる
      onGenerated?.({
        prepPlan,
        practiceQuestions: practiceQuestions ?? [],
        updatedAt,
      });
      // 台本は保存済みだが類題が生成できなかった場合は握り潰さず警告する
      setPqWarning(
        practiceQuestionsError && (practiceQuestions?.length ?? 0) === 0
          ? practiceQuestionsError
          : null,
      );
    } catch (err) {
      console.error(err);
      alert(err instanceof Error ? err.message : "AI 生成に失敗しました");
    } finally {
      setBusy(null);
    }
  };

  const updateQuestion = (idx: number, value: string) => {
    if (!draft) return;
    const next = [...draft.questions];
    next[idx] = value;
    setDraft({ ...draft, questions: next });
  };

  const addQuestion = () => {
    if (!draft) return;
    setDraft({ ...draft, questions: [...draft.questions, ""] });
  };

  const removeQuestion = (idx: number) => {
    if (!draft) return;
    setDraft({ ...draft, questions: draft.questions.filter((_, i) => i !== idx) });
  };

  const updateCaution = (idx: number, value: string) => {
    if (!draft) return;
    const next = [...draft.cautions];
    next[idx] = value;
    setDraft({ ...draft, cautions: next });
  };

  const addCaution = () => {
    if (!draft) return;
    setDraft({ ...draft, cautions: [...draft.cautions, ""] });
  };

  const removeCaution = (idx: number) => {
    if (!draft) return;
    setDraft({ ...draft, cautions: draft.cautions.filter((_, i) => i !== idx) });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <NotebookPen className="size-4" />
          レッスン台本
          {plan?.generatedBy && (
            <Badge variant="outline" className="text-[10px]">
              {plan.generatedBy === "ai"
                ? "AI 生成"
                : plan.generatedBy === "ai_then_teacher"
                  ? "AI + 講師編集"
                  : "講師作成"}
            </Badge>
          )}
        </CardTitle>
        <div className="flex flex-wrap items-center gap-1">
          {plan && (
            <DraftSaveIndicator
              variant="record"
              status={autosave.status}
              lastSavedAt={autosave.lastSavedAt}
              onRetry={() => void autosave.retry()}
              onReload={() => void reloadFromServer()}
            />
          )}
          {plan && !editing && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing(true)}
              className="cursor-pointer"
            >
              <Pencil className="mr-1 size-3" />
              編集
            </Button>
          )}
          {hasPracticeQuestions && (
            <Button asChild variant="outline" size="sm" className="cursor-pointer">
              <Link
                href={`/admin/sessions/${sessionId}/practice-sheet?mode=both`}
                target="_blank"
              >
                <Printer className="mr-1 size-3" />
                問題用紙
              </Link>
            </Button>
          )}
          {plan && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => generate(true)}
              disabled={busy !== null}
              className="cursor-pointer"
            >
              {busy === "generating" ? (
                <Loader2 className="mr-1 size-3 animate-spin" />
              ) : (
                <RefreshCw className="mr-1 size-3" />
              )}
              再生成
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {pqWarning && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="flex-1">{pqWarning}（台本は保存済みです）</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => generate(true)}
              disabled={busy !== null}
            >
              類題を再生成
            </Button>
          </div>
        )}
        {!plan && !busy && (
          <div className="text-center py-8 space-y-3">
            <p className="text-sm text-muted-foreground">
              AI が生徒データを踏まえて台本を作ります
            </p>
            <Button
              onClick={() => generate(false)}
              className="cursor-pointer"
              disabled={busy !== null}
            >
              <Sparkles className="mr-1 size-4" />
              AI で台本を生成
            </Button>
          </div>
        )}
        {busy === "generating" && !plan && (
          <LogoLoader mode="area" size="sm" title="台本を生成中" />
        )}
        {plan && !editing && (
          <div className="space-y-4">
            {plan.theme && (
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1">
                  今日のテーマ
                </div>
                <p className="text-sm font-semibold">{plan.theme}</p>
              </div>
            )}
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                今日のゴール
              </div>
              <p className="text-sm">{plan.goal}</p>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                問いかけ例
              </div>
              <ol className="list-decimal list-inside text-sm space-y-1">
                {plan.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
            </div>
            {plan.cautions.length > 0 && (
              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1">
                  注意ポイント
                </div>
                <ul className="list-disc list-inside text-sm space-y-1 text-muted-foreground">
                  {plan.cautions.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {plan && editing && draft && (
          <div className="space-y-4">
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                今日のテーマ
              </div>
              <Input
                value={draft.theme ?? ""}
                onChange={(e) => setDraft({ ...draft, theme: e.target.value })}
                maxLength={200}
                placeholder="今日のテーマ (短く)"
              />
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                今日のゴール
              </div>
              <Textarea
                value={draft.goal}
                onChange={(e) => setDraft({ ...draft, goal: e.target.value })}
                rows={2}
                maxLength={500}
              />
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                問いかけ例
              </div>
              <div className="space-y-1.5">
                {draft.questions.map((q, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-5">{i + 1}.</span>
                    <Input
                      value={q}
                      onChange={(e) => updateQuestion(i, e.target.value)}
                      maxLength={300}
                      className="flex-1"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeQuestion(i)}
                      className="text-muted-foreground cursor-pointer"
                    >
                      削除
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addQuestion}
                  className="cursor-pointer"
                >
                  問いを追加
                </Button>
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                注意ポイント
              </div>
              <div className="space-y-1.5">
                {draft.cautions.map((c, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <Input
                      value={c}
                      onChange={(e) => updateCaution(i, e.target.value)}
                      maxLength={300}
                      className="flex-1"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => removeCaution(i)}
                      className="text-muted-foreground cursor-pointer"
                    >
                      削除
                    </Button>
                  </div>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addCaution}
                  className="cursor-pointer"
                >
                  注意点を追加
                </Button>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                onClick={() => {
                  void autosave.flush();
                  setEditing(false);
                }}
                className="cursor-pointer"
              >
                <Check className="mr-1 size-4" />
                閉じる
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
