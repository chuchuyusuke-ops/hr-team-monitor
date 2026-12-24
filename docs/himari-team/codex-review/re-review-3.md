# 要修正｜ぴこは～と 1.2　第4回レビュー

**前回のB-1・B-2の再現手順は合格です。TestFlightでの実機確認前に、停止時の記録消失、終了時刻のずれ、非表示通知がない短時間の復帰を修正してください。** 特に、同じ約1分の記録が、停止から2.99秒後の返答では全63行保存され、3.01秒後の返答では1件も残らないケースを確認しました。

[前回の指摘](re-review-2.md) ／ [修正報告の第7項](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/docs/himari-team/fix-review/re-review-2-reply.md#L123-L131) ／ [差分 b494d36 → 5aad649](https://github.com/chuchuyusuke-ops/hr-team-monitor/compare/b494d36...5aad649) ／ [対象 7c4453c](https://github.com/chuchuyusuke-ops/hr-team-monitor/tree/7c4453c300f70751452723de0efcc436de4412eb)

## TestFlightで実機確認する前に直すこと

### 1　最優先　停止時の返答が遅いと、記録の全部または一部が消える

[停止処理](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L1888-L1912) ／ [返信の取り込み](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L960-L975) ／ [Swiftの記録バッファ](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/HeartRateManager.swift#L140-L144)

1. 0秒に記録開始。画面側で0、1秒の2行を作り、2.2秒で画面を離れる。心拍計はその後も受信し続ける。
2. 62.1秒に復帰。接続状態は確認済み、蓄積データは返答待ち。次の毎秒処理が来る前の62.2秒で停止する。
3. 0〜62秒に対応する同じ63行を、停止から2.99秒後、3.01秒後の2通りで返し、保存先を読み直す。

| 返答まで | 画面の表示 | 保存結果 |
|---|---|---|
| 2.99秒 | 記録を保存しました | 63行。最終行は62秒、152 bpm |
| 3.01秒 | 記録が短すぎたので保存しませんでした | 0件。遅れて同じ記録の返信を返しても復元されない |

離れる前に3行ある場合も、3.01秒後の返信では先頭3行だけを保存して成功と表示しました。待機を3秒で終える処理自体は動いていますが、そこで `finishing` を外すと遅着分の受け先がなくなり、受信済みの行数だけで短すぎると判定しています。

**別の再現条件**　前の停止結果を待つ間に次の記録を開始し、もう一度画面を離れて戻る。新しい記録の空の返信を先に返し、前の63行を停止の0.6秒後に返すと、前の記録は3行だけでした。前の返信を先に返した対照試験では63行です。`since` で記録を選ぶ前に共通の `samplesPending` を解除し、別の記録の返信でも `finishDone` が動きます。

**修正依頼**　画面の待ち時間は3秒を上限に維持し、記録ごとに保存の完了を管理してください。停止時にSwift側でその記録の受信分を確保し、次の記録開始で消さず、対応する記録の返信だけで確定する方法が考えられます。未受信の間は「取り込み待ち」とし、短時間記録として削除したり、全件保存できたと案内したりしないでください。返答が戻らない場合も、確保済みのデータは残し、未完了だと分かるようにしてください。

**合格条件**　2.99秒、3.01秒、次の記録の返信が先になる場合で同じ63行が元の記録に一度だけ残る。次の記録と混ざらず、停止後の心拍は前の記録に入らない。実際に短時間で終了した記録の扱いは維持する。

### 2　高　復帰直後に停止すると、62秒まで記録があるのに「2秒」と表示する

[毎秒の終了時刻更新](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L1843-L1856) ／ [一覧](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L1979-L1982) ／ [詳細](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L2301-L2305)

0、1、2秒の3行を記録後、画面を離れて62.1秒に復帰し、62.2秒に停止。62.4秒に全件を返すと63行が保存され、最後は62秒の152 bpmでした。しかし `end - start` は2,000ミリ秒で、一覧は「2秒 ・ 1人」、詳細も「2秒」です。返信が停止前に届いた場合にも再現しました。停止前に毎秒処理が一度動いた場合は「1分2秒」でした。

**修正依頼**　停止ボタンを押した時刻を終了時刻の基準として確定し、待機した3秒を練習時間に含めないでください。丸めた最終行と終了時刻の整合も[バックアップ復元時の判定](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L2207-L2214)に合わせてください。停止前後どちらの返信順でも、一覧・詳細・保存データで約1分2秒になることを確認してください。

### 3　高　非表示通知が届かない短い復帰で、前の心拍168を再記録する

[Swiftからの復帰通知](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/WebViewController.swift#L75-L79) ／ [画面の表示状態](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L1599-L1603) ／ [保留と復帰処理](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L931-L955) ／ [毎秒の判定](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/index.html#L1825-L1853)

1. 0秒に171を記録。0.05秒に画面を離れ、0.20秒に通常復帰して同期完了。0.90秒に168を受け、1秒に記録する。
2. 2回目は画面の非表示通知を省略し、その間に接続番号が0から1へ変わったとする。2.99秒にSwiftからの `__appResumed()` だけを呼ぶ。
3. 3秒の記録処理の後、3.11秒に新しい接続番号1と過去の実測分を返す。3.94秒に新接続の103を受け、4秒で記録。

| 時刻 `[0,1,3,4]` | 保存された値 |
|---|---|
| 復帰通知のみ | `[171,168,168,103]` |
| 2回目も非表示通知あり | `[171,168,null,103]` |

復帰通知のみでも新しい問い合わせは送られます。ただし、前の毎秒処理から2.5秒以内では保留が始まらず、`resumedAt` が前回の0.20秒のままです。0.90秒の168を今回の復帰後に受けた値として使い、後から訂正できません。間隔2.500秒でも誤記録、2.501秒では欠測になりました。この通知順が実機でどの程度起こるかは未確認です。

**修正依頼**　Swiftからの独立した復帰通知でも、前回の復帰時刻を判定に使い回さないでください。例えば、画面を離れた事実をSwift側でも管理し、同じ復帰の二重通知と別の復帰を区別します。接続継続が確認できるまで前の値は保留し、今回の復帰後に届いた実測は記録してください。通常復帰と重複通知の際に、継続中の正しい値を失わないことも確認してください。

## 報告「7」の6項目への回答

| 確認箇所 | 判定と実測 |
|---|---|
| 1　holdAll・releaseHold・nativeResume・tick | 通常の離脱、返信なし、Bluetooth全体の通知のみ、片方だけ返答なし、古い問い合わせへの返答では、未確認の値を再使用しませんでした。非表示通知なしの例外は上記3です。 |
| 2　mergeSamples・lateHr | 遅着、重複、同じ秒の異なる値を試し、時刻は昇順、同じ秒は1行、既存の165は維持。空欄に届いた127は1回だけ入りました。停止済みの記録に対する例外は上記1です。 |
| 3　useNewest | 確認済みの接続番号より古い通知は現在値に戻らず、測った秒の空欄だけに入りました。新しい接続の132も現在値に反映されました。 |
| 4　fillHeld | 1秒以内という方針で妥当です。記録する秒の時点で受信済み、同じ接続、受信から5秒以内という条件を維持してください。保留行の作成から1.000秒後は150、1.001秒後は欠測。旧接続の150しかないときは0.4秒後でも欠測でした。 |
| 5　toggleRec | 3秒の待機上限は機能。保存完了の判定と終了時刻は上記1・2の修正が必要です。 |
| 6　Swiftのseq・link・t | [問い合わせ番号](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/HeartRateManager.swift#L79-L85)、[切断時の接続番号](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/HeartRateManager.swift#L182-L186)、[実測時刻と通知](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/HeartRateManager.swift#L216-L223)、[返信のsince・seq](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/7c4453c300f70751452723de0efcc436de4412eb/ios/Sources/WebViewController.swift#L95-L106)を確認。蓄積データと即時通知で同じミリ秒時刻と接続番号を使う点は妥当です。 |

## 前回の再現手順と回帰確認

- **B-1**　1.5秒に復帰し、5.1秒まで返信を遅延。時刻 `[0,2,3,4,5,6]`、A `[171,null,null,null,null,103]`、B `[126,130,131,132,133,134]`。毎秒処理を秒ちょうどと3ミリ秒後の両方で試し、一致しました。返答がまったくないときも12秒まで欠測のまま記録が進み、再問い合わせを確認しました。
- **B-2**　新接続の132を2.49秒で受けると `[171,132,132,103]`、2.50秒と2.80秒では `[171,132,103]`。初回受信、2台同時、接続継続、毎秒処理の先行、蓄積データが状態通知より先に届く順序も確認。新しい心拍がない場合は `[171,null,103]` です。
- **WebとBluetooth全体の停止**　Webの初回追加・同じ機器の再追加・復元後の手動接続で、切断後の自動再接続は各1回、記録は `[171,null,null,103]`。アプリ画面相当でも2台ともBluetooth停止時に数値が消えました。小窓のSwiftファイルは前回から変更なしです。
- **対象と方法**　実装は [e675a95](https://github.com/chuchuyusuke-ops/hr-team-monitor/commit/e675a950a0bdc8aa3da20601a75bfb73050cfa9d) と [5aad649](https://github.com/chuchuyusuke-ops/hr-team-monitor/commit/5aad649ba595c128cc25949bb28078e2d6995a3c)。先頭の7c4453cは報告書の追加のみ。Chrome 159で対象の画面とJavaScriptを使い、時刻、Bluetooth、iOSの通知と購入状態を模擬しました。停止後にIndexedDBを読み直し、時間は一覧・詳細も確認しました。Claude Codeの全テストの追試ではありません。
- **ビルド**　[確認実行 #52](https://github.com/chuchuyusuke-ops/hr-team-monitor/actions/runs/51539085052) の対象は5aad649。ログで `UPLOAD: no`、`ARCHIVE SUCCEEDED`、`EXPORT SUCCEEDED` を確認しました。

## 後でよいこと

上記の修正後、TestFlightでiPhoneの画面ロック・着信・通知センター・短いアプリ切り替えを試し、2台のうち片方だけが切れた場合と、長時間離れて戻ってすぐ停止した場合を確認してください。小窓のBluetoothオフ・オン、iPad、VoiceOver、iCloud実同期、購入と復元も実機確認の対象です。今回のブラウザ試験では未確認です。

次の報告には、上記3件の差分、停止時刻と返答時刻、保存した時刻・心拍・終了時刻、一覧・詳細の表示、送信なしの確認ビルド結果を添えてください。オーナーの承認までマージと配布は保留してください。
