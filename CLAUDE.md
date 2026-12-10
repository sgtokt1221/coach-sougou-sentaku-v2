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
- Phase 0: Next.js 16 + Tailwind v4 + shadcn/ui セットアップ済み
- Phase 1A: Firebase Auth (Google+Email) + AuthContext + ロールベースルーティング + レイアウト完了
- Phase 1B: 大学データ20校JSON + 型定義 + Firestore投入スクリプト完了
- Phase 1C: 小論文添削（画像アップロード→OCR→AI添削→結果表示→履歴）完了
- Phase 1D: 成長トラッキング（弱点分析ロジック、弱点リマインドUI、ダッシュボード、成長レポート）完了
  - src/lib/growth/analyze.ts: analyzeGrowth, updateWeaknessRecords, getRemindableWeaknesses
  - /api/growth/weaknesses: GET(弱点リスト) + POST(dismiss)
  - /api/essay/review: 弱点DB自動更新統合済み
  - /student/dashboard: 弱点バナー + 直近添削 + スコア推移
  - /student/growth: スコア推移グラフ + 項目別推移 + 弱点マップ
  - /student/essay/new: Step1に提出前リマインドカード
  - /student/essay/[id]: 成長フィードバック（growthEvents）表示
- Phase 1F: 管理者ポータル（生徒一覧・詳細）完了
  - src/lib/types/admin.ts: StudentListItem, StudentDetail, EssayListItem, ScoreTrendPoint, AdminDashboardStats
  - /api/admin/students: GET(検索・ソート対応、アラートフラグ算出、モックfallback)
  - /api/admin/students/[id]: GET(プロフィール+添削履歴+弱点+スコア推移、モックfallback)
  - /admin/dashboard: 統計カード + 要注意生徒リスト + 最近の活動
  - /admin/students: 検索・ソート付き生徒一覧テーブル + ステータスBadge
  - /admin/students/[id]: プロフィール + スコア推移グラフ + 弱点テーブル + 添削履歴
- Phase 2A: AI模擬面接（型定義+API+プロンプト）完了
  - src/lib/types/interview.ts: Interview, InterviewScores, InterviewMessage, InterviewMode等
  - src/lib/types/matching.ts: MatchResult, MatchingRequest, MatchingResponse
  - src/lib/ai/prompts/interview.ts: 4モードシステムプロンプト + 評価プロンプト
  - /api/interview/start: セッション開始（AP取得、弱点取得、openingMessage生成）
  - /api/interview/message: Claude APIでチャット応答
  - /api/interview/end: スコア+フィードバック生成、弱点DB更新、Firestore保存
  - /api/interview/[id]: 面接結果取得
  - /api/interview/history: 履歴一覧
- Phase 2B: 面接UI完了
  - /student/interview/new: 大学/学部/モード選択 + 開始
  - /student/interview/session/[id]: チャットUI + タイマー + メモ
  - /student/interview/[id]/result: スコア4項目 + 弱点 + 改善 + 会話ログ
  - /student/interview/history: 履歴カード + スコア推移グラフ
- Phase 2C: 志望校マッチング完了
  - src/lib/matching/engine.ts: ルールベースマッチング（GPA/資格/要件比較）
  - /api/matching: プロフィール→全大学走査→スコアソート
  - /api/universities: 大学一覧 + /api/universities/[id]: 大学詳細
  - /student/universities: マッチング入力+結果一覧
  - /student/universities/[universityId]/[facultyId]: 志望校詳細（AP、選考フロー、要件チェック）
- Phase 2D: スケジュール管理完了
  - /api/schedule: 志望校日程イベントリスト
  - /student/universities/schedule: タイムライン表示、カウントダウン、月別グループ
- Phase 2E: 管理者大学データ編集完了
  - /api/admin/universities: GET(一覧) + /api/admin/universities/[id]: GET(詳細)+PUT(更新)
  - /admin/universities: 大学一覧テーブル（検索+グループフィルタ）
  - /admin/universities/[id]: 大学編集フォーム（基本情報+学部タブ+選考方法+日程）
