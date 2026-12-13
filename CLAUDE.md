# CLAUDE.md - CoachFor総合型選抜

## ⚠️ 重要: 「Coach」は2つのプロジェクトがある — 絶対に混同しない

このリポジトリは **CoachFor総合型選抜（v2）** であり、**ノーマルCoach（武田塾系）とは完全に別プロジェクト**。

| 項目     | このプロジェクト                                                               | ノーマルCoach                                      |
| -------- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| 通称     | **Coach v2 / CoachFor総合型選抜 / 総合型選抜Coach**                            | **Coach / ノーマルCoach / 武田塾系Coach**          |
| パス     | `~/Projects/coach-sougou-sentaku-v2/`                                          | `~/Projects/study-quest/`                          |
| 目的     | 総合型選抜の小論文・面接・出願書類のAI添削                                     | 武田塾型 自学自習管理（参考書ルート + 日次タスク） |
| Stack    | **Next.js 16** + Firebase                                                      | **Vite + React 19** + Firebase                     |
| 中核価値 | 添削の質・AP合致度                                                             | 継続性・成長実感                                   |
| デプロイ | Firebase App Hosting (`coach-app--coach-sougou-sentaku.asia-east1.hosted.app`) | Firebase Hosting                                   |

判断ルール：

- **小論文/面接/AP/出願書類** の話題 → このプロジェクト（v2）
- **参考書ルート/日次タスク/学習トラッキング/ポモドーロ/ストリーク（学習時間）** の話題 → ノーマルCoach
- ユーザーが「Coach」と言ったとき、文脈から判別不能なら必ず確認する

## 1. Project Overview

- 総合型選抜（旧AO入試）に特化したAI学習支援Webアプリ
- 小論文の画像認識添削、大学別AP面接対策、成長トラッキング、ビッグデータ分析
- 管理者ポータル + 生徒ポータルの2ポータル構成
- 対応大学: 旧帝大7校、関関同立4校、MARCH5校、産近甲龍4校（初期20校）

## 2. Technical Stack

- フロントエンド: Next.js 15 + React 19 + TypeScript + Tailwind CSS v4 + shadcn/ui
- 認証: Firebase Authentication
- DB: Firestore (メイン) + BigQuery (ビッグデータ分析)
- ストレージ: Cloud Storage for Firebase (小論文画像、音声)
- AI: Claude API (添削・面接) + OpenAI TTS/Whisper (音声面接)
- ホスティング: Vercel or Firebase Hosting
- PWA対応

## 3. Key Files & Architecture

| File/Dir                   | Role                                                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| docs/design.md             | 設計書（DB設計、API設計、画面設計）                                                                                                              |
| src/app/                   | Next.js App Router ページ                                                                                                                        |
| src/app/(auth)/login/      | ログインページ                                                                                                                                   |
| src/app/student/           | 生徒ポータル                                                                                                                                     |
| src/app/admin/             | 管理者ポータル                                                                                                                                   |
| src/components/ui/         | shadcn/ui コンポーネント                                                                                                                         |
| src/components/layout/     | レイアウトコンポーネント                                                                                                                         |
| src/components/shared/     | 共通コンポーネント                                                                                                                               |
| src/lib/firebase/config.ts | Firebase初期化（getApps重複防止）                                                                                                                |
| src/lib/types/             | 型定義（user.ts, university.ts, essay.ts, interview.ts, matching.ts, growth.ts, admin.ts, session.ts, document.ts, activity.ts） |
| src/lib/utils.ts           | cn() ユーティリティ（shadcn/ui用）                                                                                                               |
| src/lib/growth/analyze.ts  | 成長分析ロジック（弱点検出・更新・フィルタ）                                                                                                     |
| src/lib/ai/prompts/        | AIプロンプト（essay.ts, interview.ts, summary.ts, document.ts, activity.ts）                                                                     |
| src/components/interview/  | 面接UIコンポーネント（VoiceRecorder, AudioPlayback, TranscriptionView）                                                                          |
| src/lib/matching/          | 志望校マッチングエンジン                                                                                                                         |
| src/components/growth/     | 成長トラッキングUIコンポーネント                                                                                                                 |
| src/contexts/              | React Context（AuthContext等）                                                                                                                   |
| src/data/                  | 静的データ                                                                                                                                       |

