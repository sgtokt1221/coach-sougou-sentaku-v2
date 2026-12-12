import { pickFocus } from "@/lib/essay/result-focus";
import { withTeacherEdits } from "@/lib/essay/teacher-edits";
import { pickStudentQuotes } from "@/lib/growth/student-quote";
import { NextRequest, NextResponse } from "next/server";
import {
  isMachineOnlyWeakness,
  isPartialEssay,
} from "@/lib/essay/derive-weakness-issues";
import {
  activeWeaknesses,
  loadWeaknessRecords,
  saveWeaknessRecords,
  type LoadedWeaknesses,
} from "@/lib/growth/weakness-store";
import type {
  EssayReviewRequest,
  EssayFeedback,
  RetryComparison,
  EssayScores,
} from "@/lib/types/essay";
import {
  analyzeGrowth,
  hintsFromIssues,
  updateWeaknessRecords,
} from "@/lib/growth/analyze";
import { categorizeWeakness } from "@/lib/growth/weakness-category";
import type { WeaknessRecord } from "@/lib/types/growth";
import { logEssaySubmission } from "@/lib/bigquery/logger";
import { computeRetryComparison } from "@/lib/essay/retry-comparison";
import {
  reviewEssayCore,
  feedbackWithDerivedIssues,
  previousAxisScores,
  sentenceCheckFields,
  EssayReviewParseError,
} from "@/lib/essay/review-core";
import type { SentenceCheckResult } from "@/lib/essay/sentence-check-judge";
import { requireRole } from "@/lib/api/auth";
import { prepareAdmissionPolicy } from "@/lib/ai/admission-policy";
import { resolveQuestionSource } from "@/lib/essay/lecture-info";