- Phase 4A: 音声面接モード完了
  - src/lib/types/interview.ts: InterviewInputMode, Transcription, TranscriptionSegment型追加
  - src/components/interview/VoiceRecorder.tsx: MediaRecorder録音UI（波形アニメ+開始/停止）
  - src/components/interview/AudioPlayback.tsx: audio要素ベース再生UI
  - /api/interview/voice-message: 音声受信→文字起こし→AI応答（モック対応）
  - /api/interview/tts: テキスト→音声変換（モック: 無音WAV返却）
  - /student/interview/new: テキスト/音声モード選択トグル追加
  - /student/interview/session/[id]: 音声モード時VoiceRecorder表示
- Phase 4B: Whisper文字起こし完了
  - /api/transcribe: 汎用文字起こし（OpenAI Whisper REST直接呼び出し、モック対応）
  - /api/interview/[id]/transcription: トランスクリプション保存
  - src/components/interview/TranscriptionView.tsx: タイムスタンプ付きセグメント表示
  - /student/interview/[id]/result: トランスクリプション表示セクション追加
- Phase 4C: Claude自動サマリー完了
  - src/lib/ai/prompts/summary.ts: サマリー生成プロンプト（指導報告書テンプレート）
  - /api/summary/generate: 汎用サマリー生成API（モック対応）
  - /api/sessions/[id]/summary: セッション用サマリー生成
  - /admin/sessions/[id]: サマリー生成ボタン+表示接続済み
  - /student/interview/[id]/result: サマリーセクション追加
- Phase 4D: Google Meet UI完了（4Eのセッション管理UIに統合）
- Phase 4E: セッション管理完了
  - src/lib/types/session.ts: Session, SessionSummary, ActionItem, SessionCreateRequest等
  - /api/sessions: GET(一覧+フィルタ) + POST(作成) モック対応
  - /api/sessions/[id]: GET + PATCH + DELETE
  - /admin/sessions: セッション一覧（ステータス/タイプフィルタ）
  - /admin/sessions/new: セッション作成フォーム（Meetリンク手動入力含む）
  - /admin/sessions/[id]: 詳細+編集+Meetリンクコピー+参加ボタン+サマリー
  - /student/sessions: 共有セッション一覧
  - /student/sessions/[id]: セッション詳細（読み取り専用+サマリー表示）
  - Sidebar: 生徒「面談記録」、管理者「Sessions」追加
- Phase 5A: 出願書類エディタ + AI添削完了
  - src/lib/types/document.ts: Document, DocumentVersion, DocumentFeedback等
  - src/lib/ai/prompts/document.ts: AP合致度・構成・独自性3軸評価プロンプト
  - /api/documents: GET(一覧) + POST(作成) + /api/documents/[id]: GET+PUT+DELETE
  - /api/documents/[id]/review: AI添削実行
  - /api/documents/checklist: 大学別必要書類チェックリスト
  - /student/documents: 書類ダッシュボード（大学別完成度、期限カウントダウン）
  - /student/documents/[id]: 書類エディタ（文字数カウント+AI添削+バージョン履歴）
  - /student/documents/checklist: 必要書類チェックリスト
- Phase 5B: 活動実績AIヒアリング + 構造化完了
  - src/lib/types/activity.ts: Activity, StructuredActivityData, ActivityOptimization等
  - src/lib/ai/prompts/activity.ts: ヒアリング+AP最適化プロンプト
  - /api/activities: GET+POST + /api/activities/[id]: GET+PUT+DELETE
  - /api/activities/[id]/interview: AIヒアリング（チャット形式深掘り→自動構造化）
  - /api/activities/[id]/optimize: AP別最適化表現生成
  - /student/activities: 活動一覧（カテゴリフィルタ）
  - /student/activities/new: 活動登録（AIヒアリング/手動入力切替）
  - /student/activities/[id]: 活動詳細（構造化データ+AP最適化）
- Phase 5C: 合格者データ → 2026-11-06 に「合格者答案」へ置き換え（旧 /api/passed-data は認証が無かったので削除）
  - /admin/passers: 合格者の小論文と志望理由書・自己推薦書を読むだけ。同じ塾と本部だけ、本部は名前を伏せる（`src/lib/passers/passer-access.ts`）
  - 合格者ライン: `src/lib/benchmark/`（グラフの破線・遅れアラート・本部の到達率）
- Phase 5D: マルチモーダル面接分析完了
  - src/lib/types/interview.ts: VoiceAnalysis型追加
  - src/components/interview/VoiceAnalyzer.tsx: Web Audio APIリアルタイム音声分析
  - src/components/interview/VoiceAnalysisReport.tsx: 話速・フィラー・話し方分析レポート
  - /student/interview/session/[id]: VoiceAnalyzer統合
  - /student/interview/[id]/result: VoiceAnalysisReport表示
  - Sidebar: 生徒「出願書類」「活動実績」追加