## 4. Database Schema

- Firestore: universities/, users/, users/{id}/essays/, users/{id}/interviews/, analytics/
- BigQuery: essay_submissions, interview_sessions, student_snapshots
- 詳細は docs/design.md 参照

## 5. Coding Conventions

- TypeScript strict mode
- コンポーネント: 関数コンポーネント + hooks
- 命名: camelCase (変数/関数), PascalCase (コンポーネント/型)
- AI関連の定数・プロンプトは src/lib/ai/prompts/ に集約
- **入力はすべて自動保存にする。保存ボタンを押さないと残らない入力を作らない**（2026-12-11 ユーザー指示「ぜったい」）。打ち終わりで保存（`useAutosave`）、画面・タブを離れるときは `flush`、隠すタブは取り外さない（`keepMounted`）。新規作成のフォームも書きかけを失わせない。版の扱いは §7 の下書きの自動保存と同じ。

## 5.5 コミット・push

- このプロジェクトでは、作業が終わったら確認を取らずに main へコミット・push してよい（2026-08-14 にユーザーが指示）。
- push で App Hosting の本番デプロイが走る。push 前に `npm run build` を通し、UI 変更は画面で確認してから出す。
- Firestore インデックスと本番データの書き換え（再採点スクリプト等）は push とは別。実行前に確認を取る。

## 6. Development Commands

- `npm run dev` - ローカル開発サーバー（Turbopack）
- `npm run build` - ビルド
- `npm run lint` - ESLint
- `npm run format` - Prettier フォーマット
- `npm run format:check` - フォーマットチェック

### ローカルでUIを検証する（認証が要る画面）

`npm run dev` は .env.local の実プロジェクトに繋がるため、ログインできないと生徒画面を開けない。
エミュレータを使えばローカルだけで完結する。ターミナル2つで:

```
npm run emu       # Auth/Firestore/Storage エミュレータ（Java 必須。Homebrew の openjdk を PATH に通してある）
npm run seed:emu  # 検証用の生徒アカウントとデータを投入
npm run dev:emu   # エミュレータに繋いだ dev サーバー
```

`student@example.com` / `password` でログインする。
**`seed:emu` は既存ユーザーのパスワードを再設定するため、ブラウザで開いていた
セッションのトークンが失効する**（API が 401 相当になり、開発フォールバックの
`dev-user` として扱われて「参加者ではありません」等になる）。シード後は必ず
ログインし直す。投入されるもの:

- 生徒1名（plan=standard + documentPackage購入済み。requireFeature を全部通すため）
- `/student/documents/emu-doc-over-limit` — AI書き換えの字数警告
- `/student/documents/emu-doc-placeholder` — 書き換えのプレースホルダー警告
- `/student/essay/history` — 下書き一覧のテーマ名表示

エミュレータは `firebase.emu.json` の専用ポート（auth 9599 / firestore 8581 / storage 9699）で動く。
標準ポート（9099/8080/9199）はノーマルCoachのエミュレータと衝突し、衝突すると
**そちらへ黙って繋がってログインだけ失敗する**（エラーも出ない）ので戻さない。
クライアント側のポートは `NEXT_PUBLIC_FIREBASE_EMULATOR_*_PORT` で渡している。

スクリプトからエミュレータのデータを直接読み書きするときは **projectId に `demo-coach` を使う**。
`dev:emu` はクライアントを `NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-coach` で起動するため、
本番と同じ `coach-sougou-sentaku` を指定すると、同じエミュレータ内の**別の名前空間**に
書き込まれる。エラーは出ず、書けたように見えて画面に反映されない（沈黙失敗）。

