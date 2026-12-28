// ホーム画面に追加して使う版（PWA）の一式を作る。
// node build_pwa.js <app.jsx> <出力フォルダ> <harness フォルダ> <アイコンのフォルダ> [使い方ページのフォルダ（または .html）]
//   harness: esbuild と react@18.3.1 / react-dom@18.3.1 を npm で入れたフォルダ
//   アイコン: make_icons.py の出力
// 出力: index.html（React とアプリを中に入れた1枚）/ manifest.webmanifest / sw.js（オフラインで開けるように）/ アイコン
//       / scan.js（PC とつなぐときに QR を読む部品。使うときに初めて読み込む）
//       / guide/（使い方ページ。index.html と画像をそのまま写す。ページの {{SITE_URL}}・{{REPO_URL}}・{{PC_URL}}・{{PC_LICENSES}} は tools/site.json の値に置き換える）
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [inFile, outDir, H, iconDir, guideSrc] = process.argv.slice(2).map(p => path.resolve(p));
const esbuild = require(H + '/node_modules/esbuild');
const R = p => fs.readFileSync(require.resolve(H + '/node_modules/' + p), 'utf8');
fs.mkdirSync(outDir, { recursive: true });

const code = esbuild.transformSync(fs.readFileSync(inFile, 'utf8'), {
  loader: 'jsx', format: 'cjs', jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment', minify: true,
}).code;
const tw = fs.readFileSync(__dirname + '/preflight.css', 'utf8'); // Claude の実行環境と同じ Tailwind の基本スタイル
const BG = '#f0ede6', BG_DARK = '#141414', BAR = '#ffffff', BAR_DARK = '#1e1e1e';
// html の地はヘッダーと同じ色（ホーム画面から開いたとき、一番上の時計・カメラのところがこの色になる）。本文の地は body の色

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<title>頒布レジ</title>
<meta name="theme-color" content="${BAR}">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="頒布レジ">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="apple-touch-icon" sizes="152x152" href="icon-152.png">
<link rel="apple-touch-icon" sizes="167x167" href="icon-167.png">
<link rel="apple-touch-icon" sizes="180x180" href="icon-180.png">
<link rel="icon" type="image/png" sizes="32x32" href="icon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="icon-16.png">
<style>${tw}</style>
<style>html,body{margin:0;height:100%;background:${BAR};overscroll-behavior:none}html.dark,html.dark body{background:${BAR_DARK}}#root{height:100%}</style>
<script>try{if(localStorage.getItem('doujinPOS_dark')==='1'){document.documentElement.className='dark';document.querySelector('meta[name=theme-color]').setAttribute('content','${BAR_DARK}');}}catch(e){}</script>
</head>
<body>
<div id="root"></div>
<script>window.__DR_PWA=true;</script>
<script>${R('react/umd/react.production.min.js')}</script>
<script>${R('react-dom/umd/react-dom.production.min.js')}</script>
<script>(function(){var module={exports:{}};var exports=module.exports;
${code}
;ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(module.exports.default));})();</script>
<script>if('serviceWorker' in navigator)window.addEventListener('load',function(){navigator.serviceWorker.register('./sw.js').catch(function(){});});</script>
</body>
</html>
`;
fs.writeFileSync(path.join(outDir, 'index.html'), html);

// QR を読む部品（jsQR）。「PC とつなぐ」を使うときだけ読み込むので、アプリの 1 枚には入れない
fs.writeFileSync(path.join(outDir, 'scan.js'), '/*! jsQR 1.4.0 (c) Cosmo Wolfe, Apache-2.0 https://github.com/cozmo/jsQR */\n'
  + esbuild.transformSync(R('jsqr/dist/jsQR.js'), { minify: true, legalComments: 'none' }).code);

const manifest = {
  name: '頒布レジ', short_name: '頒布レジ', lang: 'ja',
  start_url: './', scope: './', display: 'standalone',
  background_color: BG, theme_color: BAR,
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
fs.writeFileSync(path.join(outDir, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2));

// アイコン（レシート＋本の印＋電卓。make_icons.py で作ったもの）をそのまま入れる
const ICONS = ['icon-16.png', 'icon-32.png', 'icon-152.png', 'icon-167.png', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
for (const f of ICONS) fs.copyFileSync(path.join(iconDir, f), path.join(outDir, f));

// 使い方ページ（アプリと同じ場所の guide/ に置く。アイコンは ../ から使う）
// ページ（guide/index.html）は最初にしまっておく。画像は見たときにしまう（版の番号には入れる）
const PAGES = [], GUIDE_FILES = [];
if (guideSrc) {
  const g = path.join(outDir, 'guide');
  fs.rmSync(g, { recursive: true, force: true });
  if (fs.statSync(guideSrc).isDirectory()) fs.cpSync(guideSrc, g, { recursive: true });
  else { fs.mkdirSync(g, { recursive: true }); fs.copyFileSync(guideSrc, path.join(g, 'index.html')); }
  // 公開先の URL とリポジトリ（tools/site.json）。名前を変えたときはこのファイルだけ直せばよい
  const site = JSON.parse(fs.readFileSync(path.join(__dirname, 'site.json'), 'utf8'));
  const page = path.join(g, 'index.html');
  const pc = `https://github.com/${site.repo}/releases/download/hanpu-pc/`;   // PC 版の置き場所。いつも新しい版がある（.github/workflows/hanpu-pc.yml が置く）
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('{{SITE_URL}}', site.url).replaceAll('{{REPO_URL}}', 'https://github.com/' + site.repo)
    .replaceAll('{{PC_URL}}', pc + 'Hanpu.exe').replaceAll('{{PC_LICENSES}}', pc + 'LICENSES.txt'));
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const f of walk(g).map(f => path.relative(outDir, f).split(path.sep).join('/')).sort())
    (f === 'guide/index.html' ? PAGES : GUIDE_FILES).push(f);
}

