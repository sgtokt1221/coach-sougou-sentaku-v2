/** 板のコメントの位置探し（locateAnchor）の検査。 npx tsx scripts/verify-board-comment.ts */
import assert from "node:assert/strict";
import {
  locateAnchor,
  makeAnchor,
  readBoardComment,
} from "../src/lib/sessions/board-comment";

const text =
  "地域コミュニティが衰退している原因は、人口の減少だけではない。話し合いでは多様な視点が大切だと感じた。だから私は行動した。";
const s = text.indexOf("多様な視点");
const a = makeAnchor(text, s, s + "多様な視点が大切だ".length, 3)!;
const at = (t: string) => {
  const r = locateAnchor(t, a);
  return r ? t.slice(r.start, r.end) : null;
};

assert.equal(at(text), "多様な視点が大切だ", "そのまま");
assert.equal(
  at("【先生】" + text),
  "多様な視点が大切だ",
  "前に書き足されても追う"
);
assert.equal(
  at(text.replace("多様な視点", "多様な\n視点")),
  "多様な\n視点が大切だ",
  "改行が入っても追う"
);
assert.equal(
  at(text.replace("多様な視点が大切だ", "その場で何が見えたかが大切だ")),
  "その場で何が見えたかが大切だ",
  "文が直されても前後が残っていれば追う"
);
assert.equal(at("全部書き直した。"), null, "消されたら null");
// 同じ文が2回出てくるときは、前後が合う方
const twice =
  "大切だ。A。多様な視点が大切だと感じた。B。多様な視点が大切だと思う。";
const a2 = makeAnchor(
  twice,
  twice.lastIndexOf("多様"),
  twice.lastIndexOf("多様") + 5,
  1
)!;
assert.equal(locateAnchor(twice, a2)!.start, twice.lastIndexOf("多様"));
// 空白だけの選択は引用にしない
assert.equal(makeAnchor("a   b", 1, 4, 0), null);
// 長い選択は80字まで
const long = "あ".repeat(200);
assert.equal(makeAnchor(long, 0, 200, 0)!.quote.length, 80);
// 読むときに余計な項目を落とし、壊れたものは捨てる
const c = readBoardComment("c1", {
  itemId: "i",
  body: "ここ",
  anchor: a,
  createdAt: "x",
  uid: "secret",
});
assert.ok(c && !JSON.stringify(c).includes("secret"));
assert.equal(
  readBoardComment("c2", { itemId: "i", body: "x", anchor: { quote: " " } }),
  null
);

console.log("verify-board-comment: ok");
