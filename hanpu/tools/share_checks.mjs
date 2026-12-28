// 端末どうしでデータを合わせるところの確かめ（画面は使わない）。アプリの本体から、その部分だけを取り出して動かす
//   前半: よくある使い方を 1 つずつ。後半: iPhone・iPad・PC の 3 台で、好き勝手に使いながら受け渡しをくり返し、
//   売上が消えない・2 重にならない・最後はどの端末も同じになることを確かめる
// 使い方: node tools/share_checks.mjs [くり返しの回数 200] [1 回の手数 120] [乱数のはじめ 1]
import fs from "node:fs"; import vm from "node:vm"; import { webcrypto } from "node:crypto"; import { fileURLToPath } from "node:url";
const APP = fs.readFileSync(fileURLToPath(new URL("../src/doujin-register.jsx", import.meta.url)), "utf8");
const cut = (a, b) => { const i = APP.indexOf(a), j = APP.indexOf(b, i); if (i < 0 || j < 0) throw new Error("本体に見つからない: " + a); return APP.slice(i, j); };
const CODE = [cut("let _uid = 400;", "// PC 版（hanpu/pc。Tauri の窓で開く）のとき"), cut("const FIRST_EVENT_ID = ", "\n"), cut('const GENRE_NONE = "none";', "const genreLabel"), cut("const newGid = ", "// ── ここまで（端末どうしの受け渡し）"),
  "globalThis.api = { uid, bumpUid, newGid, withGids, packEvent, receiveEvent, markShared, packCircles, receiveCircles, foldImages, unfoldImages, readFolded, isBlankEvent, eventSales, genreList };"].join("\n");
const RUNS = +process.argv[2] || 200, STEPS = +process.argv[3] || 120, SEED0 = +process.argv[4] || 1;
let bad = 0, good = 0;
const ok = (name, cond, extra) => { if (cond) good++; else bad++; console.log((cond ? "PASS " : "FAIL ") + name + (cond || extra === undefined ? "" : "  — " + JSON.stringify(extra).slice(0, 400))); };

// ── 道具 ──
const blankEvent = () => ({ id:1, name:"新しいイベント", color:"#2a47a0", date:"", appDeadline:"", submitDeadlines:[], items:[], bundles:[], registerOrder:[] });
function device(name, st) {
  const ctx = vm.createContext({ crypto: webcrypto, btoa, atob, Map, Set, Math, JSON }); vm.runInContext(CODE, ctx);
  return { name, dev:name + "-dev", api:ctx.api, st:st || { events:[blankEvent()], history:[], greetings:[], circles:[], activeEventId:1, _v:1 } };
}
const evOf = (d, k) => d.st.events.find(e => e.id === k) || d.st.events.find(e => e.name === k);   // 番号か名前で
const setEv = (d, id, f) => { d.st = { ...d.st, events:d.st.events.map(e => e.id === id ? f(e) : e) }; };
const setItem = (d, ev, name, o) => setEv(d, evOf(d, ev).id, e => ({ ...e, items:e.items.map(i => i.name === name ? { ...i, ...o } : i) }));
const salesOf = (d, name) => d.api.eventSales(d.st, evOf(d, name).id);
const stock = (d, name) => Object.fromEntries([...evOf(d, name).items, ...evOf(d, name).bundles].map(i => [i.name, i.stock]));
const total = l => l.reduce((s, h) => s + h.total, 0);
let clock = 600;
// アプリの会計と同じ形で 1 件売る。cart: { 商品名: 数 }
function sell(d, evName, cart, more, old) {   // old: 前の版で売った（目印が付いていない）
  const e = evOf(d, evName), used = {}, sets = {};
  const lines = Object.entries(cart).map(([n, qty]) => {
    const it = e.items.find(i => i.name === n), b = e.bundles.find(i => i.name === n), p = it || b;
    if (it) used[it.id] = (used[it.id] || 0) + qty; else { sets[b.id] = (sets[b.id] || 0) + qty; b.components.forEach(c => { used[c.itemId] = (used[c.itemId] || 0) + c.qty * qty; }); }
    return { kind: it ? "item" : "bundle", id:p.id, name:p.name, image:p.image, price:p.price, qty, ...(b ? { components:b.components } : null) };
  });
  clock++;
  d.st = { ...d.st, history:[...d.st.history, { id:d.api.uid(), ...(old ? null : { gid:d.api.newGid() }), cart:lines, total:lines.reduce((s, c) => s + c.price * c.qty, 0), time:`${String(Math.floor(clock / 60) % 24).padStart(2, "0")}:${String(clock % 60).padStart(2, "0")}`, date:"2026/12/30", eventId:e.id, ...more }] };
  setEv(d, e.id, x => ({ ...x, items:x.items.map(i => i.stock !== null && used[i.id] ? { ...i, stock:Math.max(0, i.stock - used[i.id]) } : i), bundles:x.bundles.map(b => b.stock !== null && sets[b.id] ? { ...b, stock:Math.max(0, b.stock - sets[b.id]) } : b) }));
}
// a のイベントを b に渡す（実際に流れるときと同じく、文字にしてから戻す）
function give(a, b, name, pick, same) {
  a.st = a.api.withGids(a.st, [evOf(a, name).id]);
  const p = a.api.packEvent(a.st, evOf(a, name), a.dev), got = b.api.unfoldImages(JSON.parse(JSON.stringify(a.api.foldImages(p)))), r = b.api.receiveEvent(b.st, got, b.dev, pick, same);
  if (!r.ask && !r.twin) { b.st = r.st; a.st = a.api.markShared(a.st, p, r.as && JSON.parse(JSON.stringify(r.as))); }
  return r;
}
const IMG = k => "data:image/jpeg;base64," + ("x" + k).repeat(200);
const winter = () => ({ events:[{ id:1, name:"冬の即売会", color:"#2a47a0", date:"2026-12-30", appDeadline:"", submitDeadlines:[],
    items:[{ id:11, name:"新刊", price:1000, stock:50, image:IMG(1), genreId:"g31" }, { id:12, name:"既刊", price:500, stock:20, image:null, genreId:null }, { id:13, name:"栞", price:100, stock:null, image:null }],
    bundles:[{ id:21, name:"セット", price:1400, stock:10, image:null, components:[{ itemId:11, qty:1 }, { itemId:12, qty:1 }] }],
    genres:[{ id:"g31", name:"新しい本", color:"#abc" }, { id:"none", name:"" }], registerOrder:[{ kind:"bundle", id:21 }, { kind:"item", id:11 }, { kind:"item", id:12 }, { kind:"item", id:13 }] }],
  history:[], greetings:[{ id:41, eventId:1, circleId:51, name:"サークルA", space:"東A01a", done:false, memo:"" }], circles:[{ id:51, name:"サークルA", author:"作者A", twitter:"" }], activeEventId:1, _v:1 });