// レポート課題は約1万字の課題文を載せるため、AI呼び出しだけで実測76秒かかる。
// Firestore の読み書きを足すと 120 秒では足りない。
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const auth = await requireRole(request, ["student"]);
    if (auth instanceof NextResponse) return auth;

    const body: EssayReviewRequest = await request.json();
    const {
      essayId,
      ocrText,
      universityId,
      facultyId,
      topic,
      questionType,
      sourceText,
      chartDataSummary,
      pastQuestionFacultyName,
      homeworkId,
    } = body;

    if (!essayId || !ocrText || !universityId || !facultyId) {
      return NextResponse.json(
        { error: "essayId, ocrText, universityId, facultyId は必須です" },
        { status: 400 }
      );
    }

    const requestUserId = auth.uid;

    /**
     * 講義型（TED）の出題資料はサーバーで組み立てる。
     *
     * 書き起こしは1本5,000〜9,000字ある。画面側で組み立てると、その全文が
     * ブラウザのバンドルに載り、答案ごとに Firestore へも書かれる。出題元のID
     * （themeId / pastQuestionId）は画面から来るので、中身はここで引く。
     */
    let lectureInfo =
      resolveQuestionSource(body).lectureInfo ?? body.lectureInfo;

    /**
     * 出題の文脈。管理者・講師が答案詳細を開いたときに「生徒が何を読んで何に答えたか」
     * を確認できるよう保存する。従来は topic 以外を保存しておらず、英文読解やレポート
     * 課題の答案でも管理者側には題名の文字列しか出ないため、添削の妥当性を判断できなかった。
     * Firestore は undefined を拒否するので null に寄せる。
     */
    const questionContext = {
      questionType: questionType ?? null,
      wordLimit: body.wordLimit ?? null,
      sourceText: sourceText ?? null,
      chartDataSummary: chartDataSummary ?? null,
      lectureInfo: body.lectureInfo ?? null,
      pastQuestionFacultyName: pastQuestionFacultyName ?? null,
      themeId: body.themeId ?? null,
      pastQuestionId: body.pastQuestionId ?? null,
      // 口頭試問型の小問集合。やり直しで同じ問題に戻すための正本
      oralExam: body.oralExam ?? null,
    };

    // 大学・学部のAPを取得
    let admissionPolicy = "";
    let weaknessList = "（過去の弱点なし）";
    let essayUserId: string | null = requestUserId;
    let existingWeaknesses: WeaknessRecord[] = [];
    /** 読めたときだけ弱点を更新する（読めずに空から更新すると、既存を回数1で上書きする） */
    let loadedWeaknesses: LoadedWeaknesses | null = null;

    // 再トライチェーン情報
    let rootEssayId: string = essayId;
    let parentEssayIdResolved: string | null = null;
    let attemptNumber = 1;
    /**
     * 講座のブロック課題（1ブロックだけ書く）か。やり直しはこの経路を通るので親答案から
     * 引き継ぐ（引き継がないと、やり直しだけ字数不足・要求の欠落が弱点に積まれる）
     */
    let partial = false;
    let parentSnapshot: {
      id: string;
      attemptNumber: number;
      submittedAt: Date;
      ocrText: string;
      scores: EssayScores;
      feedback: EssayFeedback;
      /** 前回の「今回の課題」。結果画面と同じ選び方で決める */
      focus: string | null;
    } | null = null;

    const { adminDb } = await import("@/lib/firebase/admin");
    if (adminDb) {
      try {
        // 親essayが指定されていれば取得して認可＋チェーン情報を組み立てる
        if (body.parentEssayId) {
          const parentDoc = await adminDb
            .doc(`essays/${body.parentEssayId}`)
            .get();
          if (parentDoc.exists) {
            const pdata = parentDoc.data()!;
            // 認可: 親と同じユーザーでなければ親リンクを無視 (横取り防止)
            if (pdata.userId === requestUserId) {
              parentEssayIdResolved = body.parentEssayId;
              rootEssayId = pdata.rootEssayId ?? body.parentEssayId;
              const parentAttempt =
                typeof pdata.attemptNumber === "number"
                  ? pdata.attemptNumber
                  : 1;
              attemptNumber = parentAttempt + 1;
              partial = isPartialEssay(pdata);
              /**
               * 書き直しは画面から出題元の ID が来ない（元の答案の出題資料を引き継ぐ経路）。
               * 元の答案に保存した ID を引き継ぎ、TED の書き起こしを引き直す
               * （書き起こしは答案に保存していないため、引き継がないと講演の中身なしで採点する）
               */
              if (!body.themeId && !body.pastQuestionId) {
                const ids = {
                  themeId: pdata.questionContext?.themeId ?? null,
                  pastQuestionId: pdata.questionContext?.pastQuestionId ?? null,
                };
                questionContext.themeId = ids.themeId;
                questionContext.pastQuestionId = ids.pastQuestionId;
                lectureInfo = resolveQuestionSource(ids).lectureInfo ?? lectureInfo;
              }
              if (pdata.scores && pdata.feedback) {
                parentSnapshot = {
                  id: body.parentEssayId,
                  attemptNumber: parentAttempt,
                  submittedAt: pdata.submittedAt?.toDate?.() ?? new Date(),
                  ocrText:
                    typeof pdata.ocrText === "string" ? pdata.ocrText : "",
                  scores: pdata.scores as EssayScores,
                  // 今回の答案と同じ規則の弱点で比べる（画面に出している親の添削結果と揃える）
                  feedback: feedbackWithDerivedIssues(
                    pdata.feedback as EssayFeedback,
                    pdata.sentenceCheck,
                    { partial }
                  ),
                  focus:
                    pickFocus(
                      withTeacherEdits(pdata.feedback ?? {}, pdata.teacherEdits)
                    )?.text ?? null,
                };
              }
            }
          }
        }

        // essayドキュメントが存在しなければ作成（初回保存）
        const existingEssay = await adminDb.doc(`essays/${essayId}`).get();
        if (!existingEssay.exists) {
          // report は初回提出でも retryContext を残す（無いとリトライ時に通常小論文化して復帰不能になるため）
          const retryContext =
            parentEssayIdResolved || questionType === "report"
              ? {
                  wordLimit: body.wordLimit ?? null,
                  questionType: body.questionType ?? null,
                  sourceText: body.sourceText ?? null,
                  chartDataSummary: body.chartDataSummary ?? null,
                  pastQuestionFacultyName: body.pastQuestionFacultyName ?? null,
                  lectureInfo: body.lectureInfo ?? null,
                }
              : null;
          await adminDb.doc(`essays/${essayId}`).set({
            userId: requestUserId,
            ocrText,
            targetUniversity: universityId,
            targetFaculty: facultyId,
            topic: topic ?? "",
            imageUrl: "",
            status: "reviewing",
            submittedAt: new Date(),
            rootEssayId,
            parentEssayId: parentEssayIdResolved,
            attemptNumber,
            inputMode: body.inputMode ?? null,
            // 執筆中のAIコーチ会話。管理者の答案詳細で推定せずに引くため保存する
            coachThreadId: body.coachThreadId ?? null,
            questionContext,
            ...(retryContext ? { retryContext } : {}),
          });
        } else {
          if (existingEssay.data()?.userId !== requestUserId) {
            return NextResponse.json(
              { error: "この小論文へのアクセス権がありません" },
              { status: 403 }
            );
          }
          essayUserId = existingEssay.data()?.userId ?? requestUserId;
          const existingData = existingEssay.data()!;
          partial = partial || isPartialEssay(existingData);
          // 既存ドキュメントにチェーン情報が無い場合は補完
          if (!existingData.rootEssayId || !existingData.attemptNumber) {
            const retryContext = parentEssayIdResolved
              ? {
                  wordLimit: body.wordLimit ?? null,
                  questionType: body.questionType ?? null,
                  sourceText: body.sourceText ?? null,
                  chartDataSummary: body.chartDataSummary ?? null,
                  pastQuestionFacultyName: body.pastQuestionFacultyName ?? null,
                  lectureInfo: body.lectureInfo ?? null,
                }
              : null;
            await adminDb.doc(`essays/${essayId}`).set(
              {
                rootEssayId,
                parentEssayId: parentEssayIdResolved,
                attemptNumber,
                inputMode: body.inputMode ?? existingData.inputMode ?? null,
                ...(retryContext ? { retryContext } : {}),
              },
              { merge: true }
            );
          } else {
            // 既存に値があればそちらを採用
            rootEssayId = existingData.rootEssayId;
            parentEssayIdResolved =
              existingData.parentEssayId ?? parentEssayIdResolved;
            attemptNumber = existingData.attemptNumber;
          }
        }
        // AP取得（過去問の場合は過去問の学部APを優先）
        const universityDoc = await adminDb
          .doc(`universities/${universityId}`)
          .get();
        if (universityDoc.exists) {
          const universityData = universityDoc.data()!;
          // 過去問の学部名でマッチを試みる（過去問練習時はその学部のAPで添削）
          let faculty = pastQuestionFacultyName
            ? universityData.faculties?.find(
                (f: { name: string; admissionPolicy?: string }) =>
                  f.name === pastQuestionFacultyName ||
                  pastQuestionFacultyName.includes(f.name)
              )
            : null;
          // 過去問学部が見つからなければ生徒の志望学部IDでフォールバック
          if (!faculty) {
            faculty = universityData.faculties?.find(
              (f: { id: string; admissionPolicy?: string }) =>
                f.id === facultyId
            );
          }
          if (faculty?.admissionPolicy) {
            const prepared = prepareAdmissionPolicy(faculty.admissionPolicy);
            admissionPolicy = prepared.text
              ? `大学: ${universityData.name}\n学部: ${faculty.name}\nAP: ${prepared.text}`
              : "";
          }
        }

        // 弱点リスト取得（essayIdからuserIdを引く）
        const essayDoc = await adminDb.doc(`essays/${essayId}`).get();
        if (essayDoc.exists) {
          const essayData = essayDoc.data()!;
          essayUserId = essayData.userId ?? null;
          if (essayUserId) {
            loadedWeaknesses = await loadWeaknessRecords(adminDb, essayUserId);
            // 解決済み・アーカイブ済みは AI の文脈に入れない
            existingWeaknesses = activeWeaknesses(loadedWeaknesses.records);
            // 字数・要求の欠落等は判定欄から機械的に積むので AI には渡さない
            // （渡すと今回の答案でもなぞって書き、判定と無関係に回数が増える）
            const forAi = existingWeaknesses.filter(
              (w) => !isMachineOnlyWeakness(w)
            );
            if (forAi.length > 0) {
              weaknessList = forAi
                .map((w) => `- ${w.area}（${w.count}回指摘）`)
                .join("\n");
            }
          }
        }
      } catch (err) {
        console.warn("Firestore data fetch failed, using defaults:", err);
      }
    }

    // AI 添削をコア関数経由で呼ぶ (宿題提出フローからも同じ関数を呼ぶ)
    let scores: EssayScores;
    let feedback: EssayFeedback;
    let sentenceCheck: SentenceCheckResult | null = null;
    try {
      const coreResult = await reviewEssayCore({
        ai: { feature: "essay-review", uid: essayUserId ?? requestUserId },
        ocrText,
        topic,
        questionType,
        sourceText,
        chartDataSummary,
        // TED の書き起こしはサーバーで組み立てたものを使う（保存はしない）
        lectureInfo,
        wordLimit: body.wordLimit,
        admissionPolicy,
        weaknessList,
        partial,
        ...(parentSnapshot?.focus
          ? {
              previousAttempt: {
                essayText: parentSnapshot.ocrText,
                focus: parentSnapshot.focus,
                scores: previousAxisScores(parentSnapshot.scores),
              },
            }
          : {}),
      });
      scores = coreResult.scores;
      feedback = coreResult.feedback;
      sentenceCheck = coreResult.sentenceCheck;
    } catch (coreErr) {
      if (coreErr instanceof EssayReviewParseError) {
        console.error(
          "Essay review parse failed. rawText head:",
          coreErr.rawText.slice(0, 800)
        );
        return NextResponse.json(
          {
            error: "AI添削結果のパースに失敗しました",
            rawResponse: coreErr.rawText.slice(0, 500),
            ...(process.env.NODE_ENV === "development" && {
              parseError: coreErr.parseError,
              repairError: coreErr.repairError,
            }),
          },
          { status: 500 }
        );
      }
      if (
        coreErr instanceof Error &&
        coreErr.message.includes("ANTHROPIC_API_KEY")
      ) {
        return NextResponse.json(
          { error: "ANTHROPIC_API_KEYが設定されていません" },
          { status: 500 }
        );
      }
      throw coreErr;
    }

    /**
     * 弱点タグ。repeatedIssues だけを使う。中身は AI が弱点として挙げたものと、
     * 判定欄（文の点検・設問の充足・読み違い・知識・字数）から reviewEssayCore が
     * deriveWeaknessIssues で足したもの（derived: true）。
     *
     * 以前は improvements（「次はこう直す」という助言の自由文）も混ぜていた。
     * 助言は毎回3〜4件出るうえ、正規化がキーワードの部分一致なので、
     * 「結論を一文で言い切る」のような助言まで「結論が不明確・欠落している」に
     * 落ちていた。結果、誰が書いても同じ弱点が並び、回数も実態と合わなくなる。
     */
    // category はヒント（未出力なら fallback 分類）、message は弱点の具体例
    // （ラベルだけだと誰の弱点リストも同じ文言になるので、今回の答案の話を残す）
    const {
      tags: weaknessTags,
      categoryHints,
      detailHints,
    } = hintsFromIssues(feedback.repeatedIssues);

    // 弱点ごとの生徒本人の文（講師の画面に出す）。取れなくても添削は返す
    const quoteHints = await pickStudentQuotes({
      essayText: ocrText,
      essayId,
      tags: weaknessTags,
      detailHints,
      ai: { feature: "essay-review", uid: essayUserId ?? requestUserId },
    });

    // 弱点レコードを更新し成長イベントを生成
    const updatedWeaknesses = updateWeaknessRecords(
      loadedWeaknesses?.records ?? [],
      weaknessTags,
      {
        source: "essay",
        categoryHints,
        detailHints,
        quoteHints,
        // ブロック課題のやり直しは答案全体を見ていない（講座の提出と同じ扱い）
        countMisses: !partial,
      }
    );
    const growthEvents = analyzeGrowth(
      weaknessTags,
      existingWeaknesses,
      "essay"
    );

    if (scores.total >= Math.round((feedback.scoreMaximum ?? 50) * 0.8)) {
      growthEvents.unshift({
        type: "praise",
        area: "overall",
        message:
          "素晴らしい添削結果です！全体的に高いレベルの小論文が書けています。",
      });
    }

    // 親essayがあれば前回比を算出（Firestoreには保存しない）
    let retryComparison: RetryComparison | undefined;
    if (parentSnapshot) {
      retryComparison = computeRetryComparison(parentSnapshot, {
        scores,
        feedback,
      });
    }

    // Firestoreに結果を保存
    if (adminDb) {
      try {
        const { FieldValue } = await import("firebase-admin/firestore");
        await adminDb.doc(`essays/${essayId}`).set(
          {
            scores,
            feedback,
            // 点検由来の弱点を表示・作り直しで再現できるように点検結果も残す
            ...sentenceCheckFields(sentenceCheck, "review"),
            weaknessTags,
            // 作り直し・表示が提出当時の扱いで弱点を派生できるように残す（boolean のみ）
            partial,
            status: "reviewed",
            reviewedAt: FieldValue.serverTimestamp(),
            // 画像モードは /api/essay/upload が先に doc を作るため、作成時の
            // 分岐を通らない。ここでも書いて経路によらず必ず残るようにする。
            questionContext,
            // sourceType の優先順位: 宿題 > レポート > (既定: manual 等)
            ...(homeworkId
              ? { sourceType: "homework", homeworkAssignmentId: homeworkId }
              : questionType === "report"
                ? { sourceType: "report" }
                : {}),
          },
          { merge: true }
        );

        // 宿題から取り組んだ場合は宿題を提出済みにする
        if (essayUserId && homeworkId) {
          try {
            await adminDb
              .doc(`users/${essayUserId}/homeworkAssignments/${homeworkId}`)
              .update({
                status: "submitted",
                submittedEssayId: essayId,
                submittedAt: FieldValue.serverTimestamp(),
              });
          } catch (hwErr) {
            // 宿題が存在しない場合等は無視
            console.warn("Failed to update homework status:", hwErr);
          }
        }

        if (essayUserId && loadedWeaknesses) {
          await saveWeaknessRecords(
            adminDb,
            essayUserId,
            loadedWeaknesses,
            updatedWeaknesses
          );
        }
      } catch (err) {
        console.warn("Failed to save review results to Firestore:", err);
      }
    }

    // スキル aggregate cache 更新 (fire-and-forget)
    if (essayUserId) {
      const userIdForAggregate = essayUserId;
      void import("@/lib/skill-check/aggregate")
        .then(({ refreshEssayAggregateCache }) =>
          refreshEssayAggregateCache(userIdForAggregate)
        )
        .catch((e) =>
          console.warn("[essay/review] aggregate refresh failed:", e)
        );
    }

    // BigQueryログ（非同期 fire-and-forget）
    void logEssaySubmission({
      essay_id: essayId,
      user_id: essayUserId ?? "unknown",
      university_id: universityId,
      faculty_id: facultyId,
      submitted_at: new Date().toISOString(),
      score_structure: scores.structure,
      score_logic: scores.logic,
      score_expression: scores.expression,
      // AP未取得は null（0点と区別する）
      score_ap_alignment: scores.apAlignment,
      score_responsiveness: scores.responsiveness,
      score_knowledge_accuracy: scores.knowledgeAccuracy ?? null,
      score_reasoning_maturity: scores.reasoningMaturity,
      score_total: scores.total,
      score_maximum: feedback.scoreMaximum ?? 50,
      word_count: ocrText.length,
      topic: topic ?? "",
      weakness_tags: weaknessTags,
      improvement_tags: feedback.improvements,
      // 同 index でカテゴリ。 AI hint または categorize fallback
      weakness_categories: weaknessTags.map(
        (tag) => categoryHints.get(tag) ?? categorizeWeakness(tag)
      ),
      attempt_number: attemptNumber,
      root_essay_id: rootEssayId,
      parent_essay_id: parentEssayIdResolved,
    });

    const result = {
      essayId,
      ocrText,
      scores,
      feedback,
      growthEvents,
      attemptNumber,
      rootEssayId,
      parentEssayId: parentEssayIdResolved,
      ...(retryComparison ? { retryComparison } : {}),
    };
    return NextResponse.json(result);
  } catch (error) {
    console.error("Essay review error:", error);
    const detail = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    console.error("Essay review error detail:", detail);
    if (stack) console.error("Essay review error stack:\n" + stack);
    return NextResponse.json(
      {
        error: "添削処理中にエラーが発生しました",
        ...(process.env.NODE_ENV === "development" && { detail, stack }),
      },
      { status: 500 }
    );
  }
}