```
FIRESTORE_EMULATOR_HOST=127.0.0.1:8581 GCLOUD_PROJECT=demo-coach npx tsx scripts/seed-universities.ts
```

`src/lib/firebase/admin` を通すスクリプトは `GCLOUD_PROJECT` を見ず `NEXT_PUBLIC_FIREBASE_PROJECT_ID` で名前空間を決める。`--env-file=.env.local` だけだと本番のIDになり同じ沈黙失敗になるので、`NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-coach` を前に付ける（`--env-file` は既にある環境変数を上書きしない）。

`dev:emu` を動かしたまま `npm run build` を流さない。同じ `.next` の Turbopack キャッシュを取り合い、dev サーバーがエラーを出さずに応答しなくなる（ページが返らず、ログインしても入れないように見える）。ビルドの前に dev を止め、後で立て直す。ビルドの後に dev を立てると、新しく足した API ルートが 404 のままになることがある（エラーは出ない）。そのときは `.next` を消してから立て直す。

エミュレータのデータは `.emulator-data/` に残る（gitignore 済み）。
AI呼び出しは .env.local の ANTHROPIC_API_KEY をそのまま使うので実APIに出る。

## 6.5 日付フィールドの保存形式（コレクションごとに違う）

同じ「日付」でもコレクションで型が違う。**書き込む前に既存データの型に合わせること。**
混在させると Firestore の範囲クエリが型ごとに別グループとして扱うため、
条件に一致しても黙って除外される（インデックス欠落と同じく沈黙失敗になる）。

| 保存形式            | コレクション                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firestore Timestamp | `essays`(submittedAt) / `users/*/skillChecks`(takenAt) / `users/*/summaryDrills`(completedAt) / `users/*/logicDrills`(completedAt) / `users/*/interviewSkillChecks` / `users/*/scheduledFeedback`(scheduledAt) |
| ISO 8601 文字列     | `sessions`(createdAt/updatedAt/startedAt/endedAt) / `documents` / `users/*/essayCoachThreads` / `users/*/chokoReviews`                                  |
| 日本時間の文字列（タイムゾーン無し） | `sessions.scheduledAt`（`2026-09-26T17:00:00` や秒無しの `2026-09-26T17:00`）。`toISOString()`（UTC）と比べると9時間ずれて境目の面談が抜ける・重なる。`+09:00` を補って読む |

`users` は**フィールドごとに違う**ので特に注意する。

- Timestamp: `lastSeenAt`（ハートビートが `FieldValue.serverTimestamp()` で書く）/ `createdAt` / `updatedAt`
- ISO 文字列: `gradeUpdatedAt` / `disabledAt` / `researchEnrolledAt`

読む側は `data.lastSeenAt?.toDate?.()` のように Timestamp 前提で書かれている箇所が
あるため（`/api/admin/students`、`/api/admin/alerts`）、ここに文字列を書くと
値が null になって画面から消える。

- 読む側は両対応にする（`v?.toDate?.() ?? new Date(v)`）
- 範囲条件（`where(field, ">=", x)`）を書くときは、そのコレクションの型に
  合わせた値を渡す。Date と文字列を取り違えると一致件数がゼロになる
- シードスクリプトも本番の書き込み経路と同じ型で書く

## 7. Common Pitfalls

- Claude Vision APIのOCR精度: 手書きの崩し字は誤認識しやすい → 生徒に確認ステップ必須
- 大学データの鮮度: 毎年募集要項が変わるため、年次更新フローが必要
- BigQueryコスト: スキャン量に注意、パーティション設定必須
- App Hostingはpushで自動デプロイされるが、Firestoreインデックスは `firebase deploy --only firestore:indexes` を別途実行しないと反映されない（複合インデックス欠落は空表示の沈黙失敗になる）
- `apphosting.yaml` で存在しない Secret Manager の secret を参照すると、**デプロイ自体が落ちて本番が更新されない**。鍵を先に作ってから参照を足す（新機能の env はコメントで置いておく）
- App Hosting から secret を読む権限は `firebase apphosting:secrets:grantaccess <名前> --backend coach-app` で付ける。`gcloud` で `secretAccessor` だけ付けても `viewer` が足りず、ビルドが `Error resolving secret version` で落ちる

