# 講師セッション画面 次期機能 実装計画（2026-12-11）

見本: https://claude.ai/artifact/69chXSa5N5bweUAnJMrAFr
計画の原案は Fable。出荷順は「課題 → 指導のまとめ → 判定AI → 生徒レポート → 共有ボード」。各段階は単独で本番に出せる。

## 済んでいること
- 1a 自動保存（c04bf5a）、1b 準備・授業・振り返りタブ（cb0e955）
- 生徒が `sessions/{id}` を丸ごと読めた穴をふさいだ（04b5702 / 8f3e535）。生徒は `sessions/{id}/studentView/live`（録音の状態の写し）だけを読む。**講師専用の新データはセッション文書に置かない**（置けば生徒向け API の除外漏れがそのまま漏洩になる。置く場合も sanitize の許可リストで）

## ユーザーの決定
| # | 決定 |
|---|---|
| D1 | 生徒がセッション本体を読める穴を先にふさぐ → 済 |
| D3 | 課題に出す「生徒本人の文」は**必須**。AI の指摘文で代用しない |
| D9 | 授業中の答案は既定で保存だけ。講師が「添削に出す」を押したときだけ数える。**書いている途中の文にも講師がコメントを付けられる** |
| D12 | 書類を一緒に直すときは**講師も生徒も打ち込める**。→ 版の確認（409）だけでは二人で打つと衝突し続ける。**同時編集の設計（欄・段落単位の分担、または操作の合成）が段階5の前提** |
| D11 | 面接の質問への答えは口頭のみ。判定AIが文字起こしから拾う |
| その他 | Fable のおすすめどおり（指導のまとめは生徒1人に1枚・講師間で共有、生徒に見せる判定は引用と助言のみで理由・時刻は出さない 等） |

未決: D2（生徒が自分の `users/*/weaknesses` をクライアントから書けるルール。講師の上書きも書き換えられる）、生徒の一文を講師が直したとき次の提出で上書きするか。

## 前提（全段階に効く）
- `writeSessionField` は sessions 固定。別文書は同じ形の兄弟関数（トランザクション内で staleVersion → 書く → 版を返す）。画面は `useVersionedField` / `versionedSave`。
- 弱点DB: 段階の点は `recentHits`（0/1、最大5、古い順）。旧レコードと `source: "lesson"` には無い → 「記録なし」と出す（空の点5つは「5回とも指摘なし」に見える）。`lastExample` は AI の指摘文。`toDoc`/`fromDoc` は知らない項目を落とし、`mergeGroup` は統合元の文書を消す。
- 録音後の処理は `SessionLifecycleBar.tsx` が画面から呼ぶ（merge-transcriptions → extract-reflection）。オンラインの回も同じ部品。画面を閉じると走らないので、各カードに「作る」ボタンを常設する。
- 片側録音（transcribe-recording）は全発話を teacher として保存。extract-reflection は 12,000 字で切っている（判定AIでは写さない）。
- `/api/documents/[id]` PUT に版の確認が無い。`essay-drafts` は5件を超えた古い下書きを消す。
- ルールとインデックスは push で出ない。新しい保存先の日付は ISO（sessions 系）。`users/*/weaknesses` に足す日付は Timestamp（Date）。

