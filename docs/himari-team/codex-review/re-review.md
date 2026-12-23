# ぴこは～と 1.2　6件の再レビューとClaude Codeへの依頼

**判定　5件は前回の指摘に対応済み。1番の記録精度は再修正をお願いします。** 更新版のマージと配布は保留を推奨します。現時点ではアプリの変更、マージ、配布、掲載情報の更新は行っていません。

[前回の6件](README.md) ／ [修正差分](https://github.com/chuchuyusuke-ops/hr-team-monitor/commit/fbbeee8e42f3db8003cef96ee189190d0f286c25) ／ [修正報告と画像8枚](https://github.com/chuchuyusuke-ops/hr-team-monitor/tree/698fee21b42889bf9b00ebc8ac4a1df863ae08af/docs/himari-team/fix-review)

- 対象は `main` の `558e7ec` から分岐した `claude/fix-review-1.2`。実装は `fbbeee8`、その後の `698fee2` は報告と画像だけです。ひまりちゃん、選手16人の画像、課金条件、保存形式に変更はありません。
- [ビルド45](https://github.com/chuchuyusuke-ops/hr-team-monitor/actions/runs/51254176336) はTestFlightへのアップロード成功。今回の6件の修正は含まれません。Apple側の配布・審査状況は未確認です。
- 修正版の[送信なしの確認実行 #47](https://github.com/chuchuyusuke-ops/hr-team-monitor/actions/runs/51288467091) は全体が failure です。[1回目](https://github.com/chuchuyusuke-ops/hr-team-monitor/actions/runs/51288467091/job/158433340973)・[2回目](https://github.com/chuchuyusuke-ops/hr-team-monitor/actions/runs/51288467091/job/158443353153) ともジョブは cancelled、runner_id は 0、実行ステップは0件でした。原因は特定できず、Swiftのコンパイル結果も出ていません。
- **注意**　現在の [testflight.yml](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/.github/workflows/testflight.yml#L14-L44) は、対象ファイルを含む main への push で送信が走る設定です。オーナーの承認前にマージしないでください。

## 再レビュー結果

| 前回の指摘 | 判定 | 今回確認したこと |
|---|---|---|
| 1　心拍の再記録 | 要再修正 | 通常の再接続では直っています。Webの再追加・復元、iOSの短いバックグラウンド復帰に漏れがあります。小窓にも確認点があります。 |
| 2　横向き | 対応済み | 568×320のアプリ相当、非対応Web、最後の選手を外した記録中の3画面で操作の重なりが解消。左が記録、右がタイマーの配置を推奨します。 |
| 3　Bluetooth案内 | 対応済み | 権限なし・オフ時は検索中の表示を消し、理由と対処を表示。候補を消去し、オンで検索表示に戻ります。Swiftも検索中なら再開する実装です。 |
| 4　選手設定 | 対応済み | 保存後に再度開き、年齢3・名前とキャラ変更・写真削除の後にキャンセル／Esc相当で閉じても保存済みの設定を維持しました。 |
| 5　名簿 | 対応済み | 追加成功がダイアログ内に表示されます。保存失敗を模擬すると前の名簿と入力中の名前・年齢・キャラを保持しました。 |
| 6　記録案内 | 対応済み | 0人では開始せず、最後の選手を外しても停止でき、既存データが保存処理に渡りました。[きろく](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L1834)と[サポート](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/support.html#L14-L20)の開始条件、iCloud同期の例外を確認しました。 |

## 1　次の修正で優先すること

### A　Webで同じ心拍計を付け直すと、古いタイルが切断通知を受け取る

[削除・手動再接続](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L1033-L1054) ／ [接続と通知登録](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L1423-L1472) ／ [起動時の復元](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L1507-L1525)

1. 心拍計Aを追加し、画面から外す。同じ BluetoothDevice オブジェクトを再選択して記録開始。171 bpmを受信し、1回記録してから切断する。
2. 模擬試験では機器側が未接続でも新しいタイルの connected は true のまま。次の記録は `[171, 171]`、表示も「測定中」のままでした。新しいタイルの自動再接続も始まりません。
3. 別の経路でも再現します。前回の心拍計を getDevices で復元し、広告受信前にタイルの「再接続」を押す。接続できた後、171受信 → 切断で同じ結果です。

**原因と依頼**　再追加時は device._hrListener が残り、既存の関数は削除済みの選手を参照します。復元直後の手動接続は attachDevice を通らず、切断通知の登録自体がありません。全経路で接続前に現在の選手に対して切断通知を1回だけ登録し、削除時に古い通知・再試行を解除してください。古い接続から遅れて届いた通知も無視してください。

**合格条件**　上の2経路とも切断直後から欠測、自動再接続は1系統だけ。新しい103が来るまで171・RR・Z5を再表示、再記録しないこと。通常の初回追加と手動再接続も再確認してください。

### B　iOSで画面を離れた間に切断から再接続まで完了すると、復帰時に欠測にならない

[バックグラウンド中の通知](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/WebViewController.swift#L131-L143) ／ [同期](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/HeartRateManager.swift#L72-L79) ／ [受信](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L846-L860) ／ [復帰と記録の取り込み](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L916-L953) ／ [毎秒の記録](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/index.html#L1705-L1727)

1. 0秒に171 bpmを受け取り記録。アプリを離れ、その間に切断・再接続。新しい心拍がないまま3秒で戻る。4秒に103 bpmを受け取る。
2. バックグラウンド中は画面へのイベント送信を省略します。復帰時に poweredOn と connected、取得済みの0秒のサンプルだけを渡して模擬しました。
3. 時刻 `[0, 3, 4]` に対し実際は `[171, 171, 103]`。期待値は `[171, null, 103]`。3秒時点ではRRも残り、「測定中」とZ5に戻ります。

**依頼**　Swift側で機器ごとに切断の発生を記憶し、復帰同期で同じ接続の継続か、接続し直したかを判別できるようにしてください。例えば、切断時に更新する接続番号を同期時と受信時に渡す方法があります。復帰直後の記録が同期結果に先行する場合も確認してください。通常の復帰で有効な計測を消さず、裏で受信した正しいサンプルを残してください。

### C　iOSの小窓にBluetooth全体の停止も伝える

[Bluetooth状態変更](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/HeartRateManager.swift#L141-L146) ／ [小窓への通知](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/WebViewController.swift#L62-L65) ／ [小窓の保持値](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/PipController.swift#L105-L119) ／ [描画](https://github.com/chuchuyusuke-ops/hr-team-monitor/blob/fbbeee8e42f3db8003cef96ee189190d0f286c25/ios/Sources/PipController.swift#L383-L392)

機器別の切断時は小窓の値も正しく消えます。一方、Bluetoothオフ等で機器別の切断通知がない場合、全体の bt イベントだけでは小窓の onState が呼ばれず、最終受信から最大約5秒は古い心拍を表示し得ます。これはコードからの指摘です。Bluetoothが使えなくなった時点で小窓も無効化し、機器別の通知が来ない場合と両方来る場合を試してください。

## 使いやすさとデザインの提案

以下は提案です。今回の記録精度の修正と分けて扱ってください。

- **横向きの左右配置は維持。** 0人でタイマーだけが動くときは、押しても始まらないピンクの「記録開始」が一番目立ちます。左枠は「接続すると記録できます」と控えめに表示し、心拍計の追加を主な操作にする案を推します。非対応Webでは「⚙ 設定 → デモで試す」へ誘導できます。記録中は0人でも「停止」を今の位置に残します。
- **ひまりちゃんと16人は現状維持。** 眠りの表情に「信号待ち」と数値なしを添える表現は分かりやすいです。写真なしの薄紫背景 `#DDD5F0` に対し、信号待ちの文字 `#B06A00` はコントラスト比が約3.0対1。文字だけ `#774500` にすると約5.6対1になり、小さいタイルでも読みやすくなります。
- **名簿の成功表示は短く。** 390px幅の画像では「人）」だけが折り返されています。「✓ テスト一郎を追加しました」とし、人数は名簿の見出しに置くと読みやすくなります。
- **案内の補足。** アプリ版の未購入時は「記録開始」で購入案内を開くため、サポートに「アプリ版の練習記録は有料機能です」を添えると親切です。Bluetooth の unknown は検索開始前なので「準備中」と表示する案もあります。
- **0人と受信0件の違い。** タイルが1枚でもあれば全員信号待ちのまま開始できます。3回とも欠測でも保存処理に進むことを確認しました。練習メモを残せるよう、停止時に「心拍データはありません。練習メモを残せます」と伝える案です。自動削除や課金条件の変更は求めません。

## 確認方法と再提出のお願い

対象の index.html から該当関数を取り出し、時計、Bluetooth、画面部品、保存先、iOSからのイベントを模擬して実行しました。通常の切断通知ありではWeb・アプリ相当とも1秒で復帰すると `[171, null, null, 103]`、6秒では171と103の間はすべて欠測でした。アプリ相当で初回心拍なし、切断を伴わない connected の重複も確認しました。画面は提出された画像8枚とCSSで確認しています。今回、ブラウザでの再描画・タップ操作、Swiftのビルドと実機、VoiceOver、iCloud実同期、実購入は未検証です。

次回は修正用ブランチでの差分、A・Bの時刻と記録配列、Cの小窓の確認結果、送信なしのiOSビルド結果、実機で未確認の項目を添えてください。既存の選手設定、名簿、記録と購入条件を維持し、マージ・配布はオーナーの判断を待ってください。
