# Heartレートモニター

Bluetoothの心拍計を何台もつないで、1つの画面でまとめて見られるWebアプリです。インストール不要で、ファイルは `index.html` 1つだけです。

## 対応する心拍計
Bluetoothの標準規格（Heart Rate Service 0x180D）で心拍を送るもの。
Amazonで買える安い胸ベルト（COOSPO・Magene・CooSpoなど「Bluetooth / ANT+ 対応」と書かれたもの）、Polar H10・H9・Verity Sense、Garmin HRM-Dual、Wahooなどが使えます。
※ ANT+ だけの機種は使えません。

## 使い方
1. HTTPSのページで開きます（GitHub Pagesなど）。`file://` のままではBluetoothが使えません。
2. 「＋ 心拍計を追加」を押し、一覧から1台選びます。台数分くり返します。
3. 名前をタップすると、選手名・最大心拍数・年齢を設定できます（ブラウザに保存されます）。
4. 「記録開始」から「記録停止」までを1秒ごとに記録し、「CSV保存」でExcel用のファイル、「集計」で平均・最大・ゾーンごとの時間を見られます。

## 動くブラウザ
- Android・Windows・Mac・ChromebookのChrome / Edge：使えます
- iPhone・iPad：Safariでは使えません。「Bluefy」ブラウザを使ってください

## 同時に使える台数
同時にBluetooth接続できる台数は端末ごとに上限があります。目安はAndroidで7台前後、PC（Windows・Mac）で7〜10台です。
それ以上の人数を見るときは、端末を分けるか、ANT+受信機（USBスティック）を使う方式を検討してください。
