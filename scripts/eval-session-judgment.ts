/**
 * 授業の判定 AI の評価（合成した授業3件。実 API を呼ぶ）。
 *   npx tsx --env-file=.env.local scripts/eval-session-judgment.ts
 * 見るもの:
 *   A. 授業で聞いていない問いが not_asked になる / 生徒の発言が文字起こしにある
 *   B. 長い授業の後半で答えた問いを取りこぼさない（not_asked・unknown にしない）、時刻が後半を指す
 *   C. 片側録音（話者が分かれていない）でも引用が文字起こしにある
 */
import { judgeSession } from "../src/lib/ai/session-judge";
import { createAnthropic } from "../src/lib/ai/usage";
import type { LessonPrepPlan, LessonTranscriptRecord } from "../src/lib/types/session";

process.env.AI_USAGE_SCOPE ??= "eval";
const client = createAnthropic({ feature: "lesson-judge", system: true });

type Seg = LessonTranscriptRecord["segments"][number];
const T = (start: number, text: string): Seg => ({ speaker: "teacher", start, text });
const S = (start: number, text: string): Seg => ({ speaker: "student", start, text });
const rec = (segments: Seg[]): LessonTranscriptRecord =>
  ({ fullText: segments.map((s) => s.text).join("\n"), segments, transcribedAt: "" }) as LessonTranscriptRecord;
const plan = (goal: string, questions: string[]): LessonPrepPlan => ({
  goal,
  questions,
  cautions: [],
  generatedAt: "",
  generatedBy: "teacher",
});

let failed = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "ok  " : "NG  "} ${name}${detail ? `  ${detail}` : ""}`);
  if (!cond) failed++;
};

async function main() {
  // A
  {
    const p = plan("自分の経験から志望理由を一言で言える", [
      "地域活動で困った場面を1つ教えて",
      "大学の授業で何を学びたい？",
    ]);
    const r = await judgeSession({
      plan: p,
      transcript: rec([
        T(5, "地域活動で困った場面を1つ教えてくれる？"),
        S(12, "空き家の話し合いで住民の意見が割れて、まとめられなかったことです。"),
        T(30, "いいね。じゃあそれを一言で言うと？"),
        S(40, "意見が割れたときにまとめる方法を学びたい、です。"),
        T(60, "今日はここまでにしよう。"),
      ]),
    }, client);
    ok("A: 聞いていない問いは not_asked", r.questions[1].verdict === "not_asked", r.questions[1].verdict);
    ok("A: 答えた問いは ok か partial", ["ok", "partial"].includes(r.questions[0].verdict), r.questions[0].verdict);
    ok("A: 引用が文字起こしにある", r.questions[0].quoteVerified, r.questions[0].studentQuote);
    ok("A: 聞いていない問いに生徒へのひとことが無い", r.questions[1].advice === "");
  }
  // B
  {
    const filler: Seg[] = [];
    for (let i = 0; i < 160; i++) {
      filler.push(T(60 + i * 20, `前回の宿題の${i + 1}行目を一緒に見ていこう。ここは言葉の選び方を直そうか。`));
      filler.push(S(70 + i * 20, `はい、${i + 1}行目は「とても」を消して、具体的な数字に変えます。`));
    }
    const late = 60 + 160 * 20 + 30;
    const p = plan("学部の授業と自分の問いをつなげて話せる", ["この学部の授業で、自分の問いとつながるものは？"]);
    const r = await judgeSession({
      plan: p,
      transcript: rec([
        T(10, "今日は宿題の見直しから始めよう。"),
        ...filler,
        T(late, "最後に。この学部の授業で、自分の問いとつながるものはある？"),
        S(late + 10, "まちづくり論です。空き家の話し合いをどうまとめるかを学べるからです。"),
      ]),
    }, client);
    const q = r.questions[0];
    ok("B: 後半で答えた問いを取りこぼさない", !["not_asked", "unknown"].includes(q.verdict), q.verdict);
    ok("B: 時刻が後半を指す", (q.atSec ?? 0) >= late, String(q.atSec));
    ok("B: 引用が文字起こしにある", q.quoteVerified, q.studentQuote);
  }
  // C
  {
    const p = plan("結論から話せる", ["志望理由を結論から一言で言ってみて"]);
    const r = await judgeSession({
      plan: p,
      transcript: rec([
        T(3, "志望理由を結論から一言で言ってみて。"),
        T(9, "合意形成の方法を学びたいからです。"),
        T(20, "いいね、先に結論が言えたね。"),
      ]),
    }, client);
    ok("C: 話者が分かれていない", r.speakerSeparated === false);
    const q = r.questions[0];
    ok("C: 引用は文字起こしにあるか、空", q.studentQuote === "" || q.quoteVerified, `${q.verdict} ${q.studentQuote}`);
  }
  console.log(failed ? `\n${failed} 件 NG` : "\nすべて ok");
  process.exit(failed ? 1 : 0);
}
main();
