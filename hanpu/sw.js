// 頒布レジ: オフラインでも開けるようにする（hanpu-58177cba89ce）
const VERSION = "hanpu-58177cba89ce";
const FILES = ["./","./index.html","./manifest.webmanifest","./icon-16.png","./icon-32.png","./icon-152.png","./icon-167.png","./icon-180.png","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./guide/index.html"];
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
