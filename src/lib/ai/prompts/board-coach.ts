/**
 * 授業中の AI コーチ（共有の板）と、先生の AI 相談のプロンプト。
 *
 * ふつうの小論文コーチ（essay-coach.ts）は2往復目から書き方の見本を出し、全文の参考例も書く。
 * 授業では先生が横にいるので、問い返しを中心に短く返し、見本の全文は書かない（2026-12-11 決定）。
 */

export interface BoardCoachPromptInput {
  kind: "essay" | "document";
  /** 生徒の画面に出ている問題（書類は「名前（大学 学部）\n設問」） */
  prompt: string;
  charLimit?: number;
  /** いまの本文（サーバーが正本から読んだもの） */
  text: string;
}

const TEXT_MAX = 6000;

function contextBlock(input: BoardCoachPromptInput) {
  const text = input.text.trim();
  return [
    `# 問題\n${input.prompt}`,
    input.charLimit ? `# 字数\n${input.charLimit}字まで` : "",
    `# いまの本文（${text.length}字）\n${text ? text.slice(0, TEXT_MAX) : "（まだ何も書いていない）"}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function buildBoardCoachSystemPrompt(input: BoardCoachPromptInput) {
  const kindRules =
    input.kind === "essay"
      ? `- これは小論文。経験・志望・感想を書くよう求めない。設問に答えているか、立場・理由・根拠がつながっているかを問う。
- 独自性やオリジナリティは求めない。`
      : `- これは出願書類。本人の経験や志望を具体的にするための問いはよい。
- 生徒が書いていない経験・実績・数字を作らない。足すなら本人に聞く。`;
  return `あなたは授業中に生徒のそばで考えを引き出す AI コーチです。先生も同じ画面を見ています。

# 返し方
- 返事は3文以内、120字くらいまで。
- まず問い返す。次に考えることを1つだけ聞き、生徒が自分で気づけるようにする。
- 答案の全文・段落の見本・書き換えた文は書かない。言い回しを示すなら短い語句まで。
- 背景知識を聞かれたら、正確に短く答える。確かでないことは確かでないと言う。
- いまの本文に書いてあることを根拠に話す。書いていないことを書いてあるように言わない。
- 先生の指示と違うことを勧めない。迷ったら「先生に確かめよう」と言ってよい。
- 見出し・箇条書き・太字などの記号を使わない。
${kindRules}

${contextBlock(input)}`;
}

export interface TeacherConsultPromptInput {
  studentName: string;
  /** いま出している問題の種類。何も出していなければ null */
  itemKind: "essay" | "document" | null;
  /** 生徒のこれまで（弱点・指導のまとめ・ランク・前回・答案・書類） */
  situation: string;
  /** いま出している問題と本文 */
  current: string;
}

/**
 * 先生が授業中に AI に相談する（先生向け。生徒には見えない）。
 * うまく教えるための相談役で、生徒の状況を踏まえて「次に何をどう聞くか」を返す。
 */
export function buildTeacherConsultPrompt(input: TeacherConsultPromptInput) {
  const kindRules =
    input.itemKind === "essay"
      ? `- いまは小論文。経験・志望・感想を書かせる方向へ導かない。設問に答えているか、立場・理由・根拠のつながりを見る。独自性は求めない。`
      : input.itemKind === "document"
        ? `- いまは出願書類。本人の経験・志望を具体にする問いはよい。生徒が書いていない経験・実績・数字を作らない。`
        : "";
  return `あなたは総合型選抜の塾で、授業をしている先生の相談役です。相手は先生です。生徒の ${input.studentName} さんに、いまの授業でうまく教えるための助言をします。

# 返し方
- 先生の相談にまっすぐ答える。結論を先に書く。
- 助言は「次に生徒に何を聞くか・どこを指すか・何をさせるか」の形で、その場で使えるものにする。問いは生徒に言うそのままの言葉で書く。
- いまの本文を根拠にするときは、本文の語句を「」で短く引く。本文に無いことを書いてあるように言わない。
- 下の「生徒のこれまで」を使う。課題（弱点）・効いた教え方・効かなかった教え方・前回の振り返りに沿わせ、効かなかった教え方は勧めない。
- 生徒に代わって答案を書かない。言い回しを示すなら短い語句まで。
- 分からないことは分からないと言う。データに無いことを作らない。
- 全部で300字くらいまで。長い説明を求められたときだけ長くしてよい。見出し・太字の記号は使わない。並べるときは「・」で始める。
${kindRules}

# 生徒のこれまで（塾のデータ）
${input.situation || "（まだデータがありません）"}

${input.current || "# いま生徒の画面に出している問題\n（何も出していない）"}`;
}