- Phase D-2: 合否結果トラッキング完了
  - src/lib/types/exam-result.ts: ExamResult, ExamResultInput, ExamResultStats型定義
  - /api/admin/students/[id]/exam-results: GET(一覧) + POST(追加) managedByスコーピング適用
  - /api/admin/students/[id]/exam-results/[resultId]: PUT(更新) + DELETE(削除)
  - /api/admin/dashboard: GET(合格率集計)
  - src/components/admin/ExamResultsSection.tsx: 受験結果カード表示+追加モーダル+ステータス変更ドロップダウン+削除
  - /admin/students/[id]: ExamResultsSectionを埋め込み済み
  - /admin/dashboard: 合格率集計カード（出願中/合格/不合格/辞退/合格率）追加
  - Firestoreパス: users/{userId}/examResults/{resultId}
- Phase D-1: 書類期限アラート完了
  - AlertItem型に `document_deadline` タイプ + `high` severity追加
  - /api/admin/alerts: 書類期限検出ロジック追加（7日以内warning、3日以内high、当日/超過critical）
  - Firestore走査: users/{id}/documents の deadline + status をチェック
  - /admin/alerts: フィルタに「書類期限」追加、FileWarningアイコン、高/重要/注意の3段階表示
  - /admin/dashboard: 書類期限アラートカード追加（件数表示+アラートページへのリンク）
- Phase 3D: 成長レポート自動生成完了
  - src/lib/types/growth-report.ts: GrowthReport, WeaknessProgress, GrowthReportSummary, GenerateReportRequest, BatchReportRequest
  - src/lib/growth/report.ts: generateGrowthReport()（小論文/面接統計、弱点推移、推奨アクション、総合評価）
  - /api/admin/reports/generate: POST(個別レポート生成) requireRole+managedByスコーピング適用
  - /api/admin/reports/batch: POST(一括レポート生成) 全担当生徒のレポートを一括生成
  - /api/admin/reports/[studentId]: GET(レポート履歴) period/limitクエリ対応
  - /admin/reports: レポート生成ページ（週次/月次トグル、一括生成、展開式詳細表示）
  - Firestoreパス: users/{studentId}/growthReports/{reportId}
  - Sidebar: 管理者「レポート」追加
- Phase 3E: 予測型要注意アラート完了
  - AlertItem型に4つの新タイプ追加: ap_struggle, weakness_stuck, deadline_risk, score_plateau
  - AlertItem型にrecommendedAction（推奨アクション文）追加
  - /api/admin/alerts: 4つの新検出ロジック追加
    - ap_struggle: 直近5回のAP合致度スコア全て50%未満
    - weakness_stuck: 弱点3回以上指摘で改善なし
    - deadline_risk: 14日以内期限の未完成書類50%以上
    - score_plateau: 直近4回のスコア分散3点未満（成長停滞）
  - /admin/alerts: 8タイプフィルタ、各タイプ専用アイコン、推奨アクション表示（Lightbulbアイコン）
- Phase 5E: Stripe決済連携完了
  - src/lib/types/subscription.ts: SubscriptionPlan, UserSubscription, FeatureFlags, PricingPlan型定義
  - src/lib/stripe/config.ts: Stripe初期化（未設定時nullセーフ、isStripeConfigured()）
  - src/lib/stripe/plans.ts: STANDARD_PLAN, DOCUMENT_PACKAGE定義 + getFeaturesByPlan() + PRICING_PLANS
  - /api/stripe/checkout: standard(月額サブスク) / document_package(一括課金) 対応
  - /api/stripe/webhook: checkout.session.completed, invoice.payment_succeeded/failed, customer.subscription.updated/deleted
  - /api/stripe/portal: Stripe Customer Portalセッション作成（生徒自身+管理者経由）
  - /api/subscription/status: GET(現在のサブスク状態+FeatureFlags返却)
  - src/lib/api/subscription.ts: requireFeature() — 機能ゲートミドルウェア（403返却+upgradeUrl）
  - /api/documents/_, /api/activities/_ 全ルートにrequireFeature適用済み
  - /student/pricing: プランカード2種+機能比較テーブル+Stripeポータルリンク
  - src/components/shared/SubscriptionBanner.tsx: プレミアム機能アクセス制限バナー
  - Sidebar: 生徒「プラン」リンク追加
  - src/lib/types/user.ts: UserProfile拡張（stripeSubscriptionId, standardSubscription, documentPackage, features）
  - 環境変数: STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_STANDARD_PRICE_ID, STRIPE_DOCUMENT_PRICE_ID
