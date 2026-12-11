# 段階5「共有の板・AIコーチ」実装計画（Fable 作 2026-12-11、要点）

## 方針
- 答案の正本はいつもの `users/{uid}/essayDrafts`（sessionId・boardItemId・整数 rev）と `documents`（contentRev・boardLink）。授業中は essays に置かない（D9: 添削に出すまで数えない）。
- 画面が購読するのは板専用の写し: `sessions/{id}/board/state`（出題元ごとの許可リストで組む。relatedWeakness は写さない）、`boardTexts/{itemId}`、`boardComments/{id}`、`boardCoach/{itemId}`。講師だけの項目は `teacherOnly/board`。セッション本体には足さない。
- ルールは親セッションを get() して決める（文書が無くても購読が拒否されない）。書き込みは全部 API。インデックスの追加は無し（where+orderBy を書かない）。
- 書類「白紙から書き直す」は本物を空にせず essayDrafts（kind: documentRewrite）に書いて、最後に既存 PUT の経路で反映。「第N稿を一緒に直す」は開始時に versions へ before-session を残す。
- sessionId 付き下書きは5件上限の削除・数え方から外し、生徒の DELETE を断る。

## 同時編集（D12）
- 整数の版の確認（POST .../board/items/[itemId]/text、トランザクションで正本と写しを両方書く。409 で最新を返す）＋クライアントの3方向マージ（自前の純粋関数 text-merge.ts、差分は fast-diff 等の diff だけ使う）。
- 日本語変換中は入力欄に触らない。同じ所を同時に直したら打っている本人の文を残し、消えた側は teacherOnly/board に残して両方に知らせる。
  - 実装では、同じ所を同時に直したら手元の直しを当てたうえで相手が書き足した文も残す（打った文字は消えない。teacherOnly には置かない）。欄に「両方の文を残しました」と出す。核は board-text-sync.ts、検査は scripts/verify-board-sync.ts。購読できない画面（ルール未デプロイ・担当でない管理者）は3秒ごとの読み直しで追う。
- 前提: 本文を書く経路を1本に（content-store.ts / draft-store.ts）。PUT も baseRev を受け、boardLink がある間は版なしの保存を 409。
- 送信: 打ち終わり0.8秒・打ち続けても最長2秒ごと。60分で書き込み7,200程度。

## 途中の文へのコメント（D9）
- anchor: quote（80字）/ prefix / suffix（24字）/ start / rev。位置は表示のたびに探す（完全一致→空白無視→前後文脈→「この文は消されました」）。コメントは消さない。通知・チャットは出さない。

## AI コーチ（授業中）
- 既存の coach ルートの中身を essay-coach-turn.ts に切り出して共用。授業用 POST /api/student/sessions/[id]/coach。止めていれば 403（返事の保存直前にも確認）。本文と出題はサーバーが正本から読む。
- 正本は essayCoachThreads（sessionId・mode: lesson）、写しを boardCoach に。先生へのヒントは講師が見ているときだけ作り、teacherOnly/board に置く。

## 判定・報告・まとめへのつなぎ
- 判定AIに board（題・出題・最後の本文4,000字まで・講師コメント・コーチへの質問）を足し、boardItems[] を itemId で引く。板の項目があれば文字起こし無しでも判定する。
- 添削に出す: 講師用 submit ルートで reviewEssayCore を呼んで essays を作る（二重防止）。
- 生徒の報告に「授業で書いたもの」、指導のまとめの提案に板の要約。

## 順番（各段階で build とエミュレータ確認。ルールのデプロイは確認を取る）
0. studentView の購読（ルールを親 get() に、フックは張り直し）— 2026-12-11 実施
1. 本文の書き込みを1本に・整数の版
2. 板の土台（問題を出す→生徒に出る、面接は質問だけ）— ルール要。2026-12-11 実装（board/state、出題ごとに新しい id、類題 id は source.questionId）
3. 生徒が書く→先生に見える — 2026-12-11 実装（正本 essayDrafts/sb_{sid}_{itemId}・整数 rev、写し boardTexts/{itemId}。生徒は API で読み書き、講師は板の GET を3秒ごとに読み直す。boardTexts の購読ルールは講師も書く段階で足す）
4. 途中の文へのコメント — 2026-12-11 実装（boardComments/{id}、講師だけが書く・取り消す。位置は board-comment.ts の locateAnchor で表示のたびに探す。生徒は引用を押すとその文が選ばれる）
5. 同時編集・書類の項目 — 小論文の同時編集を 2026-12-11 実装（段階4より先。ユーザー「Google ドキュメントみたいにお互いのが見える」）。書類の項目も 2026-12-11 実装（一緒に直す: 正本は documents.content、writeDocumentContent が boardLink を見て写しも書く。boardLink は出している間だけ・3時間で失効。白紙から書き直す: essayDrafts kind documentRewrite、講師の「書類に反映」で置き換え。どちらも前の本文を版 before-session に残す）
6. AI コーチ（授業中）・止める・ヒント — 2026-12-11 実装（POST .../board/items/[itemId]/coach。正本 essayCoachThreads/sb_{sid}_{itemId}（sessionId・mode lesson）、写し boardCoach/{itemId}。プロンプトは board-coach.ts（問い返し・短く・見本の全文なし。ふつうのコーチのプロンプトは使わない）。止める印は board/state の coachPausedAt（3時間で切れる）。進行中の回で止めている間は /api/essay/coach と section-coach（生徒だけ）も 403。先生へのヒントは押したときだけ作り teacherOnly/board に置く。授業の会話は GET /api/essay/coach?topic= から外す）
7. 添削に出す・紙の答案を撮る — 作らない（2026-12-11 ユーザー「いらん」。類題は短い問題ばかりで正式な添削に載せる必要がない。紙の答案も不要）
8. 判定・報告・まとめ — 2026-12-11 実装（板のまとめ board-digest.ts（題・本文4,000字まで・講師コメント・コーチへの質問。ヒント・類題の解答例・弱点は入れない）を判定・報告書・振り返り・指導のまとめの案に渡す。板が無い回は今までと同じ指示文。録音が無くても台本と板があれば判定でき、書いた文から写した言葉は quoteSource: written で確かめる。小論文の本文は経験・志望を聞く問いの根拠にしない。生徒への報告に boardWork（書いた答案と講師のコメント、2,000字・10問まで）。計画の boardItems[]（問題ごとの判定）は作らず、台本の問いの判定に板を足す形にした）
9. オンラインの回・スマホの仕上げ（板は CallRoom の兄弟に置く。通話が切れても板を消さない） — 2026-12-11 実装（生徒の通話ページで、先生が出しているときだけ板を出す。広い画面は右、スマホは映像（38dvh）の下。スマホでは LiveKit の Start Audio が画面中央に固定で出て板に重なるので、映像の枠の中に出し、操作バーは1行で横に送る。AI コーチ・コメントの入力欄はスマホで16px（iOS の拡大を防ぐ））

## 決定（2026-12-11 ユーザー「いいよ」）
- 授業中の AI コーチは問い返し中心・短く・見本の全文は書かない。
- 先生が止めている間は、ふつうの小論文コーチ・書類コーチも止める（授業の進行中だけ）。
- オンラインの回: 講師の通話は今どおり別タブ、板はセッション画面の授業タブ。生徒は通話ページの中に板。
- ルール（studentView を親セッションで判断）は 2026-12-11 に本番へデプロイ済み。