## 段階1: 課題（表示・編集・生徒本人の文）
- 型 `WeaknessRecord` に `displayName?` / `stageOverride?: { stage, setBy, setAt }` / `hiddenAt?` / `teacherUpdatedAt?` / `studentQuote?: { text, essayId?, at }`。`effectiveWeaknessStage(w)`（上書き優先）。
- `weakness-store.ts`: `fromDoc` で読む。**講師の項目は、文書 ID が `before.docIds` に無いとき（統合先・ID 作り直し）だけ書く**（提出の読み→書きの間に講師が直すと古い値で上書きされるため）。`updateWeaknessTeacherFields` はトランザクション + `update()`（消えた文書を蘇らせない。消えていたら「読み込み直す」）。`addLessonWeakness` を debrief/weakness から切り出して共用。
- `analyze.ts` `mergeGroup`: 講師の項目を引き継ぐ（表示名・上書きは新しい方、非表示は全件が非表示のときだけ）。`bump()` は触らない。表示名は集計キーにしない。
- 生徒本人の文: 添削のたびに repeatedIssues ごとに決める。(1) 指摘文中の「」の引用で `ocrText` に部分一致するもの → (2) 既存の逐語データ（languageCorrections.original 等）→ (3) それでも無い分だけ小さな別呼び出しで抜き出す。**`ocrText` に一致しない文は保存しない。失敗しても添削は落とさない。弱点の保存より前に await。** 既存の弱点は次の提出まで空（埋め直しは本番書き換え＋AI費用なので要確認）。
- API: GET `/api/admin/students/[id]/weaknesses`、PATCH `.../[weaknessId]`（baseUpdatedAt、409）、POST（追加。確定操作）。
- 画面: `SessionWeaknessPanel`（準備: 全体 / 授業: compact）。
- 検証: `verify-weakness-records.ts` に講師項目の保持（加算・統合・ID 作り直し後）と count +1 だけを足す。エミュレータで読み→更新→保存。`recentHits` 空は「記録なし」。
- 段階の名前の対応: 重要=critical / 注意=warning / 改善中=improving / 解決=resolved。上書きはこの4つから選ぶ。上書きが効くのは講師の画面（このパネル・後でアラートと台本生成）だけ。生徒の画面は計算どおりのまま。
- 生徒本人の文を付ける経路: まず小論文の添削（`/api/essay/review`）だけ。面接・宿題・講座・ちょこ添削（`updateWeaknessRecords` の残り5か所）は引用が無いまま動き、画面では「本人の文はまだありません」と出す。面接は文字起こしから同じ規則で後から足す。
- 講師が「生徒の一文」を直した場合: 次の提出で新しい本人の文が取れたら置き換える（講師の直しは表示名・段階・非表示だけを残す）。未決なら従う。
- 広げない: アラート・生徒詳細の読み替えは別コミット。

- 失敗時: 一覧の読み込み失敗は「読み込めませんでした・もう一度」を出す（空の一覧に見せない）。PATCH の 409 は「読み込み直す」。

## 段階2: 指導のまとめ
- `users/{uid}/coachingSummary/current`（canDo / nextSteps / workedWell / didNotWork / lessonHistory[]、fieldVersions）、`versions/{autoId}`、`proposals/{sessionId}`（basedOnVersions、triedMoves、status、truncated）。Admin SDK のみ。
- API: GET/PATCH まとめ（1欄 + baseUpdatedAt）、POST propose、POST apply（版確認→旧版を versions へ→書く）、GET versions、POST restore。
- AI: canDo/nextSteps の書き直し案、lessonHistoryEntry（今回分のみ・追記）、triedMoves（引用つき）、changeReasons。**workedWell/didNotWork は AI に書かせない**（講師が triedMoves から入れる）。messages.parse、effort medium、max_tokens 12000。
- リスク: 提案後の手直しを反映で消す → basedOnVersions で 409。文字起こしを黙って切る → truncated を保存して出す。

## 段階3: 判定AI
- `sessions/{id}/teacherOnly/judgment`（status、ai、edits、verdict は ok|partial|ng|not_asked|unknown、questions[].text は判定時の写し、truncated、speakerSeparated）。
- 時刻は AI の数字を使わず、返った発話番号から segments[].start を引く。引用が発話に無ければ quoteVerified: false。再生成は ai だけ置き換え edits は残す。全文を渡し、上限超えは truncated と unknown。片側録音は話者不明。
- 評価スクリプト（合成3件）: not_asked / 長文後半の判定 / 引用の実在。

## 段階4: 生徒レポート
- `sessions/{id}.sharedReport`（サーバーだけが書く写し。組み立ては許可リスト方式）、`todoChecks: { [todoId]: ISO }`（送り直しで消えない）、`ActionItem.id`。
- POST share-report（not_asked / unknown を落とす。理由・時刻は載せない）、POST todos/[todoId]（生徒本人のみ）。
- 旧形式の読み分け（sharedReport → sharedSummary → summary）を1関数に。

## 段階5: 共有の板・AIコーチ
- `sessions/{id}/board/state`（activeItemId、items、coach）、`board/live`（生徒の表示用写し。正本ではない）。回答の正本は essayDrafts / documents に sessionId・boardItemId を付ける。**sessionId 付きの下書きは5件上限の削除から外す**。
- 書類 PUT に版の確認を足す。**講師も打ち込む（D12）ため同時編集の設計を先に決める**。
- 講師の「書いている途中の文へのコメント」（D9）: 範囲（文字オフセット + 引用）でコメントを付け、生徒画面にすぐ出す。
- コーチの停止はサーバーで確認して断る。生徒側に「先生にも見えます」を常時表示。
- read ルールは assertSessionAccess と揃える（担当 admin のライブ表示が空にならないように）。ルールは push より先に出す。
