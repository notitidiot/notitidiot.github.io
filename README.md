# notitidiot.github.io

ブラウザで使うアプリを置く場所です。アプリごとにフォルダを分けています。

| アプリ | アドレス | フォルダ | ブラウザの中で使う名前 |
| --- | --- | --- | --- |
| 頒布レジ | https://notitidiot.github.io/hanpu/ | [hanpu/](hanpu/) | Cache `hanpu-…`、IndexedDB `doujin-register`、localStorage `doujinPOS_…`、BroadcastChannel `hanpu-saved` |
| 資料板 | https://notitidiot.github.io/shiryoban/ | [shiryoban/](shiryoban/) | Cache・IndexedDB・localStorage・ロックとも `shiryoban…` |

いちばん上（https://notitidiot.github.io/）は、頒布レジに移るだけのページです。

## アプリを足すとき

同じアドレスの下のアプリは、ブラウザの中のデータの置き場所がいっしょになります。ぶつからないように、次を守ります。

- 1つのアプリに1つの場所（`/名前/`）。このリポジトリのフォルダと、別のリポジトリから公開するアプリとで、同じ名前を使わない
- いちばん上（`/`）にアプリやオフライン用の仕組み（Service Worker）を置かない。下にある全部のアプリにかぶさるため
- Service Worker とマニフェストの範囲（scope）は自分のフォルダだけにし、自分のファイルだけを扱う
- ブラウザの中に作る名前（Cache・IndexedDB・localStorage・sessionStorage・Cookie）は、アプリの名前で始める（例: `hanpu-…`）。ほかのアプリと同じ名前を使わない
- Release のタグも、アプリの名前で始める（例: `hanpu-pc`）
- 消すのは自分の名前のものだけ。`localStorage.clear()` や、名前を見ずに Cache を全部消すことはしない
- 足したら `_tools/collision_check.py` で確かめ、上の表に書き足す
