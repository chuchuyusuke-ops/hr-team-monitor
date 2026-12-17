# キャラの絵を作る道具（badI〜badN）

```bash
python3 tools/chara/chibi.py out                       # SVG を書き出す（髪型・色は chibi.py の CHARAS）
node tools/chara/render.js out                         # PNG にする（Playwright）
python3 tools/chara/finish.py out badI,badJ,badK,badL,badM,badN   # 白ふち＋200×200 webp
```
できた `out/<key>_<1..5>.webp` を base64 にして `index.html` の `CHARA_IMG` に入れる。