- 小論文講座リニューアル完了（2026-08-23、P1〜P3）
  - `/student/essay/lectures` 全20講。1講ごとに「アニメ講義 → 文のドリル → 課題 → AI添削」
  - `src/lib/types/essay-block.ts`: 基本型6ブロック（問い/立場/理由/根拠/譲歩と反論/結論）の正本。
    講義・課題・添削フィードバック・弱点DBはこの名前だけを使う
  - `src/lib/types/essay-form.ts`: 設問タイプ別の型4つ（theme/passage/data/solution）。
    6ブロックの並びは変えず、ラベル置換・追加の段・字数配分だけで表現する
  - `src/data/essay-lectures/`: 講義データ。シーンは manuscript/blocks/compare/diagram の4種
  - `src/lib/types/sentence-drill.ts` + `src/data/sentence-drills/`: 文のドリル6種102問。
    **全問4択でAIを呼ばない**（反復が前提なので課金を増やさない）
  - 講座の課題は `/api/essay/lecture/submit` → 既存の添削コア。`formId` があれば
    questionType/sourceText/chartDataSummary を渡すので、課題文・資料の読み違いが減点される
  - 検証: `scripts/verify-essay-blocks.ts` / `verify-essay-forms.ts` / `verify-sentence-drill.ts` /
    `verify-lecture-types.ts` と、`validate:data` に連結した `validate-sentence-drills.ts` / `validate-essay-lectures.ts`
  - **P2b（2026-08-23）**: 4択ドリルの後に「あなたの答案から」ラウンド。本添削の
    `languageCorrections` から**本人が実際に書いた文**を3件出し、自分で直させて AI が判定する
    （`/api/essay/lecture/rewrite`。**3件を1回のAI呼び出しでまとめて判定**、`claude-opus-5` / effort low）。
    - 出題素材は `src/lib/sentence-drill/personal.ts`。誤字と60字超の引用は除く
      （60字超は内容面の指摘が混ざっており、課題文を読み直さないと直せない）
    - 出題済みは `users/{uid}/sentenceDrillState/personal` の usedKeys に貯めて二度出さない
    - 判定は「AIの直し案と一致するか」では見ない。言い回しが違っても指摘が解消していれば正解
    - 5・9・10・13講から既存ドリル（ちょこ添削/論理ドリル/要約ドリル）への導線
    - 管理者: 生徒詳細の成績タブに「講座の進み」（20講の受講状況と詰まっている講）
  - 設計・計画: `docs/superpowers/specs/2026-08-23-essay-lecture-curriculum-design.md` と
    `docs/superpowers/plans/2026-08-23-essay-lecture-p1|p2a|p2b|p3.md`
- Firebase SDK: .env.local 未設定（ビルドはnullセーフ、未設定でもSSG通過）
- npmキャッシュにroot所有ファイルあり → `--cache /tmp/npm-cache` で回避中

## 9. Implementation Roadmap

### Phase 0: プロジェクト初期セットアップ（1日）

- 0-1. Next.js 15 + TypeScript プロジェクト作成（create-next-app）
- 0-2. Tailwind CSS v4 + shadcn/ui セットアップ
- 0-3. Framer Motion + Recharts インストール
- 0-4. Firebase プロジェクト作成・SDK設定（.env.local）
- 0-5. ディレクトリ構造の作成（src/app, src/components, src/lib, data/）
- 0-6. ESLint + Prettier 設定
- 0-7. CLAUDE.md 更新（パス確定後）

### Phase 1: MVP（4-6週間）

#### 1A. 認証 + レイアウト（3-4日）← Phase 0 完了後

- 1A-1. Firebase Auth 設定（Google + メールログイン）
- 1A-2. AuthContext / useAuth フック
- 1A-3. ロールベースルーティング（student / teacher / admin）
- 1A-4. 共通レイアウト（ナビゲーション、サイドバー）
- 1A-5. UIデザインシステム（カラーパレット、Glass Morphism、アニメーション基盤）