// ── 前半: よくある使い方 ──
{ // PC で用意 → iPhone で頒布 → PC で集計
  const pc = device("PC", winter()), ph = device("iPhone");
  let r = give(pc, ph, "冬の即売会"); ok("PC で用意したイベントを、開いたばかりの iPhone に渡せる（空のイベントは残らない）", r.added && ph.st.events.length === 1 && stock(ph, "冬の即売会").新刊 === 50);
  sell(ph, "冬の即売会", { 新刊:2, 栞:1 }); sell(ph, "冬の即売会", { セット:3 });
  r = give(ph, pc, "冬の即売会"); ok("会場の売上が PC に入る。在庫は、セットの中身の分も減る", r.newSales === 2 && total(salesOf(pc, "冬の即売会")) === 2100 + 4200 && JSON.stringify(stock(pc, "冬の即売会")) === JSON.stringify({ 新刊:45, 既刊:17, 栞:null, セット:7 }), [r.newSales, stock(pc, "冬の即売会")]);
  r = give(ph, pc, "冬の即売会"); ok("もう一度渡しても 2 重にならない", r.newSales === 0 && salesOf(pc, "冬の即売会").length === 2);
  sell(ph, "冬の即売会", { 既刊:1 }); r = give(pc, ph, "冬の即売会"); ok("向きをまちがえて、古い PC から渡しても、iPhone の売上は消えない", !r.ask && salesOf(ph, "冬の即売会").length === 3 && stock(ph, "冬の即売会").既刊 === 16, stock(ph, "冬の即売会"));
  const h = salesOf(ph, "冬の即売会")[0]; ph.st = { ...ph.st, history:ph.st.history.filter(x => x !== h) }; setItem(ph, "冬の即売会", "新刊", { stock:stock(ph, "冬の即売会").新刊 + 2 });
  r = give(ph, pc, "冬の即売会"); ok("iPhone で取り消した取引は、PC からも消える（在庫も戻る）", r.lostSales === 1 && salesOf(pc, "冬の即売会").length === 2 && stock(pc, "冬の即売会").新刊 === 47, [r.lostSales, stock(pc, "冬の即売会")]);
}
{ // 内容の変更
  const pc = device("PC", winter()), ph = device("iPhone"); give(pc, ph, "冬の即売会");
  setItem(pc, "冬の即売会", "新刊", { price:1200 }); sell(ph, "冬の即売会", { 新刊:1 });
  let r = give(ph, pc, "冬の即売会"); ok("PC だけで値段を直していたら、聞かずに PC の値段のまま、売上だけ足す", !r.ask && evOf(pc, "冬の即売会").items[0].price === 1200 && r.newSales === 1 && salesOf(pc, "冬の即売会")[0].total === 1000);
  r = give(pc, ph, "冬の即売会"); ok("そのあと受け取ると、iPhone も新しい値段になる", !r.ask && evOf(ph, "冬の即売会").items[0].price === 1200);
  setItem(pc, "冬の即売会", "新刊", { price:1300 }); setItem(ph, "冬の即売会", "新刊", { price:900 }); sell(ph, "冬の即売会", { 新刊:1 });
  r = give(ph, pc, "冬の即売会"); ok("両方で直していたら、聞く（聞いただけでは何も変えない）", r.ask && evOf(pc, "冬の即売会").items[0].price === 1300 && salesOf(pc, "冬の即売会").length === 1);
  r = give(ph, pc, "冬の即売会", "theirs"); ok("答えたとおりの内容になり、売上は両方の分が残る", evOf(pc, "冬の即売会").items[0].price === 900 && salesOf(pc, "冬の即売会").length === 2);
  setItem(ph, "冬の即売会", "既刊", { stock:stock(ph, "冬の即売会").既刊 + 30 }); sell(pc, "冬の即売会", { 既刊:4 }); give(ph, pc, "冬の即売会");
  ok("会場で在庫を足しても、PC の側で売れた分はちゃんと引かれる", stock(pc, "冬の即売会").既刊 === 20 + 30 - 4, stock(pc, "冬の即売会"));
}
{ // iPhone と iPad の 2 台で頒布し、別々に PC へ渡す
  const pc = device("PC", winter()), ph = device("iPhone"), pad = device("iPad"); give(pc, ph, "冬の即売会"); give(pc, pad, "冬の即売会");
  for (let i = 0; i < 5; i++) { sell(ph, "冬の即売会", { 新刊:1 }); sell(pad, "冬の即売会", { 既刊:1 }); }
  give(ph, pc, "冬の即売会"); give(pad, pc, "冬の即売会"); const l = salesOf(pc, "冬の即売会");
  ok("2 台の売上が合わさり、時刻の順に並ぶ", l.length === 10 && l.every((h, i) => !i || l[i - 1].time <= h.time) && stock(pc, "冬の即売会").新刊 === 45 && stock(pc, "冬の即売会").既刊 === 15, [l.map(h => h.time), stock(pc, "冬の即売会")]);
  give(pc, ph, "冬の即売会"); ok("PC から受け取ると、iPhone にも iPad の売上が入る", salesOf(ph, "冬の即売会").length === 10 && stock(ph, "冬の即売会").既刊 === 15);
}
{ // 消した商品
  const pc = device("PC", winter()), ph = device("iPhone"); give(pc, ph, "冬の即売会"); sell(ph, "冬の即売会", { 栞:3 });
  const id = evOf(ph, "冬の即売会").items.find(i => i.name === "栞").id;
  setEv(ph, evOf(ph, "冬の即売会").id, e => ({ ...e, items:e.items.filter(i => i.id !== id), registerOrder:e.registerOrder.filter(o => o.id !== id) }));
  give(ph, pc, "冬の即売会"); ok("売ったあとで消した商品は PC からも消えるが、その売上は残る", !("栞" in stock(pc, "冬の即売会")) && salesOf(pc, "冬の即売会")[0].cart[0].name === "栞" && total(salesOf(pc, "冬の即売会")) === 300);
}
{ // まだ受け渡したことのない同じイベント
  const file = winter(), pc = device("PC", winter()), ph = device("iPhone", file); for (let i = 0; i < 4; i++) sell(ph, "冬の即売会", { 新刊:1 }, null, true);
  pc.st = JSON.parse(JSON.stringify(ph.st)); pc.st.history = pc.st.history.map(h => ({ ...h, id:h.id + 5000 })); pc.st.events[0] = { ...pc.st.events[0], id:9001 }; pc.st.history.forEach(h => { h.eventId = 9001; });   // ファイルから読み込んだので番号が違う
  pc.st.greetings.forEach(g => { g.eventId = 9001; }); sell(ph, "冬の即売会", { 既刊:1 });
  let r = give(ph, pc, "冬の即売会", "theirs"); ok("前にファイルで渡してあったイベントなら、同じ取引を 2 重に足さない", pc.st.events.length === 1 && salesOf(pc, "冬の即売会").length === 5 && pc.st.circles.length === 1 && pc.st.greetings.length === 1, [pc.st.events.length, r.newSales, salesOf(pc, "冬の即売会").length]);
  const a = device("iPhone", winter()), b = device("PC", winter()); sell(a, "冬の即売会", { 新刊:1 }); sell(b, "冬の即売会", { 既刊:1 }); sell(b, "冬の即売会", { 既刊:2 });
  r = give(a, b, "冬の即売会", "mine"); ok("別々に用意した同じ名前のイベントで、どちらにも別の売上があれば、合わせる前に聞く（まだ何も変えない）", r.twin && salesOf(b, "冬の即売会").length === 2);
  r = give(a, b, "冬の即売会", "mine", "same"); ok("「合わせる」と答えると、1 つに合わさり、売上は両方の分が残る", b.st.events.length === 1 && salesOf(b, "冬の即売会").length === 3 && evOf(b, "冬の即売会").items.length === 3, [b.st.events.length, evOf(b, "冬の即売会").items.map(i => i.name)]);
  // 同じバックアップを iPhone と iPad に入れてあり、iPhone → PC → iPad の順に受け渡す
  const x = device("iPhone", winter()); for (let i = 0; i < 3; i++) sell(x, "冬の即売会", { 新刊:1 }, null, true); const y = device("iPad", JSON.parse(JSON.stringify(x.st))), z = device("PC");
  sell(x, "冬の即売会", { 既刊:1 }); sell(y, "冬の即売会", { 栞:1 }); give(x, z, "冬の即売会"); r = give(y, z, "冬の即売会", "mine"); if (r.twin) ok("同じバックアップからなら、同じイベントと分かるので聞かない", false);
  ok("同じバックアップを入れた 2 台から順に渡しても、PC ではイベントも取引も 2 重にならない", z.st.events.length === 1 && salesOf(z, "冬の即売会").length === 5 && z.st.greetings.length === 1, [z.st.events.length, salesOf(z, "冬の即売会").length]);
  r = give(z, y, "冬の即売会"); give(z, x, "冬の即売会"); ok("そのあと受け取れば、3 台とも同じになる（もう聞かれない）", !r.ask && [x, y].every(d => d.st.events.length === 1 && salesOf(d, "冬の即売会").length === 5 && JSON.stringify(stock(d, "冬の即売会")) === JSON.stringify(stock(z, "冬の即売会"))), [salesOf(x, "冬の即売会").length, salesOf(y, "冬の即売会").length, stock(x, "冬の即売会"), stock(z, "冬の即売会")]);
  // iPhone と PC で受け渡し済みのイベントに、iPad で別に作った同じ名前のイベントを渡す
  const own = JSON.parse(JSON.stringify(winter()).replace(/"id":(\d+)/g, (m, n) => `"id":${+n + 700}`).replace(/"(eventId|circleId|itemId)":(\d+)/g, (m, k, n) => `"${k}":${+n + 700}`)); own.activeEventId = 701;
  const u = device("iPhone", winter()), w = device("iPad", own), q = device("PC"); sell(u, "冬の即売会", { 新刊:1 }); give(u, q, "冬の即売会"); sell(w, "冬の即売会", { 既刊:1 }); sell(w, "冬の即売会", { セット:1 });
  r = give(w, q, "冬の即売会", "mine", "same"); ok("ほかの端末と受け渡し済みのイベントに、別の端末で作った同じ名前のイベントを渡しても、1 つに合わさる", !!r.as && q.st.events.length === 1 && salesOf(q, "冬の即売会").length === 3 && evOf(q, "冬の即売会").items.length === 3 && stock(q, "冬の即売会").既刊 === 18, [!!r.as, q.st.events.length, salesOf(q, "冬の即売会").length, stock(q, "冬の即売会")]);
  r = give(q, w, "冬の即売会"); ok("そのあとは同じ物として扱われる", !r.ask && !r.added && w.st.events.length === 1 && salesOf(w, "冬の即売会").length === 3 && w.st.circles.length === 1 && stock(w, "冬の即売会").新刊 === 48, [r.ask, w.st.events.length, stock(w, "冬の即売会")]);
  const c = device("PC", winter()); setEv(c, 1, e => ({ ...e, date:"2025-12-30" })); r = give(a, c, "冬の即売会"); ok("同じ名前でも、開催日が違えば別のイベントとして足す", r.added && c.st.events.length === 2);
}
{ // 毎回同じ名前を使っていて、日付も入れていない（番号も名前も同じなので、前の版の決め方では目印まで同じになる）
  const make = () => { const s = winter(); s.events[0].date = ""; return s; };
  for (const [n, from, to] of [["iPhone → PC", 0, 1], ["PC → iPhone", 1, 0]]) {
    const d = [device("iPhone", make()), device("PC", make())], [a, b] = [d[from], d[to]]; for (let i = 0; i < 3; i++) sell(b, 1, { 新刊:1 }, null, true); for (let i = 0; i < 2; i++) sell(a, 1, { 既刊:1 }, null, true);
    let r = give(a, b, 1); ok(`${n}: 前の回の同じ名前のイベントと、だまって混ぜない`, r.twin && b.st.history.length === 3);
    r = give(a, b, 1, undefined, "apart"); const evs = b.st.events.map(e => b.api.eventSales(b.st, e.id).length); ok(`${n}: 「分ける」と答えると、別のイベントとして入る`, r.added && evs.join() === "3,2" && new Set(b.st.events.map(e => e.gid)).size === 2, evs);
    sell(a, 1, { 栞:1 }); r = give(a, b, 1); ok(`${n}: 次からは聞かれず、分けた方に足される`, !r.twin && !r.ask && r.newSales === 1 && b.st.events.map(e => b.api.eventSales(b.st, e.id).length).join() === "3,3", r);
    const own = b.st.events[0].id; r = give(b, a, own); ok(`${n}: 前の回の方を渡しても、混ざらない`, r.added && a.st.events.map(e => a.api.eventSales(a.st, e.id).length).sort().join() === "3,3", [r.twin, a.st.events.map(e => a.api.eventSales(a.st, e.id).length)]);
    for (let i = 0; i < 2; i++) for (const [x, y] of [[a, b], [b, a]]) for (const e of [...x.st.events]) { r = give(x, y, e.id); if (r.twin || r.ask || r.added || r.newSales || r.lostSales) ok(`${n}: そろったあとは何も変わらない`, false, r); }
  }
}
{ // 古いデータ・送る形
  const st = winter(); st.history = [{ id:301, cart:[{ kind:"item", id:11, name:"新刊", price:1000, qty:1, image:IMG(1) }], total:1000, time:"10:00", date:"2026/12/30" }];
  const ph = device("iPhone", st), pc = device("PC"); give(ph, pc, "冬の即売会"); ok("イベントの記録のない古い取引も、最初のイベントの物として渡る", salesOf(pc, "冬の即売会").length === 1);
  for (let i = 0; i < 50; i++) sell(ph, "冬の即売会", { 新刊:1 });
  const p = ph.api.packEvent(ph.st, evOf(ph, "冬の即売会"), "x"), f = ph.api.foldImages(p); ok("同じ画像は 1 回しか送らない。元に戻すと同じ物になる", f.long.length === 1 && JSON.stringify(ph.api.unfoldImages(JSON.parse(JSON.stringify(f)))) === JSON.stringify(p));
  const odd = { a:"@3", b:"@@x", c:["@", { d:"y".repeat(300) }], e:null, f:0, g:false, h:"" }; ok("「@」で始まる名前なども、そのまま戻る", JSON.stringify(ph.api.readFolded(JSON.parse(JSON.stringify(ph.api.foldImages(odd))))) === JSON.stringify(odd));
  const a = device("iPhone", winter()), b = device("PC"); a.st = a.api.withGids(a.st, [], true); let r = b.api.receiveCircles(b.st, a.api.packCircles(a.st)); b.st = r.st; const n1 = r.added;
  b.st = { ...b.st, circles:[{ ...b.st.circles[0], twitter:"@circleA" }, { id:900, name:"サークルB", author:"" }] }; b.st = b.api.withGids(b.st, [], true); r = a.api.receiveCircles(a.st, b.api.packCircles(b.st));
  ok("サークル帳だけでも渡し合える（同じサークルは 1 つのまま、書き足した内容が入る）", n1 === 1 && r.added === 1 && r.changed === 1 && r.st.circles.length === 2 && r.st.circles[0].twitter === "@circleA", r.st.circles);
}

