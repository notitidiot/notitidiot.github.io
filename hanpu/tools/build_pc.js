// PC 版（../pc）の画面を作る: 頒布レジ本体（../src/doujin-register.jsx）と React を 1 枚の index.html にまとめる
// node build_pc.js <esbuild と react のあるフォルダ> <書き出す先>
// ホーム画面版（build_pwa.js）との違い: オフライン用の仕組み（sw.js）とマニフェストが無い。window.__DR_DESK を立てる
//（データはファイルに保存し、メニューに「iPhone・iPad とつなぐ」が出る）
const fs = require('fs'), path = require('path');
const [H, outDir] = process.argv.slice(2).map(p => path.resolve(p));
const esbuild = require(path.join(H, 'node_modules', 'esbuild'));
const R = p => fs.readFileSync(path.join(H, 'node_modules', p), 'utf8');
const src = path.join(__dirname, '..', 'src', 'doujin-register.jsx');
const code = esbuild.transformSync(fs.readFileSync(src, 'utf8'), {
  loader: 'jsx', format: 'cjs', jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment', minify: true, logLevel: 'error',
}).code;
const BAR = '#ffffff', BAR_DARK = '#1e1e1e';
const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>頒布レジ</title>
<style>${fs.readFileSync(path.join(__dirname, 'preflight.css'), 'utf8')}</style>
<style>html,body{margin:0;height:100%;background:${BAR};overscroll-behavior:none}html.dark,html.dark body{background:${BAR_DARK}}#root{height:100%}</style>
<script>try{if(localStorage.getItem('doujinPOS_dark')==='1')document.documentElement.className='dark';}catch(e){}</script>
</head>
<body>
<div id="root"></div>
<script>window.__DR_PWA=true;window.__DR_DESK=true;</script>
<script>${R('react/umd/react.production.min.js')}</script>
<script>${R('react-dom/umd/react-dom.production.min.js')}</script>
<script>(function(){var module={exports:{}};var exports=module.exports;
${code}
;ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(module.exports.default));})();</script>
</body>
</html>
`;
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), html);
console.log('built', path.join(outDir, 'index.html'), (html.length / 1024 | 0) + 'KB');