#### 1B. 大学データベース構築（2-3日）← Phase 0 完了後（1Aと並行可能）

- 1B-1. 大学データJSON作成（20大学分）
  - 旧帝大7校 → 関関同立4校 → MARCH5校 → 産近甲龍4校
  - 各校: AP、選考方法、日程、出願要件
- 1B-2. Firestore投入スクリプト（data/ → universities/）
- 1B-3. 大学データ型定義（src/lib/types/university.ts）

#### 1C. 小論文添削機能（5-7日）← 1A + 1B 完了後

- 1C-1. 画像アップロードUI（カメラ撮影 / ファイル選択）
- 1C-2. Cloud Storage アップロード処理
- 1C-3. Claude Vision API OCR連携（/api/essay/upload）
- 1C-4. OCR確認・修正画面
- 1C-5. AI添削エンジン（/api/essay/review）
  - 添削プロンプト設計（src/lib/ai/prompts/essay.ts）
  - AP連動、弱点リスト連動
- 1C-6. 添削結果表示画面（スコア、フィードバック、レーダーチャート）
- 1C-7. 添削履歴一覧

#### 1D. 成長トラッキング（3-4日）← 1C 完了後

- 1D-1. growthProfile スキーマ実装（WeaknessRecord型）
- 1D-2. analyzeGrowth() ロジック（設計書4.3の実装）
- 1D-3. 弱点リマインドカードUI
- 1D-4. 弱点表示の画面別フィルタ

#### 1E. 生徒ダッシュボード（2-3日）← 1D 完了後

- 1E-1. ダッシュボードページ（/）
- 1E-2. 弱点リマインドカード（sticky、severity別色分け）
- 1E-3. 成長グラフ（Recharts）
- 1E-4. skeleton loading + アニメーション

#### 1F. 管理者: 生徒一覧・詳細（2-3日）← 1A + 1D 完了後

- 1F-1. 管理者ダッシュボード（/admin）
- 1F-2. 生徒一覧（検索・フィルタ）
- 1F-3. 生徒詳細（プロフィール、成長グラフ、弱点一覧、添削履歴）

### Phase 1 依存関係図

```
Phase 0（セットアップ）
  ├── 1A（認証+レイアウト）──┐
  └── 1B（大学DB）──────────┤
                            ├── 1C（小論文添削）
                            │     │
                            │     v
                            │   1D（成長トラッキング）
                            │     │
                            │     v
                            │   1E（生徒ダッシュボード）
                            │
                            └── 1F（管理者画面）← 1Dも必要
```

### Phase 2: 面接 + マッチング（3-4週間）← Phase 1 完了が前提

- 2A. AI模擬面接（テキストチャット）
  - 面接AIプロンプト設計（4モード: 個人/GD/プレゼン/口頭試問）
  - チャットUI + タイマー + 評価
- 2B. 大学別面接カスタマイズ
- 2C. 志望校マッチング
- 2D. スケジュール管理
- 2E. 管理者: 大学データ編集UI

### Phase 3: ビッグデータ + 高度分析（3-4週間）← Phase 1-2 完了が前提

- 3A. BigQuery連携パイプライン
- 3B. 管理者分析ダッシュボード
- 3C. 弱点パターン分析
- 3D. 成長レポート自動生成
- 3E. 要注意生徒アラート

### Phase 4: 音声・ビデオ面談 + 拡張（4-5週間）← Phase 2 完了が前提

- 4A. 音声面接（MediaRecorder + TTS/STT）
- 4B. Whisper文字起こしパイプライン
- 4C. Claude自動サマリー（指導報告書）
- 4D. Google Meet連携
- 4E. 面談セッション管理

### Phase 5: 独占的差別化機能（5-6週間）← Phase 1-2 完了が前提（Phase 3-4と並行可能）

- 5A. 出願書類エディタ + AI添削
- 5B. 活動実績AIヒアリング + 構造化
- 5C. 合格者データ集計・閲覧
- 5D. マルチモーダル面接分析（Web Audio API）
- 5E. Stripe決済連携

### Phase間の依存関係

```
Phase 0 → Phase 1 → Phase 2 → Phase 3
                  │           → Phase 4
                  └─────────→ Phase 5（3-4と並行可能）
```