// ── 後半: 3 台で好き勝手に使う ──
let seed; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const int = n => Math.floor(rnd() * n), any = l => l[int(l.length)], chance = p => rnd() < p;
let mark = 0; const ledger = new Map(); // 取引の通し番号 → { dead: 取り消したか }
const fail = (m, x) => { const e = new Error(m); e.x = x; throw e; };
const shown = d => d.st.events.filter(e => e.sync || !d.api.isBlankEvent(d.st, e));
const OPS = {
  newEvent(d) { if (d.st.events.length > 5) return; d.st = { ...d.st, events:[...d.st.events, { id:d.api.uid(), ...(chance(.3) ? { name:"いつもの" + int(2), date:chance(.6) ? "" : "2026-12-" + (10 + int(3)) } : { name:"イベント" + mark++, date:"2026-12-" + (10 + int(20)) }), color:"#123", appDeadline:"", submitDeadlines:chance(.5) ? [{ id:d.api.uid(), label:"入稿", date:"2026-12-01" }] : [], items:[], bundles:[], registerOrder:[] }] }; },
  addItem(d, e) { const id = d.api.uid(); setEv(d, e.id, x => ({ ...x, items:[{ id, name:"本" + mark++, price:100 * (1 + int(20)), stock:chance(.6) ? 5 + int(60) : null, image:chance(.6) ? IMG(int(9)) : null, genreId:null, tag:chance(.3) ? undefined : "" }, ...x.items], registerOrder:[{ kind:"item", id }, ...x.registerOrder] })); },
  editItem(d, e) { if (!e.items.length) return; const it = any(e.items); setEv(d, e.id, x => ({ ...x, items:x.items.map(i => i.id === it.id ? { ...i, ...(chance(.5) ? { price:100 * (1 + int(30)) } : { name:"改" + mark++ }), ...(chance(.2) && i.stock != null ? { stock:int(80) } : null) } : i) })); },
  delItem(d, e) { if (e.items.length < 2) return; const it = any(e.items); setEv(d, e.id, x => { const gone = new Set(x.bundles.filter(b => b.components.some(c => c.itemId === it.id)).map(b => b.id)); return { ...x, items:x.items.filter(i => i.id !== it.id), bundles:x.bundles.filter(b => !gone.has(b.id)), registerOrder:x.registerOrder.filter(o => o.kind === "item" ? o.id !== it.id : !gone.has(o.id)) }; }); },
  copyItem(d, e) { if (!e.items.length) return; const it = any(e.items), id = d.api.uid(); setEv(d, e.id, x => { const i = x.items.findIndex(y => y.id === it.id), l = [...x.items]; l.splice(i + 1, 0, { ...it, id, name:it.name + "（コピー）" }); return { ...x, items:l, registerOrder:[...x.registerOrder, { kind:"item", id }] }; }); },
  addBundle(d, e) { if (e.items.length < 2) return; const id = d.api.uid(); setEv(d, e.id, x => ({ ...x, bundles:[{ id, name:"セット" + mark++, price:500, stock:chance(.4) ? 10 + int(20) : null, image:null, genreId:null, components:[{ itemId:any(x.items).id, qty:1 + int(2) }, { itemId:any(x.items).id, qty:1 }] }, ...x.bundles], registerOrder:[{ kind:"bundle", id }, ...x.registerOrder] })); },
  genre(d, e) { const id = "g" + d.api.uid(); setEv(d, e.id, x => ({ ...x, genres:[{ id, name:"ジャンル" + mark++, color:"#abc" }, ...d.api.genreList(x.genres)], items:x.items.map(i => chance(.4) ? { ...i, genreId:id } : i) })); },
  delGenre(d, e) { const g = d.api.genreList(e.genres).filter(x => x.id !== "none"); if (!g.length) return; const k = any(g).id, off = i => i.genreId === k ? { ...i, genreId:null } : i; setEv(d, e.id, x => ({ ...x, genres:x.genres.filter(y => y.id !== k), items:x.items.map(off), bundles:x.bundles.map(off) })); },
  order(d, e) { setEv(d, e.id, x => ({ ...x, registerOrder:[...x.registerOrder].sort(() => rnd() - .5) })); },
  meta(d, e) { setEv(d, e.id, x => ({ ...x, ...(chance(.5) ? { date:"2027-01-" + (10 + int(20)) } : { name:x.name.replace(/…$/, "") + "…" }) })); },
  sale(d, e) { for (let n = 1 + int(4); n--;) { const x = d.st.events.find(y => y.id === e.id), all = [...x.items, ...x.bundles]; if (!all.length) return; const cart = {}; for (let k = 1 + int(3); k--;) cart[any(all).name] = 1 + int(3); const m = ++mark; ledger.set(m, { dead:false }); sell(d, x.id, cart, { mark:m, ...(x.id === 1 && chance(.3) ? { eventId:undefined } : null) }, chance(.3)); } },
  delSale(d, e) { const l = d.api.eventSales(d.st, e.id).filter(h => !ledger.get(h.mark).both); if (!l.length) return; const t = any(l), back = {}, sets = {}; t.cart.forEach(ci => { if (ci.kind === "item") back[ci.id] = (back[ci.id] || 0) + ci.qty; else { sets[ci.id] = (sets[ci.id] || 0) + ci.qty; ci.components.forEach(c => { back[c.itemId] = (back[c.itemId] || 0) + c.qty * ci.qty; }); } });
    ledger.get(t.mark).dead = true; d.st = { ...d.st, history:d.st.history.filter(x => x !== t) }; setEv(d, e.id, x => ({ ...x, items:x.items.map(i => i.stock !== null && back[i.id] ? { ...i, stock:i.stock + back[i.id] } : i), bundles:x.bundles.map(b => b.stock !== null && sets[b.id] ? { ...b, stock:b.stock + sets[b.id] } : b) })); },
  greet(d, e) { let c = d.st.circles.length && chance(.6) ? any(d.st.circles) : null; if (!c) { c = { id:d.api.uid(), name:"サークル" + int(12), author:chance(.5) ? "作家" + int(3) : "", x:chance(.5) ? "url" + mark++ : "" }; if (d.st.circles.some(x => x.name === c.name && x.author === c.author)) return; d.st = { ...d.st, circles:[...d.st.circles, c] }; } if (d.st.greetings.some(g => g.eventId === e.id && g.circleId === c.id)) return; d.st = { ...d.st, greetings:[...d.st.greetings, { id:d.api.uid(), eventId:e.id, circleId:c.id, name:c.name, space:"A" + int(50), done:false, memo:"" }] }; },
  greetDone(d, e) { const g = d.st.greetings.filter(x => x.eventId === e.id); if (!g.length) return; const t = any(g); d.st = { ...d.st, greetings:d.st.greetings.map(x => x === t ? { ...x, done:!x.done, memo:chance(.3) ? "メモ" + mark++ : x.memo } : x) }; },
  delGreet(d, e) { const g = d.st.greetings.filter(x => x.eventId === e.id); if (!g.length) return; const t = any(g); d.st = { ...d.st, greetings:d.st.greetings.filter(x => x !== t) }; },
  editCircle(d) { if (!d.st.circles.length) return; const c = any(d.st.circles); d.st = { ...d.st, circles:d.st.circles.map(x => x === c ? { ...x, x:"url" + mark++ } : x) }; },
};
const WEIGHT = ["addItem", "addItem", "editItem", "delItem", "copyItem", "addBundle", "genre", "delGenre", "order", "meta", "sale", "sale", "sale", "sale", "delSale", "greet", "greet", "greetDone", "delGreet", "editCircle", "newEvent"];
const stats = { give:0, ask:0, twin:0, added:0, same:0 };
function sound(d, why) {
  const s = d.st, dup = l => new Set(l).size !== l.length;
  if (dup([...s.events.flatMap(e => [...e.items, ...e.bundles]), ...s.history, ...s.greetings, ...s.circles, ...s.events].map(x => x.id))) fail(why + ": 番号が重なった", d.name);
  if (dup(s.history.map(h => h.mark))) fail(why + ": 同じ取引が 2 つある", d.name);
  if (s.history.some(h => typeof h.id !== "number" || (h.eventId ?? 1) !== 1 && !s.events.some(e => e.id === h.eventId))) fail(why + ": 行き先の無い取引", d.name);
  for (const e of s.events) {
    const it = new Set(e.items.map(x => x.id)), bu = new Set(e.bundles.map(x => x.id)), ge = new Set(d.api.genreList(e.genres).map(g => g.id));
    if (e.registerOrder.some(o => !(o.kind === "item" ? it : bu).has(o.id)) || dup(e.registerOrder.map(o => o.kind + o.id))) fail(why + ": 並び順がおかしい", d.name);
    if ([...e.items, ...e.bundles].some(x => x.genreId != null && !ge.has(x.genreId))) fail(why + ": ジャンルの行き先が無い", d.name);
    if (e.bundles.some(b => b.components.some(c => typeof c.itemId !== "number" || !it.has(c.itemId)))) fail(why + ": セットの中身の行き先が無い", d.name);
    if (e.items.some(x => x.stock !== null && !(x.stock >= 0))) fail(why + ": 在庫がおかしい", d.name);
  }
  const ci = new Set(s.circles.map(c => c.id)); if (s.greetings.some(g => g.circleId != null && !ci.has(g.circleId))) fail(why + ": 挨拶の行き先が無い", d.name);
  if (dup(s.greetings.filter(g => g.circleId != null).map(g => g.eventId + "/" + g.circleId))) fail(why + ": 同じサークルが挨拶リストに 2 つある", d.name);
  if (dup(s.circles.map(c => c.name + "|" + c.author))) fail(why + ": サークルが 2 重になった", d.name);
}
function giveEv(a, b, e, pickWhenAsk) {
  a.st = a.api.withGids(a.st, [e.id]); e = a.st.events.find(x => x.id === e.id);
  const p = a.api.packEvent(a.st, e, a.dev), got = b.api.unfoldImages(JSON.parse(JSON.stringify(a.api.foldImages(p))));
  const had = b.st, before = b.st.history.map(h => h.mark); let r = b.api.receiveEvent(b.st, got, b.dev), how;
  stats.give++;
  if (r.twin) { stats.twin++; how = any(["same", "apart"]); r = b.api.receiveEvent(b.st, got, b.dev, undefined, how); if (r.twin) fail("答えても、同じかを聞く"); if (how === "apart" && !r.added) fail("分けると答えたのに、合わさった"); }
  if (r.ask) { stats.ask++; if (b.st !== had) fail("聞く前に変えた"); r = b.api.receiveEvent(b.st, got, b.dev, pickWhenAsk || any(["mine", "theirs"]), how); if (r.ask || r.twin) fail("答えても聞く"); }
  if (r.added) stats.added++;
  b.st = r.st; a.st = a.api.markShared(a.st, p, r.as); if (r.as) stats.same++; sound(b, "受け取り後"); sound(a, "渡した後");
  const after = new Set(b.st.history.map(h => h.mark)); for (const m of before) if (!after.has(m) && !ledger.get(m).dead) fail("売上が消えた", m);
  for (const h of a.api.eventSales(a.st, e.id)) if (!after.has(h.mark) && !ledger.get(h.mark).dead) fail("渡した売上が入っていない", h.mark);
  const eb = b.st.events.find(x => x.id === r.evId); if (b.api.packEvent(b.st, eb, b.dev).v.hash !== eb.sync.hash) fail("何も変えていないのに変えた扱い");
  const ea = a.st.events.find(x => x.id === e.id); if (a.api.packEvent(a.st, ea, a.dev).v.hash !== ea.sync.hash) fail("渡しただけで変えた扱い");
  return r;
}
let done = 0;
for (let run = 0; run < RUNS && run - done < 5; run++) {
  seed = SEED0 + run * 7919; ledger.clear(); clock = 600; mark = 0;
  const ds = ["iPhone", "iPad", "PC"].map(n => device(n)), log = []; let step = 0;
  // 3 回に 1 回は、前の版で使っていた iPhone のバックアップを iPad にも入れてあるところから始める（どちらの取引にも目印が無く、番号は同じ）
  const twins = run % 3 === 1;
  if (twins) { ds[0].st = winter(); for (let i = 0; i < 8; i++) { const m = ++mark; ledger.set(m, { dead:false, both:true }); sell(ds[0], 1, { [any(["新刊", "既刊", "栞", "セット"])]:1 + int(2) }, { mark:m }, true); } ds[1].st = JSON.parse(JSON.stringify(ds[0].st)); [ds[0], ds[1]].forEach(d => d.api.bumpUid(d.st)); }
  const same = l => l[0].join("\n") === l[1].join("\n") && l[1].join("\n") === l[2].join("\n"), odd = l => [...new Set(l.flat())].filter(x => !l.every(y => y.includes(x)));
  try {
    for (; step < STEPS; step++) {
      const d = any(ds);
      if (chance(.16)) { const b = any(ds.filter(x => x !== d)), l = shown(d); if (l.length) { const e = any(l); log.push(`${d.name}→${b.name} ${e.name}`); giveEv(d, b, e); } }
      else { const op = any(twins ? WEIGHT.filter(w => w !== "meta") : WEIGHT), e = any(d.st.events); log.push(`${d.name} ${op}`); OPS[op](d, e); sound(d, op); }
    }
    // 最後に全部を行き渡らせると、どの端末も同じになる
    for (let k = 0; k < 4; k++) for (const a of ds) for (const b of ds) if (a !== b) for (const e of shown(a)) { const x = a.st.events.find(y => y.id === e.id); if (x) giveEv(a, b, x, "theirs"); }
    const alive = [...ledger].filter(([, v]) => !v.dead).map(([m]) => m).sort((a, b) => a - b).join();
    for (const d of ds) if (d.st.history.map(h => h.mark).sort((a, b) => a - b).join() !== alive) fail("最後に売上がそろわない", d.name);
    const view = d => shown(d).map(e => { const st = d.api.withGids(d.st, [e.id]), p = d.api.packEvent(st, st.events.find(x => x.id === e.id), "x"); return [e.gid, p.v.hash, e.items.map(i => i.gid + ":" + i.stock).join(), p.sales.map(h => h.mark).join(), e.name, JSON.stringify(p.greetings.map(g => [g.gid, d.st.circles.find(c => c.gid === g.circle)?.name]))].join("|"); }).sort();
    const v = ds.map(view); if (!same(v)) fail("最後に中身がそろわない", odd(v));
    const c = ds.map(d => { const u = new Set(d.st.greetings.map(g => g.circleId)); return d.st.circles.filter(x => u.has(x.id)).map(x => x.gid + JSON.stringify([x.name, x.author, x.x])).sort(); }); if (!same(c)) fail("最後にサークルがそろわない", odd(c));
    for (const a of ds) for (const b of ds) if (a !== b) for (const e of shown(a)) { const r = giveEv(a, b, a.st.events.find(y => y.id === e.id)); if (r.newSales || r.lostSales || r.added) fail("もう同じなのに変わった"); }
    done++;
  } catch (e) { console.log(`  ${run} 回目（乱数 ${seed}・${step} 手目）: ${e.message} ${JSON.stringify(e.x)?.slice(0, 600) || String(e.stack).split("\n")[1]}\n  直前: ${log.slice(-8).join(" / ")}`); }
}
ok(`3 台で ${STEPS} 手ずつ好き勝手に使っても、売上は消えず・2 重にならず、最後は同じになる（${done}/${RUNS} 通り、受け渡し ${stats.give} 回・別々に作った同じイベント ${stats.same} 回・名前だけ同じイベントを聞いた ${stats.twin} 回）`, done === RUNS);
console.log(`== share: ${good}/${good + bad}`); process.exit(bad ? 1 : 0);