- 出願書類はトップレベルの `documents` にある。`users/{uid}/documents` は使われておらず、読むと黙って0件になる（期限通知・生徒一覧の進捗など6か所で踏んでいた）。
- API ルートの中で Firestore を読むときは `adminDb` を使う。クライアント SDK（`@/lib/firebase/config`）はサーバーで未ログイン扱いになり、ルールに拒否されて catch のモックや空に落ちる（エラーは出ない）。画面から API を呼ぶときは素の `fetch` でなく `authFetch` を使う（トークンが付かず別人扱いになる）。
- **AI を呼ぶときは `createAnthropic(caller)`（`src/lib/ai/usage.ts`）を通す。** `new Anthropic()` を直に作ると費用が記録されず、本部の「AIの費用」から黙って抜ける。caller は生徒の uid（講師が生徒のために呼ぶときも生徒）か `system: true`。文字起こしは `recordTranscription`。モデルを足したら `src/lib/ai/pricing.ts` の表にも足す（`verify-ai-pricing` が見張る）。
- AI添削・生成の API ルートには `maxDuration` を必ず設定する。extended thinking は effort medium を既定にする。
- `messages.parse` の max_tokens は thinking と本文で共有される。文書系は12000-16384、単純な機能は2000-4096。
- 弱点DB（`users/*/weaknesses`）の読み書きは必ず `src/lib/growth/weakness-store.ts` を通す（手書きすると統合元の文書が残って提出のたびに回数が水増しされ、`archivedAt` も保存されない。本番で1.29倍になっていた）。正規ラベルは読み直しても自分に戻ること（`verify-weakness-records.ts` が validate:data で検査）。点検は `scripts/audit-weaknesses.ts`。表示・集計で弱点の軸を出すときは `weaknessCategoryOf()`、表示の群は `weaknessGroupOf()` を使う（`categorizeWeakness(area)` だけで分類し直すと「反対意見への配慮」等が黙って「その他」に落ちる）。添削結果の判定欄から弱点を作るのは `deriveWeaknessIssues` だけにする（書き込み・作り直し・集計・表示の全部が通る）。
- 弱点DB（`users/*/weaknesses`）に積むのは AI の `repeatedIssues` と、`deriveWeaknessIssues` が判定欄から足した分（`derived` 目印付き）だけ。改善提案（助言の自由文）を混ぜると、正規化のキーワード部分一致で「結論が不明確」等の汎用ラベルに落ち、誰の弱点リストも同じ数件になる。過去の弱点をプロンプトへ渡すときは「今回observedしたものだけ挙げる」と明記する（書かないとモデルが一覧をなぞり、回数が増えるほど定型化が強まる）。
- 小論文のAI（添削・コーチ・スキルチェック）は答案に主観（経験・志望・感想）を求めない。独自性・オリジナリティは評価しない（v23 で軸ごと廃止し、設問に答えているかを見る「回答力」にした）。自己分析を小論文添削の入力に渡さない（渡すと「志望とつながっていない」と指摘する）。出願書類は別。
- **採点軸を差し替えるときは保存キーも変える**（例: `originality` → `responsiveness`、書類 v10 の `apAlignmentScore` ほか → `coherenceScore` ほか）。書類の軸の並び・配点・合計・旧データの扱いは `src/lib/documents/score-axes.ts` を通す。同じキーのまま意味だけ変えると、過去の答案のグラフ・平均・弱点カテゴリが別軸の値を新しい軸として黙って描く。旧キーは読み取り専用で残し、軸の並びと旧データの扱いは `src/lib/essay/score-axes.ts` に集約する（画面ごとに軸名を手書きしない）。
- ランク（S〜D）は `src/lib/skill-check/aggregate.ts` の直近10件の提出の平均（スキルチェックは 2026-09-23 に廃止、データだけ残す）。`users.currentSkillRank` 等は提出時に更新されるキャッシュで次の提出まで古い値が残るので、AI に渡す・判定に使うなど正確さが要る場所は `computeEssayAggregate` / `computeInterviewAggregate` で計算する。
- **面接の軸（どれを出し、どれが合計に入るか）は `src/lib/interview/axis-layout.ts` が正本。** 画面ごとに軸名を手書きしない（管理者の詳細が4軸固定のまま残り、口頭試問の合計と合わなかった）。「熱意」は v5 で「一貫性（`consistency`）」に替えた。旧回の `enthusiasm` は読み取り専用。面接の種類名は `interviewModeLabel(mode, documentGrill)` で出す（書類激詰めは `mode: individual` ＋ `documentGrill` なので、`INTERVIEW_MODE_LABELS[mode]` を直接引くと黙って「個人面接」と出る）。
- **満点を出題形式で変えたら、合計を読む側を全部たどる**（口頭試問型の小論文は60点、口頭試問の面接は 2026-10-04 までの回だけ50点）。平均・推移グラフ・ランク・色分け・停滞アラート・BigQuery の AVG は満点50/40を前提に書かれており、満点の違うレコードが1件混ざるだけで数字が上がる（エラーは出ない）。比較・集計に使う値は `normalizedEssayTotal()` / `interviewTotalMax()` を通し、1件をそのまま見せる場所だけ実際の点と満点を出す。満点は `feedback.scoreMaximum`（小論文）/ `scores.totalMax`（面接）に持たせ、画面で 50・40 を直書きしない。
- 小論文添削の構造化出力スキーマ（`src/lib/ai/schemas/essay-review.ts`）は Anthropic の文法サイズ上限に達している。項目を1つ足すだけで `The compiled grammar is too large` の 400 になり、**全答案の添削が落ちる**。判定を増やすときは別呼び出しにする（例: `source-engagement-judge.ts`、文の崩れ・矛盾は `sentence-check-judge.ts`）。配列の `.max()` は文法でなく受け取り後の Zod 検査で効くので、超えるとその添削だけが丸ごと返らない（上限は広めに取る）。
- 添削プロンプトの版を上げる前に評価を回し、baseline で通っていた方向テストが落ちないことを確かめる。小論文は `npx tsx scripts/eval-essay-review.ts --only=synthetic --reps=3 --variant=vN`（設計は `docs/superpowers/specs/2026-09-23-essay-review-accuracy-eval-design.md`）、出願書類は `npx tsx --env-file=.env.local scripts/eval-document-review.ts --reps=3 --variant=vN`（作成書類は `scripts/eval/document-review-cases.ts`）。同じ答案なら点は安定するので、揺れでなく基準の穴が見える。
- 合格者ライン（`passedStudentData/{段}`、`src/lib/benchmark/`）は、作ったときの採点の版で合格者の答案を採点し直した点。受験結果が書かれたときと採点の版が変わったときに Cloud Tasks で自動で作り直す（`src/lib/benchmark/passer-rebuild.ts`）。版を上げると合格者全員の答案を AI で採点し直すので費用がかかり、500件を超える実行は止まる（止まると物差しの違うラインと今の点を黙って比べ続ける。本部の「採点のずれ」で版の違いが見える）。受験結果を書く新しい経路を作ったら `requestPasserBenchmarkRebuild` を呼ぶ（呼ばないとラインが変わらない）。全塾で共有するので、uid・名前・大学名・答案IDは保存も応答もしない。グラフにはラインのある段を全生徒へ出し（`allPasserBenchmarkViews`）、遅れアラートと到達率は志望校の段だけと比べる（`passerBenchmarkViewFor`）。
- 小論文の設問の「要求」は `src/lib/essay/task-requirements.ts` が設問ごとに1回だけ分けて `essayQuestionRequirements` に保存し、添削の本体はその固定リストで判定する（本体に毎回分けさせると件数が割れ、同じ答案が 24点と30点に分かれた）。分け方の規則を変えたら `REQUIREMENTS_VERSION` を上げる（上げないと保存済みの古い分け方を黙って使い続ける）。評価スクリプトは `ESSAY_REQUIREMENTS_CACHE=memory` で本番に保存しない。
- 学部の公式サイトの特色は `facultyInfo/{大学}__{学部}` に1回だけ保存し（`src/lib/universities/`）、下書き・別の案・添削は読むだけ。学部IDを受ける新しい書類の経路は `ensureFacultyInfo` を呼ぶ（呼ばないとその経路の学部は調べられない）。集め方を変えたら `FACULTY_INFO_VERSION` を上げる。`/api/cron/faculty-info` は想定内の失敗も 200 で返す（5xx は Cloud Tasks が再試行し、検索代を二重に払う）。
- 書類の種類「独自書類」は生徒が名前（`customName`）と設問（`question`）を入れる。画面・AIに出す名前は `documentTypeLabel()`、軸・モデル・計画の有無など種類で引く表には生の `type` を渡す（名前を渡すと黙って志望理由書の軸に落ちる）。同じ学部の提出予定の書類は `findSubmissionSet` で引く（`src/lib/documents/kind.ts` / `companion.ts`）。
- 先生が外した指摘・直した点は `essays/*.teacherEdits` にある（feedback には保存しない）。答案の feedback を画面・AI・集計へ渡す新しい経路は `withTeacherEdits()`（`src/lib/essay/teacher-edits.ts`）を通す。通さないと外した指摘が黙って復活する。点を直すと `scores` を上書きするので、元の AI の点は `teacherEdits.score.aiScores` から読む。
- TED の書き起こしとグラフは答案に保存しない。小論文の AI（添削・コーチ・書き直し・宿題・再採点）に出題資料を渡す新しい経路を作るときは、保存した出題元（`questionContext.themeId` / `pastQuestionId`）から `resolveQuestionSource()`（`src/lib/essay/lecture-info.ts`）で引く。引かないと講演の中身なしで黙って採点・助言する（提出画面以外の4経路で抜けていた）。
- 下書きの自動保存は版（`updatedAt`）を送り、サーバーの方が新しければ 409 で断る（`/api/student/essay-drafts` の `baseUpdatedAt`）。版を見ずに上書きすると、別のタブ・端末や端末に残った古い写しから開いた画面が、新しい本文を黙って消す（本番で口頭試問の問2・問3が消えた）。下書きの保存先を新しく作るときも同じにする。
- Web Push の OS 通知は前面・背面とも SW の `push` で出す。アプリを操作中でも出し、省くのは行き先の画面を操作中（`WindowClient.focused` かつ URL のパスが一致）のときだけ。ページ側はトーストを出さず SWR の再検証だけ（操作中をトーストに任せていたら、スマホで「使っている間は通知が来ない」になった。iOS は表示しない push が続くと購読を取り消すこともある）。判定は `scripts/verify-push-sw.ts`。通知の `tag` は送信ごとに一意にする（同じ tag は OS が上書きし、3通来ても1通しか見えない）
- **FCMトークンは端末（ブラウザ）を指す。利用者ではない。** 同じ端末で別アカウントにログインすると同じトークンが両方の uid に登録され、A宛の通知がいまBが使っている端末に出る（本番で1トークンが生徒3人に跨っていた。送信ログは成功のままなので気づけない）。登録時に持ち主台帳 `fcmTokenOwners/{sha256(token)}` で前の持ち主の登録を消し、ログアウト時は必ず登録解除と `deleteToken()` を行う（サインアウトの**前**。後ではIDトークンが取れない）。点検は `scripts/audit-fcm-tokens.ts`。
- SWR のキャッシュは `SwrCacheProvider` の独自 provider が持つ。`import { mutate } from "swr"` の mutate はそこへ届かず、読み直しが黙って起きない。`useSWRConfig().mutate` か `useAuthSWR` の戻り値の mutate を使う。
- コーチ→生徒の1通（チャット・FB）を届ける処理は `deliverCoachFeedback`（`src/lib/chat/coach-feedback.ts`）だけにする。予約送信（`users/*/scheduledFeedback`）は Cloud Tasks が予約時刻に `/api/cron/scheduled-feedback` を叩いて同じ関数で届ける。`CLOUD_TASKS_QUEUE` と `CRON_SECRET` が無ければ予約は 503 で断る。書類の承認/差し戻しを予約するときは `documentReview` を付け、状態の変更も配信時に `applyDocumentReview` で行う（先に状態だけ変えると、コメントより前に生徒へ見える）。
- **通話と授業の録音はアプリの外側で持つ**（`CallDock` / `LessonRecorderHost`、`Providers` に1つずつ）。録音の部品（`SessionLifecycleBar` / `StudentRecordingController`）を画面に直に置かない。画面は `useLessonRecorder` と置き場の `LessonRecorderSlot` だけを使う（直に置くと、画面を移っただけで録音が黙って消え、通話と授業の画面の両方にあると二重に録る）。通話は `useCallDock().openCall` で開き、`/call/…` へ移らない・別タブで開かない。
- 毎週の授業（`recurringClassTemplates`）から作った回には `recurringTemplateId` / `occurrenceDate` を付け、作り直しの判定は「登録×週」で見る（`src/lib/recurring-class/generate.ts`）。毎週の回を作る・消す新しい経路も同じ印を書き、消すときは登録の `skippedDates` に日を足す（書かないと動かした回・消した回が次の一括作成で黙って作り直される）。
- 授業・毎週の授業に部屋（`roomId`、`rooms` は塾ごと）を書く新しい経路は `resolveLessonRoom`（`src/lib/sessions/rooms.ts`）を通す（通さないと他の塾の部屋が付く・オンラインの回に部屋が残る）。部屋の定員の判定は塾の回すべてが要る（講師ログインの `/api/sessions` は自分の回だけなので数え漏れる）。
- **背面の PWA はページ側の判定が動かない**。ウィンドウは残ったままページだけ凍結され、FCM は「見えている」と判断して転送するため、ページに任せるとどこにも出ない。操作中かどうかは `WindowClient.focused` で見る（`visibilityState` は凍結中も visible のことがあり当てにならない）