// オフラインで開けるように、最初に開いたときに全部を端末にしまう。版が変わったら（中身のハッシュ）しまい直す
const files = ['index.html', 'manifest.webmanifest', ...ICONS, ...PAGES];
const hash = crypto.createHash('sha1');
[...files, 'scan.js', ...GUIDE_FILES].forEach(f => hash.update(fs.readFileSync(path.join(outDir, f))));
const version = 'hanpu-' + hash.digest('hex').slice(0, 12);
const sw = `// 頒布レジ: オフラインでも開けるようにする（${version}）
const VERSION = ${JSON.stringify(version)};
const FILES = ${JSON.stringify(['./', ...files.map(f => './' + f)])};
// 扱うのはこのアプリのファイルだけ。同じアドレスの下に別のページやアプリがあっても、読み込みにもしまってある物にもさわらない
const BASE = new URL('./', location.href).pathname;
const OWN = new Set(FILES.map(f => new URL(f, location.href).pathname));
const isOwn = p => OWN.has(p) || p === BASE + 'scan.js' || p.startsWith(BASE + 'guide/');   // scan.js と使い方の画像は、使ったときにしまう
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('hanpu-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// しまってある物をすぐ返し、つながっていれば裏で新しい物に取り替える（次に開いたときに新しい版になる）
// ページを開くときは、そのページの index.html を返す（アプリは ./index.html、使い方は ./guide/index.html）
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !isOwn(url.pathname)) return;
  let key = req;
  if (req.mode === 'navigate') {
    url.search = ''; url.hash = '';
    if (url.pathname.endsWith('/')) url.pathname += 'index.html';
    key = url.href;
  }
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(req).then(r => { if (r && r.ok && r.type === 'basic') c.put(key, r.clone()); return r; }).catch(() => null);
    e.waitUntil(net);
    return hit || (await net) || new Response('offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }));
});
`;
fs.writeFileSync(path.join(outDir, 'sw.js'), sw);
console.log('built', outDir, version, (html.length / 1024 | 0) + 'KB');
