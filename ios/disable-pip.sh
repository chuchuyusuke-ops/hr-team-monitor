#!/bin/sh
# 小窓（ピクチャ・イン・ピクチャ）を外したアプリを作るときに、xcodegen の前に実行する。
# - バックグラウンドの audio をやめる（小窓のためだけに使っている）
# - Swift に NO_PIP を付ける（PipController.supported が false になり、設定にも出ない）
set -e
cd "$(dirname "$0")"
# Mac（BSD sed）でも Linux でも同じに動くよう perl で書き換える
perl -pi -e 's/UIBackgroundModes: \[bluetooth-central, audio\].*/UIBackgroundModes: [bluetooth-central]/' project.yml
perl -pi -e 's/^(        SWIFT_VERSION: "5.0")$/$1\n        SWIFT_ACTIVE_COMPILATION_CONDITIONS: "\$(inherited) NO_PIP"/' project.yml
grep -q 'UIBackgroundModes: \[bluetooth-central\]$' project.yml
grep -q 'NO_PIP' project.yml
echo "小窓を外しました（audio なし・NO_PIP）"
