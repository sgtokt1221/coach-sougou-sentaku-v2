/**
 * 生徒の画面に写す問題（共有の板）に、講師だけの情報が混ざらないことを確かめる。
 * npx tsx scripts/verify-board-item.ts
 */
import assert from "node:assert/strict";
import type { PracticeQuestion } from "../src/lib/types/growth-report";
import {
  boardCharLimit,
  COACH_PAUSE_TTL_MS,
  isCoachPaused,
  readBoardCoach,
  boardDraftId,
  readBoardState,
  readBoardText,
  toBoardItem,
  toDocumentBoardItem,
} from "../src/lib/sessions/board";

const full: PracticeQuestion = {
  id: "pq_p_1",
  type: "interview",
  priority: "primary",
  title: "  あなたがこの学部で一番学びたいことは？ ",
  relatedWeakness: "抽象語に逃げる",
  relatedPastTopic: "地域活動",
  modelAnswer: "解答例の本文",
  usage: "lesson",
  difficulty: "standard",
  estimatedMinutes: 10,
  objective: "目的",
  rubric: ["観点1"],
  hints: ["ヒント"],
  teacherNotes: "講師メモ",
  answerVisibility: "teacher_only",
  order: 1,
  homeworkAssignable: true,
  followUpQuestions: ["深掘り1", "深掘り2"],
};

const item = toBoardItem(full, "item-1", "2026-12-11T00:00:00.000Z");
assert.deepEqual(Object.keys(item).sort(), [
  "createdAt",
  "id",
  "kind",
  "prompt",
  "source",
]);
assert.deepEqual(Object.keys(item.source).sort(), ["questionId", "type"]);
assert.equal(item.kind, "interview");
assert.equal(item.prompt, "あなたがこの学部で一番学びたいことは？");
const text = JSON.stringify(item);
for (const secret of [
  "解答例",
  "抽象語",
  "講師メモ",
  "深掘り",
  "ヒント",
  "観点",
  "目的",
]) {
  assert.ok(!text.includes(secret), `生徒に見せない「${secret}」が写っている`);
}
for (const v of Object.values(item)) assert.notEqual(v, undefined);

// 読むときも許可した項目だけに絞る（古い書き込みに余計な項目があっても生徒の画面に流さない）
const read = readBoardState({
  studentId: "s",
  teacherId: "t",
  activeItemId: "missing",
  items: [{ ...item, modelAnswer: "解答例" }, { id: 1 }],
  updatedAt: "x",
});
assert.ok(read);
assert.equal(read.items.length, 1);
assert.ok(!JSON.stringify(read).includes("解答例"));
assert.equal(read.activeItemId, null, "無い問題を出している扱いにしない");

// 答案の写し: 版が読めなければ 0（初めての保存として扱う）
assert.deepEqual(readBoardText(undefined), { text: "", rev: 0, updatedAt: "" });
assert.equal(readBoardText({ text: "a", rev: 1.5 }).rev, 0);
assert.equal(readBoardText({ text: "a", rev: 3, updatedAt: "x" }).rev, 3);
assert.equal(boardCharLimit({ prompt: "あなたの考えを600字で述べよ" }), 600);
assert.equal(boardCharLimit({ prompt: "高2の活動で何を感じましたか？" }), null);
// 普通の下書きの id（draft_…）と重ならず、Firestore の予約（__）を作らない
assert.ok(boardDraftId("s1", "i1").startsWith("sb_"));
assert.ok(!boardDraftId("s1", "i1").includes("__"));

// 書類: 名前・大学と学部・設問・目標字数だけを写す（本文や添削は渡さない）
const docItem = toDocumentBoardItem(
  {
    id: "d1",
    label: "志望理由書",
    universityName: "京都大学",
    facultyName: "法学部",
    question: "本学部を志望する理由",
    targetWordCount: 800,
    ...({ content: "本文の秘密", feedback: "添削の秘密" } as object),
  },
  "edit",
  "b1",
  "2026-12-11T00:00:00.000Z"
);
assert.deepEqual(Object.keys(docItem).sort(), ["charLimit", "createdAt", "id", "kind", "prompt", "source"]);
assert.ok(!JSON.stringify(docItem).includes("秘密"));
assert.equal(docItem.prompt, "志望理由書（京都大学 法学部）\n本学部を志望する理由");
assert.equal(boardCharLimit(docItem), 800);
const readDoc = readBoardState({ items: [docItem, { ...item }], activeItemId: "b1" });
assert.equal(readDoc?.items[0].kind, "document");
assert.deepEqual(readDoc?.items[0].source, { type: "document", documentId: "d1", mode: "edit" });
assert.equal(readDoc?.items[1].source.type, "practice", "これまでの類題の項目も読める");

// AI コーチを止めた印: 写しに残り、3時間で切れる。おかしな値は止めていない扱い
const pausedAt = "2026-12-11T10:00:00.000Z";
const paused = readBoardState({ items: [], activeItemId: null, coachPausedAt: pausedAt });
assert.equal(paused?.coachPausedAt, pausedAt);
assert.ok(isCoachPaused(paused, Date.parse(pausedAt) + 60_000));
assert.ok(!isCoachPaused(paused, Date.parse(pausedAt) + COACH_PAUSE_TTL_MS + 1));
assert.ok(!isCoachPaused(readBoardState({ items: [], coachPausedAt: 123 })));
assert.ok(!isCoachPaused(null));
assert.deepEqual(
  readBoardCoach({ messages: [{ role: "user", content: "a", at: "t" }, { role: "system", content: "x" }, "bad"] }),
  [{ role: "user", content: "a", at: "t" }]
);

console.log("verify-board-item: ok");
