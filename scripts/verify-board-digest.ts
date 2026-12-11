/**
 * 授業の板のまとめ（判定・報告書・振り返り・指導のまとめの材料）と、生徒への報告への写し方の検査。
 * npx tsx scripts/verify-board-digest.ts
 */
import assert from "node:assert/strict";
import { toBoardItem, toDocumentBoardItem } from "../src/lib/sessions/board";
import {
  boardWorkForReport,
  buildBoardDigest,
  formatBoardDigest,
  REPORT_ITEMS_MAX,
  REPORT_TEXT_MAX,
} from "../src/lib/sessions/board-digest";
import { buildSharedReport } from "../src/lib/sessions/shared-report";

const now = "2026-12-11T00:00:00.000Z";
const essay = toBoardItem(
  {
    id: "q1",
    type: "essay",
    title: "地域の祭りについて600字で述べよ",
    usage: "lesson",
    modelAnswer: "解答例の秘密",
    relatedWeakness: "弱点の秘密",
  } as never,
  "e1",
  now
);
const interview = toBoardItem({ id: "q2", type: "interview", title: "なぜ本学部？", usage: "lesson" } as never, "i1", now);
const empty = toBoardItem({ id: "q3", type: "essay", title: "書かなかった問題", usage: "lesson" } as never, "e2", now);
const doc = toDocumentBoardItem(
  { id: "d1", label: "志望理由書", universityName: "京大", facultyName: "法", question: "志望理由", targetWordCount: 800 },
  "edit",
  "d-item",
  now
);

const digest = buildBoardDigest(
  [essay, interview, empty, doc],
  { e1: { text: "祭りは残すべきだ。" }, "d-item": { text: "x".repeat(REPORT_TEXT_MAX + 50) } },
  [{ itemId: "e1", body: "理由を足そう", anchor: { quote: "残すべきだ" } }],
  { e1: [{ role: "user", content: "次は何を書く？" }, { role: "assistant", content: "AIの返事" }] }
);
assert.deepEqual(digest.map((d) => d.id), ["e1", "i1", "d-item"], "何も起きなかった問題は除き、面接の質問は残す");
assert.deepEqual(digest[0].coachQuestions, ["次は何を書く？"], "AI の返事は入れない");
const prompt = formatBoardDigest(digest);
assert.ok(!prompt.includes("秘密"), "類題の解答例・弱点（先生だけの情報）は材料に入れない");
assert.ok(prompt.includes("<生徒が書いた本文") && prompt.includes("理由を足そう"));

const work = boardWorkForReport(digest);
assert.deepEqual(work.map((w) => w.label), ["小論文", "出願書類・一緒に直す"], "面接の質問は報告の「書いたもの」に入れない");
assert.equal(work[1].text.length, REPORT_TEXT_MAX + 1, "長い本文は切る");
assert.deepEqual(Object.keys(work[0]).sort(), ["comments", "label", "prompt", "text"]);
assert.ok(!JSON.stringify(work).includes("AIの返事") && !JSON.stringify(work).includes("次は何を書く"));

const many = buildBoardDigest(
  Array.from({ length: 15 }, (_, i) => toBoardItem({ id: `m${i}`, type: "essay", title: `t${i}`, usage: "lesson" } as never, `m${i}`, now)),
  Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`m${i}`, { text: "a" }])),
  [],
  {}
);
assert.equal(boardWorkForReport(many).length, REPORT_ITEMS_MAX, "報告に載せる数を絞る");

const report = buildSharedReport(undefined, null, now, digest);
assert.equal(report.boardWork?.length, 2);
assert.deepEqual(buildSharedReport(undefined, null, now).boardWork, [], "板を使わなかった回は空");

console.log("verify-board-digest: ok");
