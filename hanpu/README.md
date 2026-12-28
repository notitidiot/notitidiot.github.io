# 頒布レジ

同人イベントで頒布するときのレジ。iPhone・iPad のホーム画面に追加して使います。

https://notitidiot.github.io/hanpu/

使い方: https://notitidiot.github.io/hanpu/guide/

家の Windows PC で開く PC 版（`Hanpu.exe`）: [ダウンロード](https://github.com/notitidiot/notitidiot.github.io/releases/download/hanpu-pc/Hanpu.exe)・[使い方](https://notitidiot.github.io/hanpu/guide/#pc)

## ホーム画面に追加する

1. Safari で上の URL を開く
2. 共有ボタン →「ホーム画面に追加」
3. ホーム画面のアイコンから開く（一度開けば、電波がなくても開けます）

## データ

- データはそれぞれの端末の中に保存されます（人どうしで混ざりません）
- ホーム画面のアイコンを削除すると、データも消えます。控えはメニューの「バックアップ」で書き出し、「バックアップから復元」で戻します
- イベントひとつ分（売上・挨拶回りを含む）は、イベントの編集画面の「このイベントを書き出す」で書き出し、イベントを作る画面の「ファイルから読み込む」で戻します
- iPhone・iPad では、ホーム画面のアイコンの絵は追加したときのままです。新しい絵にするには追加し直します（先にバックアップを）

## 作り方

- `src/doujin-register.jsx` … アプリ本体
- `src/guide/` … 使い方ページと画像（`guide/` に写す）
- `pc/` … 家の PC で開く版（Windows の exe）。同じ `src/doujin-register.jsx` から作り、同じ Wi-Fi の iPhone・iPad とデータを渡し合う。くわしくは [pc/README.md](pc/README.md)
- `index.html`・`scan.js`・`manifest.webmanifest`・`sw.js`・`icon-*.png`・`guide/` … 公開しているファイル（`tools/build.sh` で作る。このフォルダがそのまま上のアドレスになる）
- `tools/site.json` … 公開先の URL とリポジトリ。使い方ページのアドレス・問い合わせ先と、動作チェックの置き場所はここから決まる
- `tools/build.sh` … 公開するファイルを作り直す（アイコンも含む）
- `tools/pwa_checks.py . 390x844 /hanpu/` … ブラウザで開いて、アイコン・オフライン・自動保存・空で始まること・使い方ページを確かめる
- `tools/app_checks.py 390x844` … 確かめ用のデータを入れてから、会計・売上・商品・イベント・挨拶・バックアップなど、ひと通りの操作を確かめる（iPad は 820x1180・1180x820）
- `tools/event_checks.py 390x844` … 日付を消すボタン・カレンダーに追加・イベントごとの書き出しと読み込み・バックアップの文字化け・画面のいちばん上の色などを確かめる（iPad は 1180x820、パソコンは 1440x900）
- `tools/set_checks.py 390x844` … イベントの複製や、別のイベントからのセットの追加で、セットの中身・値段・在庫のつながりが切れないかを確かめる（iPad は 1180x820）
- `tools/fix_checks.py` … 前に見つかって直した不具合が、また出ていないかを確かめる（サークルの登録・セットの中身・カート・並べ替え・保存・祝日・PC の低い窓など）
- `tools/share_checks.mjs` … 端末どうしでデータを合わせるところ（売上が消えない・2 重にならない）を確かめる。画面は使わない
- `tools/link_checks.py <PC 版の実行ファイル>` … PC 版の本物とつないで、QR の読み取りから受け渡しまで通しで確かめる
- `tools/ios_checks.py` … iPhone・iPad の Safari（Mac のシミュレータ）と PC 版をつないで確かめる（GitHub の Mac で動かす）
- `tools/guide_checks.py 390x844` … 使い方ページの項目の切り替え・前へ／次へ・画像・はみ出しなどを確かめる（iPad Pro は 1024x1366・1366x1024、パソコンは 1440x900）
- `tools/guide_shots.py` … 使い方ページの画像を撮り直す（説明用のデータを入れたアプリの画面）
- `tools/guide_shots_pc.py <PC 版の実行ファイル>` … 「PC で集計」の画像を撮り直す（PC 版の本物とつないで撮る）
- `tools/make_licenses.py LICENSES.txt` … PC 版に入っている部品のライセンスを 1 つにまとめる