## 8. Current State / Known Issues

- Phase: Phase 1-5 全完了 + Superadmin/スコーピング実装完了
- 設計書: docs/design.md (v1.2) - 独占的差別化4機能追加済み
- **Superadmin + 管理者別生徒スコーピング（2026-03-22実装）**
  - ロール: student | teacher | admin | superadmin
  - 生徒に `managedBy: string`（担当admin/teacherのuid）追加
  - superadminは全データ閲覧可、admin/teacherは担当生徒のみ
  - src/lib/firebase/admin.ts: Firebase Admin SDK初期化 + verifyAuthToken()
  - src/lib/api/auth.ts: requireRole() — サーバーサイドロール検証
  - src/lib/api/client.ts: authFetch() — IDトークン自動付与fetchラッパー
  - 全Admin APIにrequireRole + managedByスコーピング適用済み
  - 全AdminページのfetchをauthFetchに置き換え済み
  - Firestoreルール: isSuperAdmin()追加、サブコレクションread権限拡張
  - /superadmin/dashboard, admins, admins/[id], admins/new, students — 5ページ
  - /api/superadmin/admins, admins/[id], students/assign, stats — 4APIルート
  - scripts/seed-superadmin.ts — superadmin作成スクリプト
  - devモードログインにsuperadminボタン追加
- Firebase SDK: .env.local 未設定（ビルドはnullセーフ、未設定でもSSG通過）
- npmキャッシュにroot所有ファイルあり → `--cache /tmp/npm-cache` で回避中
