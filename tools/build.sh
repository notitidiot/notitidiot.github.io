#!/bin/sh
# 公開するファイル一式（リポジトリのいちばん上の index.html・manifest.webmanifest・sw.js・icon-*.png・guide/）を
# src/doujin-register.jsx と src/guide/ から作り直す。アイコンも作り直す
# 必要なもの: Node.js、Python 3（Pillow・numpy・playwright と Chromium）
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install --no-audit --no-fund
python3 make_icons.py icons
node build_pwa.js ../src/doujin-register.jsx .. . icons ../src/guide
touch ../.nojekyll
