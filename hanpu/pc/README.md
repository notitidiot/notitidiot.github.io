# 頒布レジ（PC 版）

家の PC で開く頒布レジ（Windows 10・11）。画面は iPhone・iPad と同じもので、`Hanpu.exe` をダブルクリックで開きます。インストールは要りません。

[ダウンロード](https://github.com/notitidiot/notitidiot.github.io/releases/download/hanpu-pc/Hanpu.exe)・[使い方](https://notitidiot.github.io/hanpu/guide/#pc)

## iPhone・iPad とデータを渡し合う

1. PC: メニュー →「iPhone・iPad とつなぐ」で QR を出す（最初だけ Windows の確認が出るので「許可」）
2. iPhone・iPad: 頒布レジの メニュー →「PC とつなぐ」で QR を映す（次からは QR なしでつながる）
3. 「PC へ渡す」「PC から受け取る」を選び、イベントに印を付けて渡す

- 売上は両方の分が合わさる。何度渡しても 2 重にならず、向きをまちがえても消えない
- 商品の値段などは、前に受け渡してから変えた方になる。両方で変えていたら、どちらにするか聞く
- 同じ Wi-Fi の中で、端末どうしが直接つながる（間にサーバーは無い。流れる物は暗号化される）
- QR を読んだ端末だけがつながる。「QR を作り直す」で、今までに読んだ端末をつながらなくできる

## データの場所

`%APPDATA%\jp.hanpu.desktop\`

- `data.json` … 今のデータ
- `backup\` … 控え。その日の最初に変わる前の物（30 日分）と、受け取る直前の物（20 個）。メニューの「バックアップから復元」で戻せる
- `link.json` … つなぐときの合言葉と証明書

## 作り方

- `build.bat` … このフォルダに `Hanpu.exe` を作る（Node.js・Rust・Visual Studio Build Tools が要る）
- `src/main.rs` … 窓・ファイルの保存・外のページを開く
- `src/store.rs` … データのファイルと控え
- `src/link.rs` … iPhone・iPad との直接の通信（WebRTC のデータチャネル。str0m）
- 画面は `../src/doujin-register.jsx`（`../tools/build_pc.js` が 1 枚にまとめる）。PC 版だけの動きは `DESK` で分けてある
- `../tools/make_pc_icons.py icons` … アイコン
- `../tools/link_checks.py <実行ファイル>` … PC 版の本物とブラウザの頒布レジをつないで、読み取りから受け渡しまで通しで確かめる
- `../tools/share_checks.mjs` … データを合わせる決まりを確かめる
- GitHub では `.github/workflows/hanpu-pc.yml` が Windows で作って確かめ、下書きの Release に置く

## 新しい版を配る

`tauri.conf.json` と `Cargo.toml`（と `Cargo.lock` の hanpu）の `version` を上げて main に入れる。GitHub が作って確かめ、通ったら公開の Release（`hanpu-pc`）を入れ替える。使い方ページのダウンロードはいつもここを指すので、ページは直さなくてよい
