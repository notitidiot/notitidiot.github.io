const { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, Fragment } = React;

const THEMES = {
  light: {
    bg:"#f0ede6", surface:"#ffffff", surface2:"#f8f5f0", surface3:"#ece9e1",
    border:"#dbd6cc", accent:"#2a47a0", accentDim:"#2a47a012", accentSoft:"#2a47a024",
    text:"#1c1a14", sub:"#6a6355", muted:"#a89e8c",
    danger:"#bc3030", dangerDim:"#bc303012",
    success:"#26633f", successDim:"#26633f12",
  },
  dark: {
    bg:"#141414", surface:"#1e1e1e", surface2:"#252525", surface3:"#2e2e2e",
    border:"#383838", accent:"#5b7fd4", accentDim:"#5b7fd420", accentSoft:"#5b7fd430",
    text:"#f0ede6", sub:"#a89e8c", muted:"#6a6355",
    danger:"#e06060", dangerDim:"#e0606020",
    success:"#4caf7d", successDim:"#4caf7d20",
  },
};
let C = THEMES.light;
const fmt = n => `¥${Number(n).toLocaleString("ja-JP")}`;
// 文字サイズ: iPad では FS 倍に拡大する（FS は App の描画ごとに更新）。スマホは等倍なので元の数値のまま
let FS = 1;
const fz = n => FS === 1 ? n : Math.round(n * FS * 100) / 100;
let _uid = 400;
const uid = () => ++_uid;
// 読み込んだデータ（自動保存・バックアップ）の中の番号より大きい番号から振る（新しく作った物の番号が重ならないように）
function bumpUid(data) {
  let max = _uid;
  const walk = v => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== "object") return;
    for (const k in v) {
      const x = v[k];
      if (k === "id") {
        const n = typeof x === "number" ? x : typeof x === "string" && /^g\d+$/.test(x) ? Number(x.slice(1)) : NaN;
        if (n > max) max = n;
      } else if (x && typeof x === "object") walk(x);
    }
  };
  walk(data);
  _uid = Math.max(_uid, Math.floor(max));
}
// セットの中身（単品の番号）を付け替える
const mapSets = (bundles, to) => (bundles || []).map(b => ({ ...b, components:(b.components || []).map(c => ({ ...c, itemId:to(c.itemId) })) }));
// 別のイベントのセットを入れるとき: 中身を、入れる先の同じ名前の単品にする。無ければその単品もいっしょに足す（add）
function bringSets(bundles, srcItems, items) {
  const add = [], to = new Map();
  const find = id => {
    if (!to.has(id)) {
      const src = srcItems.find(i => i.id === id), same = src && items.find(i => i.name === src.name);
      if (src && !same) { const it = { ...src, id:uid() }; add.push(it); to.set(id, it.id); } else to.set(id, same ? same.id : id);
    }
    return to.get(id);
  };
  return { bundles:mapSets(bundles, find), add };
}
// 前の版で複製したイベント・別のイベントから足したセットは、中身が元のイベントの単品を指したままで、値段が ¥0 になり在庫も減らなかった。
// 今のイベントの同じ名前の単品に指し直す（並び順も、複製したままなら元と同じ順にする）
function fixLostSets(events) {
  const itemOf = new Map(), setOf = new Map();
  events.forEach(e => { (e.items || []).forEach(i => itemOf.set(i.id, i)); (e.bundles || []).forEach(b => setOf.set(b.id, b)); });
  return events.map(e => {
    const items = e.items || [], bundles = e.bundles || [], has = (l, id) => l.some(x => x.id === id);
    const to = (l, all, id) => { const o = has(l, id) ? null : all.get(id), same = o ? l.filter(x => x.name === o.name) : []; return same.length === 1 ? same[0].id : id; };
    const lost = bundles.some(b => (b.components || []).some(c => to(items, itemOf, c.itemId) !== c.itemId));
    const order = Array.isArray(e.registerOrder) ? e.registerOrder : [];
    const lostOrder = order.length > 0 && !order.some(o => has(o.kind === "bundle" ? bundles : items, o.id));
    if (!lost && !lostOrder) return e;
    return { ...e, bundles: lost ? mapSets(bundles, id => to(items, itemOf, id)) : e.bundles,
      registerOrder: lostOrder ? order.map(o => ({ ...o, id: o.kind === "bundle" ? to(bundles, setOf, o.id) : to(items, itemOf, o.id) })) : e.registerOrder };
  });
}
// PC 版（hanpu/pc。Tauri の窓で開く）のとき、窓の側への頼みごとをする物。ブラウザで開いているときは null
const DESK = (typeof window !== "undefined" && window.__DR_DESK && window.__TAURI__) || null;
const deskCall = (cmd, args, opts) => DESK.core.invoke(cmd, args, opts);
const openUrl = url => { if (DESK) deskCall("open_url", { url }).catch(() => {}); else window.open(url, "_blank", "noopener"); };
// 文字のファイルを端末に保存する（バックアップ・イベントのファイル・カレンダーのファイル・CSV）。PC 版では保存する場所を選ぶ
function saveTextFile(name, text, type) {
  if (DESK) { deskCall("save_file", new TextEncoder().encode(text), { headers:{ name:encodeURIComponent(name) } }).catch(() => alert("保存できませんでした")); return; }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);   // すぐ消すと、保存の確認に答える前に中身が無くなることがある
}
// ファイルを選んでもらい、中身を文字で受け取る（先頭の BOM は外す）
function pickTextFile(accept, onText) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = accept;
  inp.onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onText(String(reader.result).replace(/^﻿/, ""));
    reader.readAsText(file);
  };
  inp.click();
}
const safeFileName = s => String(s || "").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40);
const ymdToday = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };

// ── 自動保存 ──
// ホーム画面に追加して使う版（ページに window.__DR_PWA = true がある）だけ、データを端末の中（IndexedDB）に保存し、
// 次に開いたときに戻す。Claude の中で開く版は今までどおり保存しない（試すたびに前のデータが残らないように）。
// PC 版は IndexedDB ではなくファイルに保存する（窓の側がする）
const AUTO_SAVE = typeof window !== "undefined" && !!window.__DR_PWA && (!!DESK || typeof indexedDB !== "undefined");
const SAVE_DB = "doujin-register", SAVE_STORE = "kv", SAVE_KEY = "state";
let saveDb = null;
function saveOpen() {
  if (saveDb) return saveDb;
  const mine = saveDb = new Promise((res, rej) => {
    let r;
    try { r = indexedDB.open(SAVE_DB, 1); } catch (e) { rej(e); return; }
    r.onupgradeneeded = () => { try { r.result.createObjectStore(SAVE_STORE); } catch (e) { /* もうある */ } };
    r.onsuccess = () => {
      const db = r.result, drop = () => { if (saveDb === mine) saveDb = null; };
      db.onclose = drop; db.onversionchange = () => { db.close(); drop(); };
      res(db);
    };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error("blocked"));
  });
  mine.catch(() => { if (saveDb === mine) saveDb = null; });
  return mine;
}
// 保存先に一つ頼む。iPhone では、裏に回っているあいだに接続が切れることがあるので、失敗したらつなぎ直して 2 回までやり直す。
// stale: もう要らなくなったか（やり直すあいだに、もっと新しい保存が始まっていたら、そちらに任せる）
async function saveTx(mode, run, stale) {
  for (let i = 0; ; i++) {
    let db = null;
    try {
      db = await saveOpen();
      return await new Promise((res, rej) => {
        const tx = db.transaction(SAVE_STORE, mode), q = run(tx.objectStore(SAVE_STORE), i);
        tx.oncomplete = () => res(q.result);
        tx.onerror = tx.onabort = () => rej(tx.error || q.error || new Error("abort"));
      });
    } catch (e) {
      if (stale && stale()) return undefined;
      if (i >= 2) throw e;
      saveDb = null; try { if (db) db.close(); } catch (err) { /* もう切れている */ }
      await new Promise(r => setTimeout(r, 250 * (i + 1)));
    }
  }
}
// 端末に保存する形・書き出すファイルの形: 商品の画像は取引ごとにも入っているので、同じ画像は 1 回だけにする（long。中では「@番号」で指す）。
// そのまま書くと、売るほど大きくなって保存に時間がかかり、しまいには保存できなくなる。events などは元の場所に置く（前の版でも読めるように）
const packSave = d => { const { body, long } = foldImages(d); return { ...body, long }; };
const openSave = d => { if (!d || d.body || !Array.isArray(d.long)) return readFolded(d); const { long, ...body } = d; return unfoldImages({ body, long }); };
// 同じブラウザの 2 つのタブで開いていると、前から開いていたほうの保存で、もう片方の売上が消えてしまう。
// そこで保存のたびに番号（rev）を付け、書く前に、今ある物が「この画面が読んだ・書いた物」かを見る。違えば書かずに "old" を返す（App が読み直す）
const SAVE_REV = "rev", SAVE_TAB = Math.random().toString(36).slice(2, 12) + "-";
let saveSeen = null, saveTabs = null;
try { if (AUTO_SAVE && !DESK && typeof BroadcastChannel !== "undefined") saveTabs = new BroadcastChannel("hanpu-saved"); } catch (e) { /* 使えなければ、画面に戻ったときに見る */ }
const saveKnown = rev => rev == null || rev === saveSeen || String(rev).startsWith(SAVE_TAB);
function saveRead() {
  if (DESK) return deskCall("data_read").then(b => { const t = new TextDecoder().decode(b); return t ? openSave(JSON.parse(t)) : null; });
  return saveTx("readonly", st => { const d = st.get(SAVE_KEY), r = st.get(SAVE_REV); return { get result() { return [d.result, r.result]; } }; })
    .then(([d, rev]) => { const x = openSave(d || null); saveSeen = rev; return x; });
}
// ほかのタブで保存された物があるか
const saveStale = () => saveTx("readonly", st => st.get(SAVE_REV)).then(rev => !saveKnown(rev));
let deskSaving = Promise.resolve(), saveNo = 0;
// leaving: 閉じる・裏に回るとき。返事を待っているあいだに止められることがあるので、見比べずに、その場で書き終える（やり直すときは見比べる）
function saveWrite(data, leaving) {
  if (DESK) return deskSaving = deskSaving.catch(() => {}).then(() => deskCall("data_write", new TextEncoder().encode(JSON.stringify(foldImages(data))))).then(() => "ok");
  const no = ++saveNo, rev = SAVE_TAB + no, body = packSave(data);
  return saveTx("readwrite", (st, again) => {
    const put = () => { st.put(body, SAVE_KEY); st.put(rev, SAVE_REV); };
    if (leaving && !again) { put(); if (st.transaction.commit) st.transaction.commit(); return { result:"ok" }; }
    const out = {}, q = st.get(SAVE_REV);
    q.onsuccess = () => {
      if (!saveKnown(q.result)) { out.result = "old"; return; }
      try { put(); out.result = "ok"; } catch (e) { out.error = e; st.transaction.abort(); }
    };
    return out;
  }, () => no !== saveNo).then(r => { if (r === "ok" && saveTabs) saveTabs.postMessage(rev); return r; });
}

// 画面の高さ。スマホのブラウザ（Safari など）では 100vh がツールバーに隠れた部分まで含むため、
// 使える環境では見えている高さ（100dvh）を使う（編集画面などの下が隠れないように）
const APP_VH = typeof CSS !== "undefined" && CSS.supports && CSS.supports("height", "100dvh") ? "100dvh" : "100vh";
// マウスで操作する画面か（Windows・Mac）。指で操作する画面（iPhone・iPad）では、ページ送り・イベント切り替えに iOS の選択（ホイール）を使う
const FINE_POINTER = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches;

// ── CONFIRM MODAL ────────────────────────────────────────────
// 確認のポップアップ（削除・複製など）。ボタンは「実行」が左、「キャンセル」が右（キャンセルは右側が原則）。
// skipKey: 「今日はこのポップアップを表示しない」を覚えておく localStorage のキー（その日の日付を入れる）。
// tone: "danger"（削除など・赤）/ "accent"（複製など・青）。detail: 本文の下に小さく出す補足（日時・金額など）
function ConfirmModal({ message, detail, okLabel = "削除する", tone = "danger", onOk, onCancel, skipKey }) {
  const todayStr = new Date().toDateString();
  const [skipToday, setSkipToday] = useState(false);
  const ok = () => {
    if (skipToday) { try { localStorage.setItem(skipKey, todayStr); } catch (e) { /* 保存できなくても続ける */ } }
    onOk();
  };
  const col = tone === "accent" ? C.accent : C.danger;
  return (
    <FullScreen>
    <div style={{ position:"fixed", inset:0, zIndex:9999,
      background:"rgba(0,0,0,0.45)", display:"flex", alignItems:"center", justifyContent:"center",
      padding:20 }} onClick={onCancel}>
      <div role="alertdialog" style={{ background:C.surface, borderRadius:18, padding:24, maxWidth:320, width:"100%",
        border:`1px solid ${C.border}`, boxSizing:"border-box" }} onClick={e => e.stopPropagation()}>
        <div style={{ display:"flex", justifyContent:"center", marginBottom:12, color:col }}>
          {tone === "accent"
            ? <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            : <IcoWarn size={32}/>}
        </div>
        <p style={{ color:C.text, fontSize:fz(14), fontWeight:600, textAlign:"center",
          lineHeight:1.7, marginBottom: detail ? 6 : 18, whiteSpace:"pre-line" }}>{message}</p>
        {detail && <div style={{ color:C.muted, fontSize:fz(12), textAlign:"center", lineHeight:1.6, marginBottom:16, whiteSpace:"pre-line" }}>{detail}</div>}
        <label style={{ display:"flex", alignItems:"center", gap:8, marginBottom:18,
          cursor:"pointer", justifyContent:"center" }}>
          <input type="checkbox" checked={skipToday} onChange={e => setSkipToday(e.target.checked)}
            style={{ width:16, height:16, cursor:"pointer" }} />
          <span style={{ color:C.muted, fontSize:fz(12) }}>今日はこのポップアップを表示しない</span>
        </label>
        <div style={{ display:"flex", gap:10 }}>
          <button onClick={ok} style={{ flex:1, padding:"11px 0",
            background:col, border:"none",
            borderRadius:10, color:"#fff", cursor:"pointer", fontWeight:800, fontSize:fz(13) }}>
            {okLabel}
          </button>
          <button onClick={onCancel} style={{ flex:1, padding:"11px 0",
            background:C.surface, border:`1px solid ${C.border}`,
            borderRadius:10, color:C.sub, cursor:"pointer", fontWeight:700, fontSize:fz(13) }}>
            キャンセル
          </button>
        </div>
      </div>
    </div>
    </FullScreen>
  );
}
// confirm(message, { detail, okLabel, tone }) は、押したほう（true / false）で解決する Promise を返す。
// 今日は表示しないにしてあれば、出さずにすぐ true
function useConfirm(skipKey) {
  const todayStr = new Date().toDateString();
  const isSkipped = () => { try { return localStorage.getItem(skipKey) === todayStr; } catch (e) { return false; } };
  const [pending, setPending] = useState(null); // { message, detail, okLabel, tone, resolve }
  const confirm = (message, opts) => {
    if (isSkipped()) return Promise.resolve(true);
    return new Promise(resolve => setPending({ message, ...(opts || {}), resolve }));
  };
  const modal = pending ? (
    <ConfirmModal
      message={pending.message} detail={pending.detail} okLabel={pending.okLabel} tone={pending.tone}
      skipKey={skipKey}
      onOk={() => { pending.resolve(true); setPending(null); }}
      onCancel={() => { pending.resolve(false); setPending(null); }}
    />
  ) : null;
  return [confirm, modal];
}

// ── 一覧の並べ替え（つまみで掴む）────────────────────────────
// 並び順のパネル表示と同じ動き。掴んだ行は元の場所で薄くなり、半透明の写しが指に付いてくる。
// ほかの行の真ん中に重ねて離すと「入れ替え」（縁を光らせる）、行と行の間（すき間・行の上下の端）で離すと
// 「そこに入れる」（横の線を出す）。2列の一覧では、行の左右の端・横のすき間が「間」（縦の線を出す）。
// 上下の端に来たら自動でスクロールする。Esc で取りやめ。動かしている間は描き直さず、離したときに1回だけ並びを変える。
// 行には rowAttr（並びの中の番号）を付ける。ジャンルで区切る一覧では、行に data-genre（その行のジャンル）、
// 空のジャンルの枠に data-genre-empty を付ける（枠に重ねると、そのジャンルへ入れる）。
// onDrop(src, target, srcGenre)。target: { type:"swap", tile } / { type:"insert", tile, side:"L"(前)|"R"(後ろ) } /
// { type:"genre", tile }。tile: { idx, genre }
const LD_EDGE = 0.25; // 行の上下（2列なら左右）の端（高さ・幅のこの割合）に重ねたときは「間に入れる」
const LD_OUT = 48;    // 一覧の上下にこの距離はみ出すまでは、先頭の前・最後の後ろに入れる
const LD_SCROLL = 56; // スクロールする箱の上下の端からこの距離に来たら自動でスクロール
const LD_SPEED = 14;  // 自動スクロールの速さ（1フレームあたりの最大 px）
const LD_ICONS = '<span style="width:32px;height:32px;border-radius:50%;align-items:center;justify-content:center;display:flex">'
  + '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4L3 8l4 4"/><path d="M3 8h18"/><path d="M17 12l4 4-4 4"/><path d="M21 16H3"/></svg></span>'
  + '<span style="width:32px;height:32px;border-radius:50%;align-items:center;justify-content:center;display:none">'
  + '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></span>';
function useListDrag(onDrop, rowAttr = "data-drag-idx") {
  const dragRef = useRef(null);
  const onDropRef = useRef(onDrop); onDropRef.current = onDrop;
  const scopeId = useRef("scope-" + Math.random().toString(36).slice(2));
  // 入れても並びが変わらない所（掴んだ行のすぐ前後で、同じジャンルの所）は出さない
  const insertAt = (d, t, side) => {
    const pos = d.vis.indexOf(t.idx), sp = d.vis.indexOf(d.src);
    const at = side === "L" ? pos : pos + 1;
    return t.genre === d.srcGenre && (at === sp || at === sp + 1) ? null : { type:"insert", tile:t, side };
  };
  const nextTo = (d, t, side) => t.empty ? { type:"genre", tile:t } : insertAt(d, t, side);
  const onTile = (d, t, rel) => {
    if (t.empty) return { type:"genre", tile:t };
    if (rel < LD_EDGE) return insertAt(d, t, "L");
    if (rel > 1 - LD_EDGE) return insertAt(d, t, "R");
    return t.idx === d.src ? null : { type:"swap", tile:t };
  };
  const targetAt = (d, px, py) => {
    const rows = d.rows, first = rows[0], last = rows[rows.length - 1];
    if (!first) return null;
    if (d.multi) {
      const g = Math.max(d.gapX, d.gapY, 10);
      if (px < -g || px > d.w + g || py < first.y - g || py > last.y + last.h + g) return null;
      const row = rows.find(r => py >= r.y && py <= r.y + r.h);
      if (!row) return d.target; // 行と行の間では、直前のまま
      const em = row.tiles.find(c => c.empty);
      if (em) return { type:"genre", tile:em };
      const t = row.tiles.find(c => px >= c.x && px <= c.x + c.w);
      if (t) return onTile(d, t, (px - t.x) / t.w);
      const nx = row.tiles.find(c => c.x + c.w / 2 > px);
      return nx ? insertAt(d, nx, "L") : insertAt(d, row.tiles[row.tiles.length - 1], "R");
    }
    const seq = d.seq;
    if (py < first.y) return py >= first.y - LD_OUT ? nextTo(d, seq[0], "L") : null;
    if (py > last.y + last.h) return py <= last.y + last.h + LD_OUT ? nextTo(d, seq[seq.length - 1], "R") : null;
    for (let i = 0; i < seq.length; i++) {
      const t = seq[i], n = seq[i + 1];
      if (py <= t.y + t.h) return py >= t.y ? onTile(d, t, (py - t.y) / t.h) : d.target;
      // 行と行のすき間: 次の行の前。ジャンルの区切りの上では直前のまま
      if (n && py < n.y) return t.genre !== n.genre ? d.target : nextTo(d, n, "L");
    }
    return null;
  };
  // 入れ替え先の縁 / 入れる所の線
  const show = (d, tg) => {
    const { sw, ln } = d;
    if (!tg) { sw.style.display = "none"; ln.style.display = "none"; return; }
    const t = tg.tile;
    if (tg.type !== "insert") {
      ln.style.display = "none";
      Object.assign(sw.style, { left:(t.x - 4) + "px", top:(t.y - 4) + "px", width:(t.w + 8) + "px", height:(t.h + 8) + "px", display:"flex" });
      sw.children[0].style.display = tg.type === "swap" ? "flex" : "none";
      sw.children[1].style.display = tg.type === "genre" ? "flex" : "none";
      return;
    }
    sw.style.display = "none";
    if (d.multi) {
      const x = tg.side === "L" ? t.x - d.gapX / 2 : t.x + t.w + d.gapX / 2;
      Object.assign(ln.style, { left:(x - 2) + "px", top:t.y + "px", width:"4px", height:t.h + "px", display:"block" });
      return;
    }
    // すき間の真ん中（隣が別のジャンルのときは、その行のすぐ上・すぐ下）
    const i = d.seq.indexOf(t), nb = d.seq[tg.side === "L" ? i - 1 : i + 1];
    const near = nb && !nb.empty && nb.genre === t.genre;
    const y = tg.side === "L" ? (near ? (nb.y + nb.h + t.y) / 2 : t.y - d.gapY / 2) : (near ? (t.y + t.h + nb.y) / 2 : t.y + t.h + d.gapY / 2);
    Object.assign(ln.style, { left:t.x + "px", top:(y - 2) + "px", width:t.w + "px", height:"4px", display:"block" });
  };
  const same = (a, b) => (!a && !b) || (!!a && !!b && a.type === b.type && a.tile === b.tile && a.side === b.side);
  const update = d => {
    const sr = d.scope.getBoundingClientRect();
    const px = d.lx - sr.left - d.scope.clientLeft, py = d.ly - sr.top - d.scope.clientTop;
    d.ghost.style.transform = `translate3d(${d.multi ? px - d.p0x : 0}px, ${py - d.p0y}px, 0) scale(1.02)`;
    const tg = targetAt(d, px, py);
    if (!same(tg, d.target)) { d.target = tg; show(d, tg); }
  };
  // 指が上下の端にあるあいだ、少しずつスクロールする（少し動かしてから。掴んだだけでは動かさない）
  const loop = () => {
    const d = dragRef.current;
    if (!d) return;
    let scrolled = false;
    if (d.sc && d.armed) {
      const r = d.sc.getBoundingClientRect();
      const up = d.ly - r.top, down = r.bottom - d.ly;
      let v = 0;
      if (up < LD_SCROLL) v = -Math.ceil((LD_SCROLL - Math.max(0, up)) / LD_SCROLL * LD_SPEED);
      else if (down < LD_SCROLL) v = Math.ceil((LD_SCROLL - Math.max(0, down)) / LD_SCROLL * LD_SPEED);
      if (v) d.sc.scrollTop += v;
      scrolled = d.sc.scrollTop !== d.st;
      d.st = d.sc.scrollTop;
    }
    if (d.moved || scrolled) { d.moved = false; update(d); }
    d.raf = requestAnimationFrame(loop);
  };
  const cleanup = d => {
    dragRef.current = null;
    cancelAnimationFrame(d.raf);
    document.removeEventListener("pointermove", d.onMove);
    document.removeEventListener("pointerup", d.onUp);
    document.removeEventListener("pointercancel", d.onCancel);
    window.removeEventListener("keydown", d.onKey, true);
    d.ghost.remove(); d.sw.remove(); d.ln.remove();
    d.srcEl.style.opacity = d.op0;
  };
  const finish = (cancel, x, y) => {
    const d = dragRef.current;
    if (!d) return;
    if (!cancel && x != null) { d.lx = x; d.ly = y; update(d); }
    const tg = cancel ? null : d.target;
    cleanup(d);
    // 動かして離した直後の click で、行（編集画面など）が開かないようにする（その1回だけ）
    if (d.armed) {
      const eat = ev => { ev.stopPropagation(); ev.preventDefault(); window.removeEventListener("click", eat, true); };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 0);
    }
    if (tg) onDropRef.current(d.src, tg, d.srcGenre);
  };
  useEffect(() => () => { const d = dragRef.current; if (d) cleanup(d); }, []); // 途中で画面が消えたとき
  const down = e => {
    if (dragRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const srcEl = e.currentTarget.closest("[" + rowAttr + "]");
    const scope = srcEl && srcEl.closest("[data-drag-scope]");
    if (!scope || scope.getAttribute("data-drag-scope") !== scopeId.current) return;
    e.stopPropagation();
    if (e.pointerType === "mouse") e.preventDefault(); // マウスで動かすときに文字が選ばれないように
    if (getComputedStyle(scope).position === "static") scope.style.position = "relative";
    // 行・空のジャンルの枠の位置（一覧の箱の中の座標）
    const sr = scope.getBoundingClientRect(), ox = sr.left + scope.clientLeft, oy = sr.top + scope.clientTop;
    const mine = el => el.closest("[data-drag-scope]") === scope;
    const box = el => { const r = el.getBoundingClientRect(); return { el, x:r.left - ox, y:r.top - oy, w:r.width, h:r.height }; };
    const tiles = [...scope.querySelectorAll("[" + rowAttr + "]")].filter(mine)
      .map(el => ({ ...box(el), idx:Number(el.getAttribute(rowAttr)), genre:el.getAttribute("data-genre") || undefined }));
    const empties = [...scope.querySelectorAll("[data-genre-empty]")].filter(mine)
      .map(el => ({ ...box(el), empty:true, genre:el.getAttribute("data-genre-empty") }));
    const src = tiles.find(t => t.el === srcEl);
    if (!src) return;
    const rows = [];
    [...tiles, ...empties].filter(t => t.w > 0 && t.h > 0).forEach(t => {
      let r = rows.find(q => Math.abs(q.y - t.y) < 2);
      if (!r) { r = { y:t.y, h:t.h, tiles:[] }; rows.push(r); }
      r.h = Math.max(r.h, t.h); r.tiles.push(t);
    });
    rows.sort((p, q) => p.y - q.y);
    rows.forEach(r => r.tiles.sort((p, q) => p.x - q.x));
    const seq = rows.flatMap(r => r.tiles);
    const multi = rows.some(r => r.tiles.length > 1);
    let gapY = 0, gapX = 10;
    for (let i = 1; i < rows.length; i++) { const g = rows[i].y - (rows[i - 1].y + rows[i - 1].h); if (g > 0 && (!gapY || g < gapY)) gapY = g; }
    const wide = rows.find(r => r.tiles.length > 1);
    if (wide) gapX = Math.max(0, wide.tiles[1].x - (wide.tiles[0].x + wide.tiles[0].w));
    // 自動でスクロールする箱（一覧が入っている、一番近いスクロールする箱）
    let sc = scope.parentElement;
    while (sc && sc !== document.body && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;
    if (sc === document.body) sc = null;
    // 半透明の写し（掴んだ行の見た目をそのまま写す。写しは並びの外に置き、縁や線はその上に出す）
    const ghost = srcEl.cloneNode(true);
    [ghost, ...ghost.querySelectorAll("*")].forEach(n => {
      ["id", "aria-label", rowAttr, "data-drag-idx", "data-genre", "data-olist-key", "data-card-id", "data-kb-target"].forEach(a => n.removeAttribute(a));
    });
    ghost.setAttribute("aria-hidden", "true");
    Object.assign(ghost.style, { position:"absolute", left:src.x + "px", top:src.y + "px", width:src.w + "px", height:src.h + "px",
      margin:"0", boxSizing:"border-box", zIndex:"30", pointerEvents:"none", opacity:"0.75", transform:"scale(1.02)", transition:"none",
      willChange:"transform", boxShadow:"0 12px 28px rgba(0,0,0,0.3)" });
    const rad = (parseFloat(getComputedStyle(srcEl).borderTopLeftRadius) || 12) + 4;
    const mark = css => { const el = document.createElement("div"); el.setAttribute("aria-hidden", "true"); el.style.cssText = css; return el; };
    const sw = mark(`position:absolute;left:0;top:0;display:none;box-sizing:border-box;border:3px solid ${C.accent};border-radius:${rad}px;`
      + `background:${C.accent}1f;pointer-events:none;z-index:31;align-items:center;justify-content:center`);
    sw.innerHTML = LD_ICONS;
    [...sw.children].forEach(b => { b.style.background = C.accent; b.style.color = "#fff"; });
    const ln = mark(`position:absolute;left:0;top:0;display:none;border-radius:2px;background:${C.accent};pointer-events:none;z-index:31`);
    const dot = multi ? ["left:-3px;top:-5px", "left:-3px;bottom:-5px"] : ["left:-5px;top:-3px", "right:-5px;top:-3px"];
    dot.forEach(p => { const b = document.createElement("span"); b.style.cssText = `position:absolute;${p};width:10px;height:10px;border-radius:50%;background:${C.accent}`; ln.appendChild(b); });
    scope.appendChild(sw); scope.appendChild(ln); scope.appendChild(ghost);
    const op0 = srcEl.style.opacity;
    srcEl.style.opacity = "0.3";
    const onMove = ev => {
      const d = dragRef.current;
      if (!d || ev.pointerId !== d.pid) return;
      if (ev.pointerType === "mouse" && !(ev.buttons & 1)) { finish(true); return; }
      d.lx = ev.clientX; d.ly = ev.clientY; d.moved = true;
      if (!d.armed && Math.abs(d.lx - d.x0) + Math.abs(d.ly - d.y0) > 6) d.armed = true;
    };
    const onUp = ev => { const d = dragRef.current; if (d && ev.pointerId === d.pid) finish(false, ev.clientX, ev.clientY); };
    const onCancel = ev => { const d = dragRef.current; if (d && ev.pointerId === d.pid) finish(true); };
    const onKey = ev => { if (ev.key === "Escape") { ev.preventDefault(); finish(true); } };
    dragRef.current = { pid:e.pointerId, src:src.idx, srcGenre:src.genre, srcEl, op0, scope, sc, rows, seq, multi, gapX, gapY: gapY || 8,
      vis: seq.filter(t => !t.empty).map(t => t.idx), w:scope.clientWidth, ghost, sw, ln,
      p0x:e.clientX - ox, p0y:e.clientY - oy, x0:e.clientX, y0:e.clientY, lx:e.clientX, ly:e.clientY,
      target:null, moved:false, armed:false, st: sc ? sc.scrollTop : 0, raf:0, onMove, onUp, onCancel, onKey };
    document.addEventListener("pointermove", onMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    dragRef.current.raf = requestAnimationFrame(loop);
  };
  const downRef = useRef(down); downRef.current = down;
  const handle = useMemo(() => ({ onPointerDown: e => downRef.current(e), style: { touchAction:"none", cursor:"grab" } }), []);
  return { handleProps: () => handle, scopeProps: { "data-drag-scope": scopeId.current } };
}
// 並びの中の src を、入れ替え / 前後に入れる（一覧の並べ替えの結果）。変わらないときは null
function listDrop(list, s, tg) {
  if (!tg || !tg.tile || tg.type === "genre") return null;
  const t = tg.tile.idx;
  if (s < 0 || t < 0 || s >= list.length || t >= list.length || s === t) return null;
  const next = [...list];
  if (tg.type === "swap") { [next[s], next[t]] = [next[t], next[s]]; return next; }
  const [item] = next.splice(s, 1);
  next.splice((t > s ? t - 1 : t) + (tg.side === "R" ? 1 : 0), 0, item);
  return next;
}
// 一覧（配列）の並べ替え。setList には、前の並びから次の並びを作る関数を渡す
function useDragSort(list, setList) {
  const setRef = useRef(setList); setRef.current = setList;
  const drag = useListDrag((src, tg) => setRef.current(p => listDrop(p, src, tg) || p));
  return { handleProps: drag.handleProps, cardProps: i => ({ "data-drag-idx": i }), scopeProps: drag.scopeProps };
}

// 6つの点は1枚の図形で描く（行が多い一覧で要素を減らす）
const DRAG_DOTS = [[1.5,1.5],[7.5,1.5],[1.5,7.5],[7.5,7.5],[1.5,13.5],[7.5,13.5]]
  .map(([x,y]) => `M${x-1.5} ${y}a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0Z`).join("");
const DragHandle = ({ dragProps = {} }) => (
  <div {...dragProps}
    onClick={e => e.stopPropagation()}
    onContextMenu={e => e.preventDefault()}
    style={{ display:"flex", justifyContent:"center", alignItems:"center",
      padding:"0 7px", cursor:"grab", flexShrink:0, alignSelf:"stretch",
      touchAction:"none", background:"transparent", WebkitUserSelect:"none", userSelect:"none", WebkitTouchCallout:"none",
      minWidth:26 }}>
    <svg width="9" height="15" viewBox="0 0 9 15" aria-hidden="true" style={{ display:"block" }}><path d={DRAG_DOTS} fill={C.muted} /></svg>
  </div>
);

const calcBundlePrice = (b, items) => {
  if (b.priceOverride != null && b.priceOverride !== "") return Number(b.priceOverride);
  return b.components.reduce((s, c) => {
    const it = items.find(i => i.id === c.itemId);
    return s + (it ? it.price * c.qty : 0);
  }, 0);
};

function useWinWidth() {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const h = () => setW(window.innerWidth);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return w;
}

function useWinSize() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const h = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return size;
}

// ── PAGINATION ───────────────────────────────────────────────
const PAGE_SIZE = 20;
// 件数が減ってページが範囲外になったら最終ページに収める
function usePage(total, perPage = PAGE_SIZE) {
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(total / perPage) - 1);
  const cur = Math.min(page, last);
  return [cur, setPage, cur * perPage];
}
const PG_CHEV = { first:"M11 17l-5-5 5-5M18 17l-5-5 5-5", prev:"M15 18l-6-6 6-6", next:"M9 18l6-6-6-6", last:"M13 17l5-5-5-5M6 17l5-5-5-5" };
const PgIcon = ({ d, size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display:"block", flexShrink:0 }}><path d={d} /></svg>
);
// 一覧（スクロールする箱）と、その下に浮かせるページ送り。
// ページ送りはスクロールする箱の外に重ねて置く（スクロールしても位置が変わらず、押した場所もずれない）。
// 2ページ以上あるときは一覧の下に余白を足すので、一番下まで送ると最後の行はページ送りより上に出る（重ならない）
const PAGER_GAP = 12;                  // 一覧の下端からページ送りまで
const PAGER_ROOM = 44 + PAGER_GAP + 4; // 2ページ以上のとき一覧の下に足す余白（ページ送りの高さ + すき間）
// topSignal: 変わったら一番上までスクロールする
function PagedScroll({ page, total, perPage = PAGE_SIZE, onChange, pad = [12, 12, 12], style, topSignal, children }) {
  const scRef = useRef(null);
  useEffect(() => { if (topSignal && scRef.current) scRef.current.scrollTop = 0; }, [topSignal]);
  const paged = total > perPage;
  const [pt, px, pb] = pad;
  const change = n => { onChange(n); const sc = scRef.current; if (sc) sc.scrollTop = 0; };
  return (
    <div style={{ position:"relative", display:"flex", flexDirection:"column", minHeight:0, height:"100%", ...style }}>
      <div ref={scRef} data-paged-scroll="" style={{ flex:"1 1 auto", minHeight:0, overflowY:"auto", overflowX:"hidden", boxSizing:"border-box",
        padding:`${pt}px ${px}px ${paged ? Math.max(pb, PAGER_ROOM) : pb}px` }}>
        {children}
      </div>
      {paged && <Pager page={page} total={total} perPage={perPage} onChange={change} />}
    </div>
  );
}
// ページ送り。真ん中の「n / N」を押すとページの一覧が上に開き、選んだページへ飛ぶ（DPSnance のページ選択と同じ形）
function Pager({ page, total, perPage = PAGE_SIZE, onChange }) {
  const rootRef = useRef(null);
  const faceRef = useRef(null);
  const menuRef = useRef(null);
  const [menu, setMenu] = useState(null); // 開いているとき { h: 一覧の高さの上限, w: 幅 }
  const count = Math.max(1, Math.ceil(total / perPage));
  const last = count - 1;
  const cur = Math.min(Math.max(0, page), last);
  useEffect(() => {
    if (!menu) return undefined;
    const down = e => {
      const r = rootRef.current;
      if (!r || r.contains(e.target)) return;
      setMenu(null);
      // 外を押して閉じたときは、その一押しで下の行やボタン（削除など）が反応しないようにする
      const t0 = performance.now();
      const eat = ev => { window.removeEventListener("click", eat, true); if (performance.now() - t0 < 800) { ev.stopPropagation(); ev.preventDefault(); } };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 800);
    };
    const key = e => { if (e.key === "Escape") setMenu(null); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); };
  }, [menu]);
  // 開いたとき、今のページが一覧の真ん中に見えるようにする
  useLayoutEffect(() => {
    const m = menuRef.current;
    const on = m && m.querySelector('[aria-selected="true"]');
    if (on) m.scrollTop = Math.max(0, on.offsetTop - (m.clientHeight - on.offsetHeight) / 2);
  }, [menu]);
  if (last < 1) return null;
  const go = p => { setMenu(null); const n = Math.min(Math.max(0, p), last); if (n !== cur) onChange(n); };
  const toggle = () => {
    if (menu) { setMenu(null); return; }
    // 上に開く。一覧の上端を越えない高さにする
    const r = rootRef.current, host = r && r.parentElement, f = faceRef.current;
    const room = r && host ? r.getBoundingClientRect().top - host.getBoundingClientRect().top - 12 : 240;
    setMenu({ h: Math.max(96, Math.min(264, room)), w: f ? f.offsetWidth : 80 });
  };
  const atFirst = cur <= 0, atLast = cur >= last;
  const h = 36;
  const btn = dis => ({
    width:h, height:h, padding:0, borderRadius:10, border:"none", background:"transparent", color:C.sub,
    opacity: dis ? 0.35 : 1, cursor: dis ? "default" : "pointer", flexShrink:0,
    display:"inline-flex", alignItems:"center", justifyContent:"center",
  });
  const label = n => `${n} / ${count}`;
  // 幅の基準: 一番長い「NN / NN」の幅を常に取っておき、ページが変わっても左右のボタンが動かないようにする
  const widest = `${String(count).replace(/\d/g, "8")} / ${count}`;
  const dark = C === THEMES.dark;
  return (
    <div ref={rootRef} data-pager="" style={{ position:"absolute", left:"50%", bottom:PAGER_GAP, transform:"translateX(-50%)",
      width:"max-content", zIndex:20, "--pg-press":C.accentSoft, "--pg-press-fg":C.accent, "--pg-hover":C.surface3 }}>
      {menu && (
        <div ref={menuRef} role="listbox" aria-label="ページ" style={{ position:"absolute", left:"50%", bottom:"calc(100% + 6px)",
          transform:"translateX(-50%)", minWidth: menu.w + 16, maxHeight: menu.h, overflowY:"auto", boxSizing:"border-box",
          padding:4, borderRadius:12, background:C.surface, border:`1px solid ${C.border}`,
          boxShadow: dark ? "0 10px 28px rgba(0,0,0,0.55)" : "0 10px 28px rgba(60,45,20,0.2)" }}>
          {Array.from({ length:count }, (_, i) => {
            const on = i === cur;
            return (
              <button key={i} role="option" aria-selected={on} onClick={() => go(i)} className="no-press pg-opt"
                style={{ display:"block", width:"100%", height:36, padding:"0 14px", borderRadius:8, border:"none",
                  background: on ? C.accentDim : "transparent", color: on ? C.accent : C.text, cursor:"pointer",
                  fontSize:fz(13), fontWeight: on ? 800 : 600, fontVariantNumeric:"tabular-nums", whiteSpace:"nowrap", textAlign:"center" }}>
                {label(i + 1)}
              </button>
            );
          })}
        </div>
      )}
      <div style={{ display:"flex", alignItems:"center", gap:2, padding:3, borderRadius:13,
        background:C.surface, border:`1px solid ${C.border}`,
        boxShadow: dark ? "0 6px 18px rgba(0,0,0,0.5)" : "0 6px 18px rgba(60,45,20,0.16)" }}>
        <button onClick={() => go(0)} disabled={atFirst} aria-label="最初のページ" className="no-press pg-btn" style={btn(atFirst)}><PgIcon d={PG_CHEV.first} /></button>
        <button onClick={() => go(cur-1)} disabled={atFirst} aria-label="前のページ" className="no-press pg-btn" style={btn(atFirst)}><PgIcon d={PG_CHEV.prev} /></button>
        {(() => {
          const faceStyle = { height:h, padding:"0 10px 0 12px", margin:"0 2px", borderRadius:10, flexShrink:0, boxSizing:"border-box",
            border:`1px solid ${menu ? C.accent : C.border}`, background: menu ? C.surface : C.surface2, color:C.text,
            boxShadow: menu ? `0 0 0 2px ${C.accentSoft}` : "none",
            display:"inline-flex", alignItems:"center", gap:6, cursor:"pointer",
            fontSize:fz(13), fontWeight:800, fontVariantNumeric:"tabular-nums" };
          const inner = (
            <>
              <span style={{ display:"grid", whiteSpace:"nowrap" }}>
                <span aria-hidden="true" style={{ gridArea:"1 / 1", visibility:"hidden" }}>{widest}</span>
                <span style={{ gridArea:"1 / 1", textAlign:"center" }}>{label(cur + 1)}</span>
              </span>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={menu ? C.accent : C.muted} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                style={{ display:"block", flexShrink:0, transform: menu ? "rotate(180deg)" : "none", transition:"transform 0.15s ease" }}><polyline points="6 9 12 15 18 9" /></svg>
            </>
          );
          // 指で操作する画面（iPhone・iPad）: iOS の選択（ホイール）でページを選ぶ（見えない select を重ねる）
          if (!FINE_POINTER) return (
            <div ref={faceRef} className="pg-face" style={{ ...faceStyle, position:"relative" }}>
              {inner}
              <select value={cur} onChange={e => go(Number(e.target.value))} aria-label="ページ"
                style={{ position:"absolute", top:-1, left:-1, width:"calc(100% + 2px)", height:"calc(100% + 2px)", margin:0, opacity:0, cursor:"pointer", fontSize:16 }}>
                {Array.from({ length:count }, (_, i) => <option key={i} value={i}>{label(i + 1)}</option>)}
              </select>
            </div>
          );
          // マウス（Windows・Mac）: 上に一覧を開く
          return (
            <button ref={faceRef} onClick={toggle} aria-haspopup="listbox" aria-expanded={!!menu} className="no-press pg-face" style={faceStyle}>
              {inner}
            </button>
          );
        })()}
        <button onClick={() => go(cur+1)} disabled={atLast} aria-label="次のページ" className="no-press pg-btn" style={btn(atLast)}><PgIcon d={PG_CHEV.next} /></button>
        <button onClick={() => go(last)} disabled={atLast} aria-label="最後のページ" className="no-press pg-btn" style={btn(atLast)}><PgIcon d={PG_CHEV.last} /></button>
      </div>
    </div>
  );
}

// ── 一覧の行の「複製・削除」 ──────────────────────────────────────
// メニューで「スワイプ」（初期）か「ボタン」を選ぶ。
// スワイプ: 行を左へ大きくずらして離すと削除、右へずらして離すと複製（複製できる一覧だけ）。ボタンは出さない。
//   確認のポップアップが出ている間は行をずらしたままにし、キャンセルしたら元の位置へ戻す。
//   縦に動かしたときは何もしない（一覧のスクロールを優先）。
// ボタン: 行の右上にはみ出した × を出す（複製は各一覧の「複製」ボタン）。スワイプはしない
const ActionMode = React.createContext("swipe");
const SWIPE_FIRE_MAX = 110;   // ここまでずらして離すと実行（行の幅の 30% と小さいほう）
const SWIPE_MAX = 0.6;        // 行の幅のこの割合までしかずらせない
// 1列の一覧の中でも横2列の格子の中でも、中の行を外側の高さいっぱいに広げる（2列で隣と高さがそろう）
const SWIPE_FILL = { display:"grid", gridTemplateColumns:"minmax(0, 1fr)" };
const SW_ICON = {
  del: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>,
  copy: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>,
};
// onLeft: 左へずらしたとき（削除）。onRight: 右へずらしたとき（複製）。どちらも確認の結果を返す Promise を返してよい
function SwipeRow({ onLeft, onRight, radius = 10, style, leftLabel = "削除", children }) {
  const mode = React.useContext(ActionMode);
  const rowRef = useRef(null);
  const actRef = useRef(null);
  const st = useRef(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const [dir, setDir] = useState(0);     // 見せている向き: -1 左（削除）/ 1 右（複製）/ 0 なし
  const [moving, setMoving] = useState(false); // 指で動かしている間（なめらかな戻りを付けない）
  const setX = x => { const el = rowRef.current; if (el) el.style.setProperty("--swx", x + "px"); };
  const fireAt = () => Math.min(SWIPE_FIRE_MAX, (st.current ? st.current.w : 300) * 0.3);
  const arm = on => { const a = actRef.current; if (a) { a.style.opacity = on ? "1" : "0.55"; a.style.transform = on ? "scale(1)" : "scale(0.9)"; } };
  // 元の位置へ戻す（戻りきったら背景も消す）
  const back = () => {
    setMoving(false); setX(0);
    setTimeout(() => { if (alive.current) setDir(0); }, 200);
  };
  if (mode !== "swipe") {
    return (
      <div style={{ ...SWIPE_FILL, minWidth:0, position: onLeft ? "relative" : undefined, ...style }}>
        <div style={SWIPE_FILL}>{children}</div>
        {onLeft && (
          <button onClick={e => { e.stopPropagation(); onLeft(); }} aria-label={leftLabel} className="no-press x-badge"
            style={{ position:"absolute", top:-12, right:-12, zIndex:3, width:32, height:32, padding:0, border:"none", background:"transparent",
              cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", "--xb-press":C.danger }}>
            <span style={{ width:22, height:22, borderRadius:"50%", boxSizing:"border-box", background:C.surface, border:`1px solid ${C.border}`,
              boxShadow:"0 1px 3px rgba(0,0,0,0.14)", color:C.sub, display:"flex", alignItems:"center", justifyContent:"center" }}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </span>
          </button>
        )}
      </div>
    );
  }
  const onPointerDown = e => {
    if (!onLeft && !onRight) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (dir !== 0) return; // 確認中・戻り中
    const el = rowRef.current;
    st.current = { pid:e.pointerId, x:e.clientX, y:e.clientY, on:false, off:0, w: el ? el.offsetWidth : 300 };
  };
  const onPointerMove = e => {
    const t = st.current;
    if (!t || e.pointerId !== t.pid) return;
    if (e.pointerType === "mouse" && !(e.buttons & 1)) { st.current = null; return; }
    const dx = e.clientX - t.x, dy = e.clientY - t.y;
    if (!t.on) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { st.current = null; return; }
      if (Math.abs(dx) < 8) return;
      if ((dx < 0 && !onLeft) || (dx > 0 && !onRight)) { st.current = null; return; }
      t.on = true; t.d = dx < 0 ? -1 : 1;
      try { e.currentTarget.setPointerCapture(t.pid); } catch (err) { /* 取れなくても動く */ }
      const ae = document.activeElement;
      if (ae && rowRef.current && rowRef.current.contains(ae) && ae.blur) ae.blur();
      setMoving(true); setDir(t.d);
    }
    const lim = t.w * SWIPE_MAX;
    t.off = t.d < 0 ? Math.max(-lim, Math.min(0, dx)) : Math.min(lim, Math.max(0, dx));
    setX(t.off);
    arm(Math.abs(t.off) >= fireAt());
  };
  const onPointerUp = e => {
    const t = st.current;
    if (!t || e.pointerId !== t.pid) return;
    st.current = null;
    if (!t.on) return;
    try { e.currentTarget.releasePointerCapture(t.pid); } catch (err) { /* 取れなくても動く */ }
    // ずらした直後の click で行の中のボタンや入力欄・編集画面が反応しないようにする
    const eat = ev => { ev.stopPropagation(); ev.preventDefault(); };
    window.addEventListener("click", eat, true);
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    if (Math.abs(t.off) < fireAt()) { back(); return; }
    // 実行。確認が出ている間はこの位置のまま。終わったら（消えていなければ）元へ戻す
    setMoving(false);
    const run = t.d < 0 ? onLeft : onRight;
    Promise.resolve(run && run()).finally(() => { if (alive.current) back(); });
  };
  const shown = dir !== 0;
  const isDel = dir < 0;
  return (
    <div ref={rowRef} data-swipe-row=""
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      style={{ ...SWIPE_FILL, minWidth:0, touchAction:"pan-y", "--swx":"0px",
        ...(shown ? { position:"relative", overflow:"hidden", borderRadius:radius } : null), ...style }}>
      {shown && (
        <div aria-hidden="true" style={{ position:"absolute", inset:0, borderRadius:radius, background: isDel ? C.danger : C.accent,
          display:"flex", alignItems:"center", justifyContent: isDel ? "flex-end" : "flex-start", padding:"0 22px", color:"#fff" }}>
          <span ref={actRef} style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:3, opacity:0.55, transform:"scale(0.9)",
            transition:"opacity 0.12s, transform 0.12s", fontSize:fz(12), fontWeight:800, whiteSpace:"nowrap" }}>
            {isDel ? SW_ICON.del : SW_ICON.copy}{isDel ? leftLabel : "複製"}
          </span>
        </div>
      )}
      <div style={shown ? { ...SWIPE_FILL, position:"relative", transform:"translateX(var(--swx))", transition: moving ? "none" : "transform 0.18s ease" } : SWIPE_FILL}>
        {children}
      </div>
    </div>
  );
}

// ── TAB PANE ─────────────────────────────────────────────────
// 一度開いたタブは描いた状態のまま（不透明のまま）重ねて持ち、表示中のタブを一番上に出すだけで切り替える。
// 透明度や pointer-events（中の要素すべてに受け継がれる）を変えないので、切り替えのたびに中身の計算や
// 描き直しが起きない（隠していたタブを出すときに、タブ全体を描き直していたのが重さの原因だった）。
// 下にあるタブは上のタブに隠れて見えず、押しても上のタブにしか届かない。
// 下の操作バー（単品/セットなど）も各タブの中に持つので、切り替えで表示領域の大きさが変わらない。
// 中身は表示中だけ描き直す。表示から外れるときも描き直さず、表示に戻ったときに最新の内容にする
const PaneActive = React.createContext(true);
const PaneBody = React.memo(function PaneBody({ children }) {
  return children;
}, (prev, next) => !next.active);
function TabPane({ active, controls, children }) {
  return (
    <div aria-hidden={active ? undefined : "true"}
      style={{ position:"absolute", inset:0, background:C.bg, willChange:"opacity",
        zIndex: active ? 2 : 1,
        display:"flex", flexDirection:"column" }}>
      <PaneActive.Provider value={active}>
        <PaneBody active={active}>
          <div style={{ flex:1, minHeight:0, position:"relative" }}>
            <div style={{ position:"absolute", inset:0 }}>{children}</div>
          </div>
          {controls}
        </PaneBody>
      </PaneActive.Provider>
    </div>
  );
}

// タブボタンは指が触れた瞬間に切り替える（指を離したあとの click を待たない）。
// 表示中のタブをもう一度押したとき（リセット）は、誤操作を避けるため指を離した時点で行う
function tabTapProps(onTap, isCurrent) {
  return {
    onPointerDown: e => {
      if (isCurrent) { e.currentTarget._tapped = false; return; }
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.currentTarget._tapped = true;
      onTap();
    },
    onClick: e => {
      if (e.currentTarget._tapped) { e.currentTarget._tapped = false; return; }
      onTap();
    },
  };
}

// ── 全画面の重ね表示 ─────────────────────────────────────────
// タブの中で開く「背景ぼかし付き」の全画面表示は、タブの外（アプリの一番外側）に出して描く。
// タブは重ねて持っているため、タブの中に置いたままだと、ぼかしがヘッダーやタブバーに届かない
const FULLSCREEN_HOST_ID = "doujin-fullscreen-host";
function FullScreen({ children }) {
  const active = React.useContext(PaneActive);
  if (!active) return null; // 非表示のタブからは出さない
  const host = typeof document !== "undefined" ? document.getElementById(FULLSCREEN_HOST_ID) : null;
  if (!host) return children;
  const RD = (typeof ReactDOM !== "undefined" && ReactDOM) || (typeof window !== "undefined" && window.ReactDOM) || null; // eslint-disable-line no-undef
  if (RD && RD.createPortal) return RD.createPortal(children, host);
  // ReactDOM が使えない環境では、createPortal と同じ形のものを直接作る（React 16〜19 共通の形）
  if (/^1[6-9]\./.test(React.version || "")) return { $$typeof: Symbol.for("react.portal"), key: null, children, containerInfo: host, implementation: null };
  return children;
}

// ── 画面のキーボード ─────────────────────────────────────────
// iPhone・iPad では、キーボードが出ても画面（重ねて出す画面の大きさ）は縮まず、見えている範囲だけが縮む。
// そのままだと、下のほうの入力欄やボタンがキーボードの裏に隠れる（見えない入力欄のときは iOS も動かしてくれない）。
// 入力中は見えている範囲（画面の座標の上端・下端）を kb.vis に持ち、重ねて出す画面（KbFit）をその範囲に収め、
// 入力中の欄（data-kb-target を付けた箱の中なら、その箱ごと）が見える所まで、入っている箱をスクロールする。
// アプリが埋め込み（iframe）で開かれているときはキーボードの大きさが分からないことがあるので、
// 指で操作する端末では、画面の大きさからキーボードの高さを見込んで同じようにする
const kb = { field: null, vis: null, base: 0, shiftUntil: 0, subs: new Set() };
const KB_IN_FRAME = (() => { try { return typeof window !== "undefined" && window.self !== window.top; } catch (e) { return true; } })();
const KB_TOUCH = typeof window !== "undefined" && !FINE_POINTER
  && ((typeof navigator !== "undefined" && navigator.maxTouchPoints > 0) || "ontouchstart" in window);
const kbIsText = el => !!el && el.nodeType === 1 && !el.readOnly && !el.disabled && (el.tagName === "TEXTAREA" || el.isContentEditable
  || (el.tagName === "INPUT" && /^(text|search|url|tel|email|password|number)$/.test(el.type || "text")));
// 重ねて出す画面と同じ大きさ（画面に固定した見えない箱）の高さ。キーボードが出ても変わらない
let kbProbe = null;
function kbLayoutH() {
  if (typeof document === "undefined" || !document.body) return 0;
  if (!kbProbe || !kbProbe.isConnected) {
    kbProbe = document.createElement("div");
    kbProbe.setAttribute("aria-hidden", "true");
    kbProbe.style.cssText = "position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none";
    document.body.appendChild(kbProbe);
  }
  return kbProbe.offsetHeight || window.innerHeight || 0;
}
// 見込むキーボードの高さ（予測変換の列を含めて、少し多めに見る）
function kbGuess(lh) {
  const sc = window.screen || {}, portrait = window.innerHeight >= window.innerWidth;
  const long = Math.max(sc.width || 0, sc.height || 0), short = Math.min(sc.width || 0, sc.height || 0);
  const h = (portrait ? long : short) || lh;
  const r = short && short < 600 ? (portrait ? 0.45 : 0.62) : (portrait ? 0.34 : 0.52);
  return Math.max(0, Math.min(Math.round(h * r), lh - 100));
}
function kbCompute() {
  const lh = kbLayoutH();
  let f = kb.field;
  if (f && (!f.isConnected || document.activeElement !== f)) f = kb.field = null;
  if (!f) { kb.base = lh; kb.vis = null; return; }
  const vv = window.visualViewport;
  if (vv && Math.abs((vv.scale || 1) - 1) > 0.05) { kb.vis = null; return; } // 拡大しているときは iOS に任せる
  if (vv) {
    const top = vv.offsetTop || 0, bottom = top + vv.height;
    if (lh - bottom > 60 || top > 1) { kb.vis = { top, bottom }; return; }
  }
  if (kb.base && lh < kb.base - 60) { kb.vis = { top: 0, bottom: lh }; return; } // 画面ごと縮んだ（隠れてはいない）
  kb.vis = KB_IN_FRAME && KB_TOUCH ? { top: 0, bottom: lh - kbGuess(lh) } : null;
}
function kbUpdate() { kbCompute(); kb.subs.forEach(fn => fn()); }
const kbTarget = field => (field.closest && field.closest("[data-kb-target]")) || field;
// 入力中の欄（data-kb-target の箱があればその箱）を、入っているスクロールする箱の中で、見えている範囲に入るまで動かす
function kbReveal(field, vis) {
  const t = kbTarget(field);
  let sc = t.parentElement;
  for (; sc && sc !== document.body; sc = sc.parentElement) {
    const oy = getComputedStyle(sc).overflowY;
    if ((oy === "auto" || oy === "scroll") && sc.scrollHeight > sc.clientHeight + 1) break;
  }
  if (!sc || sc === document.body) return;
  const sr = sc.getBoundingClientRect(), tr = t.getBoundingClientRect(), M = 10;
  const top = Math.max(sr.top, vis.top) + M, bottom = Math.min(sr.bottom, vis.bottom) - M;
  if (bottom - top < 24) return;
  let d = tr.bottom > bottom ? tr.bottom - bottom : 0;
  if (tr.top - d < top) d = tr.top - top; // 箱に収まらないときは上端をそろえる
  // 下に残っているのが少し（ボタンの列など）なら、欄が見えている範囲でそこまで見せる
  const rest = sc.scrollHeight - sc.clientHeight - (sc.scrollTop + d);
  if (rest > 0 && rest <= 72) d += Math.max(0, Math.min(rest, tr.top - d - top));
  if (Math.abs(d) >= 1) { sc.scrollTop += d; kb.shiftUntil = Date.now() + 500; }
}
// 入力中の欄が見えているか（背の高い欄は上のほうが見えていればよい）
function kbSeen(field, vis) {
  const r = kbTarget(field).getBoundingClientRect();
  return r.top >= vis.top - 1 && r.top + Math.min(r.height, 40) <= vis.bottom + 1;
}
// 見えている範囲が狭いとき（スマホの横向きなど）は、シートを縮めずに、箱ごとスクロールして見られるようにする
const KB_SCROLL_MIN = 240;
function kbScrollMode(el, on) {
  if (!!el._kbS === on) return;
  el._kbS = on;
  const c = el.firstElementChild;
  if (on) {
    el._kbSave = [el.style.overflowY, el.style.alignItems, c ? c.style.maxHeight : ""];
    el.style.overflowY = "auto"; el.style.alignItems = "flex-start";
    if (c) c.style.maxHeight = "none";
  } else if (el._kbSave) {
    el.style.overflowY = el._kbSave[0]; el.style.alignItems = el._kbSave[1];
    if (c) c.style.maxHeight = el._kbSave[2];
    el._kbSave = null;
  }
}
// KbFit の箱を、親（画面いっぱいの重ね板）のうち見えている範囲に合わせる（隠れている上下の分だけ詰める）
function kbFitBox(el, pad) {
  const v = kb.vis, p = el.parentElement;
  let t = 0, b = 0, room = 0;
  if (v && p) {
    const r = p.getBoundingClientRect();
    t = Math.max(0, Math.round(v.top - r.top));
    b = Math.max(0, Math.round(r.bottom - v.bottom));
    if (r.height - t - b < 60) b = Math.max(0, Math.round(r.height - t - 60));
    room = r.height - t - b - 2 * (pad || 0);
  }
  const changed = el._kbT !== t || el._kbB !== b;
  if (changed) {
    const was = el._kbT > 0 || el._kbB > 0, on = t > 0 || b > 0;
    if (kb.field) kb.shiftUntil = Date.now() + 500;
    el._kbT = t; el._kbB = b;
    el.style.top = t + "px"; el.style.bottom = b + "px";
    if (pad != null) {
      if (on && !was) el._kbPad = [el.style.paddingTop, el.style.paddingBottom];
      if (on) { el.style.paddingTop = pad + "px"; el.style.paddingBottom = pad + "px"; }
      else if (was && el._kbPad) { el.style.paddingTop = el._kbPad[0]; el.style.paddingBottom = el._kbPad[1]; el._kbPad = null; }
    }
    kbScrollMode(el, on && (!!el._kbS || room < KB_SCROLL_MIN));
  }
  const f = v && kb.field;
  if (f && el.contains(f) && (changed || el._kbField !== f)) {
    kbReveal(f, v);
    // 縮めたシートの中では見せられないとき（入っている箱が小さすぎる）は、箱ごとスクロールにする
    if (!el._kbS && (t > 0 || b > 0) && !kbSeen(f, v)) { kbScrollMode(el, true); kbReveal(f, v); }
  }
  el._kbField = f || null;
}
// 重ねて出す画面の、中身を並べる箱（親いっぱい）。キーボードが出ている間は、見えている範囲に収まるよう上下を詰める。
// pad: 詰めている間の上下の余白（null なら余白はそのまま）
function KbFit({ style, pad = 8, children, ...rest }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = () => kbFitBox(el, pad);
    kb.subs.add(fit); fit();
    return () => { kb.subs.delete(fit); };
  }, [pad]);
  return <div ref={ref} {...rest} style={{ position:"absolute", top:0, right:0, bottom:0, left:0, ...style }}>{children}</div>;
}
// 入力欄にカーソルが入った・出た、見えている範囲が変わった（キーボードの出し入れ・向きの変更）ときに調べ直す（App で1回だけ使う）
function useKbWatch() {
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let tm = 0;
    const onIn = e => { if (kbIsText(e.target)) { clearTimeout(tm); kb.field = e.target; kbUpdate(); } };
    const onOut = e => {
      if (kbIsText(e.relatedTarget)) return;
      clearTimeout(tm);
      tm = setTimeout(() => { if (!kbIsText(document.activeElement)) { kb.field = null; kbUpdate(); } }, 30);
    };
    // 欄を押した指を離すまでの間に中身が動くと、離した所にある物（背景など）まで押したことになり、
    // 開いている画面が閉じてしまう。動かした直後に、入力中の欄を含む箱へ届いた押し下げは取り消す
    const onClick = e => {
      const f = kb.field;
      if (Date.now() < kb.shiftUntil && f && e.target !== f && e.target && e.target.contains && e.target.contains(f)) { e.stopPropagation(); e.preventDefault(); }
    };
    const vv = window.visualViewport;
    document.addEventListener("click", onClick, true);
    document.addEventListener("focusin", onIn, true);
    document.addEventListener("focusout", onOut, true);
    window.addEventListener("resize", kbUpdate);
    if (vv) { vv.addEventListener("resize", kbUpdate); vv.addEventListener("scroll", kbUpdate); }
    kbUpdate();
    return () => {
      clearTimeout(tm);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("focusin", onIn, true);
      document.removeEventListener("focusout", onOut, true);
      window.removeEventListener("resize", kbUpdate);
      if (vv) { vv.removeEventListener("resize", kbUpdate); vv.removeEventListener("scroll", kbUpdate); }
    };
  }, []);
}

// 写真を読み込んで、長い辺が maxSide 以下になるよう縮める（JPEG の data URL を返す）
// 挨拶の写真の欄（追加・編集のシートで共通）。並んだ写真の右上の × で外し、点線の「追加」で選ぶ（複数可）
function GreetPhotoField({ images, setImages }) {
  const fileRef = useRef(null);
  return (
    <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginBottom:16, paddingTop:4 }}>
      {images.map((src, k) => (
        <div key={k} style={{ position:"relative", width:64, height:64, flexShrink:0 }}>
          <img src={src} alt="" style={{ width:"100%", height:"100%", objectFit:"cover", borderRadius:10, border:`1px solid ${C.border}`, display:"block" }} />
          <button onClick={() => setImages(p => p.filter((_, j) => j !== k))} aria-label="この写真を外す" className="no-press"
            style={{ position:"absolute", top:-8, right:-8, width:24, height:24, padding:0, borderRadius:"50%", cursor:"pointer",
              background:C.surface, border:`1px solid ${C.border}`, color:C.sub, display:"flex", alignItems:"center", justifyContent:"center" }}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
      ))}
      <button onClick={() => fileRef.current && fileRef.current.click()} aria-label="写真を追加"
        style={{ width:64, height:64, flexShrink:0, borderRadius:10, border:`1.5px dashed ${C.border}`, background:C.surface2, color:C.muted,
          display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:3, cursor:"pointer", fontSize:fz(11), fontWeight:700, padding:0 }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        追加
      </button>
      <input ref={fileRef} type="file" accept="image/*" multiple style={{ display:"none" }}
        onChange={async e => {
          const files = [...(e.target.files || [])]; e.target.value = "";
          for (const f of files) { try { const url = await loadImageScaled(f); setImages(p => [...p, url]); } catch (err) { /* 読めない写真は飛ばす */ } }
        }} />
    </div>
  );
}
const loadImageScaled = (file, maxSide = 1600, q = 0.85) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onerror = () => reject(r.error);
  r.onload = () => {
    const img = new Image();
    img.onerror = reject;
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
      const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h);
      cx.drawImage(img, 0, 0, w, h);
      resolve(cv.toDataURL("image/jpeg", q));
    };
    img.src = r.result;
  };
  r.readAsDataURL(file);
});

// 写真を見る画面。2本指で拡大・縮小し、拡大中は1本指で動かせる（ダブルタップでも拡大 / 元に戻す。マウスはホイール）。
// 複数のときは左右の矢印・横にずらす（拡大していないとき）・←→キーで切り替える。
// 写真を押しても閉じない（拡大の操作で閉じないように）。写真の外（余白）を押すか、右上の × / Esc で閉じる
const PV_MAX = 5;
function PhotoViewer({ srcs, index = 0, name, onClose }) {
  const [i, setI] = useState(index);
  const n = srcs.length;
  const boxRef = useRef(null);
  const imgRef = useRef(null);
  const z = useRef({ s:1, x:0, y:0 });   // 拡大率と、写真の中心からのずれ（px）
  const ptrs = useRef(new Map());        // 画面に触れている指
  const gs = useRef(null);               // 今の操作（pinch / pan / swipe）
  const lastTap = useRef(0);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const apply = anim => {
    const el = imgRef.current;
    if (!el) return;
    const { s, x, y } = z.current;
    el.style.transition = anim ? "transform 0.18s ease" : "none";
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${s})`;
  };
  // 拡大した写真が画面の外へ行きすぎないように
  const clamp = () => {
    const el = imgRef.current, box = boxRef.current;
    if (!el || !box) return;
    const { s } = z.current;
    const mx = Math.max(0, (el.offsetWidth * s - box.clientWidth) / 2), my = Math.max(0, (el.offsetHeight * s - box.clientHeight) / 2);
    z.current.x = Math.min(mx, Math.max(-mx, z.current.x));
    z.current.y = Math.min(my, Math.max(-my, z.current.y));
  };
  const reset = anim => { z.current = { s:1, x:0, y:0 }; apply(anim); };
  // (px, py) の点を指の下に残したまま、拡大率を s にする
  const zoomAt = (s, px, py) => {
    const box = boxRef.current.getBoundingClientRect();
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    const k = s / z.current.s;
    z.current = { s, x: (px - cx) - (px - cx - z.current.x) * k, y: (py - cy) - (py - cy - z.current.y) * k };
    clamp();
  };
  const go = d => { setI(k => (k + d + n) % n); };
  useEffect(() => { reset(false); }, [i]);
  useEffect(() => {
    const key = e => {
      if (e.key === "Escape") closeRef.current();
      else if (n > 1 && e.key === "ArrowLeft") go(-1);
      else if (n > 1 && e.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [n]);
  const down = e => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try { boxRef.current.setPointerCapture(e.pointerId); } catch (err) { /* 取れなくても動く */ }
    ptrs.current.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (ptrs.current.size === 2) {
      const [p, q] = [...ptrs.current.values()];
      gs.current = { type:"pinch", d0: Math.max(1, Math.hypot(q.x - p.x, q.y - p.y)), s0: z.current.s, mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2, x0: z.current.x, y0: z.current.y };
    } else if (ptrs.current.size === 1) {
      gs.current = { type: z.current.s > 1.01 ? "pan" : "swipe", sx:e.clientX, sy:e.clientY, x0:z.current.x, y0:z.current.y, moved:false };
    }
  };
  const move = e => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x:e.clientX, y:e.clientY });
    const st = gs.current;
    if (!st) return;
    if (st.type === "pinch") {
      if (ptrs.current.size < 2) return;
      const [p, q] = [...ptrs.current.values()];
      const s = Math.min(PV_MAX, Math.max(1, st.s0 * Math.hypot(q.x - p.x, q.y - p.y) / st.d0));
      // 2本の指の真ん中にある点が、指と一緒に動くようにする
      const box = boxRef.current.getBoundingClientRect();
      const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
      const lx = (st.mx - cx - st.x0) / st.s0, ly = (st.my - cy - st.y0) / st.s0;
      const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
      z.current = { s, x: mx - cx - lx * s, y: my - cy - ly * s };
      clamp(); apply(false);
      return;
    }
    const dx = e.clientX - st.sx, dy = e.clientY - st.sy;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) st.moved = true;
    if (st.type === "pan") { z.current.x = st.x0 + dx; z.current.y = st.y0 + dy; clamp(); apply(false); }
    else if (st.type === "swipe" && n > 1) { z.current.x = dx; apply(false); }
  };
  const up = e => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.delete(e.pointerId);
    const st = gs.current;
    if (!st) return;
    if (st.type === "pinch") {
      if (ptrs.current.size === 1) { // 1本残ったら、そのまま動かせる
        const [p] = [...ptrs.current.values()];
        gs.current = { type: z.current.s > 1.01 ? "pan" : "none", sx:p.x, sy:p.y, x0:z.current.x, y0:z.current.y, moved:true };
      } else { gs.current = null; if (z.current.s < 1.05) reset(true); }
      return;
    }
    if (ptrs.current.size > 0) return;
    gs.current = null;
    const dx = e.clientX - st.sx, dy = e.clientY - st.sy;
    if (st.type === "swipe") {
      if (n > 1 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { go(dx < 0 ? 1 : -1); return; }
      if (st.moved) { reset(true); return; }
    }
    if (st.moved || st.type === "none") return;
    // ここからはタップ。写真の外（余白）なら閉じる。写真の上は2回続けて押すと拡大 / 元に戻す
    const r = imgRef.current.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      // 閉じたあとに続く click で、下の一覧の行などが反応しないようにする
      const t0 = performance.now();
      const eat = ev => { window.removeEventListener("click", eat, true); if (performance.now() - t0 < 700) { ev.stopPropagation(); ev.preventDefault(); } };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 700);
      closeRef.current();
      return;
    }
    const now = performance.now();
    if (now - lastTap.current < 320) {
      lastTap.current = 0;
      if (z.current.s > 1.01) reset(true);
      else { zoomAt(2.5, e.clientX, e.clientY); apply(true); }
    } else lastTap.current = now;
  };
  const cancel = e => { ptrs.current.delete(e.pointerId); gs.current = null; if (z.current.s < 1.05) reset(true); else { clamp(); apply(true); } };
  const wheel = e => {
    const s = Math.min(PV_MAX, Math.max(1, z.current.s * Math.exp(-e.deltaY * 0.0022)));
    if (s === z.current.s) return;
    if (s <= 1.001) { reset(true); return; }
    zoomAt(s, e.clientX, e.clientY); apply(false);
  };
  const arrow = (d, label, path) => (
    <button onPointerDown={e => e.stopPropagation()} onClick={e => { e.stopPropagation(); go(d); }} aria-label={label} className="no-press"
      style={{ position:"absolute", top:"50%", [d < 0 ? "left" : "right"]:10, transform:"translateY(-50%)", width:44, height:44, borderRadius:"50%", zIndex:2,
        border:"1px solid rgba(255,255,255,0.25)", background:"rgba(0,0,0,0.45)", color:"#fff", cursor:"pointer",
        display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
    </button>
  );
  const outside = e => { if (e.target === e.currentTarget) onClose(); };
  return (
    <div style={{ position:"fixed", inset:0, zIndex:99000, background:"rgba(0,0,0,0.88)", display:"flex", flexDirection:"column", touchAction:"none",
      WebkitUserSelect:"none", userSelect:"none", WebkitTouchCallout:"none" }} onClick={outside}>
      <div onClick={outside} style={{ display:"flex", alignItems:"center", gap:10, padding:"calc(10px + env(safe-area-inset-top)) 10px 6px 16px", flexShrink:0, minWidth:0 }}>
        <span style={{ color:"rgba(255,255,255,0.8)", fontSize:fz(14), fontWeight:700, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{name}</span>
        {n > 1 && <span style={{ fontSize:fz(12), color:"rgba(255,255,255,0.55)", flexShrink:0 }}>{i + 1} / {n}</span>}
        <span onClick={outside} style={{ flex:1, alignSelf:"stretch" }} />
        <button onClick={onClose} aria-label="閉じる" className="no-press"
          style={{ width:40, height:40, flexShrink:0, padding:0, borderRadius:"50%", border:"1px solid rgba(255,255,255,0.25)", background:"rgba(0,0,0,0.45)",
            color:"#fff", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div ref={boxRef} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onWheel={wheel}
        style={{ flex:1, minHeight:0, position:"relative", overflow:"hidden", display:"flex", alignItems:"center", justifyContent:"center", touchAction:"none" }}>
        <img ref={imgRef} src={srcs[i]} alt="" draggable={false} onLoad={() => reset(false)}
          style={{ maxWidth:"94%", maxHeight:"94%", objectFit:"contain", pointerEvents:"none", transformOrigin:"center center", willChange:"transform",
            WebkitUserSelect:"none", userSelect:"none", WebkitTouchCallout:"none" }} />
        {n > 1 && arrow(-1, "前の写真", "M15 18l-6-6 6-6")}
        {n > 1 && arrow(1, "次の写真", "M9 18l6-6-6-6")}
      </div>
      <div onClick={outside} style={{ height:20, flexShrink:0 }} />
    </div>
  );
}

// ── 詳細の表示（一覧の行を押したときに出す） ─────────────────────
// アプリの一番外側に出して、ヘッダーやタブバーごと暗くする。開くのを軽くするため、ぼかし・大きな影・板の透明度の動きは使わない
function InfoSheet({ head, onClose, children }) {
  return (
    <FullScreen>
      <div style={{ position:"fixed", inset:0, zIndex:9700 }} onClick={onClose}>
        <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)", animation:"fadeIn 0.12s both" }} />
        <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,4vh,48px) 12px" }}>
          <div role="dialog" onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:440, maxHeight:"100%", display:"flex", flexDirection:"column",
            boxSizing:"border-box", background:C.surface2, borderRadius:18, border:`1px solid ${C.border}`, overflow:"hidden" }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, padding:"12px 10px 12px 16px", borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
              <div style={{ flex:1, minWidth:0 }}>{head}</div>
              <button onClick={onClose} aria-label="閉じる" className="no-press del-x" style={{ width:34, height:34, flexShrink:0, padding:0, border:"none", borderRadius:9,
                background:"transparent", color:C.muted, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center",
                "--dx-press":C.surface3, "--dx-press-fg":C.text }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <div style={{ flex:1, minHeight:0, overflowY:"auto", padding:"10px 16px 16px" }}>{children}</div>
          </div>
        </div>
      </div>
    </FullScreen>
  );
}
// 商品別集計の詳細: その商品が売れた取引（新しい順）と、売れたあとの残り。
// 残りは会計のときに記録した値を使う。記録のない古い取引は、今の在庫から新しい順に足し戻して求める
// （単品はセットの中身として減った分も足し戻す）。在庫が無制限なら null
function productSalesDetail(kind, id, history, events) {
  let obj = null, ev = null;
  for (const e of events) { const f = (kind === "item" ? e.items : e.bundles).find(x => x.id === id); if (f) { obj = f; ev = e; break; } }
  const unlimited = !!obj && (obj.stock === null || obj.stock === undefined);
  const stockNow = obj && !unlimited ? obj.stock : null;
  const price = obj ? (kind === "item" ? obj.price : calcBundlePrice(obj, ev.items)) : null;
  const rows = [];
  let anchor = stockNow;
  for (let k = history.length - 1; k >= 0; k--) {
    const h = history[k];
    let line = null, used = 0;
    for (const ci of h.cart) {
      if (ci.kind === kind && ci.id === id) { line = ci; used += ci.qty; }
      else if (kind === "item" && ci.kind === "bundle") for (const c of (ci.components || [])) if (c.itemId === id) used += c.qty * ci.qty;
    }
    if (!used) continue;
    const left = line && typeof line.left === "number" ? line.left : anchor;
    if (line) rows.push({ h, no: k + 1, qty: line.qty, price: line.price, left });
    anchor = typeof left === "number" ? left + used : null;
  }
  return { price, stockNow, unlimited, rows };
}

// ── INIT DATA ────────────────────────────────────────────────
const ITEM_COLORS = [
  "linear-gradient(145deg,#7b9bd4 0%,#4a6fa5 100%)",
  "linear-gradient(145deg,#d47bb4 0%,#a54a8a 100%)",
  "linear-gradient(145deg,#7bd4b4 0%,#4aa580 100%)",
  "linear-gradient(145deg,#d4a47b 0%,#a57a4a 100%)",
  "linear-gradient(145deg,#b47bd4 0%,#7a4aa5 100%)",
  "linear-gradient(145deg,#d4c47b 0%,#a5984a 100%)",
  "linear-gradient(145deg,#7bbdd4 0%,#4a8fa5 100%)",
  "linear-gradient(145deg,#d47b7b 0%,#a54a4a 100%)",
];
// グラデ文字列から代表色（濃色側）を取得
const getItemColorAccent = (grad) => grad ? grad.match(/#[0-9a-f]{6}(?= 100%)/i)?.[0] || "#888" : "#888";
// 画像なし時のプレースホルダーグラデーション（商品名ハッシュベース）
const PLACEHOLDER_GRADIENTS = [
  "linear-gradient(145deg,#7b9bd4 0%,#4a6fa5 100%)",
  "linear-gradient(145deg,#d47bb4 0%,#a54a8a 100%)",
  "linear-gradient(145deg,#7bd4b4 0%,#4aa580 100%)",
  "linear-gradient(145deg,#d4a47b 0%,#a57a4a 100%)",
  "linear-gradient(145deg,#b47bd4 0%,#7a4aa5 100%)",
  "linear-gradient(145deg,#d4c47b 0%,#a5984a 100%)",
  "linear-gradient(145deg,#7bbdd4 0%,#4a8fa5 100%)",
  "linear-gradient(145deg,#d47b7b 0%,#a54a4a 100%)",
];
const PLACEHOLDER_BORDER_COLORS = [
  "#4a6fa5","#a54a8a","#4aa580","#a57a4a","#7a4aa5","#a5984a","#4a8fa5","#a54a4a"
];
const getPlaceholderBorder = (name="") => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
  return PLACEHOLDER_BORDER_COLORS[h % PLACEHOLDER_BORDER_COLORS.length];
};
const getPlaceholderGrad = (name="") => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) & 0xffff;
  return PLACEHOLDER_GRADIENTS[h % PLACEHOLDER_GRADIENTS.length];
};

const INIT_ITEMS = [];
const INIT_BUNDLES = [];

// ── SHARED UI ───────────────────────────────────────────────
// 入力欄・見出しの共通の見た目。ダークモードの切り替えに合わせるため、描くたびに今の配色から作る
// （文字の大きさは今まで通り iPad でも 15px / 11px のまま）
const iStyleOf = () => ({
  width:"100%", padding:"10px 13px", borderRadius:10,
  background:C.surface, border:`1px solid ${C.border}`,
  color:C.text, fontSize:15, outline:"none",
  boxSizing:"border-box", marginBottom:14,
});
const lStyleOf = () => ({
  display:"block", color:C.muted, fontSize:11,
  letterSpacing:"0.08em", marginBottom:6, fontWeight:700,
});

// 画像がないときにカード・サムネに出す文字（入力があればそれ、なければ商品名の1文字目。最大12文字）。
// 文字が多いほど小さくし、長いときは改行する。行の分け方はここで決める（端末によって折り返しが変わらないように）
const TILE_TEXT_MAX = 12;
const tileText = (name, iconText) => (iconText && String(iconText).trim()) || Array.from(name || "?")[0] || "?";
// 1行の幅（全角1文字 = 1）に対する、1文字のときとの大きさの比。1〜4文字の1行は前と同じ大きさ
const tileTextScale = u => u <= 1 ? 1 : u <= 2 ? 1 - 0.22 * (u - 1) : u <= 3 ? 0.78 - 0.18 * (u - 2) : u <= 4 ? 0.6 - 0.12 * (u - 3) : 1.92 / u;
// 文字の幅の目安（全角 = 1）
const ttW = ch => {
  if (ch === " ") return 0.3;
  const c = ch.codePointAt(0);
  if (c >= 0xFF61 && c <= 0xFF9F) return 0.55;
  if (c < 0x2000) return /[A-Z]/.test(ch) ? 0.75 : /[0-9]/.test(ch) ? 0.62 : /[a-z]/.test(ch) ? 0.58 : 0.42;
  return 1;
};
const TT_NO_HEAD = "ー〜、。，．・：；？！）」』】〕〉》ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ.,:;?!)]}%"; // 行の頭に来ない文字
const TT_NO_TAIL = "（「『【〔〈《([{";                                                         // 行の終わりに来ない文字
const TT_PREF = [1, 0.72, 0.55, 0.45]; // 行が増えるほど少し不利にする（短い文字はなるべく1行）
const TT_HS = 2.3;                       // 縦に積める高さ（1文字のときの大きさの何倍まで）
const TT_LH = 1.12;                      // 行の高さ
const ttAlnum = c => /[A-Za-z0-9]/.test(c);
const ttCache = new Map();
// 戻り値 { text: 改行（\n）入りの文字, scale: 1文字のときとの大きさの比 }。区切り方を全部試して、一番大きく出せるものを選ぶ
function tileTextLayout(t) {
  const hit = ttCache.get(t);
  if (hit) return hit;
  const ch = Array.from(t);
  const n = ch.length;
  const pre = [0];
  for (let i = 0; i < n; i++) pre.push(pre[i] + ttW(ch[i]));
  const trimA = (a, b) => { while (a < b && ch[a] === " ") a++; return a; };
  const trimB = (a, b) => { while (b > a && ch[b - 1] === " ") b--; return b; };
  // k 文字目の前で区切るときの減点（空白で区切るのは自然。英数字の途中・行頭や行末に来ない文字は避ける）
  const cutPen = [];
  for (let k = 1; k < n; k++) {
    const x = ch[k - 1], y = ch[k];
    let pen = 1;
    if (x !== " " && y !== " ") {
      if (ttAlnum(x) && ttAlnum(y)) pen *= 0.7;
      if (TT_NO_HEAD.includes(y)) pen *= 0.6;
      if (TT_NO_TAIL.includes(x)) pen *= 0.6;
    }
    cutPen[k] = pen;
  }
  let best = null;
  const cuts = [];
  const judge = () => {
    const L = cuts.length + 1;
    let prev = 0, umax = 0, umin = Infinity, first = 0, pen = 1;
    for (let i = 0; i < L; i++) {
      const k = i < cuts.length ? cuts[i] : n;
      const a = trimA(prev, k), b = trimB(a, k);
      if (a >= b) return;
      const w = pre[b] - pre[a];
      if (i === 0) first = w;
      if (w > umax) umax = w;
      if (w < umin) umin = w;
      if (i < cuts.length) pen *= cutPen[k];
      prev = k;
    }
    const scale = Math.min(tileTextScale(umax), TT_HS / (L * TT_LH));
    const score = scale * TT_PREF[L - 1] * pen, spread = umax - umin;
    // 同じくらいなら、行の長さがそろっている方 → 上の行が長い方
    if (!best || score > best.score + 1e-9 || (score > best.score - 1e-9 &&
      (spread < best.spread - 1e-9 || (spread < best.spread + 1e-9 && first > best.first + 1e-9)))) best = { score, spread, first, scale, cuts: cuts.slice() };
  };
  const walk = (start, left) => {
    if (!left) { judge(); return; }
    for (let k = start; k <= n - left; k++) { cuts.push(k); walk(k + 1, left - 1); cuts.pop(); }
  };
  for (let L = 1; L <= Math.min(4, n); L++) walk(1, L - 1);
  let res = { text: t, scale: 1 };
  if (best) {
    const lines = [];
    let prev = 0;
    for (const k of [...best.cuts, n]) { const a = trimA(prev, k), b = trimB(a, k); lines.push(ch.slice(a, b).join("")); prev = k; }
    res = { text: lines.join("\n"), scale: Math.round(best.scale * 1000) / 1000 };
  }
  if (ttCache.size > 400) ttCache.clear();
  ttCache.set(t, res);
  return res;
}
// 入力中のカーソル（点滅）
const TT_CARET = <span aria-hidden="true" style={{ display:"inline-block", width:"0.08em", minWidth:1.5, height:"1em", verticalAlign:"-0.12em",
  margin:"0 0.03em", background:"#fff", borderRadius:1, animation:"ttCaret 1s step-end infinite" }} />;
// editing: 文字を入力しているところ（カーソルを出す。まだ入れていないときは代わりの1文字を薄く出す）
// badgeRoom: 左上に重ねるバッジ（NEW・R-18）の高さ。文字が2行以上のときは、その下の残りの所に収める
function Thumb({ image, name="", size=52, radius="10px", imageMode="rect", color=null, iconText, editing, badgeRoom = 0 }) {
  const h = Math.round(size * 4 / 3);
  const bg = color ? color : getPlaceholderGrad(name);
  const outerBg = image ? "rgba(0,0,0,0.10)" : bg;
  const ir = "calc(" + radius + " - 1px)";
  const own = !!(iconText && String(iconText).trim());
  const lay = image ? null : tileTextLayout(tileText(name, iconText));
  let tSize = lay ? size * 0.36 * lay.scale : 0, padTop = 0;
  if (lay && badgeRoom > 0 && lay.text.includes("\n")) {
    const L = lay.text.split("\n").length;
    const avail = h - 6 - badgeRoom;
    if (L * TT_LH * tSize > avail) tSize = avail / (L * TT_LH);
    padTop = badgeRoom;
  }
  return (
    <div style={{ width:size, height:h, borderRadius:radius, flexShrink:0,
      padding:1, background:outerBg, boxSizing:"border-box" }}>
      <div style={{ width:"100%", height:"100%", borderRadius:ir, overflow:"hidden",
        background: image ? "transparent" : bg, boxSizing:"border-box", paddingTop: padTop || undefined,
        display:"flex", alignItems:"center", justifyContent:"center" }}>
        {image
          ? <img src={image} alt="" style={{ width:"100%", height:"100%", objectFit: imageMode==="square" ? "contain" : "cover", background: imageMode==="square" ? C.surface3 : "transparent" }} />
          : <span style={{ color:"rgba(255,255,255,0.8)", fontSize:Math.round(tSize * 10) / 10, fontWeight:900,
              lineHeight:TT_LH, textAlign:"center", textShadow:"0 1px 0 rgba(0,0,0,0.25)", whiteSpace:"pre" }}>
              {editing
                ? <>{!own && TT_CARET}<span style={own ? undefined : { opacity:0.45 }}>{lay.text}</span>{own && TT_CARET}</>
                : lay.text}
            </span>
        }
      </div>
    </div>
  );
}

// ── CROP SCREEN ─────────────────────────────────────────────
// ItemsTabレベルで描画（fixed配置のstacking context問題を回避）
function CropScreen({ src, onDone, onCancel, allowSquare }) {
  const [mode, setMode] = useState("rect"); // "square"|"rect" - 初期値は縦長
  const RATIO = mode === "square" ? 1 : 3/4;
  const canvasRef = useRef();
  const imgRef    = useRef();
  const areaRef   = useRef();
  const [disp, setDisp]   = useState({ w:0, h:0, scale:1 });
  const [crop, setCrop]   = useState(null);
  const [ready, setReady] = useState(false);
  const cropRef = useRef(null);
  const dispRef = useRef({ w:0, h:0, scale:1 });
  const modeRef = useRef(mode);

  useEffect(() => { cropRef.current = crop; },  [crop]);
  useEffect(() => { dispRef.current = disp; },  [disp]);
  useEffect(() => { modeRef.current = mode; },  [mode]);

  const clamp = (nx, ny, nw, dw, dh, ratio) => {
    const r = ratio ?? modeRef.current === "square" ? 1 : 3/4;
    const w = Math.max(60, Math.min(nw, dw, dh * r));
    const h = Math.round(w / r);
    const x = Math.max(0, Math.min(nx, dw - w));
    const y = Math.max(0, Math.min(ny, dh - h));
    return { w, h, x, y };
  };

  // モード変更時にクロップを再計算
  useEffect(() => {
    if (!ready || !dispRef.current.w) return;
    const r = mode === "square" ? 1 : 3/4;
    const { w:dw, h:dh } = dispRef.current;
    const cw0 = Math.min(dh * r, dw);
    const ch0 = cw0 / r;
    setCrop({ x:(dw-cw0)/2, y:(dh-ch0)/2, w:cw0, h:ch0 });
  }, [mode]);

  const handleLoad = () => {
    const img = imgRef.current;
    const vw = window.innerWidth  - 48;
    const vh = window.innerHeight - 200;
    const sc = Math.min(vw / img.naturalWidth, vh / img.naturalHeight, 1);
    const dw = img.naturalWidth * sc;
    const dh = img.naturalHeight * sc;
    setDisp({ w:dw, h:dh, scale:sc });
    const r = modeRef.current === "square" ? 1 : 3/4;
    const cw0 = Math.min(dh * r, dw);
    const ch0 = cw0 / r;
    setCrop({ x:(dw-cw0)/2, y:(dh-ch0)/2, w:cw0, h:ch0 });
    setReady(true);
  };

  // native touch で iOS Safari 対応
  useEffect(() => {
    const el = areaRef.current;
    if (!el || !ready) return;
    let drag = null;

    // 指とマウスで同じ（指のときは touches、マウスのときは出来事そのものに位置が入っている）
    const pos = e => {
      const r = el.getBoundingClientRect(), t = e.touches ? e.touches[0] : e;
      return { x: t.clientX - r.left, y: t.clientY - r.top };
    };
    const onStart = e => {
      if (e.button) return;
      e.preventDefault();
      const {x:px, y:py} = pos(e);
      const c = cropRef.current;
      if (!c) return;
      const nearBR = Math.abs(px-(c.x+c.w))<36 && Math.abs(py-(c.y+c.h))<36;
      const inBox  = px>=c.x && px<=c.x+c.w && py>=c.y && py<=c.y+c.h;
      if      (nearBR) drag = { m:'resize', sx:px, ow:c.w };
      else if (inBox)  drag = { m:'move',   ox:px-c.x, oy:py-c.y };
    };
    const onMove = e => {
      if (!drag || !drag.m) return;
      e.preventDefault();
      const {x:px, y:py} = pos(e);
      const {w:dw, h:dh} = dispRef.current;
      const d = drag; // capture
      if (d.m==='move')
        setCrop(cur => clamp(px-d.ox, py-d.oy, cur.w, dw, dh));
      else
        setCrop(cur => clamp(cur.x, cur.y, d.ow+(px-d.sx), dw, dh));
    };
    const onEnd = () => { drag = null; };

    el.addEventListener('touchstart', onStart, { passive:false });
    el.addEventListener('touchmove',  onMove,  { passive:false });
    el.addEventListener('touchend',   onEnd,   { passive:false });
    el.addEventListener('touchcancel', onEnd);
    el.addEventListener('mousedown', onStart);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove',  onMove);
      el.removeEventListener('touchend',   onEnd);
      el.removeEventListener('touchcancel', onEnd);
      el.removeEventListener('mousedown', onStart);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
    };
  }, [ready]);

  const doConfirm = () => {
    if (!crop) return;
    const cv = canvasRef.current;
    const OUT = 480;
    cv.width = OUT; cv.height = Math.round(OUT / RATIO);
    const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);   // JPEG にするので、透明な所は白にする（そのままだと黒くなる）
    cx.drawImage(
      imgRef.current,
      crop.x/disp.scale, crop.y/disp.scale,
      crop.w/disp.scale, crop.h/disp.scale,
      0, 0, cv.width, cv.height
    );
    onDone(cv.toDataURL('image/jpeg', 0.88), mode);
  };

  return (
    <div style={{
      position:'fixed', top:0, left:0, width:'100%', height:'100%',
      zIndex:9999,
      background:'#111',
      display:'flex', flexDirection:'column',
      fontFamily:"'Hiragino Sans','Yu Gothic','Meiryo',sans-serif",
      paddingTop:'env(safe-area-inset-top)',
    }}>
      {/* ヒント */}
      <div style={{ flexShrink:0, margin:'12px 12px 0' }}>
        <div style={{ padding:'10px 16px', background:'#222', borderRadius:14,
          color:'#888', fontSize:fz(11), textAlign:'center' }}>
          枠内ドラッグ→移動　右下角ドラッグ→リサイズ
        </div>
      </div>

      {/* 画像エリア - 角丸コンテナ */}
      <div style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', overflow:'hidden', padding:'0 12px' }}>
        <div ref={areaRef}
          style={{ position:'relative', flexShrink:0, userSelect:'none',
            width:disp.w ? disp.w+16 : undefined, height:disp.h ? disp.h+16 : undefined,
            padding:8 }}>
          <div style={{ position:'absolute', inset:8, overflow:'hidden', pointerEvents:'none' }}>
            <img ref={imgRef} src={src} alt="" onLoad={handleLoad}
              style={{ display:'block', width:disp.w||'auto', height:disp.h||'auto', background:'#fff',
                userSelect:'none', opacity:ready?1:0 }} />
          </div>
          {/* タッチ受付用の透明レイヤー */}
          <div style={{ position:'absolute', inset:8, zIndex:2 }} />
          {ready && crop && (<>
            <svg style={{ position:'absolute', left:8, top:8, pointerEvents:'none', zIndex:3 }}
              width={disp.w} height={disp.h}>
              <defs>
                <mask id="cmask">
                  <rect width="100%" height="100%" fill="white"/>
                  <rect x={crop.x} y={crop.y} width={crop.w} height={crop.h} fill="black"/>
                </mask>
              </defs>
              <rect width="100%" height="100%" fill="rgba(0,0,0,0.6)" mask="url(#cmask)"/>
            </svg>
            <div style={{ position:'absolute', left:crop.x+8, top:crop.y+8, width:crop.w, height:crop.h,
              border:'2px solid #fff', boxSizing:'border-box', pointerEvents:'none', zIndex:4 }}>
              {[1,2].map(n=><div key={'cv'+n} style={{ position:'absolute', left:`${n*33.3}%`, top:0, bottom:0, width:1, background:'rgba(255,255,255,0.35)' }}/>)}
              {[1,2].map(n=><div key={'ch'+n} style={{ position:'absolute', top:`${n*33.3}%`, left:0, right:0, height:1, background:'rgba(255,255,255,0.35)' }}/>)}
              {[[0,0],[1,0],[0,1],[1,1]].map(([cx,cy],i)=>(
                <div key={i} style={{ position:'absolute',
                  left:cx===0?-6:undefined, right:cx===1?-6:undefined,
                  top:cy===0?-6:undefined,  bottom:cy===1?-6:undefined,
                  width:16, height:16, background:'#fff', borderRadius:3 }}/>
              ))}
            </div>
            {/* 右下リサイズハンドル */}
            <div style={{ position:'absolute',
              left:crop.x+crop.w-20+8, top:crop.y+crop.h-20+8,
              width:40, height:40, pointerEvents:'none', zIndex:5,
              borderRight:'4px solid #fff', borderBottom:'4px solid #fff',
              borderRadius:'0 0 4px 0' }}/>
          </>)}
        </div>
      </div>
      {/* モード選択 - 独立した暗いバー */}
      {allowSquare && (
        <div style={{ flexShrink:0, margin:'0 12px 8px', display:'flex', gap:6, justifyContent:'center',
          background:'#1a1a1a', borderRadius:14, padding:'10px 16px' }}>
          {[{id:"rect",label:"縦長"},{id:"square",label:"正方形"}].map(m => (
            <button key={m.id} onClick={() => setMode(m.id)} style={{
              padding:"7px 28px", borderRadius:8, fontWeight:700, fontSize:fz(13),
              background: mode===m.id ? '#fff' : '#333',
              color: mode===m.id ? '#111' : '#888',
              border: 'none', cursor:"pointer", transition:"all 0.15s" }}>{m.label}</button>
          ))}
        </div>
      )}
      {/* 確定/キャンセル カード */}
      <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between',
        padding:'14px 16px', flexShrink:0, margin:'0 12px calc(12px + env(safe-area-inset-bottom))',
        background:C.surface, borderRadius:18, boxShadow:"none" }}>
        <button onClick={onCancel}
          style={{ background:'none', border:'none', color:C.accent,
            fontWeight:700, fontSize:fz(15), cursor:'pointer', padding:'6px 10px',
            borderRadius:8, minWidth:80, textAlign:'left' }}>
          ‹ キャンセル
        </button>
        <span style={{ color:C.text, fontWeight:800, fontSize:fz(14) }}>写真をクロップ</span>
        <button onClick={doConfirm}
          style={{ background:C.accent, border:'none', borderRadius:10,
            color:'#fff', fontWeight:800, fontSize:fz(14), cursor:'pointer',
            padding:'8px 18px', minWidth:80, textAlign:'center',
            boxShadow:'0 2px 8px rgba(42,71,160,0.4)' }}>
          確定
        </button>
      </div>
      <canvas ref={canvasRef} style={{ display:'none' }}/>
    </div>
  );
}

function ImageUpload({ value, mode, onChange, onRequestCrop }) {
  const ref = useRef();

  const onFile = e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = ev => {
      if (onRequestCrop) onRequestCrop({ src: ev.target.result, allowSquare: true, onDone: onChange });
      else onChange(ev.target.result); // fallback (clipping skipped)
    };
    r.readAsDataURL(f); e.target.value = "";
  };

  return (
    <>
      <div style={{ position:"relative", width:"100%", marginBottom:8 }}>
        <div onClick={() => ref.current.click()} style={{
          width:"100%", aspectRatio:"3/4", borderRadius:12, background:C.surface3,
          border:`2px dashed ${value ? "transparent" : C.border}`, cursor:"pointer", overflow:"hidden",
          display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
          position:"relative" }}>
          {value ? (
            <img src={value} alt="" style={{ width:"100%", height:"100%", objectFit: mode === "square" ? "contain" : "cover" }} />
          ) : (
            <div style={{ textAlign:"center", color:C.muted, padding:10 }}>
              <div style={{ display:"flex",justifyContent:"center",marginBottom:4,color:C.muted }}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></div>
              <div style={{ fontSize:fz(10), fontWeight:600, lineHeight:1.4 }}>タップして<br/>画像を登録</div>
            </div>
          )}
        </div>
        {value && (
          <button onClick={e => { e.stopPropagation(); onChange(null); }} style={{
            position:"absolute", bottom:-8, left:-8, width:28, height:28, borderRadius:"50%",
            background:C.danger, border:`2px solid ${C.surface}`, color:"#fff",
            cursor:"pointer", padding:0, display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>
        )}
        {value && (
          <button onClick={() => ref.current.click()} style={{
            position:"absolute", bottom:-8, right:-8, width:28, height:28, borderRadius:"50%",
            background:C.accent, border:`2px solid ${C.surface}`, color:"#fff",
            cursor:"pointer", padding:0, display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
        )}
        <input ref={ref} type="file" accept="image/*" onChange={onFile} style={{ display:"none" }} />
      </div>
    </>
  );
}

function SegCtrl({ options, value, onChange }) {
  return (
    <div style={{ display:"flex", background:C.surface3, borderRadius:10, padding:3, gap:2 }}>
      {options.map(o => (
        <button key={o.id} onClick={() => onChange(o.id)} className="no-press" style={{
          flex:1, padding:"7px 8px", borderRadius:8, border:"none",
          background:value===o.id ? C.surface : "transparent",
          color:value===o.id ? C.text : C.muted,
          cursor:"pointer", fontSize:fz(12), fontWeight:700,
          boxShadow:value===o.id ? "0 1px 3px #00000015" : "none" }}>{o.label}</button>
      ))}
    </div>
  );
}

// プレスアニメーション付き汎用ボタン
function PressBtn({ children, onClick, bg, border, color, style={} }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding:"6px 11px", borderRadius:8, cursor:"pointer",
        fontSize:fz(12), fontWeight:700, border, color, background:bg,
        ...style,
      }}>
      {children}
    </button>
  );
}
const SmBtn = ({ children, onClick, accent }) => (
  <PressBtn onClick={e => { e.stopPropagation(); onClick && onClick(e); }}
    bg={accent ? C.accentDim : C.surface3}
    border={`1px solid ${accent ? C.accent+"44" : C.border}`}
    color={accent ? C.accent : C.sub}>
    {children}
  </PressBtn>
);
const Empty = ({ text }) => (
  <div style={{ textAlign:"center", color:C.muted, padding:"50px 0" }}>
    <div style={{ display:"flex", justifyContent:"center", marginBottom:10 }}><IcoBox /></div>
    <p style={{ fontSize:fz(13) }}>{text}</p>
  </div>
);

// ── INLINE ICON SVGS ────────────────────────────────
const IcoCheck = ({ size=18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    style={{verticalAlign:"middle",marginRight:3,flexShrink:0,display:"inline-block"}}>
    <circle cx="12" cy="12" r="10" fill="#2dbe6c"/>
    <polyline points="9,12 11,14 16,9" stroke="#fff" strokeWidth="2.5"
      strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);
const IcoWarn = ({ size=18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    style={{verticalAlign:"middle",flexShrink:0,display:"inline-block"}}>
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
      fill={C.dangerDim} stroke={C.danger} strokeWidth="2"/>
    <line x1="12" y1="9" x2="12" y2="13" stroke={C.danger} strokeWidth="2.5" strokeLinecap="round"/>
    <line x1="12" y1="17" x2="12.01" y2="17" stroke={C.danger} strokeWidth="3" strokeLinecap="round"/>
  </svg>
);
const IcoMoney = ({ size=18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    style={{verticalAlign:"middle",marginRight:3,flexShrink:0,display:"inline-block"}}
    stroke="currentColor" strokeWidth="2.2">
    <rect x="2" y="6" width="20" height="12" rx="2"/>
    <circle cx="12" cy="12" r="3"/>
    <path d="M6 12h.01M18 12h.01"/>
  </svg>
);
const IcoBox = ({ size=40 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke={C.muted} strokeWidth="1.5">
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
    <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
    <line x1="12" y1="22.08" x2="12" y2="12"/>
  </svg>
);
const STitle = ({ children, style }) => (
  <h2 style={{ color:C.text, fontSize:fz(16), margin:"0 0 16px", fontWeight:800, ...style }}>{children}</h2>
);

// ── TWEET MODAL ─────────────────────────────────────────────
const TWEET_TEMPLATE_KEY = "doujinPOS_tweetTemplate";
const DEFAULT_TEMPLATE = `「{name}」完売しました！`;
const getTweetTemplate = () => localStorage.getItem(TWEET_TEMPLATE_KEY) || DEFAULT_TEMPLATE;
const applyTemplate = (tpl, name) => tpl.replace(/\{name\}/g, () => name);
// X の文字数（全角は 1、半角は 0.5。140 まで）
const postLength = t => Math.ceil(Array.from(t).reduce((n, ch) => { const c = ch.codePointAt(0); return n + (c <= 0x10FF || (c >= 0x2000 && c <= 0x200D) || (c >= 0x2010 && c <= 0x201F) || (c >= 0x2032 && c <= 0x2037) ? 1 : 2); }, 0) / 2);

function TweetModal({ item, onClose }) {
  const itemName = item?.name || "";
  const [template, setTemplate] = useState(getTweetTemplate);
  const [text, setText] = useState(() => applyTemplate(getTweetTemplate(), itemName));
  const [copied, setCopied] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [editTpl, setEditTpl] = useState(template);
  const encoded = encodeURIComponent(text);

  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true); setTimeout(() => setCopied(false), 2200);
    });
  };
  const openApp = () => {
    if (DESK) { openUrl(`https://x.com/intent/post?text=${encoded}`); return; }
    const appUrl = `x-twitter://post?message=${encoded}`;
    const webUrl = `https://x.com/intent/post?text=${encoded}`;
    let left = true;
    const onVis = () => { if (document.hidden) left = false; };
    document.addEventListener("visibilitychange", onVis);
    window.location.href = appUrl;
    setTimeout(() => {
      document.removeEventListener("visibilitychange", onVis);
      if (left) window.open(webUrl, "_blank");
    }, 1200);
  };
  const saveTemplate = () => {
    localStorage.setItem(TWEET_TEMPLATE_KEY, editTpl);
    setTemplate(editTpl);
    setText(applyTemplate(editTpl, itemName));
    setShowSettings(false);
  };
  const resetTemplate = () => { setEditTpl(DEFAULT_TEMPLATE); };

  const accent2 = "#1a7ad4"; // 完売報告用ブルー

  return (
    <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:1000 }}
      onClick={onClose}>
      <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,2vh,20px)" }}>
      <div onClick={e => e.stopPropagation()} style={{
        background:C.surface2, borderRadius:20, padding:24, boxSizing:"border-box",
        maxWidth:440, width:"100%", maxHeight:"100%", overflowY:"auto", border:`1px solid ${C.border}` }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:14 }}>
          <h2 style={{ margin:0, color:C.text, fontSize:fz(15), fontWeight:800 }}>完売報告を投稿</h2>
          <div style={{ display:"flex", gap:6 }}>
            <button onClick={() => { setEditTpl(template); setShowSettings(s=>!s); }} style={{
              background: showSettings ? `${accent2}18` : C.surface3,
              border:`1px solid ${showSettings ? accent2+"44" : C.border}`,
              borderRadius:8, color: showSettings ? accent2 : C.sub,
              cursor:"pointer", padding:"5px 10px", fontSize:fz(11), fontWeight:700 }}>定型文設定</button>
            <button onClick={onClose} style={{
              background:C.surface3, border:"none", borderRadius:8,
              color:C.sub, cursor:"pointer", padding:"5px 11px", fontSize:fz(12), fontWeight:700 }}>閉じる</button>
          </div>
        </div>

        {showSettings ? (
          <div>
            <p style={{ color:C.muted, fontSize:fz(11), margin:"0 0 6px" }}>
              <code style={{ background:C.surface3, padding:"1px 4px", borderRadius:4, fontSize:fz(10) }}>{"{name}"}</code> が商品名に置き換わります
            </p>
            <textarea value={editTpl} onChange={e => setEditTpl(e.target.value)} rows={6}
              style={{ width:"100%", boxSizing:"border-box", background:C.surface, borderRadius:12,
                padding:"12px 16px", color:C.text, fontSize:fz(13), lineHeight:1.8,
                marginBottom:8, border:`1px solid ${C.border}`,
                resize:"vertical", fontFamily:"inherit", outline:"none" }} />
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={resetTemplate} style={{ flex:1, padding:"9px 0",
                background:C.surface3, border:`1px solid ${C.border}`, borderRadius:10,
                color:C.sub, cursor:"pointer", fontSize:fz(12), fontWeight:700 }}>リセット</button>
              <button onClick={saveTemplate} style={{ flex:2, padding:"9px 0",
                background:accent2, border:"none", borderRadius:10,
                color:"#fff", fontSize:fz(13), fontWeight:800, cursor:"pointer" }}>保存して反映</button>
            </div>
          </div>
        ) : (
          <>
            <textarea value={text} onChange={e => setText(e.target.value)} rows={6}
              style={{ width:"100%", boxSizing:"border-box", background:C.surface, borderRadius:12,
                padding:"12px 16px", color:C.text, fontSize:fz(13), lineHeight:1.8,
                marginBottom:6, border:`1px solid ${C.border}`,
                resize:"vertical", fontFamily:"inherit", outline:"none" }} />
            <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:10 }}>
              <span style={{ fontSize:fz(10), color: postLength(text) > 140 ? C.danger : C.muted }}>
                {postLength(text)} / 140文字
              </span>
            </div>
            <div style={{ display:"flex", gap:8 }}>
              <button onClick={copy} style={{ flex:1, padding:"11px 8px",
                background: copied ? C.surface3 : C.surface3,
                border:`1px solid ${C.border}`, borderRadius:11,
                color: copied ? C.muted : C.sub,
                cursor:"pointer", fontWeight:700, fontSize:fz(13),
                opacity: copied ? 0.55 : 1 }}>
                {copied ? "コピー済み" : "コピー"}
              </button>
              <button onClick={openApp} style={{ flex:2, padding:"11px 8px", background:"#000",
                borderRadius:11, color:"#fff", fontWeight:800, fontSize:fz(15), border:"none",
                cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", gap:6 }}>
                𝕏 アプリで投稿
              </button>
            </div>

          </>
        )}
      </div>
      </KbFit>
    </div>
  );
}

// ── DENOMINATION PAYMENT ─────────────────────────────────────
const COINS = [10, 50, 100, 500];
const BILLS = [1000, 5000, 10000];

function DenomBtn({ value, qty, onAdd, onSub, isCoin }) {
  const active = qty > 0;
  return (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:3,
      flex: isCoin ? undefined : 1 }}>
      <button onClick={onAdd}
        onMouseDown={e => e.currentTarget.style.opacity="0.7"}
        onMouseUp={e => e.currentTarget.style.opacity="1"}
        onMouseLeave={e => e.currentTarget.style.opacity="1"}
        style={{
          width: isCoin ? 56 : "100%", height: isCoin ? 56 : 44,
          borderRadius: isCoin ? "50%" : 9,
          background: active ? C.accent : C.surface3,
          border:`2px solid ${active ? C.accent : C.border}`,
          color: active ? "#fff" : C.sub,
          fontSize: fz(isCoin ? 12 : 13), fontWeight:800,
          cursor:"pointer", position:"relative",
          transition:"background 0.12s, border-color 0.12s",
          flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center",
        }}>
        {isCoin ? (value >= 1000 ? `${value/1000}k` : value) : `¥${value.toLocaleString("ja-JP")}`}
        {active && (
          <span style={{
            position:"absolute", top:-7, right:-7,
            background:C.danger, color:"#fff", borderRadius:"50%",
            width:18, height:18, fontSize:fz(10), fontWeight:800,
            display:"flex", alignItems:"center", justifyContent:"center",
            pointerEvents:"none" }}>{qty}</span>
        )}
      </button>
      <button onClick={active ? onSub : undefined} style={{
        visibility: active ? "visible" : "hidden",
        background:C.dangerDim, border:`1px solid ${C.danger}33`,
        borderRadius:5, color:C.danger,
        cursor: active ? "pointer" : "default",
        fontSize:fz(10), fontWeight:700, padding:"3px 9px",
        pointerEvents: active ? "auto" : "none",
        lineHeight:1.4,
      }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" style={{display:"block"}}><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
    </div>
  );
}

// 会計: 完了の表示（ms）を見せてから売上に入れる。そのあいだに画面が閉じる・裏に回るときは、待たずに入れる（rushSale。App が呼ぶ）
let pendingSale = null;
function afterPop(ms, run) {
  const fin = () => { clearTimeout(t); if (pendingSale === fin) pendingSale = null; run(); };
  const t = setTimeout(fin, ms); pendingSale = fin;
}
const rushSale = () => { const f = pendingSale, RD = window.ReactDOM; if (f) { if (RD && RD.flushSync) RD.flushSync(f); else f(); } };

// ── PAYMENT DRAWER (スマホ用 引き出し式) ─────────────────────
function PaymentDrawer({ total, onCheckout, cart, onChangeQty, onClearCart, bundleDisabled, avail, isLandscape, thumbOf }) {
  const cartCount = cart.filter(ci => ci.qty > 0).length; // 0個の行（カートに残してあるだけ）は数えない
  const [open, setOpen] = useState(false);
  const [denoms, setDenoms] = useState({});
  const received = Object.entries(denoms).reduce((s,[d,n]) => s + Number(d)*n, 0);
  const change = received - total;
  const hasInput = received > 0;
  const canCheckout = cartCount > 0 && (total === 0 || (hasInput && change >= 0));
  const addD = d => setDenoms(p => ({...p,[d]:(p[d]||0)+1}));
  const subD = d => setDenoms(p => {
    const n=(p[d]||0)-1;
    if(n<=0){const{[d]:_,...r}=p;return r;}
    return {...p,[d]:n};
  });
  const clearD = () => setDenoms({});
  const checkoutRef = useRef(null);
  const [checking, setChecking] = useState(false);
  const doCheckout = () => {
    if(!canCheckout || checking) return;
    setChecking(true);
    const btn = checkoutRef.current;
    if (btn) {
      btn.style.animation = "none";
      requestAnimationFrame(() => {
        btn.style.animation = "checkoutPop 0.24s ease-out";
      });
    }
    afterPop(btn ? 440 : 0, () => { onCheckout(); clearD(); setOpen(false); setChecking(false); });
  };

  const prevCount = useRef(cartCount);
  useEffect(()=>{
    if(prevCount.current !== cartCount) clearD();
    prevCount.current = cartCount;
  },[cartCount]);

  const totalItems = cart.reduce((s,c)=>s+c.qty,0);

  // 縦・横共通: 下からスライド
  return (
    <>
      {open && (
        <div onClick={() => setOpen(false)}
          style={{ position:"absolute", inset:0, background:"#00000028", zIndex:20 }} />
      )}

      <div style={{
        position:"absolute", bottom:0, left:0, right:0, zIndex:30,
        background:C.surface,
        borderRadius: open ? "18px 18px 0 0" : "14px 14px 0 0",
        boxShadow:"0 -1px 6px #00000014",
        maxHeight: open ? (isLandscape ? "88%" : "92%") : undefined,
        display:"flex", flexDirection:"column",
      }}>
        {/* ── ハンドルバー */}
        <div onClick={() => setOpen(o => !o)} style={{
          display:"flex", alignItems:"center", justifyContent:"space-between",
          padding:"14px 16px 8px", cursor:"pointer", flexShrink:0, position:"relative",
          borderBottom: open ? `1px solid ${C.border}` : "none",
          userSelect:"none",
        }}>
          <div style={{ position:"absolute", top:5, left:"50%", marginLeft:-18, width:36, height:4, borderRadius:99, background:C.border }} />
          <div style={{ display:"flex", alignItems:"center", gap:10 }}>
            <div>
              <div style={{ color:C.muted, fontSize:fz(10), fontWeight:700, letterSpacing:"0.06em" }}>
                合計金額 {totalItems > 0 && <span style={{ color:C.accent }}>({totalItems}点)</span>}
              </div>
              <div style={{ color:C.accent, fontSize:fz(22), fontWeight:900, lineHeight:1.1, letterSpacing:"-0.02em" }}>
                {fmt(total)}
              </div>
            </div>
          </div>
          <div style={{ display:"flex", alignItems:"center", gap:8 }}>
            <div style={{ width:28, height:28, borderRadius:8, background:C.surface3,
              display:"flex", alignItems:"center", justifyContent:"center",
              color:C.muted, fontSize:fz(12), fontWeight:700 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ transform: open ? "rotate(180deg)" : "none", transition:"transform 0.2s" }}><polyline points="6 15 12 9 18 15"/></svg></div>
          </div>
        </div>

        {/* カート共通パーツ */}
        {open && (() => {
          const cartJsx = cart.length > 0 && (
            <div style={{ background:C.surface2, border:`1px solid ${C.border}`,
              borderRadius:12, padding:"8px 10px", marginBottom:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:4 }}>
                <span style={{ color:C.sub, fontSize:fz(11), fontWeight:700 }}>カート ({totalItems}点)</span>
                <button onClick={onClearCart} style={{ background:C.dangerDim, border:`1px solid ${C.danger}33`,
                  borderRadius:6, color:C.danger, cursor:"pointer", fontSize:fz(10), fontWeight:700, padding:"3px 10px" }}>選択クリア</button>
              </div>
              {cart.map((ci, ciIdx) => {
                const canInc = ci.kind==="item" ? avail(ci.id) > 0 : avail(`bundle-${ci.id}`) > 0 && !ci.components.some(c => avail(c.itemId) < c.qty);
                const zero = ci.qty <= 0;
                return (
                  <div key={`${ci.kind}-${ci.id}`} style={{ display:"flex", alignItems:"center", gap:8,
                    padding:"6px 0", borderBottom: ciIdx < cart.length - 1 ? `1px solid ${C.border}` : "none" }}>
                    <div style={{ display:"flex", alignItems:"center", gap:8, flex:1, minWidth:0, opacity: zero ? 0.45 : 1 }}>
                    <Thumb image={ci.image} name={ci.name} size={28} radius="5px" {...(thumbOf ? thumbOf(ci) : null)} />
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ color:C.text, fontSize:fz(11), fontWeight:600, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                        {ci.kind==="bundle" && <span style={{ color:C.accent, fontSize:fz(8), marginRight:3, background:C.accentDim, padding:"1px 3px", borderRadius:3 }}>SET</span>}
                        {ci.name}
                      </div>
                      <div style={{ color:C.muted, fontSize:fz(10) }}>{fmt(ci.price)}</div>
                    </div>
                    <div style={{ color:C.accent, fontSize:fz(12), fontWeight:800, minWidth:50, textAlign:"right" }}>{fmt(ci.price * ci.qty)}</div>
                    </div>
                    <div style={{ display:"flex", alignItems:"center", gap:4 }}>
                      <button onClick={() => onChangeQty(ci.kind, ci.id, -1, true)} disabled={zero} aria-label="1つ減らす" style={{ width:24, height:24, borderRadius:"50%", background: zero ? C.surface3 : C.dangerDim, border:`1px solid ${zero ? C.border : C.danger+"44"}`, color: zero ? C.muted : C.danger, cursor: zero ? "default" : "pointer", opacity: zero ? 0.6 : 1, display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                      <span style={{ color:C.text, fontWeight:800, fontSize:fz(13), minWidth:16, textAlign:"center" }}>{ci.qty}</span>
                      <button onClick={() => canInc && onChangeQty(ci.kind, ci.id, +1)} style={{ width:24, height:24, borderRadius:"50%", background: canInc ? C.successDim : C.surface3, border:`1px solid ${canInc ? C.success+"44" : C.border}`, color: canInc ? C.success : C.muted, cursor: canInc ? "pointer" : "not-allowed", display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                    </div>
                  </div>
                );
              })}
            </div>
          );
          const amountJsx = (
            <PaySummary total={total} received={received} cartCount={cartCount} onClear={clearD} />
          );
          const checkoutBtn = (
            <CheckoutButton btnRef={checkoutRef} onClick={doCheckout} cartCount={cartCount} canCheckout={canCheckout} checking={checking} />
          );
          if (isLandscape) return (
            // 横向き: 上=2分割(左:カート, 右:コイン/お札) + 下=合計・会計ボタン
            <div style={{ display:"flex", flexDirection:"column", flex:1, overflow:"hidden" }}>
              {/* 上段: 左右分割 */}
              <div style={{ flex:1, display:"flex", overflow:"hidden" }}>
                {/* 左: カート */}
                <div style={{ flex:1, overflowY:"auto", padding:"8px 12px", borderRight:`1px solid ${C.border}` }}>
                  {cartJsx}
                </div>
                {/* 右: コイン + お札 */}
                <div style={{ width:"45%", flexShrink:0, overflowY:"auto", padding:"10px 10px",
                  display:"flex", flexDirection:"column", justifyContent:"center", gap:8 }}>
                  <div style={{ display:"flex", flexWrap:"wrap", justifyContent:"space-around", gap:6 }}>
                    {COINS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>addD(d)} onSub={()=>subD(d)} isCoin />)}
                  </div>
                  <div style={{ display:"flex", gap:6 }}>
                    {BILLS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>addD(d)} onSub={()=>subD(d)} isCoin={false} />)}
                  </div>
                </div>
              </div>
              {/* 下段: 上の2分割セパレートに揃える */}
              <div style={{ flexShrink:0, display:"flex", borderTop:`1px solid ${C.border}` }}>
                <div style={{ flex:1, padding:"8px 12px 10px" }}>{amountJsx}</div>
                <div style={{ width:"45%", flexShrink:0, padding:"8px 10px 10px", display:"flex", alignItems:"center" }}>{checkoutBtn}</div>
              </div>
            </div>
          );
          // 縦向き: スクロール部 + 固定フッター
          return (
            <>
              <div style={{ flex:1, overflowY:"auto", padding:"8px 14px 0" }}>
                {/* コイン */}
                <div style={{ display:"flex", justifyContent:"space-around", gap:4, marginBottom:6 }}>
                  {COINS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>addD(d)} onSub={()=>subD(d)} isCoin />)}
                </div>
                {/* お札 */}
                <div style={{ display:"flex", gap:6, marginBottom:8 }}>
                  {BILLS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>addD(d)} onSub={()=>subD(d)} isCoin={false} />)}
                </div>
                {cartJsx}
              </div>
              {/* 固定フッター: 受取・お釣り・会計ボタン */}
              <div style={{ flexShrink:0, padding:"8px 14px 12px", borderTop:`1px solid ${C.border}`, display:"flex", flexDirection:"column", gap:8 }}>
                {amountJsx}
                {checkoutBtn}
              </div>
            </>
          );
        })()}

      </div>
    </>
  );
}
// 受取金額（左）と、お釣り／不足（右）。右側は状態ごとの色と枠で区別する
// 枠の高さは固定。金額を入れて「クリア」が出たり状態が変わったりしても、枠や下のボタンが上下に動かない
function PaySummary({ total, received, cartCount, onClear, large }) {
  const hasInput = received > 0;
  const change = received - total;
  const active = cartCount > 0 && total > 0;
  const state = !active ? "none" : (hasInput && change >= 0) ? "ok" : "short";
  const col = state === "ok" ? C.success : state === "short" ? C.danger : C.muted;
  const amt = large ? 20 : 17;
  const box = { flex:1, minWidth:0, height: large ? 66 : 58, boxSizing:"border-box", borderRadius:10,
    borderWidth:1, borderStyle:"solid", display:"flex", flexDirection:"column", justifyContent:"center",
    padding: large ? "0 12px" : "0 11px" };
  const labelRow = { height:18, display:"flex", alignItems:"center", gap:4 };
  const amount = { fontSize:fz(amt), fontWeight:900, lineHeight:1.25, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" };
  return (
    <div style={{ display:"flex", gap:6 }}>
      <div style={{ ...box, background:C.surface2, borderColor:C.border }}>
        <div style={{ ...labelRow, justifyContent:"space-between" }}>
          <span style={{ color:C.muted, fontSize:fz(10), fontWeight:700, lineHeight:1, whiteSpace:"nowrap", flexShrink:0 }}>受取金額</span>
          {hasInput && <button onClick={onClear} style={{ background:C.surface3, border:`1px solid ${C.border}`,
            borderRadius:6, color:C.sub, cursor:"pointer", fontSize:fz(10), fontWeight:700, height:18, boxSizing:"border-box",
            padding:"0 6px", lineHeight:"16px", whiteSpace:"nowrap", flexShrink:0 }}>クリア</button>}
        </div>
        <div style={{ ...amount, color: hasInput ? C.text : C.muted }}>
          {hasInput ? fmt(received) : "——"}
        </div>
      </div>
      <div style={{ ...box, textAlign:"right",
        background: state === "ok" ? C.successDim : state === "short" ? C.dangerDim : C.surface2,
        borderColor: state === "none" ? C.border : col,
        boxShadow: state === "none" ? "none" : `inset 0 0 0 1px ${col}` }}>
        <div style={{ ...labelRow, justifyContent:"flex-end", color:col, fontSize:fz(10), fontWeight:800 }}>
          <span style={{ lineHeight:1 }}>{state === "ok" ? "お釣り" : state === "short" ? "不足" : "\u00a0"}</span>
        </div>
        <div style={{ ...amount, color:col, letterSpacing:"-0.02em" }}>
          {state === "ok" ? fmt(change) : state === "short" ? fmt(hasInput ? -change : total) : "\u00a0"}
        </div>
      </div>
    </div>
  );
}
// 会計ボタン（スマホのドロワーと iPad のパネルで共通）。状態ごとに色・枠・線のアイコンで区別する
// 枠線の太さはどの状態も同じにして、切り替わってもボタンの大きさが変わらないようにしている。
// 状態が変わるときは色をなめらかに変えず一度に切り替える（文字とアイコンは一瞬で変わるのに、背景だけが
// 赤から青へ途中の色を通ると、白い文字が薄い紫の上に出てちらついて見えるため）
function CheckoutButton({ btnRef, onClick, cartCount, canCheckout, checking, large }) {
  const state = checking ? "checking" : !cartCount ? "empty" : canCheckout ? "ready" : "short";
  const look = {
    empty:    { background:C.surface3, borderColor:C.border, borderStyle:"dashed", color:C.muted, cursor:"not-allowed", boxShadow:"none" },
    short:    { background:C.danger+"14", borderColor:C.danger, borderStyle:"solid", color:C.danger, cursor:"not-allowed", boxShadow:"none" },
    ready:    { background:C.accent, borderColor:"transparent", borderStyle:"solid", color:"#fff", cursor:"pointer",
                boxShadow:`inset 0 1px 0 rgba(255,255,255,0.22), 0 4px 14px ${C.accent}66` },
    checking: { background:"linear-gradient(135deg,#27ae60 0%,#2ecc71 100%)", borderColor:"transparent", borderStyle:"solid", color:"#fff", cursor:"default",
                boxShadow:"0 4px 16px rgba(46,204,113,0.45)" },
  }[state];
  const ic = large ? 21 : 19;
  const icon = state === "ready"
    ? <svg width={ic} height={ic} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0}}><circle cx="12" cy="12" r="9.5"/><polyline points="7.8 12.4 10.8 15.4 16.4 9.4"/></svg>
    : state === "checking"
    ? <svg width={ic} height={ic} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>
    : state === "short"
    ? <svg width={ic} height={ic} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
    : null;
  const label = state === "empty" ? "カートが空です" : state === "short" ? "金額が足りません" : "会計完了";
  return (
    <button ref={btnRef} onClick={onClick} disabled={state !== "ready"} className="no-press" style={{
      width:"100%", padding: large ? 12 : 11, borderRadius:12, borderWidth:2,
      display:"flex", alignItems:"center", justifyContent:"center", gap:8,
      fontSize:fz(large ? 17 : 16), fontWeight:900, letterSpacing:"0.04em",
      transition:"none",
      ...look }}>
      {icon}<span style={{ minWidth:0, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{label}</span>
    </button>
  );
}
// iPad用パネル
function PaymentPanel({ total, onCheckout, cartCount }) {
  const [denoms, setDenoms] = useState({});
  const received = Object.entries(denoms).reduce((s,[d,n]) => s + Number(d)*n, 0);
  const change = received - total;
  const hasInput = received > 0;
  const canCheckout = cartCount > 0 && (total === 0 || (hasInput && change >= 0));
  const add = d => setDenoms(p => ({...p,[d]:(p[d]||0)+1}));
  const sub = d => setDenoms(p => {
    const n=(p[d]||0)-1;
    if(n<=0){const{[d]:_,...r}=p;return r;}
    return {...p,[d]:n};
  });
  const clear = () => setDenoms({});
  const prevCount = useRef(cartCount);
  useEffect(() => { if (prevCount.current && !cartCount) clear(); prevCount.current = cartCount; }, [cartCount]); // カートが空になったら、入れた金額も消す
  const checkoutRef = useRef(null);
  const [checking, setChecking] = useState(false);
  const doCheckout = () => {
    if(!canCheckout || checking) return;
    setChecking(true);
    const btn = checkoutRef.current;
    if (btn) {
      btn.style.animation = "none";
      requestAnimationFrame(() => { btn.style.animation = "checkoutPop 0.24s ease-out"; });
    }
    afterPop(btn ? 440 : 0, () => { onCheckout(); clear(); setChecking(false); });
  };

  return (
    <div style={{ background:C.surface, borderTop:`1px solid ${C.border}`,
      padding:"16px 20px", flexShrink:0, boxShadow:"none" }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:12 }}>
        <span style={{ color:C.sub, fontSize:fz(13), fontWeight:600 }}>合計金額</span>
        <span style={{ color:C.accent, fontSize:fz(26), fontWeight:900, letterSpacing:"-0.02em" }}>{fmt(total)}</span>
      </div>
      <div style={{ display:"flex", justifyContent:"space-around", gap:4, marginBottom:8 }}>
        {COINS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>add(d)} onSub={()=>sub(d)} isCoin />)}
      </div>
      <div style={{ display:"flex", gap:7, marginBottom:10 }}>
        {BILLS.map(d => <DenomBtn key={d} value={d} qty={denoms[d]||0} onAdd={()=>add(d)} onSub={()=>sub(d)} isCoin={false} />)}
      </div>
      <div style={{ marginBottom:10 }}>
        <PaySummary total={total} received={received} cartCount={cartCount} onClear={clear} large />
      </div>
      <CheckoutButton btnRef={checkoutRef} onClick={doCheckout} cartCount={cartCount} canCheckout={canCheckout} checking={checking} large />
    </div>
  );
}

// ── PRODUCT CARD ────────────────────────────────────────────
// 中身は position:absolute ではなく「同じマス目に重ねる」形で置く。
// 位置指定の要素はそれぞれが描画の層になり、枚数が多いとタブ切り替えやメニューを開くたびの処理が重くなるため
const GRID_STACK = { gridArea:"1 / 1" };
// 個数・完売の文字の位置（カードの高さの 24%）。マス目の中の余白は幅に対する割合になるので縦横比で換算する
const tileTop = aspect => { const [aw, ah] = String(aspect).split("/").map(Number); return `${24 * (ah || 4) / (aw || 3)}%`; };
// レジのカードの見た目の部分（押す部分・個数を除く）。レジのカードと並び順のパネル表示で共通にして、見た目を必ずそろえる。
// 中身（値）が同じなら描き直さない。fs は文字の大きさの倍率（iPad で変わる。変わったときに描き直すために受け取る）
const TileImage = React.memo(function TileImage({ image, name, color, iconText, soldOut, fs }) {
  const lay = image ? null : tileTextLayout(tileText(name, iconText));
  return (
    <div style={{ ...GRID_STACK, borderRadius:14, overflow:"hidden",
      display:"grid", gridTemplateColumns:"minmax(0,1fr)", gridTemplateRows:"minmax(0,1fr)",
      background: image ? undefined : (color || getPlaceholderGrad(name)),
      filter: soldOut ? "brightness(0.6) saturate(0.25)" : undefined,
    }}>
      {image
        ? <img src={image} alt={name}
            style={{ ...GRID_STACK, display:"block", width:"100%", height:"100%", objectFit:"cover" }} />
        : <span style={{ ...GRID_STACK, placeSelf:"center", fontSize:fz(Math.round(42 * lay.scale * 10) / 10), color:"rgba(255,255,255,0.25)", fontWeight:900,
            lineHeight:TT_LH, textAlign:"center", userSelect:"none", whiteSpace:"pre" }}>{lay.text}</span>
      }
      <div style={{ ...GRID_STACK,
        background:"linear-gradient(to top, rgba(0,0,0,0.78) 0%, rgba(0,0,0,0.18) 55%, transparent 100%)" }} />
    </div>
  );
});
const TileInfo = React.memo(function TileInfo({ name, price, availStock, isNew, isR18, isBundle, soldOut, fs }) {
  // 完売のカードは内側をフィルタで暗くする。フィルタの付いた要素は後から描かれるので、上に重ねる物もそのときだけ同じ扱いにする
  const lift = soldOut ? { position:"relative" } : null;
  return (
    <>
      {/* 下部テキスト（完売時も表示） */}
      <div style={{ ...GRID_STACK, ...lift, alignSelf:"end", padding:"6px 8px 8px", pointerEvents:"none" }}>
        <div style={{ color:"rgba(255,255,255,0.90)", fontSize:fz(11), fontWeight:700,
          lineHeight:1.3, marginBottom:2, textAlign:"left",
          textShadow:"0 1px 0 rgba(0,0,0,0.55)",
          overflow:"hidden", display:"-webkit-box",
          WebkitLineClamp:2, WebkitBoxOrient:"vertical" }}>
          {name}
        </div>
        <div style={{ color:"#fff", fontSize:fz(13), fontWeight:900,
          textShadow:"0 1px 0 rgba(0,0,0,0.5)" }}>{fmt(price)}</div>
        {availStock !== null && availStock !== undefined && (
          <div style={{ color: availStock <= 3 ? "#ffb3b3" : "rgba(255,255,255,0.7)",
            fontSize:fz(10), fontWeight:700 }}>残{availStock}</div>
        )}
      </div>
      {/* 左上バッジ：NEW・R-18 */}
      {(isNew || isR18) && (
        <div style={{ ...GRID_STACK, ...lift, alignSelf:"start", justifySelf:"start", margin:"6px 0 0 6px",
          display:"flex", flexDirection:"column", gap:3, alignItems:"flex-start", pointerEvents:"none" }}>
          {isNew && (
            <span style={{ background:"rgba(224,96,32,0.92)", color:"#fff", fontSize:fz(8), fontWeight:800, padding:"2px 6px",
              borderRadius:20, border:"1px solid rgba(255,255,255,0.32)" }}>NEW</span>
          )}
          {isR18 && (
            <span style={{ background:"rgba(188,48,48,0.92)", color:"#fff", fontSize:fz(8), fontWeight:800, padding:"2px 6px",
              borderRadius:20, border:"1px solid rgba(255,255,255,0.32)" }}>R-18</span>
          )}
        </div>
      )}
      {/* 右下バッジ：SET */}
      {isBundle && (
        <span style={{ ...GRID_STACK, ...lift, alignSelf:"end", justifySelf:"end", margin:"0 6px 8px 0", pointerEvents:"none",
          background:"rgba(0,150,136,0.92)", color:"#fff", fontSize:fz(8), fontWeight:800, padding:"2px 6px",
          borderRadius:20 }}>SET</span>
      )}
    </>
  );
});
// 完売の文字（上から 24% の所）
const TileSoldOut = React.memo(function TileSoldOut({ top, fs }) {
  return (
    <div style={{ ...GRID_STACK, position:"relative", alignSelf:"start", marginTop:top,
      display:"flex", alignItems:"center", justifyContent:"center", pointerEvents:"none" }}>
      <span style={{ color:"#e84545", fontSize:fz(28), fontWeight:900,
        textShadow:"0 0 12px rgba(0,0,0,0.9), 0 2px 5px rgba(0,0,0,0.7)",
        letterSpacing:"0.06em" }}>完売</span>
    </div>
  );
});
// 並び順のパネル表示のカード（レジのカードと同じ見た目。押す部分・個数は持たない）
const RegTile = React.memo(function RegTile({ image, name, color, iconText, price, availStock, isNew, isR18, isBundle, soldOut, aspect, fs }) {
  return (
    <div style={{ display:"grid", gridTemplateColumns:"minmax(0,1fr)", gridTemplateRows:"minmax(0,1fr)",
      borderRadius:14, aspectRatio:aspect, boxShadow: soldOut ? "none" : "0 1px 0 #0000001f" }}>
      <TileImage image={image} name={name} color={color} iconText={iconText} soldOut={soldOut} fs={fs} />
      <TileInfo name={name} price={price} availStock={availStock} isNew={isNew} isR18={isR18} isBundle={isBundle} soldOut={soldOut} fs={fs} />
      {soldOut && <TileSoldOut top={tileTop(aspect)} fs={fs} />}
    </div>
  );
});
function ProductCard({ product, disabled, isSoldOut, onClick, onDecrement, onSoldOutReport, availStock, qty, onLongPress, aspect = "3/4" }) {
  const selected = qty > 0;
  const [flash, setFlash] = React.useState(false);

  const [pressedDecr, setPressedDecr] = React.useState(false);
  const [qtyFlash, setQtyFlash] = React.useState(false);
  const suppressClick = React.useRef(false);
  const [pressed, setPressed] = React.useState(false);
  const cardRef = React.useRef(null);
  const longPressTimer = React.useRef(null);
  const longPressFired = React.useRef(false);


  const prevQty = React.useRef(qty);
  React.useEffect(() => {
    if (qty !== prevQty.current) {
      setQtyFlash(true);
      setTimeout(() => setQtyFlash(false), 200);
      prevQty.current = qty;
    }
  }, [qty]);

  const selShadow = flash
    ? `0 0 0 2px #fff, 0 0 0 5px ${C.accent}cc`
    : `0 0 0 2px #fff, 0 0 0 4px ${C.accent}`;
  const qtyTop = tileTop(aspect);
  // 完売のカードは内側をフィルタで暗くする。フィルタの付いた要素は後から描かれるので、上に重ねる物もそのときだけ同じ扱いにする
  const lift = isSoldOut ? { position:"relative" } : null;
  return (
    <div ref={cardRef} style={{
      display:"grid", gridTemplateColumns:"minmax(0,1fr)", gridTemplateRows:"minmax(0,1fr)",
      borderRadius:14, aspectRatio:aspect,
      boxShadow: selected ? selShadow : isSoldOut ? "none" : "0 1px 0 #0000001f",
      transform: pressed ? "scale(0.95)" : "none",
      transition: pressed ? "transform 0.05s, box-shadow 0.05s" : "transform 0.1s, box-shadow 0.12s",
    }}>
      {/* 内側カード */}
      <TileImage image={product.image} name={product.name} color={product.color} iconText={product.iconText} soldOut={isSoldOut} fs={FS} />

      {/* タップボタン */}
      <button
        onPointerDown={(e) => {
          if (cardRef.current) { cardRef.current.style.transition = ""; cardRef.current.style.transform = ""; }
          if (onLongPress) {
            longPressFired.current = false;
            // 150ms後に縮み開始、500msで長押し確定
            const pressTimer = setTimeout(() => {
              if (!isSoldOut && !disabled) setPressed(true);
            }, 150);
            longPressTimer.current = setTimeout(() => {
              clearTimeout(pressTimer);
              longPressFired.current = true;
              suppressClick.current = true;
              setTimeout(() => { suppressClick.current = false; }, 300);
              setPressed(false);
              window.getSelection()?.removeAllRanges();
              onLongPress(product, { x: e.clientX, y: e.clientY });
            }, 500);
            // pressTimerもキャンセルできるよう保持
            longPressTimer._pressTimer = pressTimer;
          } else {
            if (!isSoldOut && !disabled) setPressed(true);
          }
        }}
        onPointerUp={() => { setPressed(false); clearTimeout(longPressTimer.current); clearTimeout(longPressTimer._pressTimer); }}
        onPointerLeave={() => { setPressed(false); clearTimeout(longPressTimer.current); clearTimeout(longPressTimer._pressTimer); }}
        onPointerCancel={() => {
          if (cardRef.current) { cardRef.current.style.transition = "none"; cardRef.current.style.transform = "scale(1)"; }
          setPressed(false); clearTimeout(longPressTimer.current); clearTimeout(longPressTimer._pressTimer);
        }}
        onClick={() => {
          if (isSoldOut || disabled || suppressClick.current) return;
          setFlash(true);
          setTimeout(() => setFlash(false), 150);
          onClick();
        }}
        className="no-press"
        style={{ ...GRID_STACK, ...lift, width:"100%", height:"100%", background:"transparent", border:"none",
          cursor:(isSoldOut||disabled) ? "default" : "pointer", borderRadius:14,
          WebkitUserSelect:"none", userSelect:"none", outline:"none", WebkitTapHighlightColor:"transparent" }} />

      <TileInfo name={product.name} price={product.price} availStock={availStock} isNew={!!product.isNew} isR18={!!product.isR18}
        isBundle={!!product.isBundle} soldOut={isSoldOut} fs={FS} />

      {/* マイナスボタン（選択時・右上） */}
      {selected && !isSoldOut && (
        <button
          onPointerDown={e => { e.stopPropagation(); setPressedDecr(true); }}
          onPointerUp={e => { e.stopPropagation(); setPressedDecr(false); suppressClick.current = true; setTimeout(() => { suppressClick.current = false; }, 300); onDecrement && onDecrement(); }}
          onPointerLeave={e => { e.stopPropagation(); setPressedDecr(false); }}
          onPointerCancel={e => { e.stopPropagation(); setPressedDecr(false); }}
          onClick={e => e.stopPropagation()}
          className="no-press"
          style={{ ...GRID_STACK, alignSelf:"start", justifySelf:"end",
            width:34, height:34, borderRadius:"0 14px 0 10px",
            border:"none", background: pressedDecr ? "rgba(140,28,28,0.97)" : "rgba(188,48,48,0.92)",
            color:"#fff", cursor:"pointer",
            display:"flex", alignItems:"center",
            justifyContent:"center",
            transition: "background 0.08s" }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
      )}

      {/* 完売報告ボタン（右上・isSoldOut時） */}
      {isSoldOut && onSoldOutReport && (
        <button onClick={e => { e.stopPropagation(); onSoldOutReport(product); }}
          style={{ ...GRID_STACK, ...lift, alignSelf:"start", justifySelf:"end", margin:0, padding:"5px 8px",
            background:"rgba(30,100,200,0.88)",
            border:"none", borderRadius:"0 14px 0 10px",
            color:"#fff", fontSize:fz(10), fontWeight:800, cursor:"pointer",
            lineHeight:1.3, whiteSpace:"nowrap" }}>
          完売<br/>報告
        </button>
      )}

      {/* 個数（選択時・上から 24%） */}
      {selected && !isSoldOut && (
        <div style={{ ...GRID_STACK, alignSelf:"start", marginTop:qtyTop,
          display:"flex", alignItems:"center", justifyContent:"center", pointerEvents:"none" }}>
          <span style={{ color:"#fff", fontSize:fz(38), fontWeight:900,
            textShadow:"0 0 18px rgba(0,0,0,1), 0 0 8px rgba(0,0,0,1), 0 3px 6px rgba(0,0,0,0.9)", lineHeight:1,
            transform: qtyFlash ? "scale(1.12)" : "none",
            display:"inline-block",
            transition: qtyFlash ? "transform 0.05s" : "transform 0.15s" }}>{qty}</span>
        </div>
      )}
      {/* 完売の文字 */}
      {isSoldOut && <TileSoldOut top={qtyTop} fs={FS} />}
    </div>
  );
}

// レジの商品のマス目（並び順のパネル表示も同じ値を使い、列の数・カードの大きさをそろえる）
const regGridCols = (isWide, isTabletPortrait) => `repeat(auto-fill, minmax(${isWide ? (isTabletPortrait ? 118 : 120) : 100}px, 1fr))`;
const regGridGap = isWide => isWide ? 12 : 8;
const regTileAspect = isWide => isWide ? "4/5" : "3/4";
// レジに出す順番。保存された順番に、まだ入っていない単品・セットを後ろに足す（単品とセットは混ざる）
function registerFullOrder(registerOrder, items, bundles) {
  const all = [
    ...items.map(i=>({kind:"item",id:i.id})),
    ...bundles.map(b=>({kind:"bundle",id:b.id}))
  ];
  // もう無い商品と、同じ商品の 2 つ目は除く
  const left = new Set(all.map(o => o.kind + o.id));
  const validOrder = (Array.isArray(registerOrder) ? registerOrder : []).filter(o => left.delete(o.kind + o.id));
  return [...validOrder, ...all.filter(o => left.has(o.kind + o.id))];
}
// レジの並びで、元の単品・セットのすぐ後ろに入れる（元が並びに入っていなければそのまま。そのときは元と一緒に後ろに足される）
const insertAfterInOrder = (order, kind, afterId, id) => {
  if (!Array.isArray(order)) return order;
  const i = order.findIndex(o => o.kind === kind && o.id === afterId);
  if (i < 0) return order;
  const next = order.slice();
  next.splice(i + 1, 0, { kind, id });
  return next;
};
const itemSoldOut = it => it.stock !== null && it.stock === 0;
const bundleSoldOutOf = (b, items) => {
  if (b.stock !== null && b.stock === 0) return true;
  return b.components.some(c => {
    const it = items.find(i => i.id === c.itemId);
    return it && it.stock !== null && it.stock === 0;
  });
};

// ── REGISTER TAB ────────────────────────────────────────────
function RegisterTab({ items, bundles, onSale, isWide, isTabletPortrait, panelW = 340, isLandscape, resetSignal, onLongPressProduct, registerOrder, genres = NO_GENRES }) {
  const [cart, setCart] = useState([]);
  const [tweetItem, setTweetItem] = useState(null);

  useEffect(() => { if (resetSignal) setCart([]); }, [resetSignal]);
  // 今のイベントに無い商品（イベントを切り替えた・消した・復元やリセットをしたとき）は、カートから外す
  useLayoutEffect(() => {
    setCart(p => {
      let same = true; const next = [];
      p.forEach(c => {
        const x = (c.kind === "item" ? items : bundles).find(x => x.id === c.id);
        if (x && x.name === c.name && x.image === c.image && (c.kind === "item" || x.components === c.components)) { next.push(c); return; }
        same = false; if (x) next.push({ ...c, name:x.name, image:x.image, ...(c.kind === "bundle" ? { components:x.components } : null) });   // カートに入れたあとに直した名前・中身も合わせる（値段はもともと今の物を使う）
      });
      return same ? p : next;
    });
  }, [items, bundles]);

  // カートの在庫消費量を計算
  const usage = {};
  cart.forEach(ci => {
    if (ci.kind === "item") usage[ci.id] = (usage[ci.id]||0) + ci.qty;
    if (ci.kind === "bundle") {
      usage[`bundle-${ci.id}`] = (usage[`bundle-${ci.id}`]||0) + ci.qty;
      ci.components.forEach(c => {
        usage[c.itemId] = (usage[c.itemId]||0) + c.qty * ci.qty;
      });
    }
  });
  const avail = id => {
    if (typeof id === "string" && id.startsWith("bundle-")) {
      const bid = Number(id.replace("bundle-",""));
      const b = bundles.find(x => x.id === bid);
      if (!b || b.stock === null) return Infinity;
      return b.stock - (usage[id]||0);
    }
    const it = items.find(i => i.id === id);
    if (!it || it.stock === null) return Infinity;
    return it.stock - (usage[id]||0);
  };

  const isSoldOut = itemSoldOut;
  const itemDisabled = it => it.stock !== null && avail(it.id) <= 0;
  const bundleSoldOut = b => bundleSoldOutOf(b, items);
  const bundleDisabled = b => {
    if (b.stock !== null && avail(`bundle-${b.id}`) <= 0) return true;
    return b.components.some(c => {
      const it = items.find(i => i.id === c.itemId);
      return it && it.stock !== null && avail(c.itemId) < c.qty;
    });
  };

  const addItem = it => {
    if (itemDisabled(it)) return;
    setCart(p => {
      const ex = p.find(c => c.kind==="item" && c.id===it.id);
      if (ex) return p.map(c => c.kind==="item" && c.id===it.id ? {...c, qty:c.qty+1} : c);
      return [...p, { kind:"item", id:it.id, name:it.name, image:it.image, price:it.price, qty:1 }];
    });
  };
  const addBundle = b => {
    if (bundleDisabled(b)) return;
    const price = calcBundlePrice(b, items);
    setCart(p => {
      const ex = p.find(c => c.kind==="bundle" && c.id===b.id);
      if (ex) return p.map(c => c.kind==="bundle" && c.id===b.id ? {...c, qty:c.qty+1} : c);
      return [...p, { kind:"bundle", id:b.id, name:b.name, image:b.image, price, qty:1, components:b.components }];
    });
  };
  // keepZero: カート側の「−」。0個になっても行を残す（間違えて0にしても、レジの一覧に戻らず「＋」で戻せる）
  const changeQty = (kind, id, delta, keepZero) => {
    if (delta > 0) {
      if (kind === "item" && avail(id) <= 0) return;
      if (kind === "bundle") {
        if (avail(`bundle-${id}`) <= 0) return;
        const ci = cart.find(c => c.kind==="bundle" && c.id===id);
        if (ci && ci.components.some(c => avail(c.itemId) < c.qty)) return;
      }
    }
    setCart(p => p.map(c => {
      if (c.kind !== kind || c.id !== id) return c;
      const nq = c.qty + delta;
      if (nq <= 0) return keepZero ? { ...c, qty:0 } : null;
      return {...c, qty:nq};
    }).filter(Boolean));
  };

  // カートアイテムの最新価格をlive取得
  const livePrice = (ci) => {
    if (ci.kind === "item") {
      const it = items.find(i => i.id === ci.id);
      return it ? it.price : ci.price;
    } else {
      const b = bundles.find(b => b.id === ci.id);
      return b ? calcBundlePrice(b, items) : ci.price;
    }
  };
  const total = cart.reduce((s, ci) => s + livePrice(ci) * ci.qty, 0);
  // カートのサムネは、今の商品の「画像なし時の色・文字」で出す
  const thumbOf = ci => {
    const p = ci.kind === "item" ? items.find(i => i.id === ci.id) : bundles.find(b => b.id === ci.id);
    return p ? { color: p.color || null, iconText: p.iconText } : null;
  };
  const cols = regGridCols(isWide, isTabletPortrait);
  const tileAspect = regTileAspect(isWide);

  const gridSectionJsx = (
    <div style={{
      padding: isWide ? "18px 20px" : "10px 12px",
      overflowY:"auto", flex:1,
      paddingBottom: isWide ? 18 : 130,
    }}>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:8 }}>
        <p style={{ color:C.muted, fontSize:fz(11), margin:0, letterSpacing:"0.08em", fontWeight:700 }}>
          タップして追加
        </p>
        <button onClick={() => setCart([])} style={{
          background:C.dangerDim, border:`1px solid ${C.danger}33`,
          borderRadius:7, color:C.danger, cursor:"pointer",
          fontSize:fz(11), fontWeight:700, padding:"4px 12px" }}>選択クリア</button>
      </div>
      <div style={{ display:"grid", gridTemplateColumns:cols, gap: regGridGap(isWide) }}>
        {items.length===0 && bundles.length===0 && (
          <div style={{ gridColumn:"1/-1", textAlign:"center", color:C.muted, padding:"40px 0" }}>
            <div style={{ display:"flex", justifyContent:"center", marginBottom:4 }}><IcoBox /></div>
            <p style={{ fontSize:fz(13), marginTop:4 }}>商品を登録してください</p>
          </div>
        )}
        {(() => {
          const fullOrder = registerFullOrder(registerOrder, items, bundles);
          const itemMap = new Map(items.map(i => [i.id, i])), bundleMap = new Map(bundles.map(b => [b.id, b]));
          const vis = [];
          fullOrder.forEach(o => { const p = o.kind === "item" ? itemMap.get(o.id) : bundleMap.get(o.id); if (p && !p.hiddenInRegister) vis.push({ o, p }); });
          const card = ({ o, p }) => {
            if (o.kind==="item") {
              const it = p;
              const cartItem = cart.find(c=>c.kind==="item"&&c.id===it.id);
              return (
                <ProductCard key={`i-${it.id}`}
                  product={{...it, isBundle:false, isNew:it.isNew||false, isR18:it.isR18||false}}
                  isSoldOut={isSoldOut(it)}
                  disabled={itemDisabled(it)}
                  onClick={() => addItem(it)}
                  onDecrement={() => changeQty("item", it.id, -1)}
                  onSoldOutReport={isSoldOut(it) ? (p) => setTweetItem(p) : undefined}
                  availStock={it.stock !== null ? avail(it.id) : null}
                  qty={cartItem?.qty || 0}
                  aspect={tileAspect}
                  onLongPress={onLongPressProduct} />
              );
            } else {
              const b = p;
              const cartItem = cart.find(c=>c.kind==="bundle"&&c.id===b.id);
              return (
                <ProductCard key={`b-${b.id}`}
                  product={{...b, price:calcBundlePrice(b,items), isBundle:true}}
                  isSoldOut={bundleSoldOut(b)}
                  disabled={bundleDisabled(b)}
                  onClick={() => addBundle(b)}
                  onDecrement={() => changeQty("bundle", b.id, -1)}
                  onSoldOutReport={bundleSoldOut(b) ? (p) => setTweetItem(p) : undefined}
                  availStock={b.stock !== null ? avail(`bundle-${b.id}`) : null}
                  qty={cartItem?.qty || 0}
                  aspect={tileAspect}
                  onLongPress={onLongPressProduct} />
              );
            }
          };
          // ジャンル付きの商品が1つでもあるときは、ジャンルの順に区切って出す（空のジャンルは出さない）
          const groups = groupByGenre(vis, genres, e => e.p.genreId);
          if (!groups.some(g => g.genre.id !== GENRE_NONE && g.entries.length)) return vis.map(card);
          let first = true;
          return groups.map(g => {
            if (!g.entries.length) return null;
            const sep = <GenreSep label={genreLabel(g.genre)} color={g.genre.id === GENRE_NONE ? null : g.genre.color} first={first} />;
            first = false;
            return <Fragment key={"genre-" + g.genre.id}>{sep}{g.entries.map(card)}</Fragment>;
          });
        })()}
      </div>
    </div>
  );

  const CartList = () => (
    <div style={{ flex:1, overflowY:"auto", minHeight: isWide ? 100 : undefined,
      padding: isWide ? "8px 20px" : "0 12px 6px",
      borderTop: isWide ? "none" : `1px solid ${C.border}` }}>
      {cart.length === 0
        ? <div style={{ textAlign:"center", color:C.muted, padding:"28px 0", fontSize:fz(13) }}>
            <div style={{ display:"flex",justifyContent:"center",marginBottom:8,color:C.muted }}><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg></div>カートは空です
          </div>
        : cart.map(ci => {
            const canInc = ci.kind === "item"
              ? avail(ci.id) > 0
              : !bundleDisabled(ci);
            const zero = ci.qty <= 0;
            return (
              <div key={`${ci.kind}-${ci.id}`} style={{
                display:"flex", alignItems:"center",
                padding:"9px 0", borderBottom:`1px solid ${C.border}`, gap:10 }}>
                <div style={{ display:"flex", alignItems:"center", gap:10, flex:1, minWidth:0, opacity: zero ? 0.45 : 1 }}>
                <Thumb image={ci.image} name={ci.name} size={36} radius="8px" {...thumbOf(ci)} />
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ color:C.text, fontSize:fz(12), fontWeight:600,
                    whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                    {ci.kind==="bundle" && (
                      <span style={{ color:C.accent, fontSize:fz(9), marginRight:4,
                        background:C.accentDim, padding:"1px 4px", borderRadius:4 }}>SET</span>
                    )}
                    {ci.name}
                  </div>
                  <div style={{ color:C.muted, fontSize:fz(11) }}>{fmt(livePrice(ci))} × {ci.qty}</div>
                </div>
                <div style={{ color:C.text, fontWeight:800, fontSize:fz(13), minWidth:64, textAlign:"right" }}>
                  {fmt(livePrice(ci) * ci.qty)}
                </div>
                </div>
                <div style={{ display:"flex", gap:5 }}>
                  <button onClick={() => changeQty(ci.kind, ci.id, -1, true)} disabled={zero} aria-label="1つ減らす" style={{
                    width:28, height:28, borderRadius:"50%",
                    background: zero ? C.surface3 : C.dangerDim, border:`1px solid ${zero ? C.border : C.danger+"44"}`,
                    color: zero ? C.muted : C.danger, cursor: zero ? "default" : "pointer", fontSize:fz(17), fontWeight:700, opacity: zero ? 0.6 : 1,
                    display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                  <button onClick={() => canInc && changeQty(ci.kind, ci.id, +1)} style={{
                    width:28, height:28, borderRadius:"50%",
                    background: canInc ? C.successDim : C.surface3,
                    border:`1px solid ${canInc ? C.success+"44" : C.border}`,
                    color: canInc ? C.success : C.muted,
                    cursor: canInc ? "pointer" : "not-allowed",
                    fontSize:fz(17), fontWeight:700,
                    display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                </div>
              </div>
            );
          })
      }
    </div>
  );

  // 会計: 0個の行は売上に入れない。単価は会計した時点の値で記録する（取引の詳細に出す）
  const onCheckout = () => {
    onSale(cart.filter(ci => ci.qty > 0).map(ci => ({ ...ci, price: livePrice(ci) })), total);
    // 完了の表示が出ているあいだ（0.4 秒ほど）に押した、次のお客さんの分は残す
    setCart(p => p.map(c => { const s = cart.find(x => x.kind === c.kind && x.id === c.id); return s ? { ...c, qty: c.qty - s.qty } : c; }).filter(c => c.qty > 0));
  };
  const cartCount = cart.filter(ci => ci.qty > 0).length; // 0個の行は数えない

  // iPad レイアウト
  if (isWide) return (
    <div style={{ display:"flex", height:"100%", overflow:"hidden" }}>
      {tweetItem && <TweetModal item={tweetItem} onClose={() => setTweetItem(null)} />}
      <div style={{ flex:1, display:"flex", flexDirection:"column", overflow:"hidden", borderRight:`1px solid ${C.border}` }}>
        {gridSectionJsx}
      </div>
      <div style={{ width:panelW, flexShrink:0, display:"flex", flexDirection:"column", overflowY:"auto" }}>
        <div style={{ padding:"13px 20px 8px", borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
          <span style={{ color:C.muted, fontSize:fz(11), letterSpacing:"0.08em", fontWeight:700 }}>
            カート {cartCount > 0 && (
              <span style={{ color:C.accent }}>({cart.reduce((s,c)=>s+c.qty,0)}点)</span>
            )}
          </span>
        </div>
        {CartList() /* <CartList /> の形だと描くたびに作り直しになる */}
        <PaymentPanel total={total} onCheckout={onCheckout} cartCount={cartCount} />
      </div>
    </div>
  );



  // スマホ レイアウト: グリッドが全画面 + ドロワー
  return (
    <div style={{ position:"relative", height:"100%", display:"flex", flexDirection:"column", overflow:"hidden" }}>
      {tweetItem && <TweetModal item={tweetItem} onClose={() => setTweetItem(null)} />}
      {gridSectionJsx}
      <PaymentDrawer
        total={total}
        onCheckout={onCheckout}
        cart={cart}
        onChangeQty={changeQty}
        onClearCart={() => setCart([])}
        bundleDisabled={bundleDisabled}
        avail={avail}
        isLandscape={isLandscape}
        thumbOf={thumbOf}
      />
    </div>
  );
}

// ── ジャンル ────────────────────────────────────────────────
// イベントごとに genres: [{ id, name }] を持ち、この順にレジ・並び順を区切って出す。
// 「なし」（id "none"）も並びの中に1つ入れて、ほかのジャンルと同じように並べ替えられる。
// 商品（単品・セット）は genreId を持つ（無い・消えたジャンルは「なし」）
const GENRE_NONE = "none";
const NO_GENRES = [{ id:GENRE_NONE, name:"" }];
const genreList = genres => {
  const g = Array.isArray(genres) ? genres.filter(x => x && x.id != null) : [];
  return g.some(x => x.id === GENRE_NONE) ? g : [{ id:GENRE_NONE, name:"" }, ...g];
};
const genreLabel = g => g.id === GENRE_NONE ? "ジャンルなし" : g.name;
// 並びをジャンルごとに分ける（ジャンルの順。各ジャンルの中は元の並びのまま）。gidOf は各要素の genreId を返す
function groupByGenre(list, genres, gidOf) {
  const groups = genres.map(g => ({ genre:g, entries:[] }));
  const at = {};
  groups.forEach((x, i) => { at[x.genre.id] = i; });
  if (at[GENRE_NONE] === undefined) { at[GENRE_NONE] = groups.length; groups.push({ genre:NO_GENRES[0], entries:[] }); }
  const none = at[GENRE_NONE];
  list.forEach(e => { const i = at[gidOf(e)]; groups[i !== undefined ? i : none].entries.push(e); });
  return groups;
}
const GENRE_ICON = <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>;
// ジャンルの色（札・区切りの色）。新しいジャンルには、まだ使っていない色から順に付ける
const GENRE_COLORS = ["#2a47a0", "#b83030", "#26733f", "#b06010", "#7030a0", "#106080", "#a03a70", "#7a6a20"];
const hexMix = (a, b, t) => {
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
};
// ジャンルの色から、文字・背景・線の色を作る（ダークでは文字を明るくして読みやすくする）
const genreTone = col => {
  const c = /^#[0-9a-f]{6}$/i.test(col || "") ? col : GENRE_COLORS[0];
  const dark = C === THEMES.dark;
  return { c, fg: dark ? hexMix(c, "#ffffff", 0.42) : c, bg: c + (dark ? "38" : "1a"), line: c + (dark ? "99" : "66") };
};
const nextGenreColor = list => GENRE_COLORS.find(c => !list.some(g => g.color === c)) || GENRE_COLORS[list.length % GENRE_COLORS.length];
// 単品・セットの一覧のカード右上に出すジャンルの札（ジャンルの色）
const genreChipStyle = col => {
  const t = genreTone(col);
  return { flexShrink:0, maxWidth:"45%", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
    fontSize:fz(10), fontWeight:800, lineHeight:1.5, color:t.fg, background:t.bg, border:`1px solid ${t.line}`,
    borderRadius:6, padding:"1px 7px", marginTop:1 };
};
// ジャンルの区切り（レジ・並び順）。ジャンルの色の名前と細い線。マス目の中では1行を占める
function GenreSep({ label, color, first, late }) {
  const t = color ? genreTone(color) : null;
  return (
    <div data-late={late ? "" : undefined} style={{ gridColumn:"1 / -1", display:"flex", alignItems:"center", gap:8, minWidth:0, margin: first ? "0 2px 2px" : "8px 2px 2px" }}>
      <span style={{ flexShrink:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
        color: t ? t.fg : C.sub, fontSize:fz(12), fontWeight:800, letterSpacing:"0.04em" }}>{label}</span>
      <span aria-hidden="true" style={{ flex:"1 0 24px", height:1, background: t ? t.line : C.border }} />
    </div>
  );
}

// ジャンルの一覧の画面: 並べ替え（つまみ）・名前と色の変更（鉛筆）・削除（スワイプ / ×）・追加（上の入力欄。新しいジャンルは一番上に入る）。
// 「なし」も並べ替えられる（名前・色の変更、削除はできない）。onSelect があるときは選ぶ画面（行を押すと選んで閉じる）
function GenreSheet({ genres, ops, counts = {}, selected, onSelect, onClose }) {
  const [list, setList] = useState(genres);
  const listRef = useRef(list); listRef.current = list;
  // 指を離したときに1回だけ並びが変わるので、そのまま保存する
  const sort = useDragSort(list, fn => { const next = fn(listRef.current); if (next !== listRef.current) { setList(next); ops.reorder(next); } });
  useEffect(() => { setList(genres); }, [genres]);
  const [editing, setEditing] = useState(null); // 名前・色を変えているジャンルの id
  const [draft, setDraft] = useState("");
  const [newName, setNewName] = useState("");
  const [confirmDel, confirmDelModal] = useConfirm("deleteSkip_genre");
  const btnMode = React.useContext(ActionMode) === "button";
  const editingRef = useRef(null); editingRef.current = editing;
  const draftRef = useRef(""); draftRef.current = draft;
  const taken = (v, except) => listRef.current.some(g => g.id !== GENRE_NONE && g.id !== except && g.name === v);
  const saveName = (g, text) => {
    const v = String(text).trim().slice(0, 20);
    if (v && v !== g.name && !taken(v, g.id)) ops.rename(g.id, v);
  };
  // 名前を変えている途中で閉じたときも、入れた名前は残す
  const flushEdit = () => {
    const id = editingRef.current;
    const g = id && listRef.current.find(x => x.id === id);
    if (g) saveName(g, draftRef.current);
  };
  const close = () => { flushEdit(); onClose(); };
  const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => {
    const key = e => { if (e.key === "Escape" && !editingRef.current) { e.stopPropagation(); closeRef.current(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const skipBlur = useRef(false); // Esc で取りやめたあとの blur では保存しない
  const startEdit = g => { flushEdit(); setEditing(g.id); setDraft(g.name); };
  const add = () => {
    const v = newName.trim().slice(0, 20);
    if (!v) return;
    const ex = list.find(g => g.id !== GENRE_NONE && g.name === v);
    const id = ex ? ex.id : ops.add(v, nextGenreColor(list));
    setNewName("");
    if (onSelect) onSelect(id);
  };
  const askDelete = async g => {
    const n = counts[g.id] || 0;
    const ok = await confirmDel(`ジャンル「${g.name}」を削除しますか？`, { detail: n ? `このジャンルの商品（${n}点）は「なし」になります。` : undefined });
    if (!ok) return;
    if (editing === g.id) setEditing(null);
    ops.remove(g.id);
    if (onSelect && selected === g.id) onSelect(GENRE_NONE);
  };
  const canAdd = !!newName.trim();
  const iconBtn = { width:38, height:38, flexShrink:0, padding:0, marginRight: btnMode ? 18 : 4, border:"none", borderRadius:9, background:"transparent",
    cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", "--dx-press":C.surface3, "--dx-press-fg":C.text };
  return (
    <FullScreen>
      <div style={{ position:"fixed", inset:0, zIndex:9800 }} onClick={close}>
        <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)", animation:"fadeIn 0.12s both" }} />
        <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,4vh,48px) 12px" }}>
          <div role="dialog" aria-label="ジャンル" onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:400, maxHeight:"100%", display:"flex", flexDirection:"column",
            boxSizing:"border-box", background:C.surface2, borderRadius:18, border:`1px solid ${C.border}`, overflow:"hidden" }}>
            <div style={{ display:"flex", alignItems:"center", gap:8, padding:"12px 10px 12px 16px", borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
              <span style={{ flex:1, display:"flex", alignItems:"center", gap:6, color:C.text, fontSize:fz(15), fontWeight:800 }}>{GENRE_ICON}ジャンル</span>
              <button onClick={close} aria-label="閉じる" className="no-press del-x" style={{ width:34, height:34, flexShrink:0, padding:0, border:"none", borderRadius:9,
                background:"transparent", color:C.muted, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center",
                "--dx-press":C.surface3, "--dx-press-fg":C.text }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            {/* 追加（キーボードが出ても隠れないよう上に置く）。文字は 16px（iPhone で入力時に拡大されないように） */}
            <div style={{ display:"flex", alignItems:"stretch", gap:8, padding:"12px 16px 2px", flexShrink:0 }}>
              <input value={newName} onChange={e => setNewName(e.target.value)} maxLength={20}
                onKeyDown={e => { if (e.key === "Enter" && !(e.nativeEvent && e.nativeEvent.isComposing)) { e.preventDefault(); add(); } }}
                placeholder="新しいジャンル" aria-label="新しいジャンルの名前"
                style={{ ...iStyleOf(), marginBottom:0, flex:1, minWidth:0, height:42, padding:"0 12px", fontSize:16, WebkitAppearance:"none", appearance:"none" }} />
              <button onClick={add} disabled={!canAdd}
                style={{ flexShrink:0, minWidth:66, height:42, padding:"0 14px", boxSizing:"border-box", borderRadius:10, border:"none", outline:"none", boxShadow:"none",
                  WebkitAppearance:"none", appearance:"none", background: canAdd ? C.accent : C.surface3, color: canAdd ? "#fff" : C.muted,
                  display:"flex", alignItems:"center", justifyContent:"center", lineHeight:1, whiteSpace:"nowrap",
                  cursor: canAdd ? "pointer" : "not-allowed", fontSize:fz(13), fontWeight:800 }}>追加</button>
            </div>
            <div style={{ flex:1, minHeight:0, overflowY:"auto", overflowX:"hidden", padding:"14px 16px 16px" }}>
              <div {...sort.scopeProps}>
                {list.map((g, idx) => {
                  const isNone = g.id === GENRE_NONE;
                  const on = !!onSelect && selected === g.id;
                  const isEd = editing === g.id;
                  const tone = isNone ? null : genreTone(g.color);
                  const row = (
                    <div {...sort.cardProps(idx)} data-kb-target={isEd ? "" : undefined}
                      onClick={() => { if (isEd) return; if (onSelect) { onSelect(g.id); close(); } }}
                      style={{ display:"flex", flexDirection:"column", boxSizing:"border-box", borderRadius:12, userSelect:"none",
                        background: on ? C.accentDim : C.surface, border:`1px solid ${on ? C.accent + "66" : C.border}`,
                        cursor: onSelect && !isEd ? "pointer" : "default", position:"relative", zIndex:1 }}>
                      <div style={{ display:"flex", alignItems:"stretch", minHeight:46 }}>
                        <DragHandle dragProps={sort.handleProps(idx)} />
                        {/* ほかの一覧の行と同じ「つまみ + 色の線」。線はジャンルの色 */}
                        <div style={{ width:3, alignSelf:"stretch", background: tone ? tone.c : C.border, flexShrink:0, margin:"8px 0", borderRadius:99 }} />
                        <div style={{ flex:1, minWidth:0, display:"flex", alignItems:"center", gap:8, paddingLeft:10 }}>
                          {/* ◯ と ● は1つの図で描く（別々の箱にすると、端末によって中の丸が少しずれて見えるため） */}
                          {onSelect && (
                            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style={{ display:"block", flexShrink:0 }}>
                              <circle cx="9" cy="9" r="8" fill="none" stroke={on ? C.accent : C.border} strokeWidth="2" />
                              {on && <circle cx="9" cy="9" r="4" fill={C.accent} />}
                            </svg>
                          )}
                          {isEd
                            ? <input autoFocus value={draft} maxLength={20} onChange={e => setDraft(e.target.value)} onClick={e => e.stopPropagation()}
                                onKeyDown={e => {
                                  if (e.key === "Enter" && !(e.nativeEvent && e.nativeEvent.isComposing)) { e.preventDefault(); saveName(g, draft); setEditing(null); }
                                  else if (e.key === "Escape") { e.preventDefault(); skipBlur.current = true; setEditing(null); }
                                }}
                                onBlur={() => { if (skipBlur.current) { skipBlur.current = false; return; } saveName(g, draft); }} aria-label="ジャンルの名前"
                                style={{ ...iStyleOf(), marginBottom:0, flex:1, minWidth:0, height:34, padding:"0 10px", margin:"6px 0", fontSize:16 }} />
                            : <span style={{ flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
                                fontSize:fz(14), fontWeight:700, color: isNone ? C.sub : C.text }}>{isNone ? "なし" : g.name}</span>}
                          <span style={{ flexShrink:0, color:C.muted, fontSize:fz(11), fontWeight:700, fontVariantNumeric:"tabular-nums" }}>{counts[g.id] || 0}点</span>
                          {isNone
                            ? <span aria-hidden="true" style={{ width: btnMode ? 56 : 42, flexShrink:0 }} />
                            : isEd
                              ? <button onClick={e => { e.stopPropagation(); saveName(g, draft); setEditing(null); }} aria-label="完了" className="no-press del-x"
                                  style={{ ...iconBtn, color:C.accent }}>
                                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
                                </button>
                              : <button onClick={e => { e.stopPropagation(); startEdit(g); }} aria-label="名前と色を変更" className="no-press del-x"
                                  style={{ ...iconBtn, color:C.muted }}>
                                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                                </button>}
                        </div>
                      </div>
                      {/* 色を選ぶ（鉛筆を押している間だけ出す） */}
                      {isEd && (
                        <div onClick={e => e.stopPropagation()} style={{ display:"flex", flexWrap:"wrap", gap:6, padding:"2px 12px 12px 46px" }}>
                          {GENRE_COLORS.map(col => {
                            const sel = (tone && tone.c) === col;
                            return (
                              <button key={col} onPointerDown={e => e.preventDefault()} onClick={() => ops.recolor(g.id, col)}
                                aria-label="この色にする" aria-pressed={sel} className="no-press"
                                style={{ width:26, height:26, borderRadius:"50%", padding:0, cursor:"pointer", background:col, border:"none", flexShrink:0,
                                  boxShadow: sel ? `0 0 0 2px ${C.surface}, 0 0 0 4px ${col}` : "none" }} />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                  return isNone
                    ? <div key={g.id} style={{ marginBottom:8 }}>{row}</div>
                    : <SwipeRow key={g.id} radius={12} style={{ marginBottom:8 }} onLeft={() => askDelete(g)}>{row}</SwipeRow>;
                })}
              </div>
            </div>
          </div>
        </KbFit>
      </div>
      {confirmDelModal}
    </FullScreen>
  );
}

// 並び順の「ジャンル」。押すとジャンルの一覧（追加・名前と色・並べ替え・削除）を開く。開いている状態はこの中だけで持つ（並び順を描き直さない）
function GenreSheetButton({ genres, ops, items, bundles }) {
  const [open, setOpen] = useState(false);
  const counts = useMemo(() => {
    if (!open) return null;
    const ids = new Set(genres.map(g => g.id)), m = {};
    [...items, ...bundles].forEach(p => { const g = p.genreId != null && ids.has(p.genreId) ? p.genreId : GENRE_NONE; m[g] = (m[g] || 0) + 1; });
    return m;
  }, [open, items, bundles, genres]);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog"
        style={{ flexShrink:0, height:30, padding:"0 10px", borderRadius:9, border:`1px solid ${C.border}`, background:C.surface, color:C.sub, cursor:"pointer",
          display:"flex", alignItems:"center", gap:5, fontSize:fz(12), fontWeight:800, whiteSpace:"nowrap" }}>
        {GENRE_ICON}ジャンル
      </button>
      {open && <GenreSheet genres={genres} ops={ops} counts={counts || {}} onClose={() => setOpen(false)} />}
    </>
  );
}

// 編集画面の「ジャンル」。押すとジャンルの一覧（選ぶ・追加・並べ替え）を開く。選んでいるジャンルの色で出す
function GenreField({ value, genres, ops, counts, onChange }) {
  const [open, setOpen] = useState(false);
  if (!genres || !ops) return null;
  const cur = value != null ? genres.find(g => g.id === value && g.id !== GENRE_NONE) : null;
  const t = cur ? genreTone(cur.color) : null;
  return (
    <div>
      <label style={{ ...lStyleOf(), marginBottom:4 }}>ジャンル</label>
      <button onClick={() => setOpen(true)} aria-haspopup="dialog" className="no-press"
        style={{ display:"flex", alignItems:"center", gap:6, width:"100%", height:36, padding:"0 8px 0 10px", boxSizing:"border-box",
          borderRadius:8, cursor:"pointer", fontSize:fz(12), fontWeight:800, textAlign:"left",
          background: t ? t.bg : C.surface3, border:`2px solid ${t ? t.line : C.border}`, color: t ? t.fg : C.muted }}>
        {GENRE_ICON}
        <span style={{ flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{cur ? cur.name : "なし"}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}><polyline points="9 18 15 12 9 6" /></svg>
      </button>
      {open && <GenreSheet genres={genres} ops={ops} counts={counts} selected={cur ? cur.id : GENRE_NONE}
        onSelect={id => onChange(id === GENRE_NONE ? null : id)} onClose={() => setOpen(false)} />}
    </div>
  );
}

// 編集画面の見本のサムネ。画像がないときは押すとそのまま、サムネに出す文字（最大12文字。空なら商品名の1文字目）を入力できる。
// 入力欄は見えないようにサムネの上に重ね、入力中の文字も見本と同じ並べ方（小さくなって改行する）で見せる
function ThumbTextEdit({ image, name, color, value, onChange, size = 48 }) {
  const [focus, setFocus] = useState(false);
  // 見せているカーソルは文字の最後にあるので、入力欄のカーソルも常に最後に置く（変換中は触らない）
  const composing = useRef(false);
  const toEnd = el => {
    if (!el || composing.current) return;
    const n = el.value.length;
    try { if (el.selectionStart !== n || el.selectionEnd !== n) el.setSelectionRange(n, n); } catch (err) { /* 動かせなくても続ける */ }
  };
  if (image) return <Thumb image={image} name={name} size={size} radius="10px" color={color} iconText={value} />;
  const h = Math.round(size * 4 / 3);
  return (
    <div style={{ position:"relative", width:size, height:h, flexShrink:0, borderRadius:10,
      boxShadow: focus ? `0 0 0 2px ${C.accent}` : "none" }}>
      <Thumb image={null} name={name} size={size} radius="10px" color={color} iconText={value} editing={focus} />
      {/* 押せることが分かるよう、右下に小さな鉛筆 */}
      {!focus && (
        <span aria-hidden="true" style={{ position:"absolute", right:-6, bottom:-6, width:20, height:20, borderRadius:"50%", boxSizing:"border-box",
          background:C.surface, border:`1px solid ${C.border}`, color:C.sub, display:"flex", alignItems:"center", justifyContent:"center",
          pointerEvents:"none", boxShadow:"0 1px 2px rgba(0,0,0,0.15)" }}>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        </span>
      )}
      {/* 文字は 16px（iPhone で入力時に画面が拡大されないように）。見えないが、押すとキーボードが出る */}
      <input value={value} maxLength={TILE_TEXT_MAX} onChange={e => onChange(e.target.value)}
        onFocus={e => { setFocus(true); const el = e.currentTarget; setTimeout(() => toEnd(el), 0); }} onBlur={() => setFocus(false)}
        onClick={e => toEnd(e.currentTarget)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          const ime = (e.nativeEvent && e.nativeEvent.isComposing) || composing.current;
          if (!ime && (e.key === "Enter" || e.key === "Escape")) { e.preventDefault(); e.currentTarget.blur(); }
          else if (!ime && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) e.preventDefault();
        }}
        aria-label="画像なし時の文字" enterKeyHint="done" autoComplete="off" autoCorrect="off" spellCheck={false}
        style={{ position:"absolute", inset:0, width:"100%", height:"100%", boxSizing:"border-box", margin:0, padding:0, border:"none", borderRadius:10,
          opacity:0, fontSize:16, cursor:"pointer", caretColor:"transparent", background:"transparent", WebkitAppearance:"none", appearance:"none" }} />
    </div>
  );
}
const iconTextOf = v => Array.from(String(v || "").trim()).slice(0, TILE_TEXT_MAX).join("");

// 数字だけの欄（値段・在庫）。日本語入力のまま打った全角の数字も受け取る。変換中の文字には触らず、確定したときに半角の数字にする
const digitsOf = v => String(v).normalize("NFKC").replace(/[^0-9]/g, "");
function NumInput({ value, onChange, ...rest }) {
  const [typing, setTyping] = useState(null); // 変換中の文字
  const done = v => { setTyping(null); onChange(digitsOf(v)); };
  return <input inputMode="numeric" {...rest} value={typing ?? value}
    onChange={e => { if (e.nativeEvent && e.nativeEvent.isComposing) setTyping(e.target.value); else done(e.target.value); }}
    onCompositionEnd={e => done(e.currentTarget.value)} />;
}

// ── ITEM FORM ───────────────────────────────────────────────
function ItemForm({ item, onSave, onBack, onRequestCrop, backLabel, genres, genreOps, genreCounts }) {
  const isEditing = !!item;
  const [f, setF] = useState({
    name:item?.name||"", price:item?.price??"",
    stock:item?.stock??"", image:item?.image||null,
    isNew:item?.isNew||false, isR18:item?.isR18||false,
    initialStock:item?.initialStock??null,
    color:item?.color || (item ? getPlaceholderGrad(item.name||"") : ITEM_COLORS[Date.now() % ITEM_COLORS.length]),
    iconText:item?.iconText||"", genreId:item?.genreId??null, imageMode:item?.imageMode||"rect",
  });
  const name0 = useRef(item?.name||"");   // 開いたときの名前（空にして閉じたら、これに戻す）
  const cbRef = useRef({ onSave, onBack });
  useEffect(() => { cbRef.current = { onSave, onBack }; });
  const selfUpdating = useRef(false);

  const buildData = cur => {
    const stockVal = cur.stock==="" ? null : Number(cur.stock);
    return {
      name:cur.name, price:cur.price===""?0:Number(cur.price),
      stock:stockVal, image:cur.image, isNew:cur.isNew, isR18:cur.isR18,
      initialStock: cur.initialStock !== null ? cur.initialStock : stockVal,
      color:cur.color||ITEM_COLORS[0],
      iconText:iconTextOf(cur.iconText), genreId:cur.genreId ?? null, imageMode:cur.imageMode,
    };
  };
  const canSave = !!f.name;
  const [touched, setTouched] = useState({ name: false });
  const touch = k => setTouched(p => ({ ...p, [k]: true }));
  // 追加ボタン押下時に全フィールドをtouched
  const trySubmit = () => {
    setTouched({ name: true });
    if (canSave) cbRef.current.onSave(buildData(f));
  };

  // 外部（オーバーレイ等）からitemが変更されたら同期
  useEffect(() => {
    if (!isEditing || selfUpdating.current) return;
    setF({
      name:item.name||"", price:item.price??"",
      stock:item.stock??"", image:item.image||null,
      isNew:item.isNew||false, isR18:item.isR18||false,
      initialStock:item.initialStock??null,
      color:item.color||getPlaceholderGrad(item.name||""),
      iconText:item.iconText||"", genreId:item.genreId??null, imageMode:item.imageMode||"rect",
    });
  }, [item]); // eslint-disable-line

  const put = patch => {
    const next = {...f, ...patch};
    setF(next);
    // 編集中なら即座に反映（値段は空欄なら 0 円）
    if (isEditing) {
      selfUpdating.current = true;
      cbRef.current.onSave(buildData({ ...next, name: next.name || name0.current }));
      setTimeout(() => { selfUpdating.current = false; }, 50);
    }
  };
  const set = (k, v) => put({ [k]:v });

  const handleBack = () => {
    cbRef.current.onBack();
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", flex:1, minHeight:0 }}>
      <div style={{ flex:1, overflowY:"auto", padding:"16px 20px 0" }}>
      <label style={lStyleOf()}>商品名 <span style={{ color:C.danger, fontSize:fz(11) }}>*必須</span></label>
      <input value={f.name} onChange={e => set("name",e.target.value)}
        onBlur={() => touch("name")}
        onFocus={e => e.target.select()}
        placeholder="例: 同人誌A" style={{ ...iStyleOf(),
          borderColor: touched.name && !f.name ? C.danger : C.border,
          background: touched.name && !f.name ? C.dangerDim : C.surface }} />
      {touched.name && !f.name && (
        <div style={{ color:C.danger, fontSize:fz(11), marginTop:-8, marginBottom:8, fontWeight:600 }}>
          <span style={{display:"flex",alignItems:"center",color:C.danger}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{display:"inline",verticalAlign:"middle",marginRight:4,flexShrink:0}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>商品名を入力してください</span>
        </div>
      )}
      {/* 画像（左半分）＋ 価格・在庫・NEW/R18・ジャンル（右半分）。左の「画像なし時の色」と右の「ジャンル」の下端をそろえる */}
      <div style={{ display:"flex", gap:10, alignItems:"stretch", marginBottom:12 }}>
        <div style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column" }}>
          <label style={lStyleOf()}>商品画像</label>
          <ImageUpload value={f.image} mode={f.imageMode} onChange={(v, m) => put({ image:v, imageMode:m||"rect" })} onRequestCrop={onRequestCrop} />
          {!f.image && (
            <div style={{ marginTop:"auto", paddingTop:6 }}>
              <div style={{ fontSize:fz(10), color:C.muted, marginBottom:4 }}>画像なし時の色</div>
              <div style={{ display:"flex", gap:5, flexWrap:"nowrap" }}>
                {ITEM_COLORS.map(col => {
                  const selected = f.color===col;
                  return (
                    <button key={col} onClick={() => set("color", col)}
                      style={{ flex:1, height:20, borderRadius:5, background:col, cursor:"pointer", flexShrink:0,
                        border:`2px solid ${selected ? "#fff" : "transparent"}`,
                        boxShadow: selected ? `0 0 0 2px ${getItemColorAccent(col)}` : "none",
                        outline:"none" }} />
                  );
                })}
              </div>
            </div>
          )}
        </div>
        <div style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column", justifyContent:"space-between", gap:12 }}>
          <div>
          <label style={lStyleOf()}>価格（円）<span style={{ color:C.muted, fontSize:fz(11), marginLeft:4 }}>空欄=0円</span></label>
          <NumInput value={f.price}
            onChange={v => set("price", v)}
            onBlur={() => touch("price")}
            onFocus={e => e.target.select()}
            placeholder="0" style={{ ...iStyleOf(), marginBottom:0 }} />
          </div>
          <div>
          <label style={lStyleOf()}>在庫数（空欄=無制限）</label>
          <NumInput value={f.stock}
            onChange={v => set("stock", v)}
            
            onFocus={e => e.target.select()}
            placeholder="150" style={{ ...iStyleOf(), marginBottom:0 }} />
          </div>
          <div>
          <label style={{ ...lStyleOf(), marginBottom:4 }}>タグ</label>
          <div style={{ display:"flex", gap:6 }}>
            {[
              { key:"isNew", label:"NEW", color:"#e06020" },
              { key:"isR18", label:"R-18", color:"#bc3030" },
            ].map(({ key, label, color }) => (
              <button key={key} onClick={() => set(key, !f[key])} style={{
                flex:1, padding:"8px 0", borderRadius:8, cursor:"pointer", fontWeight:800,
                fontSize:fz(12), transition:"background 0.15s",
                background: f[key] ? color : C.surface3,
                border: `2px solid ${f[key] ? color : C.border}`,
                color: f[key] ? "#fff" : C.muted }}>
                {label}
              </button>
            ))}
          </div>
          </div>
          <GenreField value={f.genreId} genres={genres} ops={genreOps} counts={genreCounts} onChange={v => set("genreId", v)} />
        </div>
      </div>
      {/* 見本（サムネを押すと、画像なし時の文字を入力できる）。下に余白を残す */}
      <div data-kb-target="" style={{ background:C.surface3, borderRadius:12, padding:14,
        display:"flex", alignItems:"center", gap:12, marginBottom:18 }}>
        <ThumbTextEdit image={f.image} name={f.name} color={f.color||null} value={f.iconText} onChange={v => set("iconText", v)} />
        <div>
          <div style={{ color:C.text, fontWeight:700, fontSize:fz(14) }}>{f.name||"商品名"}</div>
          <div style={{ color:C.accent, fontWeight:800, fontSize:fz(16) }}>
            {f.price!=="" ? fmt(f.price) : "¥—"}
          </div>
          {f.stock!=="" && <div style={{ color:C.muted, fontSize:fz(11) }}>在庫 {f.stock}個</div>}
        </div>
      </div>

      </div>
      <div style={{ flexShrink:0, background:C.surface2,
        display:"flex", alignItems:"center", gap:8, padding:"14px 20px",
        borderTop:`1px solid ${C.border}` }}>
        <button onClick={handleBack} style={{
          background:"none", border:"none", color:C.accent, cursor:"pointer",
          fontSize:fz(13), fontWeight:700, padding:0, flexShrink:0 }}>
          {isEditing ? (backLabel || "戻る") : "キャンセル"}
        </button>
        <span style={{ flex:1, color:C.text, fontSize:fz(15), fontWeight:800, textAlign:"center" }}>
          {isEditing ? "単品を編集" : "単品を追加"}
        </span>
        {isEditing
          ? <span style={{ fontSize:fz(11), color: canSave ? C.success : C.muted, fontWeight:600, flexShrink:0 }}>
              {canSave ? <span style={{display:"flex",alignItems:"center",gap:3}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",marginRight:3,flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>即時反映</span> : "名前が必要"}
            </span>
          : <button onClick={trySubmit}
              disabled={!canSave} style={{
              padding:"6px 14px", background: canSave ? C.accent : C.surface3,
              border:"none", borderRadius:8, color: canSave ? "#fff" : C.muted,
              fontSize:fz(13), fontWeight:800, cursor: canSave ? "pointer" : "not-allowed",
              flexShrink:0 }}>追加する</button>
        }
      </div>
    </div>
  );
}

// ── BUNDLE FORM ─────────────────────────────────────────────
function BundleForm({ bundle, items, onSave, onBack, onRequestCrop, backLabel, genres, genreOps, genreCounts }) {
  const isEditing = !!bundle;
  const initC = {};
  (bundle?.components||[]).forEach(c => { initC[c.itemId] = c.qty; });
  const [f, setF] = useState({
    name:bundle?.name||"", image:bundle?.image||null,
    priceOverride:bundle?.priceOverride??"", stock:bundle?.stock??"",
    isNew:bundle?.isNew||false, isR18:bundle?.isR18||false,
    initialStock:bundle?.initialStock??null,
    color:bundle?.color || (bundle ? getPlaceholderGrad(bundle.name||"") : ITEM_COLORS[Date.now() % ITEM_COLORS.length]),
    iconText:bundle?.iconText||"", genreId:bundle?.genreId??null, imageMode:bundle?.imageMode||"rect",
  });
  const name0 = useRef(bundle?.name||"");
  const [comps, setComps] = useState(initC);
  const cbRef = useRef({ onSave, onBack });
  useEffect(() => { cbRef.current = { onSave, onBack }; });
  const selfUpdating = useRef(false);
  const savedRef = useRef(false);

  // 外部からbundleが変更されたら同期
  useEffect(() => {
    if (!isEditing || selfUpdating.current) return;
    const nextC = {};
    (bundle.components||[]).forEach(c => { nextC[c.itemId] = c.qty; });
    setF({
      name:bundle.name||"", image:bundle.image||null,
      priceOverride:bundle.priceOverride??"", stock:bundle.stock??"",
      isNew:bundle.isNew||false, isR18:bundle.isR18||false,
      initialStock:bundle.initialStock??null,
      color:bundle.color||getPlaceholderGrad(bundle.name||""),
      iconText:bundle.iconText||"", genreId:bundle.genreId??null, imageMode:bundle.imageMode||"rect",
    });
    setComps(nextC);
  }, [bundle]); // eslint-disable-line

  const getCompList = (c) => Object.entries(c)
    .filter(([,q]) => q > 0)
    .map(([id,qty]) => ({ itemId:Number(id), qty }));

  const compList = getCompList(comps);
  const calcPrice = compList.reduce((s,c) => {
    const it = items.find(i => i.id===c.itemId);
    return s + (it ? it.price*c.qty : 0);
  }, 0);
  const dispPrice = f.priceOverride!=="" ? Number(f.priceOverride) : calcPrice;
  const canSave = f.name && compList.length >= 2;
  const [touched, setTouched] = useState({ name: false, comps: false });
  const touch = k => setTouched(p => ({ ...p, [k]: true }));
  const trySubmit = () => {
    setTouched({ name: true, comps: true });
    if (canSave) { savedRef.current = true; cbRef.current.onSave(buildData(f, comps)); }
  };

  const buildData = (curF, curComps) => {
    const stockVal = curF.stock==="" ? null : Number(curF.stock);
    return {
      name:curF.name, image:curF.image,
      priceOverride:curF.priceOverride==="" ? null : Number(curF.priceOverride),
      stock:stockVal, isNew:curF.isNew, isR18:curF.isR18,
      components:getCompList(curComps),
      initialStock: curF.initialStock !== null ? curF.initialStock : stockVal,
      color:curF.color||ITEM_COLORS[0],
      iconText:iconTextOf(curF.iconText), genreId:curF.genreId ?? null, imageMode:curF.imageMode,
    };
  };

  // 編集中なら即座に反映（中身が 2 点に満たないあいだは、しない）
  const saveNow = (nf, nc) => {
    if (!isEditing || getCompList(nc).length < 2) return;
    selfUpdating.current = true;
    cbRef.current.onSave(buildData({ ...nf, name: nf.name || name0.current }, nc));
    setTimeout(() => { selfUpdating.current = false; }, 50);
  };
  const put = patch => { const next = {...f, ...patch}; setF(next); saveNow(next, comps); };
  const set = (k, v) => put({ [k]:v });
  const setComp = (id, qty) => { const next = {...comps, [id]:qty}; setComps(next); saveNow(f, next); };

  const handleBack = () => {
    cbRef.current.onBack();
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", flex:1, minHeight:0 }}>
      <div style={{ flex:1, overflowY:"auto", padding:"20px 20px 0" }}>
      <label style={lStyleOf()}>セット名 <span style={{ color:C.danger, fontSize:fz(11) }}>*必須</span></label>
      <input value={f.name} onChange={e => set("name",e.target.value)}
        onBlur={() => touch("name")}
        onFocus={e => e.target.select()}
        placeholder="例: 新刊＋ポストカードセット" style={{ ...iStyleOf(),
          borderColor: touched.name && !f.name ? C.danger : C.border,
          background: touched.name && !f.name ? C.dangerDim : C.surface }} />
      {touched.name && !f.name && (
        <div style={{ color:C.danger, fontSize:fz(11), marginTop:-8, marginBottom:8, fontWeight:600 }}>
          <span style={{display:"flex",alignItems:"center",color:C.danger}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{display:"inline",verticalAlign:"middle",marginRight:4,flexShrink:0}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>セット名を入力してください</span>
        </div>
      )}
      {/* 画像（左半分）＋ 価格・在庫・タグ（右半分） */}
      <div style={{ display:"flex", gap:10, alignItems:"stretch", marginBottom:12 }}>
        <div style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column" }}>
          <label style={lStyleOf()}>セット画像</label>
          <ImageUpload value={f.image} mode={f.imageMode} onChange={(v, m) => put({ image:v, imageMode:m||"rect" })} onRequestCrop={onRequestCrop} />
              {!f.image && (
                <div style={{ marginTop:"auto", paddingTop:6 }}>
                  <div style={{ fontSize:fz(10), color:C.muted, marginBottom:4 }}>画像なし時の色</div>
                  <div style={{ display:"flex", gap:5, flexWrap:"nowrap" }}>
                    {ITEM_COLORS.map(col => {
                      const selected = f.color===col;
                      return (
                        <button key={col} onClick={() => set("color", col)}
                          style={{ flex:1, height:20, borderRadius:5, background:col, cursor:"pointer", flexShrink:0,
                            border:`2px solid ${selected ? "#fff" : "transparent"}`,
                            boxShadow: selected ? `0 0 0 2px ${getItemColorAccent(col)}` : "none",
                            outline:"none" }} />
                      );
                    })}
                  </div>
                </div>
              )}
        </div>
        <div style={{ flex:1, minWidth:0, display:"flex", flexDirection:"column", justifyContent:"space-between", gap:12 }}>
          <div>
          <label style={lStyleOf()}>セット価格</label>
          <div style={{ color:C.muted, fontSize:fz(11), fontWeight:700, marginBottom:4, marginTop:-4 }}>(空欄 = 合計 {fmt(calcPrice)})</div>
          <NumInput value={f.priceOverride}
            onChange={v => set("priceOverride", v)}
            
            onFocus={e => e.target.select()}
            placeholder={String(calcPrice)} style={{ ...iStyleOf(), marginBottom:0 }} />
          </div>
          <div>
          <label style={lStyleOf()}>在庫数（空欄=無制限）</label>
          <NumInput value={f.stock}
            onChange={v => set("stock", v)}
            
            onFocus={e => e.target.select()}
            placeholder="100" style={{ ...iStyleOf(), marginBottom:0 }} />
          </div>
          <div>
          <label style={{ ...lStyleOf(), marginBottom:4 }}>タグ</label>
          <div style={{ display:"flex", gap:6 }}>
            {[
              { key:"isNew", label:"NEW", color:"#e06020" },
              { key:"isR18", label:"R-18", color:"#bc3030" },
            ].map(({ key, label, color }) => (
              <button key={key} onClick={() => set(key, !f[key])} style={{
                flex:1, padding:"8px 0", borderRadius:8, cursor:"pointer", fontWeight:800,
                fontSize:fz(12), transition:"background 0.15s",
                background: f[key] ? color : C.surface3,
                border: `2px solid ${f[key] ? color : C.border}`,
                color: f[key] ? "#fff" : C.muted }}>
                {label}
              </button>
            ))}
          </div>
          </div>
          <GenreField value={f.genreId} genres={genres} ops={genreOps} counts={genreCounts} onChange={v => set("genreId", v)} />
        </div>
      </div>
      <label style={{ ...lStyleOf(), color: touched.comps && compList.length < 2 ? C.danger : undefined }}>構成商品（2点以上） <span style={{ color:C.danger, fontSize:fz(11) }}>*必須</span></label>
      <div style={{ marginBottom:16 }}>
        {items.length===0 && (
          <p style={{ color:C.muted, fontSize:fz(12) }}>単品を先に登録してください</p>
        )}
        {items.map(it => {
          const qty = comps[it.id]||0;
          return (
            <div key={it.id} style={{
              display:"flex", alignItems:"center", gap:10,
              background:qty>0 ? C.accentDim : C.surface3,
              border:`1px solid ${qty>0 ? C.accent+"40" : C.border}`,
              borderRadius:10, padding:"10px 12px", marginBottom:6,
              transition:"all 0.15s" }}>
              <Thumb image={it.image} name={it.name} size={32} radius="7px" color={it.color||null} iconText={it.iconText} />
              <div style={{ flex:1 }}>
                <div style={{ color:C.text, fontSize:fz(12), fontWeight:600 }}>{it.name}</div>
                <div style={{ color:C.muted, fontSize:fz(11) }}>{fmt(it.price)}</div>
              </div>
              <div style={{ display:"flex", alignItems:"center", gap:7 }}>
                <button onClick={() => setComp(it.id, qty - 1)} disabled={qty===0} style={{ width:28, height:28, borderRadius:"50%",
                  background: qty>0 ? C.dangerDim : C.surface3, border:`1px solid ${qty>0 ? C.danger+"44" : C.border}`,
                  color: qty>0 ? C.danger : C.muted, cursor: qty>0 ? "pointer" : "not-allowed", fontSize:fz(17), fontWeight:700,
                  display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
                <span style={{ color:qty>0?C.accent:C.muted, fontWeight:800, fontSize:fz(14),
                  minWidth:18, textAlign:"center" }}>{qty}</span>
                <button onClick={() => {
                  if (qty < (it.stock !== null ? it.stock : 999)) setComp(it.id, qty + 1);
                }}
                  style={{ width:28, height:28, borderRadius:"50%",
                    background: (it.stock !== null && qty >= it.stock) ? C.surface3 : C.accentDim,
                    border:`1px solid ${(it.stock !== null && qty >= it.stock) ? C.border : C.accent+"44"}`,
                    color: (it.stock !== null && qty >= it.stock) ? C.muted : C.accent,
                    cursor: (it.stock !== null && qty >= it.stock) ? "not-allowed" : "pointer",
                    fontSize:fz(17), fontWeight:700,
                    display:"flex", alignItems:"center", justifyContent:"center", padding:0 }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
              </div>
            </div>
          );
        })}
      </div>
      <div data-kb-target="" style={{ background:C.surface3, borderRadius:12, padding:14,
        display:"flex", alignItems:"center", gap:12, marginBottom:compList.length<2?10:18 }}>
        <ThumbTextEdit image={f.image} name={f.name} color={f.color||null} value={f.iconText} onChange={v => set("iconText", v)} />
        <div>
          <div style={{ color:C.text, fontWeight:700, fontSize:fz(14) }}>{f.name||"セット名"}</div>
          <div style={{ color:C.accent, fontWeight:800, fontSize:fz(16) }}>{fmt(dispPrice)}</div>
          {f.stock!=="" && <div style={{ color:C.muted, fontSize:fz(11) }}>在庫 {f.stock}個</div>}
          {compList.length>0 && (
            <div style={{ color:C.muted, fontSize:fz(10), marginTop:2 }}>
              {compList.map(c => {
                const it=items.find(i=>i.id===c.itemId);
                return it ? `${it.name}×${c.qty}` : "";
              }).join(" / ")}
            </div>
          )}
        </div>
      </div>
      {touched.comps && compList.length < 2 && (
        <div style={{ background:C.dangerDim, border:`1px solid ${C.danger}44`,
          borderRadius:8, padding:"9px 14px", marginBottom:10 }}>
          <span style={{ display:"flex", alignItems:"center", color:C.danger, fontSize:fz(12), fontWeight:700 }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{display:"inline",verticalAlign:"middle",marginRight:4,flexShrink:0}}><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>構成商品を2点以上選択してください</span>
        </div>
      )}

      </div>
      <div style={{ flexShrink:0, background:C.surface2,
        display:"flex", alignItems:"center", gap:8, padding:"14px 20px",
        borderTop:`1px solid ${C.border}` }}>
        <button onClick={handleBack} style={{
          background:"none", border:"none", color:C.accent, cursor:"pointer",
          fontSize:fz(13), fontWeight:700, padding:0, flexShrink:0 }}>
          {isEditing ? (backLabel || "戻る") : "キャンセル"}
        </button>
        <span style={{ flex:1, color:C.text, fontSize:fz(15), fontWeight:800, textAlign:"center" }}>
          {isEditing ? "セットを編集" : "セットを追加"}
        </span>
        {isEditing
          ? <span style={{ fontSize:fz(11), color: canSave ? C.success : C.muted, fontWeight:600, flexShrink:0 }}>
              {canSave ? <span style={{display:"flex",alignItems:"center",gap:3}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",marginRight:3,flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>即時反映</span> : !f.name ? "名前が必要" : "2点以上必要"}
            </span>
          : <button onClick={trySubmit}
              disabled={!canSave} style={{
              padding:"6px 14px", background: canSave ? C.accent : C.surface3,
              border:"none", borderRadius:8, color: canSave ? "#fff" : C.muted,
              fontSize:fz(13), fontWeight:800, cursor: canSave ? "pointer" : "not-allowed",
              flexShrink:0 }}>登録する</button>
        }
      </div>
    </div>
  );
}

// ── IMPORT FROM EVENT MODAL ─────────────────────────────────
function ImportFromEventModal({ type, otherEvents, currentItems, currentBundles, onImportItems, onImportBundles, onClose }) {
  const [selectedEventId, setSelectedEventId] = useState(otherEvents[0]?.id);
  const [selected, setSelected] = useState(new Set());
  const [stockOverrides, setStockOverrides] = useState({});
  const srcEvent = otherEvents.find(e => e.id === selectedEventId);
  const srcList = type === "items" ? (srcEvent?.items || []) : (srcEvent?.bundles || []);
  const currentIds = new Set(type === "items" ? currentItems.map(i=>i.id) : currentBundles.map(b=>b.id));

  const toggle = id => setSelected(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const doImport = () => {
    const toAdd = srcList.filter(x => selected.has(x.id)).map(x => {
      const ov = stockOverrides[x.id];
      const newStock = ov === "" ? null : ov !== undefined ? Number(ov) : x.stock;
      const g = x.genreId != null && (srcEvent?.genres || []).find(y => y.id === x.genreId && y.id !== GENRE_NONE);
      return { ...x, id: uid(), stock: newStock, initialStock: newStock, _genreName: g ? g.name : null, _genreColor: g ? g.color : null };
    });
    if (type === "items") onImportItems(toAdd);
    else onImportBundles(toAdd, srcEvent?.items || []);
    onClose();
  };

  return (
    <div style={{ position:"fixed", inset:0, zIndex:9998, background:"rgba(0,0,0,0.45)" }} onClick={onClose}>
      <KbFit pad={null} style={{ display:"flex", alignItems:"flex-end", justifyContent:"center" }}>
      <div style={{ background:C.surface, borderRadius:"18px 18px 0 0", width:"100%", maxWidth:520,
        maxHeight:"min(80vh, calc(100svh - 60px), 100%)", display:"flex", flexDirection:"column",
        borderTop:`1px solid ${C.border}` }} onClick={e => e.stopPropagation()}>
        <div style={{ padding:"16px 20px 10px", borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
          <div style={{ color:C.text, fontWeight:800, fontSize:fz(15), marginBottom:4 }}>
            他のイベントから{type==="items"?"単品":"セット"}を追加
          </div>
          <div style={{ color:C.muted, fontSize:fz(11), marginBottom:10 }}>カレンダー非表示にしているイベントは出ません</div>
          <div style={{ display:"flex", gap:6, overflowX:"auto", paddingBottom:4,
            WebkitOverflowScrolling:"touch" }}>
            {otherEvents.map(ev => (
              <button key={ev.id} onClick={() => { setSelectedEventId(ev.id); setSelected(new Set()); }} style={{
                padding:"5px 12px", borderRadius:20, border:"none", cursor:"pointer", fontSize:fz(12), fontWeight:700,
                flexShrink:0,
                background: ev.id===selectedEventId ? C.accent : C.surface3,
                color: ev.id===selectedEventId ? "#fff" : C.sub,
              }}>{ev.name}</button>
            ))}
          </div>
        </div>
        <div style={{ flex:1, overflowY:"auto", padding:"12px 16px" }}>
          {srcList.length === 0 && <div style={{ color:C.muted, textAlign:"center", padding:"30px 0" }}>
            このイベントに{type==="items"?"単品":"セット"}がありません
          </div>}
          {srcList.map(x => {
            const isSel = selected.has(x.id);
            return (
              <div key={x.id} onClick={() => toggle(x.id)} style={{
                display:"flex", alignItems:"center", gap:12,
                padding:"10px 12px", borderRadius:12, marginBottom:6, cursor:"pointer",
                background: isSel ? C.accentDim : C.surface2,
                border:`1px solid ${isSel ? C.accent+"55" : C.border}`,
              }}>
                <div style={{ width:20, height:20, borderRadius:6, flexShrink:0,
                  border:`2px solid ${isSel ? C.accent : C.border}`,
                  background: isSel ? C.accent : "transparent",
                  display:"flex", alignItems:"center", justifyContent:"center" }}>
                  {isSel && <span style={{ color:"#fff", display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg></span>}
                </div>
                <Thumb image={x.image} name={x.name} size={36} radius="8px" color={x.color||null} iconText={x.iconText} />
                <div style={{ flex:1 }}>
                  <div style={{ color:C.text, fontWeight:600, fontSize:fz(13) }}>{x.name}</div>
                  <div style={{ color:C.accent, fontWeight:700, fontSize:fz(12) }}>
                    {type==="items" ? fmt(x.price) : x.priceOverride!=null ? fmt(x.priceOverride) : "合算"}
                  </div>
                </div>
                {isSel && (
                  <NumInput
                    value={stockOverrides[x.id] ?? (x.stock == null ? "" : String(x.stock))}
                    onChange={v => setStockOverrides(p => ({ ...p, [x.id]: v }))}
                    onClick={e => e.stopPropagation()}
                    placeholder="在庫数"
                    style={{ width:60, padding:"4px 7px", borderRadius:8,
                      border:`1px solid ${C.border}`, background:C.surface,
                      fontSize:fz(12), color:C.text, textAlign:"center" }} />
                )}
              </div>
            );
          })}
        </div>
        <div style={{ padding:"12px 16px calc(12px + env(safe-area-inset-bottom))", borderTop:`1px solid ${C.border}`, display:"flex", gap:8, flexShrink:0 }}>
          <button onClick={doImport} disabled={selected.size===0} style={{
            flex:2, padding:12, background: selected.size > 0 ? C.accent : C.surface3,
            border:"none", borderRadius:10,
            color: selected.size > 0 ? "#fff" : C.muted,
            cursor: selected.size > 0 ? "pointer" : "not-allowed", fontWeight:800, fontSize:fz(13) }}>
            {selected.size > 0 ? `${selected.size}件を追加` : "選択してください"}
          </button>
          <button onClick={onClose} style={{ flex:1, padding:12, background:C.surface3,
            border:`1px solid ${C.border}`, borderRadius:10, color:C.sub,
            cursor:"pointer", fontWeight:700 }}>キャンセル</button>
        </div>
      </div>
      </KbFit>
    </div>
  );
}

// ── ITEMS TAB ───────────────────────────────────────────────
// ── ORDER PANEL ─────────────────────────────────────────────
// 並び順: レジに出す順番（単品とセットが混ざる）を、レジを触らずに並べ替える。
// パネル表示（初期）は、レジの商品のマス目と同じ幅・同じ列の数・同じカードで見せる。
//   iPad ではレジの右にカートが来るので、同じ幅だけあけておく（点線の枠）。レジに出していない物は出さない。
//   レジの画面と取り違えないよう、カードの右上に並べ替えのツマミを出し、カードは押しても反応しない。
// リスト表示は、レジに出していない物（レジ非表示）も含めて全部並べる
const NOOP = () => {};
// ── パネル表示の並べ替え ──
// 掴んで他のカードの真ん中に重ねて離すと「入れ替え」（縁を光らせる）、
// カードとカードの間（すき間・カードの左右の端）で離すと「そこに入れる」（縦の線を出す）。
// 掴んだカードは元の場所で薄くし、半透明の写しが指に付いてくる。上下の端に来たら自動でスクロールする。
// 動かしている間は画面を描き直さない（写し・縁・線は直接動かす）。離したときに1回だけ並びを変える
const PD_EDGE = 0.25;   // カードの左右の端（幅のこの割合）に重ねたときは「間に入れる」
const PD_SCROLL = 56;   // スクロールする箱の上下の端からこの距離に来たら自動でスクロール
const PD_SPEED = 14;    // 自動スクロールの速さ（1フレームあたりの最大 px）
// 並び（全体）を、入れ替え / 間に入れる / 空のジャンルへ入れる の結果にする。
// ジャンルの違う所へ動かしたときはジャンルも変える（入れ替えのときは2つのジャンルも入れ替える）。
// 戻り値 { order, moves:[{ o, genre }] }。変わらないときは null
function applyOrderDrop(order, s, tg, srcGenre) {
  if (!tg || s < 0 || s >= order.length) return null;
  const sg = srcGenre || GENRE_NONE;
  if (tg.type === "genre") return tg.tile.genre === sg ? null : { order, moves:[{ o:order[s], genre:tg.tile.genre }] };
  const t = tg.tile.idx;
  if (t === s || t < 0 || t >= order.length) return null;
  const tgGenre = tg.tile.genre || GENRE_NONE;
  if (tg.type === "swap") {
    const next = [...order]; [next[s], next[t]] = [next[t], next[s]];
    return { order:next, moves: tgGenre === sg ? [] : [{ o:order[s], genre:tgGenre }, { o:order[t], genre:sg }] };
  }
  const item = order[s];
  const rest = order.filter((_, i) => i !== s);
  let pos = rest.indexOf(order[t]);
  if (pos < 0) return null;
  if (tg.side === "R") pos += 1;
  rest.splice(pos, 0, item);
  return { order:rest, moves: tgGenre === sg ? [] : [{ o:item, genre:tgGenre }] };
}
function usePanelDrag({ scrollRef, wrapRef, gridRef, gap, onDrop }) {
  const dragRef = useRef(null);
  const swapRef = useRef(null);
  const lineRef = useRef(null);
  const onDropRef = useRef(onDrop); onDropRef.current = onDrop;
  const hideMarks = () => {
    if (swapRef.current) swapRef.current.style.display = "none";
    if (lineRef.current) lineRef.current.style.display = "none";
  };
  const showTarget = tg => {
    const sw = swapRef.current, ln = lineRef.current;
    if (!sw || !ln) return;
    if (!tg) { hideMarks(); return; }
    const t = tg.tile;
    if (tg.type === "swap" || tg.type === "genre") {
      ln.style.display = "none";
      sw.style.left = (t.x - 4) + "px"; sw.style.top = (t.y - 4) + "px";
      sw.style.width = (t.w + 8) + "px"; sw.style.height = (t.h + 8) + "px";
      // 入れ替えは ⇄、空のジャンルへ入れるときは ＋
      sw.children[0].style.display = tg.type === "swap" ? "flex" : "none";
      sw.children[1].style.display = tg.type === "genre" ? "flex" : "none";
      sw.style.display = "flex";
    } else {
      sw.style.display = "none";
      const x = tg.side === "L" ? t.x - gap / 2 : t.x + t.w + gap / 2;
      ln.style.left = (x - 2) + "px"; ln.style.top = t.y + "px"; ln.style.height = t.h + "px";
      ln.style.display = "block";
    }
  };
  const same = (a, b) => (!a && !b) || (!!a && !!b && a.type === b.type && a.tile === b.tile && a.side === b.side);
  // 間に入れても並びが変わらない所（掴んだカードのすぐ左右で、同じジャンルの所）は出さない
  const insertAt = (d, t, side) => {
    const pos = d.vis.indexOf(t.idx), sp = d.vis.indexOf(d.src);
    const at = side === "L" ? pos : pos + 1;
    return t.genre === d.srcGenre && (at === sp || at === sp + 1) ? null : { type:"insert", tile:t, side };
  };
  const targetAt = (d, px, py) => {
    const last = d.rows[d.rows.length - 1];
    if (!last || px < -gap || px > d.wrapW + gap || py < d.rows[0].y - gap || py > last.y + last.h + gap) return null;
    const row = d.rows.find(r => py >= r.y && py <= r.y + r.h);
    if (!row) return d.target; // 行と行の間（ジャンルの区切りの上も）では、直前のまま
    // 空のジャンルの行（行のどこでも）: そのジャンルへ入れる
    const em = row.tiles.find(c => c.empty);
    if (em) return { type:"genre", tile:em };
    const t = row.tiles.find(c => px >= c.x && px <= c.x + c.w);
    if (t) {
      const rel = (px - t.x) / t.w;
      if (rel < PD_EDGE) return insertAt(d, t, "L");
      if (rel > 1 - PD_EDGE) return insertAt(d, t, "R");
      return t.idx === d.src ? null : { type:"swap", tile:t };
    }
    // 横のすき間・行の左右の外: 指より右にある最初のカードの前（なければ行の最後のカードの後ろ）
    const nx = row.tiles.find(c => c.x + c.w / 2 > px);
    return nx ? insertAt(d, nx, "L") : insertAt(d, row.tiles[row.tiles.length - 1], "R");
  };
  const update = d => {
    const wr = wrapRef.current.getBoundingClientRect();
    const px = d.lx - wr.left, py = d.ly - wr.top;
    d.ghost.style.transform = `translate3d(${px - d.p0x}px, ${py - d.p0y}px, 0) scale(1.03)`;
    const tg = targetAt(d, px, py);
    if (!same(tg, d.target)) { d.target = tg; showTarget(tg); }
  };
  const loop = () => {
    const d = dragRef.current;
    if (!d) return;
    const sc = scrollRef.current;
    let scrolled = false;
    if (sc) {
      const r = sc.getBoundingClientRect();
      const up = d.ly - r.top, down = r.bottom - d.ly;
      let v = 0;
      if (up < PD_SCROLL) v = -Math.ceil((PD_SCROLL - Math.max(0, up)) / PD_SCROLL * PD_SPEED);
      else if (down < PD_SCROLL) v = Math.ceil((PD_SCROLL - Math.max(0, down)) / PD_SCROLL * PD_SPEED);
      if (v) sc.scrollTop += v;
      scrolled = sc.scrollTop !== d.st;
      d.st = sc.scrollTop;
    }
    if (d.moved || scrolled) { d.moved = false; update(d); }
    d.raf = requestAnimationFrame(loop);
  };
  const finish = (cancel, x, y) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    cancelAnimationFrame(d.raf);
    window.removeEventListener("keydown", d.onKey, true);
    let tg = null;
    if (!cancel && wrapRef.current) {
      const wr = wrapRef.current.getBoundingClientRect();
      tg = targetAt(d, x - wr.left, y - wr.top);
    }
    d.ghost.remove();
    d.srcEl.style.opacity = "";
    hideMarks();
    if (tg) onDropRef.current(d.src, tg, d.srcGenre);
  };
  useEffect(() => () => { // 途中で画面が消えたとき
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    cancelAnimationFrame(d.raf);
    window.removeEventListener("keydown", d.onKey, true);
    d.ghost.remove();
    d.srcEl.style.opacity = "";
  }, []);
  const impl = useRef(null);
  impl.current = {
    down: e => {
      if (dragRef.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const grid = gridRef.current, wrap = wrapRef.current;
      const cell = e.currentTarget.closest("[data-idx]");
      if (!grid || !wrap || !cell) return;
      const idx = Number(cell.dataset.idx);
      e.preventDefault(); e.stopPropagation();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 取れなくても動く */ }
      // カード（data-idx）と空のジャンルの枠（data-genre-empty）の位置。ジャンルの区切りは含めない
      const kids = [...grid.children];
      const box = el => ({ el, x:el.offsetLeft, y:el.offsetTop, w:el.offsetWidth, h:el.offsetHeight });
      const tiles = kids.filter(el => el.dataset.idx !== undefined).map(el => ({ ...box(el), idx:Number(el.dataset.idx), genre:el.dataset.genre || GENRE_NONE }));
      const empties = kids.filter(el => el.dataset.genreEmpty !== undefined).map(el => ({ ...box(el), empty:true, genre:el.dataset.genreEmpty }));
      const src = tiles.find(t => t.idx === idx);
      if (!src) return;
      const rows = [];
      [...tiles, ...empties].forEach(t => {
        let r = rows.find(q => Math.abs(q.y - t.y) < 2);
        if (!r) { r = { y:t.y, h:t.h, tiles:[] }; rows.push(r); }
        r.h = Math.max(r.h, t.h); r.tiles.push(t);
      });
      rows.sort((p, q) => p.y - q.y);
      rows.forEach(r => r.tiles.sort((p, q) => p.x - q.x));
      // 半透明の写し（掴んだカードの見た目をそのまま写す。写しは並びの外に置く）
      const ghost = src.el.cloneNode(true);
      ghost.removeAttribute("data-idx");
      ghost.setAttribute("aria-hidden", "true");
      ghost.querySelectorAll("[aria-label]").forEach(n => n.removeAttribute("aria-label"));
      Object.assign(ghost.style, { position:"absolute", left:src.x + "px", top:src.y + "px", width:src.w + "px", height:src.h + "px",
        margin:"0", zIndex:"4", pointerEvents:"none", opacity:"0.7", transform:"scale(1.03)", transition:"none",
        willChange:"transform", boxShadow:"0 12px 28px rgba(0,0,0,0.35)", borderRadius:"14px" });
      wrap.appendChild(ghost);
      src.el.style.opacity = "0.3";
      const wr = wrap.getBoundingClientRect();
      const onKey = ev => { if (ev.key === "Escape") { ev.preventDefault(); finish(true); } };
      window.addEventListener("keydown", onKey, true);
      const sc = scrollRef.current;
      dragRef.current = { pid:e.pointerId, src:idx, srcGenre:src.genre, srcEl:src.el, tiles, rows, vis:tiles.map(t => t.idx), ghost, onKey,
        wrapW:wrap.offsetWidth, p0x:e.clientX - wr.left, p0y:e.clientY - wr.top, lx:e.clientX, ly:e.clientY,
        target:null, moved:false, st: sc ? sc.scrollTop : 0, raf:0 };
      dragRef.current.raf = requestAnimationFrame(loop);
    },
    move: e => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pid) return;
      d.lx = e.clientX; d.ly = e.clientY; d.moved = true;
    },
    up: e => { const d = dragRef.current; if (d && e.pointerId === d.pid) finish(false, e.clientX, e.clientY); },
    cancel: e => { const d = dragRef.current; if (d && e.pointerId === d.pid) finish(true); },
    lost: e => { const d = dragRef.current; if (d && e.pointerId === d.pid) finish(true); }, // 思わぬ形で外れたときは取りやめ
  };
  const handlers = useMemo(() => ({
    onPointerDown: e => impl.current.down(e),
    onPointerMove: e => impl.current.move(e),
    onPointerUp: e => impl.current.up(e),
    onPointerCancel: e => impl.current.cancel(e),
    onLostPointerCapture: e => impl.current.lost(e),
  }), []);
  // 入れ替え先の縁 / 入れる所の線（どちらも1つだけ置いて、動かして使う）
  const badge = { width:32, height:32, borderRadius:"50%", background:C.accent, color:"#fff", alignItems:"center", justifyContent:"center" };
  const marks = (
    <>
      <div ref={swapRef} aria-hidden="true" style={{ position:"absolute", left:0, top:0, display:"none", boxSizing:"border-box",
        border:`3px solid ${C.accent}`, borderRadius:18, background:`${C.accent}1f`, pointerEvents:"none", zIndex:5,
        alignItems:"center", justifyContent:"center" }}>
        <span style={{ ...badge, display:"flex" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 4L3 8l4 4"/><path d="M3 8h18"/><path d="M17 12l4 4-4 4"/><path d="M21 16H3"/></svg>
        </span>
        <span style={{ ...badge, display:"none" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </span>
      </div>
      <div ref={lineRef} aria-hidden="true" style={{ position:"absolute", left:0, top:0, width:4, display:"none", borderRadius:2,
        background:C.accent, pointerEvents:"none", zIndex:5 }}>
        <span style={{ position:"absolute", left:-3, top:-5, width:10, height:10, borderRadius:"50%", background:C.accent }} />
        <span style={{ position:"absolute", left:-3, bottom:-5, width:10, height:10, borderRadius:"50%", background:C.accent }} />
      </div>
    </>
  );
  return { handlers, marks };
}
// つまみの白い点（6つ）は1枚の図形で描く（カードが多いので要素を減らす）
const GRIP_DOTS = [[2,2],[10,2],[2,9],[10,9],[2,16],[10,16]]
  .map(([x,y]) => `M${x-2} ${y}a2 2 0 1 0 4 0a2 2 0 1 0-4 0Z`).join("");
// 並び順のパネル表示の1枚（レジと同じカード + 右上の並べ替えのつまみ）。値が同じなら描き直さない
// 並び順を開いた直後に先に描くカードの数（残りは次の描画で出す）
const ORDER_HEAD = 24;
const OrderTile = React.memo(function OrderTile({ idx, genre, handlers, late, ...tile }) {
  return (
    <div data-idx={idx} data-genre={genre} data-late={late ? "" : undefined} style={{ position:"relative", borderRadius:14 }}>
      {/* レジと同じカード（押しても反応しない） */}
      <div style={{ pointerEvents:"none" }}><RegTile {...tile} /></div>
      {/* 並べ替えのつまみ */}
      <div {...handlers} aria-label="ドラッグで並び替え" onContextMenu={e => e.preventDefault()}
        style={{ position:"absolute", top:6, right:6, zIndex:2, display:"flex", alignItems:"center", justifyContent:"center",
          touchAction:"none", cursor:"grab", padding:"7px 8px", borderRadius:9, WebkitUserSelect:"none", userSelect:"none", WebkitTouchCallout:"none",
          background:"rgba(0,0,0,0.5)", border:"1px solid rgba(255,255,255,0.28)" }}>
        <svg width="12" height="18" viewBox="0 0 12 18" aria-hidden="true" style={{ display:"block" }}><path d={GRIP_DOTS} fill="#fff" /></svg>
      </div>
    </div>
  );
});
const orderKeyOf = list => list.map(o => (o.kind === "item" ? "i" : "b") + o.id).join(",");
function OrderPanel({ items, bundles, registerOrder, setRegisterOrder, rawSetItems, rawSetBundles, orderView, isWide, isTabletPortrait, panelW = 340, pad = 12, genres = NO_GENRES, genreOps }) {
  const fullOrder = registerFullOrder(registerOrder, items, bundles);
  const orderKey = orderKeyOf(fullOrder);

  // 並びはローカルの state でも持って、レジの並び・単品/セットの一覧の順と同期する
  const [localOrder, setLocalOrder] = useState(fullOrder);
  useEffect(() => { setLocalOrder(prev => orderKeyOf(prev) === orderKey ? prev : fullOrder); }, [orderKey]); // eslint-disable-line
  // moves: ジャンルを変える商品 [{ o, genre }]
  const syncOrder = (newOrderOrFn, moves) => {
    const newOrder = typeof newOrderOrFn === "function" ? newOrderOrFn(localOrder) : newOrderOrFn;
    setLocalOrder(newOrder);
    setRegisterOrder(newOrder);
    const gmap = {};
    (moves || []).forEach(m => { gmap[orderKeyOf([m.o])] = m.genre === GENRE_NONE ? null : m.genre; });
    const regenre = (kind, x) => { const k = orderKeyOf([{ kind, id:x.id }]); return k in gmap ? { ...x, genreId:gmap[k] } : x; };
    // 単品・セットの一覧の順番も、それぞれ同じ順にそろえる
    const resort = kind => prev => {
      const ids = newOrder.filter(o => o.kind === kind).map(o => o.id);
      const sorted = ids.map(id => prev.find(x => x.id === id)).filter(Boolean);
      const rest = prev.filter(x => !ids.includes(x.id));
      return [...sorted, ...rest].map(x => regenre(kind, x));
    };
    rawSetItems(resort("item"));
    rawSetBundles(resort("bundle"));
  };
  const scrollRef = useRef(null), wrapRef = useRef(null), gridRef = useRef(null);
  const panelDrag = usePanelDrag({ scrollRef, wrapRef, gridRef, gap:regGridGap(isWide),
    onDrop: (src, tg, srcGenre) => { const r = applyOrderDrop(localOrder, src, tg, srcGenre); if (r) syncOrder(r.order, r.moves); } });
  const find = o => o.kind === "item" ? items.find(i => i.id === o.id) : bundles.find(b => b.id === o.id);
  const soldOutOf = (o, p) => o.kind === "item" ? itemSoldOut(p) : bundleSoldOutOf(p, items);
  // 上の行: 説明と、右に「ジャンル」（押すとジャンルの一覧）
  const hint = text => (
    <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
      <div style={{ flex:1, minWidth:0, color:C.muted, fontSize:fz(11), lineHeight:1.6 }}>{text}</div>
      {genreOps && <GenreSheetButton genres={genres} ops={genreOps} items={items} bundles={bundles} />}
    </div>
  );
  // ジャンルを作っているときは、ジャンルごとに区切って出す（空のジャンルも、動かして入れられるよう枠を出す）
  const showG = genres.length > 1;
  const keyOf = o => (o.kind === "item" ? "i" : "b") + o.id;
  // リスト表示の並べ替え（パネル表示と同じく、入れ替え・間に入れる・空のジャンルの枠へ。別のジャンルの所へ動かすとジャンルも変わる）
  const listDrag = useListDrag((src, tg, srcGenre) => { const r = applyOrderDrop(localOrder, src, tg, srcGenre); if (r) syncOrder(r.order, r.moves); }, "data-olist-idx");

  if (orderView === "panel") {
    const vis = [];
    localOrder.forEach((o, idx) => { const p = find(o); if (p && !p.hiddenInRegister) vis.push({ o, idx, p }); }); // レジに出していない物は出さない（レジと同じ並びにする）
    let drawn = 0;
    const tile = ({ o, idx, p }, gid) => {
      const isBundle = o.kind === "bundle";
      const late = drawn++ >= ORDER_HEAD;
      return (
        <OrderTile key={`${o.kind}-${o.id}`} idx={idx} genre={gid} handlers={panelDrag.handlers} late={late}
          image={p.image} name={p.name} color={p.color} iconText={p.iconText}
          price={isBundle ? calcBundlePrice(p, items) : p.price} availStock={p.stock !== null ? p.stock : null}
          isNew={!!p.isNew} isR18={!!p.isR18} isBundle={isBundle} soldOut={soldOutOf(o, p)} aspect={regTileAspect(isWide)} fs={FS} />
      );
    };
    const tiles = (
      <div ref={wrapRef} style={{ position:"relative" }}>
      <div ref={gridRef} data-order-grid="" style={{ display:"grid", gridTemplateColumns:regGridCols(isWide, isTabletPortrait), gap:regGridGap(isWide) }}>
        {showG
          ? groupByGenre(vis, genres, e => e.p.genreId).map((g, gi) => (
              <Fragment key={"genre-" + g.genre.id}>
                <GenreSep label={genreLabel(g.genre)} color={g.genre.id === GENRE_NONE ? null : g.genre.color} first={gi === 0} late={drawn >= ORDER_HEAD} />
                {g.entries.map(e => tile(e, g.genre.id))}
                {g.entries.length === 0 && (
                  <div data-genre-empty={g.genre.id} aria-hidden="true" data-late={drawn >= ORDER_HEAD ? "" : undefined}
                    style={{ aspectRatio:regTileAspect(isWide), borderRadius:14, border:`2px dashed ${C.border}`, boxSizing:"border-box" }} />
                )}
              </Fragment>
            ))
          : vis.map(e => tile(e, GENRE_NONE))}
      </div>
      {panelDrag.marks}
      </div>
    );
    const panelHint = hint("右上のツマミをドラッグで並び替え。");
    // iPad: レジと同じく「商品のマス目 | カート」に分ける（マス目の幅がレジと同じになる）
    if (isWide) return (
      <div style={{ display:"flex", height:"100%", overflow:"hidden" }}>
        <div ref={scrollRef} data-order-scroll="" style={{ flex:1, minWidth:0, overflowY:"auto", overflowX:"hidden", padding:"18px 20px",
          boxSizing:"border-box", borderRight:`1px solid ${C.border}` }}>
          {panelHint}{tiles}
        </div>
        {/* レジのカートの場所（幅だけ同じにして、点線の枠で示す） */}
        <div aria-hidden="true" style={{ width:panelW, flexShrink:0, padding:14, boxSizing:"border-box", display:"flex" }}>
          <div style={{ flex:1, border:`1.5px dashed ${C.border}`, borderRadius:16, display:"flex", flexDirection:"column",
            alignItems:"center", justifyContent:"center", gap:8, color:C.muted }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
            <span style={{ fontSize:fz(12), fontWeight:700, letterSpacing:"0.08em" }}>カート</span>
          </div>
        </div>
      </div>
    );
    return (
      <div ref={scrollRef} data-order-scroll="" style={{ height:"100%", overflowY:"auto", overflowX:"hidden", padding:"10px 12px 18px", boxSizing:"border-box" }}>
        {panelHint}{tiles}
      </div>
    );
  }

  let rowsDrawn = 0;
  const lrow = ({ o, p, idx }, gid) => {
    const k = keyOf(o);
    const late = rowsDrawn++ >= ORDER_HEAD;
    const isBundle = o.kind === "bundle";
    const price = isBundle ? calcBundlePrice(p, items) : p.price;
    const soldOut = soldOutOf(o, p);
    const hidden = !!p.hiddenInRegister;
    return (
      <div key={k} data-olist-key={k} data-olist-idx={idx} data-genre={gid} data-late={late ? "" : undefined}
        style={{ display:"flex", alignItems:"stretch", userSelect:"none",
          background:C.surface, borderRadius:12, marginBottom:6,
          border:`1px solid ${C.border}`, overflow:"hidden" }}>
        <DragHandle dragProps={listDrag.handleProps(idx)} />
        <div style={{ width:3, alignSelf:"stretch", background: getItemColorAccent(p.color||getPlaceholderGrad(p.name)), flexShrink:0, margin:"8px 0", borderRadius:99 }} />
        <div style={{ display:"flex", alignItems:"center", gap:10, flex:1, minWidth:0, padding:"8px 12px 8px 10px", opacity: hidden ? 0.55 : 1 }}>
          <div style={{ flexShrink:0, filter: soldOut ? "brightness(0.6) saturate(0.25)" : undefined }}>
            <Thumb image={p.image} name={p.name} size={36} radius="8px" imageMode={p.imageMode||"rect"} color={p.color||null} iconText={p.iconText} />
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:fz(13), fontWeight:700, color:C.text,
              overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{p.name}</div>
            <div style={{ display:"flex", gap:4, marginTop:3, flexWrap:"wrap", alignItems:"center" }}>
              <span style={{ background:isBundle?"rgba(0,150,136,0.15)":C.surface3,
                borderRadius:4, padding:"0 5px", fontSize:fz(10), fontWeight:700,
                color:isBundle?"#009688":C.sub }}>
                {isBundle?"セット":"単品"}
              </span>
              {soldOut && <span style={{ background:C.danger, color:"#fff", fontSize:fz(10), fontWeight:800, padding:"0 5px", borderRadius:4 }}>完売</span>}
              {p.isNew && <span style={{ background:"rgba(224,96,32,0.15)", color:"#e06020", fontSize:fz(10), fontWeight:800, padding:"0 5px", borderRadius:4 }}>NEW</span>}
              {p.isR18 && <span style={{ background:C.dangerDim, color:C.danger, fontSize:fz(10), fontWeight:800, padding:"0 5px", borderRadius:4 }}>R-18</span>}
              {hidden && <span style={{ background:C.surface3, color:C.sub, fontSize:fz(10), fontWeight:700, padding:"0 5px", borderRadius:4, display:"inline-flex", alignItems:"center", gap:3 }}>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>レジ非表示</span>}
              <span style={{ fontSize:fz(11), color:C.muted }}>{fmt(price)}</span>
            </div>
          </div>
        </div>
      </div>
    );
  };
  const all = [];
  localOrder.forEach((o, idx) => { const p = find(o); if (p) all.push({ o, p, idx }); });
  return (
    <div data-order-scroll="" style={{ height:"100%", overflowY:"auto", overflowX:"hidden", padding:pad, boxSizing:"border-box" }}>
      <div {...listDrag.scopeProps} data-olist-scope="" style={{ maxWidth: isWide ? 760 : undefined, margin:"0 auto" }}>
        {hint("左のツマミをドラッグで並び替え。この順番でレジに表示されます。")}
        {showG
          ? groupByGenre(all, genres, e => e.p.genreId).map((g, gi) => (
              <Fragment key={"genre-" + g.genre.id}>
                <div data-late={rowsDrawn >= ORDER_HEAD ? "" : undefined} style={{ margin: gi ? "12px 0 6px" : "2px 0 6px" }}><GenreSep label={genreLabel(g.genre)} color={g.genre.id === GENRE_NONE ? null : g.genre.color} first /></div>
                {g.entries.map(e => lrow(e, g.genre.id))}
                {g.entries.length === 0 && (
                  <div data-genre-empty={g.genre.id} aria-hidden="true" data-late={rowsDrawn >= ORDER_HEAD ? "" : undefined}
                    style={{ height:66, marginBottom:6, borderRadius:12, border:`1.5px dashed ${C.border}`, boxSizing:"border-box" }} />
                )}
              </Fragment>
            ))
          : all.map(e => lrow(e, GENRE_NONE))}
      </div>
    </div>
  );
}

// 横画面の2列表示（行の順に左→右へ並ぶ。開け閉めなどで別の列へ移ることはない）
const LIST_2COL = { display:"grid", gridTemplateColumns:"repeat(2, minmax(0, 1fr))", columnGap:10 };
function ItemsTab({ items, setItems, bundles, setBundles, otherEvents, isWide, isTabletPortrait, regPanelW, twoCol, resetSignal, sub, setSub, editTarget, clearEditTarget, onReturnToTab, editing, setEditing, setCropState, soldMap, registerOrder, setRegisterOrder, orderView, genres = NO_GENRES, genreOps }) {
  const editingRef = useRef(null);
  useEffect(() => { editingRef.current = editing; }, [editing]);
  const [importModal, setImportModal] = useState(null);
  const [confirm, confirmModal] = useConfirm("deleteSkip_items");
  const [confirmCopy, confirmCopyModal] = useConfirm("copySkip_items");
  const btnMode = React.useContext(ActionMode) === "button";


  // タブ再タップでediting解除
  useEffect(() => { if (resetSignal) setEditing(null); }, [resetSignal]); // eslint-disable-line

  // 新規追加はApp側で処理（ここでは使わない）
  const handleDelItem = async id => {
    const it = items.find(i=>i.id===id);
    const ok = await confirm(`「${it?.name||"この商品"}」を削除しますか？\n関連するセットも削除されます。`);
    if (!ok) return;
    setItems(p => p.filter(i => i.id!==id));
    setBundles(p => p.filter(b => !b.components.some(c => c.itemId===id)));
  };
  const delItem = id => {
    setItems(p => p.filter(i => i.id!==id));
    setBundles(p => p.filter(b => !b.components.some(c => c.itemId===id)));
  };
  const handleDelBundle = async id => {
    const b = bundles.find(x=>x.id===id);
    const ok = await confirm(`「${b?.name||"このセット"}」を削除しますか？`);
    if (!ok) return;
    setBundles(p => p.filter(x=>x.id!==id));
  };
  const copyItem = it => {
    const id = uid();
    setItems(p => {
      const idx = p.findIndex(x => x.id === it.id);
      const base = it.name.replace(/（コピー\d*）$/, "");
      const names = p.map(x => x.name);
      let name = `${base}（コピー）`; let n = 2;
      while (names.includes(name)) name = `${base}（コピー${n++}）`;
      const color = it.color || getPlaceholderGrad(it.name);
      const copy = { ...it, id, name, color };
      const next = [...p];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setRegisterOrder(o => insertAfterInOrder(o, "item", it.id, id));
  };
  // 複製（スワイプでもボタンでも確認を出す。今日は表示しないにもできる）
  const handleCopyItem = async it => {
    const ok = await confirmCopy(`「${it.name}」を複製しますか？`, { okLabel:"複製する", tone:"accent" });
    if (ok) copyItem(it);
  };
  const handleCopyBundle = async b => {
    const ok = await confirmCopy(`「${b.name}」を複製しますか？`, { okLabel:"複製する", tone:"accent" });
    if (ok) copyBundle(b);
  };
  const copyBundle = b => {
    const id = uid();
    setBundles(p => {
      const idx = p.findIndex(x => x.id === b.id);
      const base = b.name.replace(/（コピー\d*）$/, "");
      const names = p.map(x => x.name);
      let name = `${base}（コピー）`; let n = 2;
      while (names.includes(name)) name = `${base}（コピー${n++}）`;
      const color = b.color || getPlaceholderGrad(b.name);
      const copy = { ...b, id, name, color };
      const next = [...p];
      next.splice(idx + 1, 0, copy);
      return next;
    });
    setRegisterOrder(o => insertAfterInOrder(o, "bundle", b.id, id));
  };

  const editItem   = typeof editing==="object" && editing?.type==="item"   ? items.find(i=>i.id===editing.id)   : undefined;
  const editBundle = typeof editing==="object" && editing?.type==="bundle" ? bundles.find(b=>b.id===editing.id) : undefined;

  // items並べ替え → registerOrder内のitem部分も同順に更新
  const setItemsWithOrder = (updater) => {
    const newItems = typeof updater === "function" ? updater(items) : updater;
    setItems(() => newItems);
    // registerOrder内のitem順を同期（もう無い商品の跡を除いてから、単品の場所に新しい順で入れ直す）
    let n = 0;
    setRegisterOrder(order => { n = 0; return registerFullOrder(order, newItems, bundles).map(o => o.kind === "item" ? { kind:"item", id: newItems[n++].id } : o); });
  };
  const setBundlesWithOrder = (updater) => {
    const newBundles = typeof updater === "function" ? updater(bundles) : updater;
    setBundles(() => newBundles);
    let n = 0;
    setRegisterOrder(order => { n = 0; return registerFullOrder(order, items, newBundles).map(o => o.kind === "bundle" ? { kind:"bundle", id: newBundles[n++].id } : o); });
  };
  const { handleProps: dragItems, cardProps: dragItemCard, scopeProps: itemsScopeProps }   = useDragSort(items, setItemsWithOrder);
  const { handleProps: dragBundles, cardProps: dragBundleCard, scopeProps: bundlesScopeProps } = useDragSort(bundles, setBundlesWithOrder);
  const [itemsPage, setItemsPage, itemsOff] = usePage(items.length);
  const [bundlesPage, setBundlesPage, bundlesOff] = usePage(bundles.length);
  // 新しく作った・取り込んだ単品／セットは一番上に入るので、1ページ目の先頭を見せる
  const [topSignal, setTopSignal] = useState(0);
  const headRef = useRef({ item: items[0]?.id, bundle: bundles[0]?.id, ni: items.length, nb: bundles.length });
  useEffect(() => {
    const h = headRef.current;
    if (items.length > h.ni && items[0] && items[0].id !== h.item) { setItemsPage(0); setTopSignal(n => n + 1); }
    if (bundles.length > h.nb && bundles[0] && bundles[0].id !== h.bundle) { setBundlesPage(0); setTopSignal(n => n + 1); }
    headRef.current = { item: items[0]?.id, bundle: bundles[0]?.id, ni: items.length, nb: bundles.length };
  }, [items, bundles]);

  const pad = isWide ? 22 : 12;
  // 並び順: 一度開いたら残しておく（表示の切り替えだけにする）
  const showOrder = sub === "order";
  // 並び順を開いている間も、直前の一覧（単品/セット）は下にそのまま残す（戻るときに作り直さない）
  const lastList = useRef(sub === "bundles" ? "bundles" : "items");
  if (sub !== "order") lastList.current = sub;
  const lsub = showOrder ? lastList.current : sub;
  const [orderMounted, setOrderMounted] = useState(showOrder);
  useEffect(() => { if (showOrder) setOrderMounted(true); }, [showOrder]);
  // 手が止まっている間に裏で一度だけ用意しておく（初めて開くときも作り直さずに済む）
  useEffect(() => {
    if (orderMounted) return undefined;
    let last = Date.now(), timer;
    const mark = () => { last = Date.now(); };
    window.addEventListener("pointerdown", mark, true);
    const later = React.startTransition || (f => f());
    const step = () => {
      if (Date.now() - last < 1500) { timer = setTimeout(step, 1000); return; }
      later(() => setOrderMounted(true));
    };
    timer = setTimeout(step, 3000);
    return () => { clearTimeout(timer); window.removeEventListener("pointerdown", mark, true); };
  }, [orderMounted]);
  const orderOn = orderMounted || showOrder;
  // 開いた直後は上の ORDER_HEAD 枚だけ描き、残りは次の描画で出す（data-defer が付いている間、data-late の付いた物は出さない）
  const orderBoxRef = useRef(null);
  useLayoutEffect(() => {
    const box = orderBoxRef.current;
    if (!box) return undefined;
    const els = () => box.querySelectorAll("[data-order-grid], [data-olist-scope]");
    if (!showOrder) { els().forEach(e => e.setAttribute("data-defer", "")); return undefined; }
    let id = requestAnimationFrame(() => { id = requestAnimationFrame(() => els().forEach(e => e.removeAttribute("data-defer"))); });
    return () => cancelAnimationFrame(id);
  }, [showOrder, orderOn, orderView]);
  // 一覧のカード右上に出すジャンル（「なし」は出さない）
  const genreOf = p => p.genreId == null ? null : genres.find(x => x.id === p.genreId && x.id !== GENRE_NONE) || null;
  const pg = lsub === "bundles" ? { page:bundlesPage, total:bundles.length, onChange:setBundlesPage }
    : { page:itemsPage, total:items.length, onChange:setItemsPage };
  const listPanelJsx = (
    <PagedScroll {...pg} pad={[pad, pad, pad]} topSignal={topSignal}>
     <div style={{ maxWidth: twoCol ? 1200 : isWide ? 760 : undefined, margin:"0 auto" }}>

      {/* 他のイベントから追加 */}
      {otherEvents.length > 0 && (
        <button onClick={() => setImportModal(lsub)}
          style={{ width:"100%", padding:"8px 14px", marginBottom:12,
            background:C.surface2, border:`1px dashed ${C.accent}55`,
            borderRadius:10, color:C.accent, cursor:"pointer",
            fontSize:fz(12), fontWeight:700, textAlign:"left" }}>
          ＋ 他のイベントから{lsub==="items" ? "単品" : "セット"}を追加
        </button>
      )}

      {lsub==="items" && (
        <>
          {items.length===0 && <Empty text="単品が登録されていません" />}
          <div {...itemsScopeProps} style={twoCol ? LIST_2COL : undefined}>
          {items.slice(itemsOff, itemsOff+PAGE_SIZE).map((it, i) => { const idx = itemsOff + i; return (
           <SwipeRow key={it.id} radius={14} style={{ marginBottom:10 }}
             onLeft={() => handleDelItem(it.id)} onRight={() => handleCopyItem(it)}>
            <div {...dragItemCard(idx)}
              onClick={() => setEditing({type:"item",id:it.id})}
              style={{ display:"flex", alignItems:"center",
              background:C.surface, borderRadius:14,
              border:`1px solid ${it.stock===0 ? C.danger+"88" : C.border}`,
              background: it.stock===0 ? C.danger+"0a" : C.surface,
              zIndex:1,
              cursor:"pointer", userSelect:"none", position:"relative", overflow:"hidden" }}>
            
              <DragHandle dragProps={dragItems(idx)} />
              <div style={{ width:3, alignSelf:"stretch", background: getItemColorAccent(it.color||getPlaceholderGrad(it.name)), flexShrink:0, margin:"8px 0", borderRadius:99 }} />
              <div style={{ flexShrink:0, margin:"8px 0 8px 8px", position:"relative" }}>
                <div onClick={e => { e.stopPropagation();
                  const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*';
                  inp.onchange = ev => { const f=ev.target.files[0]; if(!f) return; const r=new FileReader();
                    r.onload = re => { if(setCropState) setCropState({ src:re.target.result, allowSquare:true, onDone:(v,mode)=>setItems(p=>p.map(i=>i.id===it.id?{...i,image:v,imageMode:mode||"rect"}:i)) }); else setItems(p=>p.map(i=>i.id===it.id?{...i,image:f}:i)); };
                    r.readAsDataURL(f); };
                  inp.click(); }}
                  style={{ cursor:"pointer" }}>
                  <Thumb image={it.image} name={it.name} size={60} radius="10px" imageMode={it.imageMode||"rect"} color={it.color||null} iconText={it.iconText}
                    badgeRoom={(it.isNew || it.isR18) ? 3 + Math.ceil(fz(7) * 1.4 + 2) * ((it.isNew ? 1 : 0) + (it.isR18 ? 1 : 0)) + (it.isNew && it.isR18 ? 2 : 0) : 0} /></div>
                {(it.isNew || it.isR18) && (
                  <div style={{ position:"absolute", top:3, left:3, display:"flex", flexDirection:"column", gap:2, pointerEvents:"none" }}>
                    {it.isNew && <span style={{ background:"rgba(224,96,32,0.92)", color:"#fff",
                      fontSize:fz(7), fontWeight:800, padding:"1px 4px", borderRadius:6,
                      lineHeight:1.4 }}>NEW</span>}
                    {it.isR18 && <span style={{ background:"rgba(188,48,48,0.92)", color:"#fff",
                      fontSize:fz(7), fontWeight:800, padding:"1px 4px", borderRadius:6,
                      lineHeight:1.4 }}>R-18</span>}
                  </div>
                )}
              </div>
              <div style={{ flex:1, minWidth:0, padding:"10px 12px 10px 8px" }}>
                <div style={{ display:"flex", alignItems:"flex-start", gap:6, marginBottom:2, paddingRight: btnMode ? 14 : 0 }}>
                  <div style={{ flex:1, minWidth:0, color:C.text, fontWeight:700, fontSize:fz(13), wordBreak:"break-word" }}>{it.name}</div>
                  {genreOf(it) && <span style={genreChipStyle(genreOf(it).color)}>{genreOf(it).name}</span>}
                </div>
                <div style={{ color:C.accent, fontWeight:800, fontSize:fz(13) }}>{fmt(it.price)}</div>
                {(() => {
                  const sold = (soldMap||{})[`item-${it.id}`] || 0;
                  if (it.stock===null) {
                    return <div style={{ color:C.muted, fontSize:fz(11), marginBottom:8 }}>
                      在庫：無制限{sold>0 ? `（売${sold}個）` : ""}
                    </div>;
                  }
                  const init = it.initialStock ?? it.stock + sold;
                  return <div style={{ color:it.stock===0?C.danger:C.muted, fontSize:fz(11), fontWeight:it.stock===0?700:400, marginBottom:8 }}>
                    {it.stock===0 ? "完売 /" : `残${it.stock}個 /`} 初期{init}個{sold>0 ? ` / 売${sold}個` : ""}
                  </div>;
                })()}
                <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                  {btnMode && <SmBtn onClick={() => handleCopyItem(it)}>複製</SmBtn>}
                  <button
                    onClick={e => { e.stopPropagation(); setItems(p => p.map(i => i.id===it.id ? {...i, hiddenInRegister:!i.hiddenInRegister} : i)); }}
                    className="reg-toggle"
                    style={{ marginLeft:"auto", padding:"4px 8px", borderRadius:8, border:"none", cursor:"pointer",
                      fontSize:fz(11), fontWeight:800, display:"inline-flex", alignItems:"center",
                      background: it.hiddenInRegister ? C.dangerDim : C.successDim,
                      color: it.hiddenInRegister ? C.danger : C.success }}>
                    {it.hiddenInRegister ? <><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:4,verticalAlign:"middle",flexShrink:0}}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>レジ非表示</> : <><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:4,verticalAlign:"middle",flexShrink:0}}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>レジ表示</>}
                  </button>
                </div>
              </div>
            </div>
           </SwipeRow>
          ); })}
          </div>
        </>
      )}

      {lsub==="bundles" && (
        <>
          {bundles.length===0 && <Empty text="セットが登録されていません" />}
          <div {...bundlesScopeProps} style={twoCol ? LIST_2COL : undefined}>
          {bundles.slice(bundlesOff, bundlesOff+PAGE_SIZE).map((b, i) => {
            const idx = bundlesOff + i;
            const price = calcBundlePrice(b, items);
            const compNames = b.components.map(c => {
              const it = items.find(i=>i.id===c.itemId);
              return it ? `${it.name}×${c.qty}` : "（削除済み）";
            }).join(" / ");
            return (
             <SwipeRow key={b.id} radius={14} style={{ marginBottom:10 }}
               onLeft={() => handleDelBundle(b.id)} onRight={() => handleCopyBundle(b)}>
              <div {...dragBundleCard(idx)}
                onClick={() => setEditing({type:"bundle",id:b.id})}
                style={{ display:"flex", alignItems:"center",
                background:C.surface, borderRadius:14,
                border:`1px solid ${b.stock===0 ? C.danger+"88" : C.border}`,
                background: b.stock===0 ? C.danger+"0a" : C.surface,
                zIndex:1,
                cursor:"pointer", userSelect:"none", position:"relative", overflow:"hidden" }}>
                <DragHandle dragProps={dragBundles(idx)} />
                <div style={{ width:3, alignSelf:"stretch", background: getItemColorAccent(b.color||getPlaceholderGrad(b.name)), flexShrink:0, margin:"8px 0", borderRadius:99 }} />
                <div style={{ flexShrink:0, margin:"8px 0 8px 8px" }}>
                  <div onClick={e => { e.stopPropagation();
                    const inp = document.createElement('input'); inp.type='file'; inp.accept='image/*';
                    inp.onchange = ev => { const f=ev.target.files[0]; if(!f) return; const r=new FileReader();
                      r.onload = re => { if(setCropState) setCropState({ src:re.target.result, allowSquare:true, onDone:(v,mode)=>setBundles(p=>p.map(x=>x.id===b.id?{...x,image:v,imageMode:mode||"rect"}:x)) }); };
                      r.readAsDataURL(f); };
                    inp.click(); }}
                    style={{ cursor:"pointer" }}>
                    <Thumb image={b.image} name={b.name} size={60} radius="10px" imageMode={b.imageMode||"rect"} color={b.color||null} iconText={b.iconText} /></div>
                </div>
                <div style={{ flex:1, minWidth:0, padding:"10px 12px 10px 8px" }}>
                  <div style={{ display:"flex", alignItems:"flex-start", gap:6, marginBottom:2, paddingRight: btnMode ? 14 : 0 }}>
                    <div style={{ flex:1, minWidth:0, color:C.text, fontWeight:700, fontSize:fz(13), wordBreak:"break-word" }}>{b.name}</div>
                    {genreOf(b) && <span style={genreChipStyle(genreOf(b).color)}>{genreOf(b).name}</span>}
                  </div>
                  <div style={{ color:C.accent, fontWeight:800, fontSize:fz(13) }}>{fmt(price)}</div>
                  {(() => {
                    const sold = (soldMap||{})[`bundle-${b.id}`] || 0;
                    if (b.stock===null) {
                      return <div style={{ color:C.muted, fontSize:fz(11) }}>
                        在庫：無制限{sold>0 ? `（売${sold}個）` : ""}
                      </div>;
                    }
                    const init = b.initialStock ?? b.stock + sold;
                    return <div style={{ color:b.stock===0?C.danger:C.muted, fontSize:fz(11), fontWeight:b.stock===0?700:400 }}>
                      {b.stock===0 ? "完売 /" : `残${b.stock}個 /`} 初期{init}個{sold>0 ? ` / 売${sold}個` : ""}
                    </div>;
                  })()}
                  <div style={{ color:C.muted, fontSize:fz(10), marginBottom:8,
                    display:"-webkit-box", WebkitLineClamp:5, WebkitBoxOrient:"vertical",
                    overflow:"hidden", lineHeight:1.5 }}>{compNames}</div>
                  <div style={{ display:"flex", gap:8, alignItems:"center" }}>
                    {btnMode && <SmBtn onClick={() => handleCopyBundle(b)}>複製</SmBtn>}
                    <button
                      onClick={e => { e.stopPropagation(); setBundles(p => p.map(x => x.id===b.id ? {...x, hiddenInRegister:!x.hiddenInRegister} : x)); }}
                      className="reg-toggle"
                      style={{ marginLeft:"auto", padding:"4px 8px", borderRadius:8, border:"none", cursor:"pointer",
                        fontSize:fz(11), fontWeight:800, display:"inline-flex", alignItems:"center",
                        background: b.hiddenInRegister ? C.dangerDim : C.successDim,
                        color: b.hiddenInRegister ? C.danger : C.success }}>
                      {b.hiddenInRegister ? <><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:4,verticalAlign:"middle",flexShrink:0}}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>レジ非表示</> : <><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:4,verticalAlign:"middle",flexShrink:0}}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>レジ表示</>}
                    </button>
                  </div>
                </div>
              </div>
             </SwipeRow>
            );
          })}
          </div>
        </>
      )}

     </div>
    </PagedScroll>
);



  return (
    <>
      {confirmModal}
      {confirmCopyModal}
      {importModal && (
        <ImportFromEventModal
          type={importModal}
          otherEvents={otherEvents}
          currentItems={items}
          currentBundles={bundles}
          onImportItems={newItems => { const gm = genreOps ? genreOps.ensure(newItems.map(x => x._genreName ? { name:x._genreName, color:x._genreColor } : null)) : {};
            const added = newItems.map(({ _genreName, _genreColor, ...it }) => ({...it, id:uid(), genreId: (_genreName && gm[_genreName]) || null}));
            setItems(p => [...added, ...p]);
            setRegisterOrder(o => [...added.map(x => ({ kind:"item", id:x.id })), ...(Array.isArray(o) ? o : [])]); }}
          onImportBundles={(newBundles, srcItems) => { const gm = genreOps ? genreOps.ensure(newBundles.map(x => x._genreName ? { name:x._genreName, color:x._genreColor } : null)) : {};
            const { bundles:sets, add } = bringSets(newBundles, srcItems, items);
            const added = sets.map(({ _genreName, _genreColor, ...b }) => ({...b, id:uid(), genreId: (_genreName && gm[_genreName]) || null}));
            const parts = add.map(it => ({ ...it, genreId:null }));
            if (parts.length) setItems(p => [...parts, ...p]);
            setBundles(p => [...added, ...p]);
            setRegisterOrder(o => [...added.map(x => ({ kind:"bundle", id:x.id })), ...parts.map(x => ({ kind:"item", id:x.id })), ...(Array.isArray(o) ? o : [])]); }}
          onClose={() => setImportModal(null)}
        />
      )}
      {/* リスト（常時表示）。並び順はレジと同じ幅で見せるので、一覧の箱の外に重ねて置く。
          並び順は一度作ったら残しておき、表示を切り替えるだけにする（もう一度開くときに作り直さない）。
          隠している間は display:none にして、画面の計算から外す（タブを切り替えるたびに重くならないように）。
          開いた直後は上の何枚かだけ描き、残りは次の描画で出す（ORDER_HEAD）。並び順を開いている間も、下の一覧はそのまま残す */}
      <div style={{ position:"relative", height:"100%" }}>
        {/* 並び順を開いている間、下に残している一覧は読み上げなどの対象から外す */}
        {isWide
          ? <div aria-hidden={showOrder ? "true" : undefined} style={{ display:"flex", height:"100%", overflow:"hidden" }}>
              <div style={{ flex:1, overflowY:"auto", borderRight:`1px solid ${C.border}` }}>
                {listPanelJsx}
              </div>
            </div>
          : <div aria-hidden={showOrder ? "true" : undefined} style={{ height:"100%", overflowY:"auto" }}>{listPanelJsx}</div>
        }
        {orderOn && (
          <div ref={orderBoxRef} aria-hidden={showOrder ? undefined : "true"} style={{ position:"absolute", inset:0, background:C.bg, zIndex:30,
            display: showOrder ? "block" : "none" }}>
            <OrderPanel items={items} bundles={bundles} registerOrder={registerOrder} setRegisterOrder={setRegisterOrder} rawSetItems={setItems} rawSetBundles={setBundles}
              orderView={orderView} isWide={isWide} isTabletPortrait={isTabletPortrait} panelW={regPanelW} pad={pad} genres={genres} genreOps={genreOps} />
          </div>
        )}
      </div>

    </>
  );
}

// ── SALES TAB ───────────────────────────────────────────────
function SalesTab({ history, onDeleteTx, isWide, salesTab, setSalesTab, events }) {
  const total = React.useMemo(() => history.reduce((s,h) => s+h.total, 0), [history]);

  const exportCSV = () => {
    const evMap = {};
    (events||[]).forEach(ev => { evMap[ev.id] = ev.name; });
    const esc = v => {
      const s = String(v ?? "");
      return s.includes(",") || s.includes("\n") || s.includes('"') ? `"${s.replace(/"/g,'""')}"` : s;
    };
    const row = cols => cols.map(esc).join(",");
    const blank = () => lines.push("");
    const sec = label => lines.push(row([label]));
    const now = new Date();
    const ds = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,"0")}${String(now.getDate()).padStart(2,"0")}`;

    const lines = [];

    // ── 集計サマリー ──
    sec("■ 売上サマリー");
    lines.push(row(["総売上", total, "円"]));
    lines.push(row(["取引件数", history.length, "件"]));
    lines.push(row(["出力日時", now.toLocaleString("ja-JP")]));
    blank();

    // ── 商品別集計（売上順）──
    const prodMap = {};
    history.forEach(h => h.cart.forEach(ci => {
      const k = `${ci.kind}-${ci.id}`;
      if (!prodMap[k]) prodMap[k] = { name:ci.name, kind:ci.kind==="bundle"?"セット":"単品", price:ci.price, qty:0, revenue:0 };
      prodMap[k].qty += ci.qty;
      prodMap[k].revenue += ci.price * ci.qty;
    }));
    const prods = Object.values(prodMap).sort((a,b) => b.revenue - a.revenue);

    sec("■ 商品別集計");
    lines.push(row(["商品名","種別","単価","販売数","売上金額","構成比"]));
    prods.forEach(p => {
      const ratio = total > 0 ? Math.round(p.revenue / total * 1000) / 10 : 0;
      lines.push(row([p.name, p.kind, p.price, p.qty, p.revenue, `${ratio}%`]));
    });
    lines.push(row(["合計","","", prods.reduce((s,p)=>s+p.qty,0), total, "100%"]));
    blank();

    // ── イベント別集計は削除（イベントごとに出力するため不要）──

    // ── 時間帯別集計 ──
    sec("■ 時間帯別集計");
    lines.push(row(["時間帯","取引件数","売上金額"]));
    const hourMap = {};
    history.forEach(h => {
      const hr = h.time ? parseInt(h.time.split(":")[0]) : 0;
      const label = `${String(hr).padStart(2,"0")}:00〜${String(hr).padStart(2,"0")}:59`;
      if (!hourMap[label]) hourMap[label] = { count:0, revenue:0 };
      hourMap[label].count++;
      hourMap[label].revenue += h.total;
    });
    Object.entries(hourMap).sort().forEach(([label, v]) => {
      lines.push(row([label, v.count, v.revenue]));
    });
    blank();

    // ── 取引履歴（縦長：1行1商品）──
    sec("■ 取引履歴");
    lines.push(row(["取引No","日付","時刻","取引合計","種別","商品名","単価","数量","小計"]));
    [...history].reverse().forEach((h, i) => {
      const no = history.length - i;
      h.cart.forEach((ci, j) => {
        lines.push(row([
          j === 0 ? no : "",
          j === 0 ? h.date : "",
          j === 0 ? h.time : "",
          j === 0 ? h.total : "",
          ci.kind === "bundle" ? "セット" : "単品",
          ci.name, ci.price, ci.qty, ci.price * ci.qty,
        ]));
      });
    });

    const bom = "\uFEFF";
    saveTextFile(`売上_${ds}.csv`, bom + lines.join("\n"), "text/csv;charset=utf-8");
  };

  const bd = React.useMemo(() => {
    const m = {};
    history.forEach(h => h.cart.forEach(c => {
      const k = `${c.kind}-${c.id}`;
      if (!m[k]) m[k] = { name:c.name, image:c.image, kind:c.kind, id:c.id, qty:0, revenue:0 };
      m[k].qty += c.qty; m[k].revenue += c.price * c.qty;
    }));
    return m;
  }, [history]);
  const [bdPage, setBdPage, bdOff] = usePage(Object.keys(bd).length);
  // サムネは今の商品の「画像なし時の色・文字」で出す（消した商品は名前から）
  const prodLook = React.useMemo(() => {
    const m = {};
    (events || []).forEach(e => { e.items.forEach(i => { m["item-" + i.id] = i; }); e.bundles.forEach(b => { m["bundle-" + b.id] = b; }); });
    return m;
  }, [events]);
  const thumbX = (kind, id) => { const p = prodLook[kind + "-" + id]; return p ? { color: p.color || null, iconText: p.iconText } : null; };

  // 取引の削除（確認のポップアップは共通のもの。今日は表示しないにした日は出さない）
  const [confirmTx, confirmTxModal] = useConfirm("doujinPOS_skipDelConfirm");
  const btnMode = React.useContext(ActionMode) === "button";
  const requestDelete = async h => {
    const ok = await confirmTx("取引を削除しますか？", { detail:`${h.date ?? ""} ${h.time}　${fmt(h.total)}\n在庫と売上が元に戻ります` });
    if (ok) onDeleteTx(h.id);
  };

  // 呼び出しは Summary() の形で（<Summary /> にすると毎回作り直しになる）
  const Summary = () => (
    <>
      <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:12 }}>
        {[{label:"総売上",val:fmt(total),color:C.accent},{label:"取引回数",val:`${history.length}件`,color:C.success}].map(s => (
          <div key={s.label} style={{ background:C.surface, borderRadius:14, padding:16,
            border:`1px solid ${C.border}`, boxShadow:"none" }}>
            <div style={{ color:C.muted, fontSize:fz(11), letterSpacing:"0.08em", marginBottom:5 }}>{s.label}</div>
            <div style={{ color:s.color, fontSize:fz(22), fontWeight:900 }}>{s.val}</div>
          </div>
        ))}
      </div>
      <div style={{ color:C.muted, fontSize:fz(11), letterSpacing:"0.08em", marginBottom:8 }}>商品別集計</div>
      {Object.values(bd).length===0
        ? <p style={{ color:C.muted, textAlign:"center", padding:"30px 0", fontSize:fz(13) }}>売上データなし</p>
        : (() => { const bdList = Object.values(bd).sort((a,b)=>b.revenue-a.revenue); return (<>
          {bdList.slice(bdOff, bdOff+PAGE_SIZE).map(b => (
          <div key={`${b.kind}-${b.id}`} onClick={() => setProdSel({ kind:b.kind, id:b.id })} style={{ display:"flex", alignItems:"center", gap:12,
            background:C.surface, borderRadius:12, padding:"11px 14px", cursor:"pointer", userSelect:"none",
            marginBottom:7, border:`1px solid ${C.border}` }}>
            <Thumb image={b.image} name={b.name} size={36} radius="8px" {...thumbX(b.kind, b.id)} />
            <div style={{ flex:1 }}>
              <div style={{ color:C.text, fontSize:fz(13), fontWeight:600 }}>
                {b.kind==="bundle" && <span style={{ color:C.accent, fontSize:fz(9), marginRight:4 }}>SET</span>}
                {b.name}
              </div>
              <div style={{ color:C.muted, fontSize:fz(11) }}>{b.qty}点販売</div>
            </div>
            <div style={{ color:C.accent, fontWeight:800, fontSize:fz(14) }}>{fmt(b.revenue)}</div>
          </div>
        ))
      }
    </>); })()}
    </>
  );

  const reversed = React.useMemo(() => [...history].reverse(), [history]);
  const HIST_PAGE = 50; // 取引履歴は1ページ50件
  const [histPage, setHistPage] = useState(0);
  const histPg = { page: Math.min(histPage, Math.max(0, Math.ceil(reversed.length / HIST_PAGE) - 1)), total: reversed.length, perPage: HIST_PAGE, onChange: setHistPage };
  const bdPg = { page: bdPage, total: Object.keys(bd).length, onChange: setBdPage };
  useEffect(() => { setHistPage(0); }, [salesTab, history.length]);
  const [txDetail, setTxDetail] = useState(null);   // 押した取引 { h, no }
  const [prodSel, setProdSel] = useState(null);     // 押した商品 { kind, id }

  const setTag = <span style={{ color:C.accent, fontSize:fz(9), fontWeight:800, marginRight:5, background:C.accentDim, padding:"1px 5px", borderRadius:4, verticalAlign:"middle" }}>SET</span>;
  const sheetsJsx = (
    <>
      {confirmTxModal}
      {/* 取引の中身: 商品ごとの画像・1つの値段・個数・小計 */}
      {txDetail && (() => {
        const { h, no } = txDetail;
        const count = h.cart.reduce((s, c) => s + c.qty, 0);
        // その取引のあとの残り（商品別集計の詳細と同じ求め方）
        const leftAfter = ci => {
          const d = productSalesDetail(ci.kind, ci.id, history, events || []);
          const r = d.rows.find(x => x.h === h);
          return r && r.left != null ? r.left : d.unlimited ? "∞" : "—";
        };
        return (
          <InfoSheet onClose={() => setTxDetail(null)} head={
            <div style={{ display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
              <span style={{ background:C.accent, color:"#fff", fontSize:fz(10), fontWeight:800, padding:"2px 8px", borderRadius:10 }}>{no}件目</span>
              <span style={{ color:C.text, fontSize:fz(15), fontWeight:800 }}>{h.time}</span>
              <span style={{ color:C.muted, fontSize:fz(12) }}>{h.date}</span>
            </div>}>
            {h.cart.map((ci, i) => (
              <div key={i} style={{ display:"flex", alignItems:"center", gap:10, padding:"9px 0", borderBottom:`1px solid ${C.border}` }}>
                <Thumb image={ci.image} name={ci.name} size={44} radius="9px" {...thumbX(ci.kind, ci.id)} />
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ color:C.text, fontSize:fz(13), fontWeight:700, wordBreak:"break-word" }}>{ci.kind === "bundle" && setTag}{ci.name}</div>
                  <div style={{ color:C.muted, fontSize:fz(12), marginTop:1 }}>{fmt(ci.price)} × {ci.qty}</div>
                </div>
                <div style={{ flexShrink:0, textAlign:"right" }}>
                  <div style={{ color:C.text, fontSize:fz(14), fontWeight:800 }}>{fmt(ci.price * ci.qty)}</div>
                  <div style={{ color:C.muted, fontSize:fz(11), fontWeight:700, marginTop:1 }}>残り{leftAfter(ci)}</div>
                </div>
              </div>
            ))}
            <div style={{ display:"flex", alignItems:"baseline", justifyContent:"space-between", paddingTop:12 }}>
              <span style={{ color:C.sub, fontSize:fz(12), fontWeight:700 }}>合計（{count}点）</span>
              <span style={{ color:C.accent, fontSize:fz(20), fontWeight:900 }}>{fmt(h.total)}</span>
            </div>
          </InfoSheet>
        );
      })()}
      {/* 商品の売れ方: 1つの値段・販売数・売上・今の残部と、売れた時間ごとの個数・残り */}
      {prodSel && bd[`${prodSel.kind}-${prodSel.id}`] && (() => {
        const b = bd[`${prodSel.kind}-${prodSel.id}`];
        const d = productSalesDetail(prodSel.kind, prodSel.id, history, events || []);
        const unit = d.price != null ? d.price : d.rows.length ? d.rows[0].price : null;
        const stat = [["単価", unit != null ? fmt(unit) : "—"], ["販売数", `${b.qty}個`], ["売上", fmt(b.revenue)],
          ["残部", d.unlimited ? "無制限" : d.stockNow != null ? `${d.stockNow}個` : "—"]];
        return (
          <InfoSheet onClose={() => setProdSel(null)} head={
            <div style={{ display:"flex", alignItems:"center", gap:10 }}>
              <Thumb image={b.image} name={b.name} size={40} radius="9px" {...thumbX(b.kind, b.id)} />
              <div style={{ minWidth:0, color:C.text, fontSize:fz(15), fontWeight:800, wordBreak:"break-word" }}>{b.kind === "bundle" && setTag}{b.name}</div>
            </div>}>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(4, minmax(0, 1fr))", gap:6, margin:"2px 0 14px" }}>
              {stat.map(([l, v]) => {
                // 長い値（売上の金額など）は文字を小さくして、箱に収める（… で切らない）
                const len = String(v).length;
                const vs = len <= 6 ? 14 : len <= 8 ? 12.5 : len <= 10 ? 11 : 10;
                return (
                  <div key={l} style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:10, padding:"8px 3px", textAlign:"center", minWidth:0,
                    display:"flex", flexDirection:"column", justifyContent:"center" }}>
                    <div style={{ color:C.muted, fontSize:fz(10), fontWeight:700, marginBottom:2 }}>{l}</div>
                    <div style={{ color: l === "売上" ? C.accent : C.text, fontSize:fz(vs), lineHeight:"18px", fontWeight:800, whiteSpace:"nowrap", letterSpacing: len > 8 ? "-0.02em" : undefined }}>{v}</div>
                  </div>
                );
              })}
            </div>
            <div style={{ color:C.muted, fontSize:fz(11), fontWeight:700, letterSpacing:"0.08em", marginBottom:2 }}>売れた時間</div>
            {d.rows.map(r => (
              <div key={r.h.id ?? r.no} style={{ display:"grid", gridTemplateColumns:"minmax(0, 1fr) auto auto auto", alignItems:"baseline", columnGap:12,
                padding:"9px 2px", borderBottom:`1px solid ${C.border}` }}>
                <div style={{ minWidth:0, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>
                  <span style={{ color:C.text, fontSize:fz(14), fontWeight:800 }}>{r.h.time}</span>
                  <span style={{ color:C.muted, fontSize:fz(11), marginLeft:6 }}>{r.h.date}</span>
                </div>
                <span style={{ color:C.sub, fontSize:fz(13), fontWeight:700 }}>×{r.qty}</span>
                <span style={{ color:C.text, fontSize:fz(13), fontWeight:800, textAlign:"right" }}>{fmt(r.price * r.qty)}</span>
                <span style={{ color:C.muted, fontSize:fz(12), fontWeight:700, textAlign:"right", minWidth:52 }}>残り{r.left != null ? r.left : d.unlimited ? "∞" : "—"}</span>
              </div>
            ))}
          </InfoSheet>
        );
      })()}
    </>
  );
  const History = () => (
    <>
      {history.length===0
        ? <p style={{ color:C.muted, textAlign:"center", padding:"30px 0", fontSize:fz(13) }}>履歴なし</p>
        : (() => {
            const PAGE = HIST_PAGE;
            const totalPages = Math.ceil(reversed.length / PAGE);
            const page = Math.min(histPage, totalPages - 1);
            const pageItems = reversed.slice(page * PAGE, (page + 1) * PAGE);
            return (
              <>
                {/* 件数（ページ送りは一覧の下に浮かせて置く） */}
                <div style={{ display:"flex", alignItems:"baseline", marginBottom:8, gap:8 }}>
                  <span style={{ color:C.muted, fontSize:fz(11), letterSpacing:"0.08em", flex:1 }}>
                    取引履歴 <span style={{ color:C.accent, fontWeight:700 }}>{reversed.length}件</span>
                  </span>
                  <span style={{ color:C.muted, fontSize:fz(10), flexShrink:0 }}>
                    {page*PAGE+1}〜{Math.min((page+1)*PAGE, reversed.length)}件目
                  </span>
                </div>
                {pageItems.map((h, i) => {
                  const no = history.length - (page * PAGE + i);
                  return (
                   <SwipeRow key={h.id ?? i} radius={12} style={{ marginBottom: btnMode ? 10 : 7 }} onLeft={() => requestDelete(h)}>
                    <div onClick={() => setTxDetail({ h, no })} style={{ position:"relative", background:C.surface, borderRadius:12, padding: btnMode ? "10px 22px 10px 12px" : "10px 12px",
                      border:`1px solid ${C.border}`, cursor:"pointer", userSelect:"none" }}>
                      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8 }}>
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ display:"flex", alignItems:"baseline", gap:6, marginBottom:2 }}>
                            <span style={{ background:C.accent, color:"#fff", fontSize:fz(9), fontWeight:800,
                              padding:"1px 6px", borderRadius:10, flexShrink:0 }}>{no}件目</span>
                            <span style={{ color:C.muted, fontSize:fz(11) }}>{h.date ?? ""} {h.time}</span>
                          </div>
                          <div style={{ color:C.muted, fontSize:fz(11), marginTop:2,
                            overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>
                            {h.cart.map(c=>`${c.name}×${c.qty}`).join("  /  ")}
                          </div>
                        </div>
                        <span style={{ color:C.accent, fontWeight:800, fontSize:fz(14), flexShrink:0 }}>{fmt(h.total)}</span>
                      </div>
                    </div>
                   </SwipeRow>
                  );
                })}
              </>
            );
          })()
      }
    </>
  );

  // 取引履歴と商品別集計は、iPad でもスマホと同じく下の切り替えで1つずつ出す（横に2つ並べない）
  return (
    <div style={{ display:"flex", flexDirection:"column", height:"100%", overflow:"hidden" }}>
      {sheetsJsx}
      <div style={{ flexShrink:0, display:"flex", justifyContent:"flex-end", padding: isWide ? "14px 22px 0" : "8px 12px 0",
        maxWidth: isWide ? 760 + 44 : undefined, width:"100%", margin:"0 auto", boxSizing:"border-box" }}>
        <button onClick={exportCSV} disabled={history.length===0}
          style={{ display:"inline-flex", alignItems:"center", gap:5,
            padding:"5px 12px", borderRadius:9, border:`1px solid ${C.accent}44`,
            background: history.length===0 ? C.surface3 : C.accentDim,
            color: history.length===0 ? C.muted : C.accent,
            cursor: history.length===0 ? "not-allowed" : "pointer",
            fontSize:fz(12), fontWeight:800 }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
            <polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
          </svg>
          CSV出力
        </button>
      </div>
      <PagedScroll {...(salesTab === "history" ? histPg : bdPg)} pad={isWide ? [10, 22, 22] : [8, 12, 12]} style={{ flex:1, height:"auto" }}>
        <div style={{ maxWidth: isWide ? 760 : undefined, margin:"0 auto" }}>
          {salesTab === "history" ? History() : Summary()}
        </div>
      </PagedScroll>
    </div>
  );
}

// ── LINK CHIPS (Twitter/Pixiv with confirm popup) ────────────
function LinkChips({ circle, onOpenUrl }) {
  if (!circle) return null;
  const { author, twitter, pixiv, other } = circle;
  const isValidUrl = (u) => u && (u.startsWith("http://") || u.startsWith("https://"));
  const open = (url, e) => { e.stopPropagation(); if (isValidUrl(url) && onOpenUrl) onOpenUrl(url); };
  const toUrl = (val, base) => !val ? null : (val.startsWith("http") ? val : base + val.replace(/^@/,""));
  const twitterUrl = toUrl(twitter, "https://x.com/");
  const instagramUrl = toUrl(other, "https://instagram.com/");
  const pixivUrl = toUrl(pixiv, "");  // その他SNSはURLそのまま or テキスト
  const twitterId = twitter?.replace(/^@/,"")?.replace(/^.*x\.com\//,"")?.replace(/^.*twitter\.com\//,"") || "";
  const instagramId = other?.replace(/^@/,"")?.replace(/^.*instagram\.com\//,"") || "";
  return (
    <>

      <div style={{ display:"flex", flexDirection:"column", gap:3, marginTop:3 }}>
        {author && (
          <span style={{ fontSize:fz(12), color:C.sub, fontWeight:600 }}>{author}</span>
        )}
        <div style={{ display:"flex", gap:5, flexWrap:"wrap" }}>
          {twitter && twitterUrl && (
            <button onClick={e=>open(twitterUrl,e)} style={{
              display:"inline-flex", alignItems:"center", gap:3,
              padding:"2px 8px", borderRadius:6, cursor:"pointer",
              background:"#111", border:"1px solid #333",
              color:"#fff", fontSize:fz(12), fontWeight:700 }}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" style={{flexShrink:0}}><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.747l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg> {twitterId || twitter}
            </button>
          )}
          {other && instagramUrl && (
            <button onClick={e=>open(instagramUrl,e)} style={{
              display:"inline-flex", alignItems:"center", gap:4,
              padding:"2px 8px", borderRadius:6, cursor:"pointer",
              background:"#fce8f3", border:"1px solid #e91e8844",
              color:"#c2185b", fontSize:fz(12), fontWeight:700 }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" style={{flexShrink:0}}>
                <rect x="2" y="2" width="20" height="20" rx="6" ry="6" stroke="#c2185b" strokeWidth="2.2" fill="none"/>
                <circle cx="12" cy="12" r="5" stroke="#c2185b" strokeWidth="2.2" fill="none"/>
                <circle cx="17.5" cy="6.5" r="1.2" fill="#c2185b"/>
              </svg>
              {instagramId || other}
            </button>
          )}
          {pixiv && (
            isValidUrl(pixiv) ? (
              <button onClick={e=>open(pixiv,e)} style={{
                display:"inline-flex", alignItems:"center", gap:4,
                padding:"2px 8px", borderRadius:6, cursor:"pointer",
                background:C.accentSoft, border:`1px solid ${C.accent}44`,
                color:C.accent, fontSize:fz(12), fontWeight:700 }}>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{flexShrink:0}}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                その他SNS
              </button>
            ) : (
              <span style={{
                display:"inline-flex", alignItems:"center", gap:3,
                padding:"2px 8px", borderRadius:6,
                background:C.surface3, border:`1px solid ${C.border}`,
                color:C.sub, fontSize:fz(12), fontWeight:700 }}>
                {pixiv}
              </span>
            )
          )}
        </div>
      </div>
    </>
  );
}

// ── GREETING TAB ────────────────────────────────────────────
function CircleForm({ circle, onSave, onBack, onRequestCrop }) {
  const isNew = !circle;
  const [f, setF] = useState({
    name: circle?.name || "", author: circle?.author || "",
    twitter: circle?.twitter || "", pixiv: circle?.pixiv || "", other: circle?.other || "",
    image: circle?.image || null, imageMode: circle?.imageMode || "square",
    color: circle?.color || EV_COLORS[0],
  });
  const set = (k, v) => {
    setF(p => {
      const next = { ...p, [k]: v };
      if (!isNew) onSave(next); // リアルタイム保存（編集時のみ）
      return next;
    });
  };
  const canSave = f.name.trim();

  const handleCropDone = (dataUrl, mode) => {
    setF(p => {
      const next = { ...p, image: dataUrl, imageMode: mode };
      if (!isNew) onSave(next);
      return next;
    });
  };

  const handleImagePick = () => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = ev => {
      const file = ev.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = re => {
        if (onRequestCrop) {
          onRequestCrop({ src: re.target.result, onDone: handleCropDone });
        } else {
          set('image', re.target.result);
        }
      };
      reader.readAsDataURL(file);
    };
    inp.click();
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", flex:1, minHeight:0 }}>
      <div style={{ flex:1, overflowY:"auto", padding:"16px 20px 0" }}>
        <label style={lStyleOf()}>カラー</label>
        <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:18 }}>
          {EV_COLORS.map(col => (
            <button key={col} onClick={() => set("color", col)} style={{
              width:32, height:32, borderRadius:"50%", background:col, border:"none",
              cursor:"pointer", outline: f.color===col ? `3px solid ${col}` : "none",
              outlineOffset:3, boxShadow: f.color===col ? "0 0 0 2px #fff" : "none",
              transition:"all 0.12s" }} />
          ))}
        </div>
      {[
        { key:"name",    label:"サークル名", required:true,  placeholder:"例: ●●●堂", prefix:null },
        { key:"author",  label:"作者名",     required:false, placeholder:"山田 太郎", prefix:null },
        { key:"twitter", label:"X（Twitter）", required:false, placeholder:"username", prefix:"@" },
        { key:"other",   label:"Instagram",  required:false, placeholder:"username",  prefix:"@" },
        { key:"pixiv",   label:"その他SNS", required:false, placeholder:"URLを貼るとリンクになります", prefix:null },
      ].map(({ key, label, required, placeholder, prefix }) => (
        <div key={key}>
          <label style={lStyleOf()}>{label}{required && <span style={{ color:C.danger, fontSize:fz(11) }}> *必須</span>}</label>
          {prefix ? (
            <div style={{ display:"flex", alignItems:"center",
              background:C.surface, border:`1px solid ${C.border}`, borderRadius:10,
              marginBottom:14, overflow:"hidden" }}>
              <span style={{ padding:"10px 8px 10px 13px", color:C.muted, fontSize:fz(15), fontWeight:600, flexShrink:0 }}>{prefix}</span>
              <input value={f[key]} onChange={e => set(key, e.target.value)}
                onFocus={e => e.target.select()} placeholder={placeholder}
                style={{ flex:1, padding:"10px 13px 10px 0", background:"transparent", border:"none",
                  color:C.text, fontSize:fz(15), outline:"none" }} />
            </div>
          ) : (
            <input value={f[key]} onChange={e => set(key, e.target.value)}
              onFocus={e => e.target.select()} placeholder={placeholder}
              style={{ ...iStyleOf(), borderColor: required && !f[key] ? C.danger : C.border,
                background: required && !f[key] && f[key]==='' && f.name==='' ? C.dangerDim : C.surface }} />
          )}
        </div>
      ))}

      {/* 画像アップロード */}
      <label style={lStyleOf()}>サークル画像（任意）</label>
      <div onClick={handleImagePick} style={{
        width:"100%", borderRadius:12, border:`2px dashed ${C.border}`,
        background: f.image ? "transparent" : C.surface3,
        cursor:"pointer", overflow:"hidden",
        display:"flex", alignItems:"center", justifyContent:"center",
        minHeight: f.image ? undefined : 100, marginBottom:8 }}>
        {f.image ? (
          <img src={f.image} alt="" style={{
            width:"100%", maxHeight:240,
            objectFit: f.imageMode==="square" ? "contain" : "cover",
            display:"block" }} />
        ) : (
          <div style={{ textAlign:"center", padding:20 }}>
            <div style={{ display:"flex",justifyContent:"center",marginBottom:4,color:C.muted }}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></div>
            <div style={{ color:C.muted, fontSize:fz(12), fontWeight:600, lineHeight:1.4 }}>タップして<br/>画像を登録</div>
            <div style={{ color:C.muted, fontSize:fz(10), marginTop:4 }}>正方形または縦長で選べます</div>
          </div>
        )}
      </div>
      {f.image && (
        <div style={{ display:"flex", gap:8, marginBottom:14 }}>
          <button onClick={handleImagePick} style={{
            flex:1, padding:"8px 0", background:C.surface3, border:`1px solid ${C.border}`,
            borderRadius:8, color:C.sub, cursor:"pointer", fontSize:fz(12), fontWeight:700 }}>
            変更
          </button>
          <button onClick={() => set('image', null)} style={{
            flex:1, padding:"8px 0", background:C.dangerDim, border:`1px solid ${C.danger}44`,
            borderRadius:8, color:C.danger, cursor:"pointer", fontSize:fz(12), fontWeight:700 }}>
            削除
          </button>
        </div>
      )}
      </div>
      <div style={{ flexShrink:0, background:C.surface2,
        display:"flex", alignItems:"center", gap:8, padding:"14px 20px",
        borderTop:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"none", border:"none", color:C.accent,
          cursor:"pointer", fontSize:fz(13), fontWeight:700, padding:0, flexShrink:0 }}>
          {isNew ? "キャンセル" : "閉じる"}
        </button>
        <span style={{ flex:1, color:C.text, fontSize:fz(15), fontWeight:800, textAlign:"center" }}>
          {isNew ? "サークルを登録" : "サークルを編集"}
        </span>
        {isNew ? (
          <button onClick={() => { if(canSave) onSave(f); }} disabled={!canSave} style={{
            padding:"6px 14px", background: canSave ? C.accent : C.surface3,
            border:"none", borderRadius:8, color: canSave ? "#fff" : C.muted,
            fontSize:fz(13), fontWeight:800, cursor: canSave ? "pointer" : "not-allowed", flexShrink:0 }}>
            登録
          </button>
        ) : (
          <span style={{ display:"flex", alignItems:"center", gap:3, fontSize:fz(11), color:C.success, fontWeight:700, flexShrink:0 }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",marginRight:3,flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>即時反映</span>
        )}
      </div>
    </div>
  );
}

// サークル帳の「挨拶リストに追加 / 追加済み」ボタン（状態が変わっても高さは同じ）
const circleAddBtn = on => ({
  display:"inline-flex", alignItems:"center", gap:5, height:30, padding:"0 12px", borderRadius:8, boxSizing:"border-box",
  cursor:"pointer", fontSize:fz(12), fontWeight:700, whiteSpace:"nowrap",
  border:`1px solid ${on ? C.success + "55" : C.accent + "44"}`, background: on ? C.successDim : C.accentDim, color: on ? C.success : C.accent,
});
function GreetingTab({ greetings, setGreetings, circles, setCircles, activeEventId, isWide, onRequestCrop, sub, setSub, onNewCircle, newCircleSignal, onNewCircleDone, setLinkPopupUrl, showDetail }) {
  const [circleEdit, setCircleEdit] = useState(null);
  React.useEffect(() => {
    if (newCircleSignal) { setCircleEdit("new"); if (onNewCircleDone) onNewCircleDone(); }
  }, [newCircleSignal]);
  const [addModal, setAddModal] = useState(null);
  const [spaceInput, setSpaceInput] = useState("");
  const [memoInput, setMemoInput] = useState("");
  const [addImages, setAddImages] = useState([]); // サークル帳から追加するときの写真
  const [directInput, setDirectInput] = useState("");
  const [showDirect, setShowDirect] = useState(false);
  const [imagePreview, setImagePreview] = useState(null); // { srcs:[写真…], index, name }
  const [editModal, setEditModal] = useState(null); // {g} 編集中のgreeting
  const [editSpace, setEditSpace] = useState("");
  const [editMemo, setEditMemo] = useState("");
  const [editColor, setEditColor] = useState(EV_COLORS[0]);
  const [editImages, setEditImages] = useState([]); // 編集中の挨拶の写真（data URL の並び）
  const [greetingFilter, setGreetingFilter] = useState("all");


  const [confirmGreeting, confirmGreetingModal] = useConfirm("deleteSkip_greeting");
  const btnMode = React.useContext(ActionMode) === "button";
  const [confirmCircle, confirmCircleModal] = useConfirm("deleteSkip_circle");

  const evGreetings = useMemo(() => greetings.filter(g => g.eventId === activeEventId), [greetings, activeEventId]);
  const setEvGreetings = (newListOrFn) => {
    const newList = typeof newListOrFn === "function" ? newListOrFn(evGreetings) : newListOrFn;
    setGreetings(p => [...p.filter(g => g.eventId !== activeEventId), ...newList]);
  };
  const { handleProps: dragGreetings, cardProps: dragGreetingCard, scopeProps: greetingScopeProps } = useDragSort(evGreetings, setEvGreetings);
  const { handleProps: dragCircles, cardProps: dragCircleCard, scopeProps: circleScopeProps } = useDragSort(circles, setCircles);
  const filteredG = evGreetings.filter(g => greetingFilter==="all" ? true : greetingFilter==="done" ? g.done : !g.done);
  const gIndex = new Map(evGreetings.map((g, i) => [g.id, i]));
  const [greetPage, setGreetPage, greetOff] = usePage(filteredG.length);
  const [circPage, setCircPage, circOff] = usePage(circles.length);
  const toggle = id => setGreetings(p => p.map(g => g.id===id ? {...g, done:!g.done} : g));
  const handleDelGreeting = async (g) => {
    const cc = g.circleId != null ? circles.find(x => x.id === g.circleId) : null;
    const ok = await confirmGreeting(`「${cc ? cc.name : g.name}」を挨拶リストから外しますか？`,
      { okLabel:"外す", detail: cc ? "サークル帳には残ります" : undefined });
    if (ok) setGreetings(p => p.filter(x => x.id!==g.id));
  };
  const openGreetingEdit = g => { setEditModal(g); setEditSpace(g.space||""); setEditMemo(g.memo||""); setEditColor(g.color||EV_COLORS[0]); setEditImages(g.images||[]); };
  const handleDelCircle = async (cc) => {
    const ok = await confirmCircle(`「${cc.name}」をサークル帳から削除しますか？\n挨拶リストからも削除されます。`);
    if (ok) { setCircles(p => p.filter(x => x.id!==cc.id)); setGreetings(p => p.filter(g => g.circleId!==cc.id)); }
  };
  const addFromCircle = () => {
    if (!addModal) return;
    setGreetings(p => [...p, { id:uid(), eventId:activeEventId, circleId:addModal.circleId, name:addModal.name, space:spaceInput.trim(), done:false, memo:memoInput.trim(), color:addModal.color||EV_COLORS[0], images:addImages }]);
    setAddModal(null); setSpaceInput(""); setMemoInput(""); setAddImages([]);
  };
  const addDirect = () => {
    if (!directInput.trim()) return;
    setGreetings(p => [...p, { id:uid(), eventId:activeEventId, circleId:null, name:directInput.trim(), space:"", done:false, memo:"", color:EV_COLORS[0] }]);
    setDirectInput(""); setShowDirect(false);
  };
  const saveCircle = (data, close=true) => {
    if (circleEdit === "new") { setCircles(p => [...p, { id:uid(), ...data }]); setCircleEdit(null); }
    else setCircles(p => p.map(c => c.id===circleEdit.id ? { ...c, ...data, name: data.name.trim() ? data.name : circleEdit.name } : c));   // circleEdit: 編集画面を開いたときの物
    // 編集時はclose=falseでリアルタイム保存（閉じない）
  };

  const done = evGreetings.filter(g => g.done).length;
  const pct = evGreetings.length > 0 ? (done/evGreetings.length)*100 : 0;

  // サークル登録オーバーレイ
  const circleOverlayJsx = circleEdit !== null ? (
    <FullScreen>
    <div style={{ position:"fixed", inset:0, zIndex:9000 }}>
      <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)",
        backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)", animation:"fadeIn 0.4s ease both" }} />
      <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,4vh,48px) 12px" }}
        onClick={() => setCircleEdit(null)}>
        <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:520, maxHeight:"100%", display:"flex", flexDirection:"column", overflow:"hidden",
          background:C.surface2, borderRadius:18, border:`1px solid ${C.border}`,
          animation:"cardIn 0.65s cubic-bezier(0.25,0,0,1) both" }}>
          <CircleForm circle={circleEdit==="new" ? null : circleEdit} onSave={saveCircle} onBack={() => setCircleEdit(null)} onRequestCrop={(cfg) => { if(onRequestCrop) onRequestCrop({ src:cfg.src, onDone:(url,mode)=>{ cfg.onDone(url,mode); } }); }} />
        </div>
      </KbFit>
    </div>
    </FullScreen>
  ) : null;

  const gpad = isWide ? 22 : 12;
  // 表示している方（挨拶リスト / サークル帳）だけを組み立てる（絞り込みの切り替えなどで、見えていない方まで作らない）
  // 一覧の行の右上にはみ出す ×（ボタン式）が切れないよう、スクロールする箱の内側に余白を持たせる（カードの位置は変えない）
  const gIn = 12, gOut = gpad + 4 - gIn;
  const listView = () => (
    <div style={{ padding:`${gpad}px ${gOut}px 0`, height:"100%", display:"flex", flexDirection:"column",
      maxWidth: isWide?760:undefined, margin: isWide?"0 auto":undefined, width:"100%", boxSizing:"border-box" }}>
      {/* 進捗カード */}
      <div style={{ background:C.surface, borderRadius:14, padding:"14px 16px",
        margin:`0 ${gpad - gOut}px 12px`, border:`1px solid ${C.border}`, boxShadow:"none", flexShrink:0 }}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10 }}>
          <span style={{ color:C.text, fontWeight:800, fontSize:fz(14) }}>挨拶回りチェック</span>
          <span style={{ color:C.accent, fontWeight:800, fontSize:fz(14) }}>{done} / {evGreetings.length} 完了</span>
        </div>
        <div style={{ background:C.surface3, borderRadius:99, height:8, overflow:"hidden" }}>
          <div style={{ width:`${pct}%`, height:"100%",
            background: pct>=100 ? C.success : C.accent,
            borderRadius:99, transition:"width 0.4s ease" }} />
        </div>
      </div>



      {/* チェックリスト */}
      <PagedScroll page={greetPage} total={filteredG.length} onChange={setGreetPage} pad={[0, gIn, gpad]} style={{ flex:1, height:"auto" }}>
        {evGreetings.length===0 && (
          <div style={{ textAlign:"center", color:C.muted, padding:"44px 0" }}>
            <div style={{ display:"flex",justifyContent:"center",marginBottom:12,color:C.muted }}><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg></div>
            <p style={{ fontSize:fz(13) }}>サークル帳から挨拶リストに追加してください</p>
          </div>
        )}
        <div style={{ display:"flex", gap:6, marginBottom:10, flexShrink:0 }}>
          {[["all","全て"],["undone","未"],["done","済"]].map(([v,l]) => (
            <button key={v} onClick={() => { setGreetingFilter(v); setGreetPage(0); }} className="no-press"
              style={{ flex:1, padding:"6px 0", borderRadius:20, border:"none", cursor:"pointer",
                fontSize:fz(12), fontWeight:700,
                background: greetingFilter===v ? C.accent : C.surface3,
                color: greetingFilter===v ? "#fff" : C.sub }}>
              {l}{v==="undone"?` (${evGreetings.filter(g=>!g.done).length})`:v==="done"?` (${evGreetings.filter(g=>g.done).length})`:` (${evGreetings.length})`}
            </button>
          ))}
        </div>
        <div {...greetingScopeProps}>
        {filteredG.slice(greetOff, greetOff+PAGE_SIZE).map(g => {
          const idx = gIndex.get(g.id);
          const circle = circles.find(cc => cc.id === g.circleId);
          const gcol = circle ? (circle.color || EV_COLORS[0]) : (g.color || EV_COLORS[0]);
          return (
           <SwipeRow key={g.id} radius={14} style={{ marginBottom:10 }} onLeft={() => handleDelGreeting(g)} leftLabel="外す">
            <div {...dragGreetingCard(idx)} onClick={() => openGreetingEdit(g)} style={{
              display:"flex", alignItems:"stretch", cursor:"pointer", userSelect:"none",
              background: g.done ? C.successDim : C.surface,
              border:`1px solid ${g.done ? C.success+"44" : C.border}`,
              borderRadius:14,
              zIndex:1, position:"relative" }}>
              <DragHandle dragProps={dragGreetings(idx)} />
              <div style={{ width:3, alignSelf:"stretch", background:gcol||(g.done?C.success:C.border), flexShrink:0, margin:"8px 0", borderRadius:99 }} />
              <div style={{ flex:1, minWidth:0, display:"flex", alignItems:"center", gap:10, padding: btnMode ? "10px 20px 10px 12px" : "10px 12px" }}>
                <button onClick={e => { e.stopPropagation(); toggle(g.id); }} aria-label={g.done ? "挨拶済みを外す" : "挨拶済みにする"} style={{
                  width:26, height:26, borderRadius:7,
                  border:`2px solid ${g.done ? C.success : C.border}`,
                  background: g.done ? C.success : C.surface,
                  cursor:"pointer", padding:0, flexShrink:0,
                  display:"flex", alignItems:"center", justifyContent:"center", transition:"all 0.15s" }}>
                  {g.done && <span style={{ color:"#fff", display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg></span>}
                </button>
                <div style={{ flex:1, minWidth:0 }}>
                  {g.space && (
                    <div style={{ color:g.done?C.success:C.sub, fontSize:fz(13), fontWeight:700,
                      textDecoration:g.done?"line-through":"none", marginBottom:1 }}>
                      {g.space}
                    </div>
                  )}
                  <div style={{ display:"flex", alignItems:"center", gap:6, minWidth:0 }}>
                    <span style={{ color:g.done?C.success:C.text, fontWeight:700, fontSize:fz(14), minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
                      textDecoration:g.done?"line-through":"none", transition:"all 0.2s" }}>
                      {circle ? circle.name : g.name}
                    </span>
                    {(g.images||[]).length > 0 && <button
                      onClick={e => { e.stopPropagation(); setImagePreview({ srcs:g.images, index:0, name:circle ? circle.name : g.name }); }}
                      aria-label={`写真を見る（${g.images.length}枚）`}
                      style={{ fontSize:fz(11), fontWeight:700, color:"#c05000",
                      background:"#fff0e4", border:"1px solid #c0500055",
                      borderRadius:6, padding:"2px 7px", flexShrink:0, cursor:"pointer",
                      userSelect:"none", lineHeight:1.4, display:"inline-flex", alignItems:"center", gap:3 }}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
                      写真{g.images.length > 1 ? ` ${g.images.length}` : ""}
                    </button>}
                  </div>
                  {/* メモはそのまま1行で（長いときは …） */}
                  {g.memo && (
                    <div style={{ color:g.done?C.success:C.sub, fontSize:fz(12), marginTop:2, minWidth:0,
                      overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{g.memo}</div>
                  )}
                  {showDetail && <LinkChips circle={circle} onOpenUrl={setLinkPopupUrl} />}
                </div>
                {/* サークル帳の画像（押すと大きく見られる） */}
                {circle && circle.image && (
                  <button onClick={e => { e.stopPropagation(); setImagePreview({ srcs:[circle.image], index:0, name:circle.name }); }}
                    aria-label="サークルの画像を見る" className="no-press"
                    style={{ flexShrink:0, alignSelf:"center", padding:0, margin:0, border:"none", background:"transparent", cursor:"pointer", borderRadius:9 }}>
                    <img src={circle.image} alt="" draggable={false} style={{ display:"block", width:46, height: circle.imageMode === "rect" ? 61 : 46,
                      objectFit:"cover", borderRadius:9, border:`1px solid ${C.border}`, background:C.surface3 }} />
                  </button>
                )}
              </div>
            </div>
           </SwipeRow>
          );
        })}
        </div>
      </PagedScroll>
    </div>
  );

  const circlesView = () => (
    <div style={{ padding:`0 ${gOut}px`, height:"100%", display:"flex", flexDirection:"column",
      maxWidth: isWide?760:undefined, margin: isWide?"0 auto":undefined, width:"100%", boxSizing:"border-box" }}>

      <PagedScroll page={circPage} total={circles.length} onChange={setCircPage} pad={[gpad, gIn, gpad]} style={{ flex:1, height:"auto" }}>
        {circles.length===0 && (
          <div style={{ textAlign:"center", color:C.muted, padding:"44px 0" }}>
            <div style={{ display:"flex",justifyContent:"center",marginBottom:12,color:C.muted }}><svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></div>
            <p style={{ fontSize:fz(13) }}>サークルを登録してください</p>
          </div>
        )}
        <div {...circleScopeProps}>
        {circles.slice(circOff, circOff+PAGE_SIZE).map((cc, i) => {
          const idx = circOff + i;
          const already = evGreetings.some(g => g.circleId===cc.id);
          const col = cc.color || EV_COLORS[0];
          return (
           <SwipeRow key={cc.id} radius={14} style={{ marginBottom:10 }} onLeft={() => handleDelCircle(cc)}>
            <div {...dragCircleCard(idx)} onClick={() => setCircleEdit(cc)} style={{ background:C.surface, borderRadius:14,
              border:`1px solid ${C.border}`, cursor:"pointer", userSelect:"none",
              zIndex:1, position:"relative",
              display:"flex", alignItems:"stretch" }}>
              <DragHandle dragProps={dragCircles(idx)} />
              <div style={{ width:3, alignSelf:"stretch", background:col, flexShrink:0, margin:"8px 0", borderRadius:99 }} />
              <div style={{ flex:1, display:"flex", flexDirection:"column", padding: btnMode ? "9px 18px 9px 10px" : "9px 12px 9px 10px", gap:2 }}>
                <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                      <span style={{ color:C.text, fontWeight:700, fontSize:fz(14) }}>{cc.name}</span>
                    </div>
                    <LinkChips circle={cc} onOpenUrl={setLinkPopupUrl} />
                  </div>
                </div>
                {/* 挨拶リストへの追加 / 追加済み（押すと外す）。どちらも同じ高さのボタン */}
                <div style={{ marginTop:6 }}>
                  {already ? (
                    <button
                      onClick={e => { e.stopPropagation(); const g = greetings.find(x => x.circleId===cc.id && x.eventId===activeEventId); if(g) handleDelGreeting(g); }}
                      style={circleAddBtn(true)}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}><polyline points="20 6 9 17 4 12"/></svg>
                      挨拶リストに追加済み
                    </button>
                  ) : (
                    <button
                      onClick={e => { e.stopPropagation(); setAddModal({ circleId:cc.id, name:cc.name, color:cc.color||EV_COLORS[0] }); setSpaceInput(""); setMemoInput(""); setAddImages([]); }}
                      style={circleAddBtn(false)}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true" style={{ flexShrink:0 }}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                      挨拶リストに追加
                    </button>
                  )}
                </div>
              </div>
              {/* サークルの画像は札の右端にアイコンとして出す（押すと大きく見られる） */}
              {cc.image && (
                <button onClick={e => { e.stopPropagation(); setImagePreview({ srcs:[cc.image], index:0, name:cc.name }); }}
                  aria-label="サークルの画像を見る" className="no-press"
                  style={{ alignSelf:"center", flexShrink:0, margin: btnMode ? "0 16px 0 0" : "0 12px 0 0", padding:0, border:"none", background:"transparent", cursor:"pointer", borderRadius:9 }}>
                  <img src={cc.image} alt="" draggable={false} style={{ display:"block", width:46, height: cc.imageMode === "rect" ? 61 : 46, objectFit:"cover", borderRadius:9,
                    border:`1px solid ${C.border}`, background:C.surface3 }} />
                </button>
              )}
            </div>
           </SwipeRow>
          );
        })}
        </div>
      </PagedScroll>
    </div>
  );

  return (
    <div style={{ height:"100%", display:"flex", flexDirection:"column",
      maxWidth: isWide?760:undefined, margin: isWide?"0 auto":undefined, width:"100%",
      position:"relative" }}>
      {circleOverlayJsx}
      {imagePreview && <PhotoViewer {...imagePreview} onClose={() => setImagePreview(null)} />}
      {confirmGreetingModal}
      {confirmCircleModal}
      {/* スペース番号入力シート */}
      {addModal && (
        <KbFit pad={null} style={{ zIndex:50, display:"flex", alignItems:"flex-end", justifyContent:"center" }}
          onClick={() => setAddModal(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            width:"100%", maxHeight:"100%", display:"flex", flexDirection:"column", overflow:"hidden", boxSizing:"border-box",
            background:C.surface, borderRadius:"18px 18px 0 0", borderTop:`1px solid ${C.border}`,
            animation:"cardIn 0.35s cubic-bezier(0.25,0,0,1) both" }}>
            <div style={{ flex:"1 1 auto", minHeight:0, overflowY:"auto", padding:"20px 20px 4px" }}>
            <div style={{ color:C.text, fontWeight:800, fontSize:fz(15), marginBottom:4 }}>{addModal.name}</div>
            <div style={{ color:C.muted, fontSize:fz(12), marginBottom:14 }}>スペース番号を入力して挨拶リストに追加します</div>
            <label style={lStyleOf()}>スペース番号（任意）</label>
            <input value={spaceInput} onChange={e => setSpaceInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !(e.nativeEvent && e.nativeEvent.isComposing) && e.keyCode !== 229) addFromCircle(); }}
              placeholder="例: 東3-12b" autoFocus
              style={{ ...iStyleOf(), marginBottom:12 }} />
            <label style={lStyleOf()}>メモ（任意）</label>
            <textarea value={memoInput} onChange={e => setMemoInput(e.target.value)}
              placeholder="渡すもの、一言メモなど"
              style={{ ...iStyleOf(), marginBottom:12, resize:"none", height:72, fontFamily:"inherit" }} />
            <label style={lStyleOf()}>写真（任意）</label>
            <GreetPhotoField images={addImages} setImages={setAddImages} />
            </div>
            <div style={{ flexShrink:0, display:"flex", gap:8, padding:"10px 20px 28px" }}>
              <button onClick={addFromCircle} style={{ flex:2, padding:12,
                background:C.accent, border:"none", borderRadius:11,
                color:"#fff", cursor:"pointer", fontWeight:800, fontSize:fz(14) }}>追加する</button>
              <button onClick={() => setAddModal(null)} style={{ flex:1, padding:12,
                background:C.surface3, border:`1px solid ${C.border}`, borderRadius:11,
                color:C.sub, cursor:"pointer", fontWeight:700, fontSize:fz(13) }}>キャンセル</button>
            </div>
          </div>
        </KbFit>
      )}

      {/* 編集シート */}
      {editModal && (
        <KbFit pad={null} style={{ zIndex:50, display:"flex", alignItems:"flex-end", justifyContent:"center" }}
          onClick={() => setEditModal(null)}>
          <div onClick={e => e.stopPropagation()} style={{
            width:"100%", maxHeight:"100%", display:"flex", flexDirection:"column", overflow:"hidden", boxSizing:"border-box",
            background:C.surface, borderRadius:"18px 18px 0 0", borderTop:`1px solid ${C.border}`,
            animation:"cardIn 0.35s cubic-bezier(0.25,0,0,1) both" }}>
            {/* 中身だけスクロールし、保存・キャンセルは常に下に見せる（低い画面でも押せる） */}
            <div style={{ flex:"1 1 auto", minHeight:0, overflowY:"auto", padding:"20px 20px 4px" }}>
            <div style={{ color:C.text, fontWeight:800, fontSize:fz(15), marginBottom:14 }}>{editModal.name}</div>
            <label style={lStyleOf()}>スペース番号</label>
            <input value={editSpace} onChange={e => setEditSpace(e.target.value)}
              placeholder="例: 東3-12b"
              style={{ ...iStyleOf(), marginBottom:12 }} />
            <label style={lStyleOf()}>メモ</label>
            <textarea value={editMemo} onChange={e => setEditMemo(e.target.value)}
              placeholder="渡すもの、一言メモなど"
              style={{ ...iStyleOf(), marginBottom:12, resize:"none", height:90, fontFamily:"inherit" }} />
            <label style={lStyleOf()}>写真</label>
            <GreetPhotoField images={editImages} setImages={setEditImages} />
            </div>
            <div style={{ flexShrink:0, display:"flex", gap:8, padding:"10px 20px 28px" }}>
              <button onClick={() => {
                setGreetings(p => p.map(g => g.id===editModal.id ? {...g, space:editSpace.trim(), memo:editMemo.trim(), images:editImages} : g));
                setEditModal(null);
              }} style={{ flex:2, padding:12, background:C.accent, border:"none", borderRadius:11,
                color:"#fff", cursor:"pointer", fontWeight:800, fontSize:fz(14) }}>保存</button>
              <button onClick={() => setEditModal(null)} style={{ flex:1, padding:12,
                background:C.surface3, border:`1px solid ${C.border}`, borderRadius:11,
                color:C.sub, cursor:"pointer", fontWeight:700, fontSize:fz(13) }}>キャンセル</button>
            </div>
          </div>
        </KbFit>
      )}
      <div style={{ flex:1, overflowY:"auto" }}>
        {sub === "list" ? listView() : circlesView()}
      </div>
    </div>
  );
}

// ── TIPS TAB ────────────────────────────────────────────────
function TipsTab({ isWide }) {
  const tips = [
    { title:"お釣りの出し方", icon:<IcoMoney size={20}/>, items:[
      "1000円受け取り → 800円の場合\n　お釣り200円（100円×2枚）",
      "釣り銭準備の目安\n　100円 × 20枚\n　500円 × 10枚\n　1000円 × 5枚",
    ]},
    { title:"混雑対策", icon:<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 17l9-13 9 13"/><path d="M2 17h20"/><path d="M10 17v-4h4v4"/></svg>, items:[
      "サークル内で役割分担\n　販売担当 ／ お金管理担当",
      "よく売れる商品をすぐ取り出せる場所に",
      "名刺・既刊リストを手前に置く",
    ]},
    { title:"価格設定ガイド", icon:<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21h6M12 3a6 6 0 0 1 6 6c0 2.22-1.21 4.16-3 5.2V18H9v-3.8C7.21 13.16 6 11.22 6 9a6 6 0 0 1 6-6z"/></svg>, items:[
      "コピー本（20P以下）: 100〜300円",
      "薄い本（20〜50P）: 300〜700円",
      "厚め（50P〜）: 500〜1500円",
      "グッズ: 300〜1000円が目安",
    ]},
    { title:"頒布開始チェック", icon:<IcoCheck size={20}/>, items:[
      "□ 釣り銭の準備",
      "□ 商品の値段シール",
      "□ お品書き・ポスター設置",
      "□ 袋・包装の用意",
      "□ iPad / スマホの充電100%",
    ]},
  ];
  return (
    <div style={{ padding: isWide?22:12, overflowY:"auto", height:"100%",
      display: isWide?"grid":"block",
      gridTemplateColumns: isWide?"1fr 1fr":undefined,
      gap: isWide?14:undefined, alignContent:"start" }}>
      {!isWide && <STitle><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 21h6M12 3a6 6 0 0 1 6 6c0 2.22-1.21 4.16-3 5.2V18H9v-3.8C7.21 13.16 6 11.22 6 9a6 6 0 0 1 6-6z"/></svg> お役立ち情報</STitle>}
      {tips.map((t,i) => (
        <div key={i} style={{ background:C.surface, borderRadius:14, padding:16,
          marginBottom: isWide?0:12, border:`1px solid ${C.border}`,
          boxShadow:"0 1px 3px #00000008" }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:10 }}>
            <span style={{ fontSize:fz(20), display:"inline-flex", alignItems:"center" }}>{t.icon}</span>
            <h3 style={{ color:C.text, margin:0, fontSize:fz(13), fontWeight:800 }}>{t.title}</h3>
          </div>
          {t.items.map((c,j) => (
            <div key={j} style={{ background:C.surface3, borderRadius:8,
              padding:"8px 11px", marginBottom:5, color:C.sub,
              fontSize:fz(12), lineHeight:1.7, whiteSpace:"pre-line" }}>{c}</div>
          ))}
        </div>
      ))}
    </div>
  );
}

// ── NAVIGATION ──────────────────────────────────────────────
// iPad 横向き: 左の縦タブ（アイコン＋名前）
function TabRail({ tabs, active, onChange, disabled }) {
  return (
    <div style={{ width:84, flexShrink:0, background:C.surface, borderRight:`1px solid ${C.border}`,
      display:"flex", flexDirection:"column", alignItems:"center", padding:"10px 0", gap:4,
      opacity: disabled ? 0.4 : 1, pointerEvents: disabled ? "none" : "auto", transition:"opacity 0.2s" }}>
      {tabs.map(t => (
        <button key={t.id} {...tabTapProps(() => onChange(t.id), active===t.id)} className="no-press" style={{
          width:68, padding:"10px 0 9px", borderRadius:12, border:"none", cursor:"pointer",
          display:"flex", flexDirection:"column", alignItems:"center", gap:4,
          background: active===t.id ? C.accent : "transparent",
          color: active===t.id ? "#fff" : C.muted,
          fontSize:fz(11), fontWeight:800, letterSpacing:"0.02em" }}>
          <span style={{ display:"flex", lineHeight:1 }}>{t.icon}</span>
          {t.label}
        </button>
      ))}
    </div>
  );
}
function Sidebar({ tabs, active, onChange, totalRevenue, txCount, disabled }) {
  return (
    <div style={{ width:192, flexShrink:0, background:C.surface,
      borderRight:`1px solid ${C.border}`, display:"flex", flexDirection:"column",
      boxShadow:"none" }}>
      <div style={{ padding:"22px 18px 16px", borderBottom:`1px solid ${C.border}` }}>
        <h1 style={{ margin:0, fontSize:fz(15), fontWeight:800, color:C.text }}>頒布レジ</h1>
        <p style={{ margin:"4px 0 0", fontSize:fz(10), color:C.muted, letterSpacing:"0.1em" }}>DOUJIN EVENT POS</p>
      </div>
      <nav style={{ flex:1, padding:"10px 8px", opacity: disabled ? 0.4 : 1, pointerEvents: disabled ? "none" : "auto", transition:"opacity 0.2s" }}>
        {tabs.map(t => (
          <button key={t.id} {...tabTapProps(() => onChange(t.id), active===t.id)} style={{
            width:"100%", display:"flex", alignItems:"center", gap:10,
            padding:"11px 12px", borderRadius:10, border:"none",
            background: active===t.id ? C.accentSoft : "transparent",
            color: active===t.id ? C.accent : C.sub,
            cursor:"pointer", fontSize:fz(13), fontWeight:700,
            marginBottom:2, transition:"all 0.15s", textAlign:"left" }}>
            {t.label}
          </button>
        ))}
      </nav>
      <div style={{ padding:"14px 16px", borderTop:`1px solid ${C.border}` }}>
        <div style={{ color:C.muted, fontSize:fz(10), letterSpacing:"0.1em", marginBottom:5 }}>本日の売上</div>
        <div style={{ color:C.accent, fontSize:fz(20), fontWeight:800 }}>{fmt(totalRevenue)}</div>
        <div style={{ color:C.muted, fontSize:fz(11), marginTop:2 }}>{txCount}件の取引</div>
      </div>
    </div>
  );
}

function TabBar({ tabs, active, onChange, disabled, large }) {
  return (
    <div style={{ padding: large ? "8px 20px 12px" : "6px 10px 10px", background:C.bg, flexShrink:0, opacity: disabled ? 0.4 : 1, pointerEvents: disabled ? "none" : "auto", transition:"opacity 0.2s" }}>
      <div style={{ display:"flex", background:C.surface, borderRadius:13, maxWidth: large ? 640 : undefined, margin: large ? "0 auto" : undefined,
        padding:4, gap:2, boxShadow:"0 2px 10px #00000018" }}>
        {tabs.map(t => (
          <button key={t.id} {...tabTapProps(() => onChange(t.id), active===t.id)} className="no-press" style={{
            flex:1, padding: large ? "10px 2px 11px" : "8px 2px 9px", borderRadius:10,
            background: active===t.id ? C.accent : "transparent",
            border:"none", color: active===t.id ? "#fff" : C.muted,
            fontSize:fz(11), fontWeight:800, letterSpacing:"0.02em",
            cursor:"pointer",
            display:"flex", flexDirection:"column", alignItems:"center", gap:2 }}>
            {t.icon && <span style={{ fontSize:fz(15), lineHeight:1 }}>{t.icon}</span>}
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const INIT_GREETINGS = [];
const INIT_CIRCLES = [];

// ── EVENT COLORS ─────────────────────────────────────────────
const EV_COLORS = ["#2a47a0","#b83030","#26733f","#b06010","#7030a0","#106080","#803060","#405040"];
// 開催日・申込締切・入稿締切の見出し: カレンダーの印と同じ形（薄いイベントの色の地に、左に細い線。左の角は丸めない）
const calKindTag = (color, textColor) => {
  const c = color || EV_COLORS[0];
  return { width:"fit-content", maxWidth:"100%", boxSizing:"border-box", background:c + "18", borderLeft:`2px solid ${c}`,
    borderRadius:"0 3px 3px 0", padding:"0 6px 0 5px", color:textColor || c };
};
const fmtDate = (s) => {
  if (!s) return null;
  const d = new Date(s + "T00:00:00");
  return `${d.getMonth()+1}/${d.getDate()}`;
};
// カレンダーで押した日を、既にあるイベントに入れる（開催日・申込締切は置き換え。入稿締切は日付が空いている欄、なければ新しい欄に）
const withEventDate = (ev, kind, date) => {
  if (kind === "event") return { ...ev, date };
  if (kind === "app") return { ...ev, appDeadline: date };
  const sds = ev.submitDeadlines || [];
  const empty = sds.findIndex(x => !x.date);
  if (empty >= 0) return { ...ev, submitDeadlines: sds.map((x, i) => i === empty ? { ...x, date } : x) };
  return { ...ev, submitDeadlines: [...sds, { id: uid(), label: `入稿締切${sds.length + 1}`, date }] };
};
const fmtDateFull = (s) => {
  if (!s) return null;
  const d = new Date(s + "T00:00:00");
  return `${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`;
};
const daysDiff = (s) => {
  if (!s) return null;
  const d = new Date(s + "T00:00:00");
  const now = new Date(); now.setHours(0,0,0,0);
  return Math.round((d - now) / 86400000);
};

// ── EVENT FORM ────────────────────────────────────────────────
// 日付を消すボタン: 欄の右端の高さいっぱいを押せる範囲にして、灰色の丸の中の × で見せる
function DateClearButton({ onClick }) {
  return (
    <button type="button" aria-label="日付を消す" onClick={e => { e.preventDefault(); e.stopPropagation(); onClick(); }}
      style={{ position:"absolute", right:0, top:0, bottom:0, width:44, margin:0, padding:0,
        background:"none", border:"none", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" }}>
      <span style={{ width:22, height:22, borderRadius:"50%", background:C.muted, color:"#fff",
        display:"flex", alignItems:"center", justifyContent:"center" }}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </span>
    </button>
  );
}

// ── カレンダーに追加 ──
// 開催日・申込締切・入稿締切のうち日付のあるものを、1日の予定にする
function calEntriesOf(f) {
  const name = (f.name || "").trim() || "イベント";
  const list = [];
  if (f.date) list.push({ key:"date", kind:"開催日", title:name, date:f.date });
  if (f.appDeadline) list.push({ key:"app", kind:"申込締切", title:`申込締切（${name}）`, date:f.appDeadline });
  [{ label:f.submitDeadline0Label, date:f.submitDeadline0Date }, ...(f.submitDeadlines || [])].forEach((sd, i) => {
    const label = sd.label || `入稿締切${i + 1}`;
    if (sd.date) list.push({ key:`sd${i}`, kind:label, title:`${label}（${name}）`, date:sd.date });
  });
  return list;
}
const calYmd = s => s.replace(/-/g, "");
const calNextDay = s => { const d = new Date(s + "T00:00:00"); d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`; };
// iPhone・iPad・Mac のカレンダーが読むファイル（.ics）の中身
function icsOf(entries, uidBase) {
  const esc = t => String(t).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const enc = new TextEncoder();
  const fold = line => {            // 1行は75バイトまで。超えたら折り返す
    const parts = []; let cur = "", limit = 75;
    for (const ch of line) { if (enc.encode(cur + ch).length > limit) { parts.push(cur); cur = ch; limit = 74; } else cur += ch; }
    parts.push(cur); return parts.join("\r\n ");
  };
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//hanpu//JA", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  entries.forEach(e => lines.push("BEGIN:VEVENT", `UID:${uidBase}-${e.key}-${calYmd(e.date)}@hanpu`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${calYmd(e.date)}`, `DTEND;VALUE=DATE:${calNextDay(e.date)}`, `SUMMARY:${esc(e.title)}`, "END:VEVENT"));
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
const googleCalUrl = e => `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(e.title)}&dates=${calYmd(e.date)}/${calNextDay(e.date)}`;
const deviceKind = () => {
  const ua = navigator.userAgent || "";
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Macintosh/.test(ua)) return "Mac";
  return "";
};
// iPhone・iPad: 共有の画面を出す（そこで「カレンダー」を選ぶと追加の画面になる）。ほかは .ics ファイルを保存する
async function addToDeviceCalendar(entries, name, uidBase) {
  const text = icsOf(entries, uidBase);
  const fileName = `${safeFileName(name) || "event"}.ics`;
  const dev = deviceKind();
  if ((dev === "iPhone" || dev === "iPad") && navigator.canShare && navigator.share) {
    try {
      const file = new File([text], fileName, { type:"text/calendar" });
      if (navigator.canShare({ files:[file] })) { await navigator.share({ files:[file] }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
  }
  saveTextFile(fileName, text, "text/calendar;charset=utf-8");
}

function EventForm({ event, allEvents, onSave, onEdit, onBack, isEditing, onExport, onImport }) {
  const isNew = !isEditing;
  const usedColors = allEvents.filter(e => e.id !== event?.id).map(e => e.color);
  const defaultColor = EV_COLORS.find(c => !usedColors.includes(c)) || EV_COLORS[0];
  const firstSD = (event?.submitDeadlines||[])[0];
  const restSDs = (event?.submitDeadlines||[]).slice(1);
  const [f, setF] = useState({
    name: event?.name || "",
    color: event?.color || defaultColor,
    date: event?.date || "",
    appDeadline: event?.appDeadline || "",
    submitDeadline0Label: firstSD?.label || "入稿締切1",
    submitDeadline0Date: firstSD?.date || "",
    submitDeadlines: restSDs,
  });
  const set = (k, v) => setF(p => {
    const next = { ...p, [k]: v };
    if (isEditing && onEdit) {
      const sd0 = { id: "__first__", label: next.submitDeadline0Label||"入稿締切1", date: next.submitDeadline0Date||"" };
      const allSD = [sd0, ...next.submitDeadlines].filter(s => s.date || (s.label && s.label !== "入稿締切1"));
      onEdit({ name:next.name, color:next.color, date:next.date, appDeadline:next.appDeadline, submitDeadlines:allSD });
    }
    return next;
  });
  const canSave = f.name.trim();
  const buildSave = () => {
    const sd0 = { id: uid(), label: f.submitDeadline0Label||"入稿締切1", date: f.submitDeadline0Date||"" };
    const allSD = [sd0, ...f.submitDeadlines].filter(s => s.date || (s.label && s.label !== "入稿締切1"));
    return { name:f.name, color:f.color, date:f.date, appDeadline:f.appDeadline, submitDeadlines:allSD };
  };

  const addSubmit = () => setF(p => {
    const next = { ...p, submitDeadlines: [...p.submitDeadlines, { id: uid(), label: `入稿締切${p.submitDeadlines.length+2}`, date: "" }] };
    return next;
  });
  const setSubmit = (id, key, val) => setF(p => {
    const next = { ...p, submitDeadlines: p.submitDeadlines.map(s => s.id===id ? {...s,[key]:val} : s) };
    if (isEditing && onEdit) {
      const sd0 = { id:"__first__", label:next.submitDeadline0Label||"入稿締切1", date:next.submitDeadline0Date||"" };
      const allSD = [sd0, ...next.submitDeadlines].filter(s => s.date || (s.label && s.label !== "入稿締切1"));
      onEdit({ name:next.name, color:next.color, date:next.date, appDeadline:next.appDeadline, submitDeadlines:allSD });
    }
    return next;
  });
  const removeSubmit = (id) => setF(p => {
    const next = { ...p, submitDeadlines: p.submitDeadlines.filter(s => s.id!==id) };
    if (isEditing && onEdit) {
      const sd0 = { id:"__first__", label:next.submitDeadline0Label||"入稿締切1", date:next.submitDeadline0Date||"" };
      const allSD = [sd0, ...next.submitDeadlines].filter(s => s.date || (s.label && s.label !== "入稿締切1"));
      onEdit({ name:next.name, color:next.color, date:next.date, appDeadline:next.appDeadline, submitDeadlines:allSD });
    }
    return next;
  });
  // 一番上の締切を消す: 2番目以降があれば繰り上げ、無ければ空に戻す
  const removeFirstSubmit = () => setF(p => {
    const [head, ...rest] = p.submitDeadlines;
    const next = head
      ? { ...p, submitDeadline0Label: head.label || "入稿締切1", submitDeadline0Date: head.date || "", submitDeadlines: rest }
      : { ...p, submitDeadline0Label: "入稿締切1", submitDeadline0Date: "" };
    if (isEditing && onEdit) {
      const sd0 = { id:"__first__", label:next.submitDeadline0Label||"入稿締切1", date:next.submitDeadline0Date||"" };
      const allSD = [sd0, ...next.submitDeadlines].filter(s => s.date || (s.label && s.label !== "入稿締切1"));
      onEdit({ name:next.name, color:next.color, date:next.date, appDeadline:next.appDeadline, submitDeadlines:allSD });
    }
    return next;
  });
  const [confirmDl, confirmDlModal] = useConfirm("deleteSkip_deadline");
  const [calPick, setCalPick] = useState(false); // Google カレンダー: どの日付を入れるかを選んでいるか
  const swipeMode = React.useContext(ActionMode) !== "button";
  const handleDelDeadline = async (s, isFirst, label) => {
    const ok = await confirmDl(`「${label || "入稿締切"}」を削除しますか？`);
    if (!ok) return;
    if (isFirst) removeFirstSubmit(); else removeSubmit(s.id);
  };

  const dStyle = {
    ...iStyleOf(),
    WebkitAppearance:"none", appearance:"none",
    padding:"13px 36px 13px 12px", minWidth:0, width:"100%",
    minHeight:46, boxSizing:"border-box", display:"block",
    background:C.accentDim, border:`1.5px solid ${C.accent}55`,
    color:C.text, marginBottom:0, fontSize:fz(14), fontWeight:500,
  };

  return (
    <div style={{ display:"flex", flexDirection:"column", flex:1, minHeight:0 }}>
      {confirmDlModal}
      <div style={{ flex:1, overflowY:"auto", overflowX:"hidden", padding:"16px 14px 0", boxSizing:"border-box" }}>
        <label style={lStyleOf()}>イベント名 <span style={{ color:C.danger }}>*必須</span></label>
        <input value={f.name} onChange={e => set("name", e.target.value)} placeholder="例: コミケ000"
          onFocus={e => e.target.select()} style={{ ...iStyleOf(), borderColor: !f.name.trim() ? C.danger+"88" : C.border }} />

        <label style={lStyleOf()}>カラー</label>
        <div style={{ display:"flex", gap:8, flexWrap:"wrap", marginBottom:18 }}>
          {EV_COLORS.map(col => (
            <button key={col} onClick={() => set("color", col)} style={{
              width:32, height:32, borderRadius:"50%", background:col, border:"none",
              cursor:"pointer", outline: f.color===col ? `3px solid ${col}` : "none",
              outlineOffset:3, boxShadow: f.color===col ? "0 0 0 2px #fff" : "none",
              transition:"all 0.12s" }} />
          ))}
        </div>

        <div style={{ display:"flex", gap:8, marginBottom:14 }}>
          <div style={{ flex:1, minWidth:0 }}>
            <label style={{...lStyleOf(), display:"flex", alignItems:"center", marginBottom:5}}>開催日<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2.5" style={{marginLeft:4,flexShrink:0,verticalAlign:"middle"}}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></label>
            <div style={{ position:"relative" }}>
              <input type="date" value={f.date} onChange={e => set("date", e.target.value)}
                style={{ ...dStyle, paddingRight: f.date ? 52 : 36 }} />
              {f.date
                ? <DateClearButton onClick={() => set("date","")} />
                : <div style={{ position:"absolute", right:9, top:"50%", transform:"translateY(-50%)", pointerEvents:"none" }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2">
                      <rect x="3" y="4" width="18" height="18" rx="2"/>
                      <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
                      <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                  </div>}
            </div>
          </div>
          <div style={{ flex:1, minWidth:0 }}>
            <label style={{...lStyleOf(), display:"flex", alignItems:"center", marginBottom:5}}>申込締切<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2.5" style={{marginLeft:4,flexShrink:0,verticalAlign:"middle"}}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></label>
            <div style={{ position:"relative" }}>
              <input type="date" value={f.appDeadline} onChange={e => set("appDeadline", e.target.value)}
                style={{ ...dStyle, paddingRight: f.appDeadline ? 52 : 36 }} />
              {f.appDeadline
                ? <DateClearButton onClick={() => set("appDeadline","")} />
                : <div style={{ position:"absolute", right:9, top:"50%", transform:"translateY(-50%)", pointerEvents:"none" }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2">
                      <rect x="3" y="4" width="18" height="18" rx="2"/>
                      <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
                      <line x1="3" y1="10" x2="21" y2="10"/>
                    </svg>
                  </div>}
            </div>
          </div>
        </div>

        {/* 入稿締切: 1件ずつを1枚の札にする（名前と日付をひとまとめにして、どこを横にずらせばよいか分かるように） */}
        <div style={{ marginBottom:14 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom: swipeMode ? 6 : 14 }}>
            <label style={{ ...lStyleOf(), marginBottom:0 }}>入稿締切</label>
            <span style={{ flex:1, minWidth:0, color:C.muted, fontSize:fz(10), fontWeight:500, whiteSpace:"nowrap" }}>{swipeMode ? "スワイプで削除" : ""}</span>
            <button onClick={addSubmit} style={{ background:C.accentSoft, border:`1px solid ${C.accent}44`, borderRadius:8,
              color:C.accent, cursor:"pointer", fontSize:fz(12), fontWeight:700, padding:"3px 10px" }}>＋ 追加</button>
          </div>
          {[{ id:"__first__", label: f.submitDeadline0Label, date: f.submitDeadline0Date||"" }, ...f.submitDeadlines].map((s, i) => {
            const isFirst = s.id === "__first__";
            const labelVal = isFirst ? f.submitDeadline0Label : s.label;
            const dateVal = isFirst ? f.submitDeadline0Date||"" : s.date;
            return (
              <SwipeRow key={s.id} radius={10} style={{ marginBottom: swipeMode ? 8 : 12 }}
                onLeft={!isFirst || f.submitDeadlines.length > 0 || (labelVal && labelVal !== "入稿締切1") || !!dateVal
                  ? () => handleDelDeadline(s, isFirst, labelVal) : undefined}>
                {/* 高さは日付欄の上下の余白で決める（開催日の欄と同じ）。名前の欄はそれに合わせて伸びる */}
                <div style={{ display:"flex", minHeight:46, boxSizing:"border-box", borderRadius:10, overflow:"hidden",
                  border:`1px solid ${C.border}`, background:C.surface }}>
                  <input value={labelVal} onChange={e => isFirst ? set("submitDeadline0Label", e.target.value) : setSubmit(s.id,"label",e.target.value)}
                    placeholder={`入稿締切${i+1}`}
                    onFocus={e => e.target.select()}
                    style={{ flex:"1 1 0", minWidth:0, margin:0, padding:"0 12px", boxSizing:"border-box",
                      border:"none", borderRadius:0, outline:"none", background:"transparent", color:C.text, fontSize:fz(13) }} />
                  <div style={{ flex:"1 1 0", minWidth:0, position:"relative", background:C.accentDim, borderLeft:`1px solid ${C.border}` }}>
                    <input type="date" value={s.date} onChange={e => isFirst ? set("submitDeadline0Date", e.target.value) : setSubmit(s.id,"date",e.target.value)}
                      style={{ WebkitAppearance:"none", appearance:"none", display:"block", width:"100%", minHeight:"100%", minWidth:0,
                        margin:0, padding:`13px ${dateVal ? 44 : 28}px 13px 11px`, boxSizing:"border-box",
                        border:"none", borderRadius:0, outline:"none", background:"transparent",
                        color:C.text, fontSize:fz(14), fontWeight:500 }} />
                    {dateVal
                      ? <DateClearButton onClick={() => isFirst ? set("submitDeadline0Date","") : setSubmit(s.id,"date","")} />
                      : <div style={{ position:"absolute", right:9, top:"50%", transform:"translateY(-50%)", pointerEvents:"none" }}>
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2">
                            <rect x="3" y="4" width="18" height="18" rx="2"/>
                            <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
                            <line x1="3" y1="10" x2="21" y2="10"/>
                          </svg>
                        </div>}
                  </div>
                </div>
              </SwipeRow>
            );
          })}
        </div>
        {(() => {
          // カレンダーに追加（日付が1つでもあるときだけ出す）。Google は1件ずつ開く（2件以上なら選んでもらう）
          const ents = calEntriesOf(f);
          if (!ents.length) return null;
          const dev = deviceKind();
          const btn = { flex:"1 1 0", minWidth:0, height:44, borderRadius:12, cursor:"pointer", padding:"0 8px", boxSizing:"border-box",
            border:`1px solid ${C.accent}55`, background:C.accentDim, color:C.accent, whiteSpace:"nowrap",
            fontSize:fz(13), fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center", gap:6 };
          const openG = e => openUrl(googleCalUrl(e));
          const md = v => { const [y, m, d] = v.split("-"); return `${y}/${Number(m)}/${Number(d)}`; };
          return (
            <div style={{ marginBottom:14 }}>
              <label style={{ ...lStyleOf(), marginBottom:6 }}>カレンダーに追加</label>
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={() => addToDeviceCalendar(ents, f.name, event?.id ?? "new")} style={btn}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" style={{ flexShrink:0 }}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                  {dev ? `${dev} のカレンダー` : "カレンダーのファイル"}
                </button>
                <button onClick={() => ents.length === 1 ? openG(ents[0]) : setCalPick(o => !o)} aria-expanded={calPick}
                  style={{ ...btn, ...(calPick ? { background:C.accentSoft } : null) }}>
                  Google カレンダー
                </button>
              </div>
              {calPick && ents.length > 1 && (
                <div style={{ marginTop:8, display:"flex", flexDirection:"column", gap:6 }}>
                  {ents.map(e => (
                    <button key={e.key} onClick={() => openG(e)} style={{ display:"flex", alignItems:"center", gap:10, minHeight:44, padding:"0 14px",
                      borderRadius:12, border:`1px solid ${C.border}`, background:C.surface, color:C.text, cursor:"pointer", textAlign:"left" }}>
                      <span style={{ fontSize:fz(13), fontWeight:800, flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{e.kind}</span>
                      <span style={{ fontSize:fz(13), color:C.sub, fontWeight:600 }}>{md(e.date)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        {(isEditing ? onExport : onImport) && (
          <button onClick={isEditing ? onExport : onImport} style={{ width:"100%", height:44, borderRadius:12, cursor:"pointer",
            border:`1px solid ${C.border}`, background:C.surface, color:C.text, fontSize:fz(13), fontWeight:700,
            display:"flex", alignItems:"center", justifyContent:"center", gap:6, marginBottom:4 }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {isEditing ? <><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 21h14"/></> : <><path d="M12 15V3"/><path d="M7 8l5-5 5 5"/><path d="M5 21h14"/></>}
            </svg>
            {isEditing ? "このイベントを書き出す" : "ファイルから読み込む"}
          </button>
        )}
        <div style={{ height:16 }} />
      </div>
      <div style={{ flexShrink:0, background:C.surface2, display:"flex", alignItems:"center",
        gap:8, padding:"14px 20px", borderTop:`1px solid ${C.border}` }}>
        <button onClick={onBack} style={{ background:"none", border:"none", color:C.accent,
          cursor:"pointer", fontSize:fz(13), fontWeight:700, padding:0, flexShrink:0 }}>
          {isNew ? "キャンセル" : "閉じる"}
        </button>
        <span style={{ flex:1, color:C.text, fontSize:fz(15), fontWeight:800, textAlign:"center" }}>
          {isNew ? "イベントを作成" : "イベントを編集"}
        </span>
        {isNew ? (
          <button onClick={() => { if(canSave) onSave(buildSave()); }} disabled={!canSave} style={{
            padding:"6px 14px", background: canSave ? C.accent : C.surface3,
            border:"none", borderRadius:8, color: canSave ? "#fff" : C.muted,
            fontSize:fz(13), fontWeight:800, cursor: canSave ? "pointer" : "not-allowed", flexShrink:0 }}>
            作成
          </button>
        ) : (
          <span style={{ display:"flex", alignItems:"center", gap:3, fontSize:fz(11), color:C.success, fontWeight:700, flexShrink:0 }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" style={{display:"inline",verticalAlign:"middle",marginRight:3,flexShrink:0}}><polyline points="20 6 9 17 4 12"/></svg>即時反映</span>
        )}
      </div>
    </div>
  );
}

// ── EVENTS CALENDAR VIEW ──────────────────────────────────────
// onSetEventDate(id, kind, date): 既にあるイベントに、カレンダーで押した日を入れる（kind: "event" 開催日 / "app" 申込締切 / "submit" 入稿締切）
// 日本の祝日（今の決まり）。y 年 m 月（0 始まり）の祝日の日付の集まりを返す
const holidayCache = new Map();
function getHolidays(y, m) {
  if (!holidayCache.has(y)) {
    const days = new Set(), key = d => d.getMonth() * 100 + d.getDate(), at = (mo, d) => new Date(y, mo, d);
    const nth = (mo, n) => at(mo, 1 + (8 - at(mo, 1).getDay()) % 7 + (n - 1) * 7);   // その月の n 回目の月曜日
    const sun = base => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));   // 春分・秋分の日（2099 年まで合う）
    const list = [at(0, 1), nth(0, 2), at(1, 11), at(1, 23), at(2, sun(20.8431)), at(3, 29), at(4, 3), at(4, 4), at(4, 5), nth(6, 3), at(7, 11), nth(8, 3), at(8, sun(23.2488)), nth(9, 2), at(10, 3), at(10, 23)];
    list.forEach(d => days.add(key(d)));
    list.forEach(d => {
      if (d.getDay() === 0) { const n = new Date(d); do n.setDate(n.getDate() + 1); while (days.has(key(n))); days.add(key(n)); }   // 振替休日
      const mid = new Date(d), end = new Date(d); mid.setDate(d.getDate() + 1); end.setDate(d.getDate() + 2);
      if (list.some(x => key(x) === key(end)) && !days.has(key(mid)) && mid.getDay() !== 0) days.add(key(mid));   // 祝日にはさまれた日
    });
    holidayCache.set(y, days);
  }
  return new Set([...holidayCache.get(y)].filter(k => Math.floor(k / 100) === m).map(k => k % 100));
}
function EventsCalendar({ events, calendarType, isWide, onAddOnDate, onSetEventDate }) {
  const today = new Date(); today.setHours(0,0,0,0);
  const [viewDate, setViewDate] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(null); // "YYYY-MM-DD" | null
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [pickerYear, setPickerYear] = useState(today.getFullYear());
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [snapping, setSnapping] = useState(false);
  const swipeStartX = useRef(null);
  const carouselRef = useRef(null);
  const [pickOpen, setPickOpen] = useState(false); // 日付を押したときの「既存のイベント」の一覧を出しているか
  const [pickEv, setPickEv] = useState(null);      // 開催日・締切のどれにするかを選んでいるイベント
  const [confirmSet, confirmSetModal] = useConfirm("overwriteSkip_eventDate");
  useEffect(() => { setPickOpen(false); setPickEv(null); }, [selectedDate]);

  // 全イベントの日付リストを収集
  const dateMark = useMemo(() => {
    const dm = {};
    events.forEach(ev => {
      if (ev.hiddenInCalendar) return;
      const mark = (d, kind) => {
        if (!d) return;
        if (!dm[d]) dm[d] = [];
        dm[d].push({ color: ev.color || EV_COLORS[0], kind, label: ev.name });
      };
      mark(ev.date, "event");
      mark(ev.appDeadline, "app");
      (ev.submitDeadlines || []).forEach(s => mark(s.date, "submit"));
    });
    return dm;
  }, [events]);

  if (calendarType === "agenda") {
    // リスト表示: 日付のある全エントリを時系列で
    const entries = [];
    events.forEach(ev => {
      if (ev.hiddenInCalendar) return;
      if (ev.date) entries.push({ date: ev.date, label: ev.name, kind: "開催日", color: ev.color, kindColor: ev.color||EV_COLORS[0] });
      if (ev.appDeadline) entries.push({ date: ev.appDeadline, label: ev.name, kind: "申込締切", color: ev.color, kindColor: "#b06010" });
      (ev.submitDeadlines || []).forEach(s => {
        if (s.date) entries.push({ date: s.date, label: ev.name, kind: s.label || "入稿締切", color: ev.color, kindColor: "#7030a0" });
      });
    });
    entries.sort((a,b) => a.date.localeCompare(b.date));
    const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;
    const past = entries.filter(e => e.date < todayStr);
    const future = entries.filter(e => e.date >= todayStr);

    return (
      <div style={{ height:"100%", overflowY:"auto", padding:12 }}>
        {entries.length === 0 && (
          <div style={{ textAlign:"center", color:C.muted, padding:"60px 0" }}>
            <div style={{ display:"flex", justifyContent:"center", marginBottom:12 }}>
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="1.5">
                <rect x="3" y="4" width="18" height="18" rx="2"/>
                <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/>
                <line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
            </div>
            <p style={{ fontSize:fz(13) }}>イベントに日付を設定するとここに表示されます</p>
          </div>
        )}
        {future.map((e, i) => {
          const diff = daysDiff(e.date);
          const diffLabel = diff===0?"今日":diff<0?`${-diff}日前`:diff===1?"明日":`${diff}日後`;
          const diffColor = diff===0?"#c05000":diff<0?C.danger:diff<=3?C.danger:diff<=7?C.accent:C.muted;
          return (
            <div key={i} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8,
              background:C.surface, border:`1px solid ${C.border}`, borderRadius:12,
              padding:"10px 14px" }}>
              <div style={{ minWidth:52, textAlign:"center", flexShrink:0 }}>
                <div style={{ fontSize:fz(18), fontWeight:800, color:e.color, lineHeight:1 }}>{fmtDate(e.date)}</div>
                <div style={{ fontSize:fz(10), color:diffColor, fontWeight:800, marginTop:2 }}>{diffLabel}</div>
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ ...calKindTag(e.color, e.kindColor), fontSize:fz(11), fontWeight:800, lineHeight:"18px", marginBottom:4 }}>{e.kind}</div>
                <div style={{ fontSize:fz(14), fontWeight:800, color:C.text, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{e.label}</div>
              </div>
            </div>
          );
        })}
        {past.length > 0 && future.length > 0 && (
          <div style={{ borderTop:`1px dashed ${C.border}`, margin:"12px 0 12px", paddingTop:4,
            color:C.muted, fontSize:fz(11), textAlign:"center" }}>― 過去 ―</div>
        )}
        {past.slice().reverse().map((e, i) => (
          <div key={i} style={{ display:"flex", alignItems:"center", gap:10, marginBottom:8, opacity:0.5,
            background:C.surface3, border:`1px solid ${C.border}`, borderRadius:12,
            padding:"8px 14px" }}>
            <div style={{ minWidth:52, textAlign:"center", flexShrink:0 }}>
              <div style={{ fontSize:fz(16), fontWeight:700, color:C.muted }}>{fmtDate(e.date)}</div>
              <div style={{ fontSize:fz(10), color:C.muted, marginTop:2 }}>{-daysDiff(e.date)}日前</div>
            </div>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ ...calKindTag(e.color, e.kindColor), fontSize:fz(11), fontWeight:700, lineHeight:"18px", marginBottom:4 }}>{e.kind}</div>
              <div style={{ fontSize:fz(13), fontWeight:700, color:C.sub }}>{e.label}</div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // 月グリッド表示
  const year = viewDate.getFullYear(), month = viewDate.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month+1, 0).getDate();
  const cells = [];
  for (let i=0; i<firstDay; i++) cells.push(null);
  for (let d=1; d<=daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const toKey = (d) => d ? `${year}-${String(month+1).padStart(2,'0')}-${String(d).padStart(2,'0')}` : null;
  const todayKey = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,"0")}-${String(today.getDate()).padStart(2,"0")}`;

  // selectedDate のエントリを収集（全dateMark から）
  const allEntries = [];
  events.forEach(ev => {
    if (ev.hiddenInCalendar) return;
    if (ev.date) allEntries.push({ date:ev.date, evName:ev.name, kind:"開催日", kindLabel:"開催日", color:ev.color, kindColor:ev.color });
    if (ev.appDeadline) allEntries.push({ date:ev.appDeadline, evName:ev.name, kind:"app", kindLabel:"申込締切", color:ev.color, kindColor:"#b06010" });
    (ev.submitDeadlines||[]).forEach(s => {
      if (s.date) allEntries.push({ date:s.date, evName:ev.name, kind:"submit", kindLabel:s.label||"入稿締切", color:ev.color, kindColor:"#7030a0" });
    });
  });
  const dayEntries = selectedDate ? allEntries.filter(e => e.date === selectedDate) : [];

  return (
    <div style={{ height:"100%", display:"flex", flexDirection:"column", overflow:"hidden", position:"relative" }}>
      {confirmSetModal}
      {/* 日付タップ オーバーレイ */}
      {selectedDate && (
        <div style={{ position:"absolute", inset:0, zIndex:9500 }} onClick={() => setSelectedDate(null)}>
          <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)",
            backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)", animation:"fadeIn 0.2s both" }} />
          <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center",
            justifyContent:"center", padding:"clamp(8px,4vh,48px) 12px" }}>
            <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:400,
              maxHeight:"100%", display:"flex", flexDirection:"column",
              background:C.surface2, borderRadius:18,
              border:`1px solid ${C.border}`, overflow:"hidden",
              animation:"cardIn 0.3s cubic-bezier(0.25,0,0,1) both" }}>
              {(() => {
                const diff = daysDiff(selectedDate);
                const diffLabel = diff===0?"今日":diff<0?`${-diff}日前`:diff===1?"明日":`${diff}日後`;
                const diffColor = diff===0?C.accent:diff<0?"#9a9286":diff<=3?C.danger:diff<=7?C.accent:"#7a7670";
                return (
                  <div style={{ padding:"16px 20px 12px", borderBottom:`1px solid ${C.border}`,
                    display:"flex", alignItems:"center", gap:8, flexShrink:0 }}>
                    <span style={{ fontWeight:800, fontSize:fz(15), color:C.text }}>{fmtDateFull(selectedDate)}</span>
                    <span style={{ fontSize:fz(11), fontWeight:800, color:"#fff", background:diffColor,
                      borderRadius:20, padding:"1px 8px", flexShrink:0 }}>{diffLabel}</span>
                    <button onClick={() => setSelectedDate(null)} style={{ background:"none", border:"none",
                      cursor:"pointer", color:C.muted, padding:4, display:"flex", alignItems:"center", marginLeft:"auto" }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                      </svg>
                    </button>
                  </div>
                );
              })()}
              <div style={{ flex:1, overflowY:"auto", padding:"12px 16px 16px", display:"flex", flexDirection:"column", gap:8 }}>
                {dayEntries.map((e,i) => (
                  <div key={i} style={{ background:C.surface, borderRadius:12, padding:"10px 14px",
                    boxShadow:"none", flexShrink:0 }}>
                    <div style={{ ...calKindTag(e.color, e.kindColor), fontSize:fz(11), fontWeight:800, lineHeight:"18px", marginBottom:5 }}>{e.kindLabel}</div>
                    <div style={{ fontWeight:700, fontSize:fz(14), color:C.text, wordBreak:"break-word" }}>{e.evName}</div>
                  </div>
                ))}
                {/* 追加: 新しいイベント（この日を開催日にして作る。申込締切・入稿締切にしたいときは作成画面で入れ替えられる）/
                    既存のイベント（カレンダーに出しているもの）を選んで、この日を開催日・申込締切・入稿締切のどれかに入れる */}
                {onAddOnDate && (() => {
                  const pickable = onSetEventDate ? events.filter(ev => !ev.hiddenInCalendar) : [];
                  const md = v => v.slice(0, 4) === selectedDate.slice(0, 4) ? fmtDate(v) : fmtDateFull(v);
                  const apply = async (ev, kind) => {
                    const d = selectedDate;
                    const cur = kind === "event" ? ev.date : kind === "app" ? ev.appDeadline : "";
                    if (cur && cur !== d) {
                      const ok = await confirmSet(`「${ev.name}」の${kind === "event" ? "開催日" : "申込締切"}を変えますか？`,
                        { okLabel:"変える", tone:"accent", detail:`${md(cur)} → ${md(d)}` });
                      if (!ok) return;
                    }
                    onSetEventDate(ev.id, kind, d);
                    setPickOpen(false); setPickEv(null);
                  };
                  const addBtn = { flex:"1 1 0", minWidth:0, height:44, borderRadius:12, cursor:"pointer", padding:"0 8px", boxSizing:"border-box",
                    border:`1px dashed ${C.accent}66`, background:C.accentDim, color:C.accent, whiteSpace:"nowrap",
                    fontSize:fz(13), fontWeight:800, display:"flex", alignItems:"center", justifyContent:"center", gap:6 };
                  return (
                    <>
                      <div style={{ display:"flex", gap:8, flexShrink:0 }}>
                        <button onClick={() => { const d = selectedDate; setSelectedDate(null); onAddOnDate(d); }} style={addBtn}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true" style={{ flexShrink:0 }}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                          新しいイベント
                        </button>
                        {onSetEventDate && (
                          <button onClick={() => { setPickOpen(o => !o); setPickEv(null); }} disabled={!pickable.length} aria-expanded={pickOpen}
                            style={{ ...addBtn,
                              ...(pickOpen ? { borderStyle:"solid", background:C.accentSoft } : null),
                              ...(!pickable.length ? { cursor:"not-allowed", color:C.muted, background:C.surface3, border:`1px dashed ${C.border}` } : null) }}>
                            既存のイベント
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                              style={{ flexShrink:0, transform: pickOpen ? "rotate(180deg)" : "none", transition:"transform 0.15s" }}><polyline points="6 9 12 15 18 9"/></svg>
                          </button>
                        )}
                      </div>
                      {pickOpen && pickable.map(ev => {
                        const open = pickEv === ev.id;
                        const sds = ev.submitDeadlines || [];
                        const kinds = [
                          { id:"event",  label:"開催日",   col: ev.color || EV_COLORS[0], cur: ev.date || "" },
                          { id:"app",    label:"申込締切", col:"#b06010", cur: ev.appDeadline || "" },
                          { id:"submit", label:"入稿締切", col:"#7030a0", cur:"", same: sds.some(x => x.date === selectedDate) },
                        ];
                        return (
                          <div key={ev.id} style={{ flexShrink:0, borderRadius:12, overflow:"hidden", background:C.surface,
                            border:`1px solid ${open ? C.accent + "66" : C.border}` }}>
                            <button onClick={() => setPickEv(open ? null : ev.id)} aria-expanded={open} className="no-press"
                              style={{ display:"flex", alignItems:"center", gap:10, width:"100%", minHeight:46, padding:"0 12px 0 10px", boxSizing:"border-box",
                                border:"none", background:"transparent", cursor:"pointer", textAlign:"left" }}>
                              <span aria-hidden="true" style={{ width:4, height:22, borderRadius:99, background: ev.color || EV_COLORS[0], flexShrink:0 }} />
                              <span style={{ flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
                                color:C.text, fontSize:fz(14), fontWeight:700 }}>{ev.name}</span>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                                style={{ flexShrink:0, transform: open ? "rotate(90deg)" : "none", transition:"transform 0.15s" }}><polyline points="9 18 15 12 9 6"/></svg>
                            </button>
                            {open && (
                              <div style={{ display:"flex", gap:6, padding:"0 10px 10px" }}>
                                {kinds.map(k => {
                                  const same = k.same || (!!k.cur && k.cur === selectedDate);
                                  const t = genreTone(k.col);
                                  return (
                                    <button key={k.id} onClick={() => apply(ev, k.id)} disabled={same} aria-label={`${k.label}にする`}
                                      style={{ flex:"1 1 0", minWidth:0, minHeight:46, padding:"4px 2px", boxSizing:"border-box", borderRadius:10,
                                        cursor: same ? "default" : "pointer", display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:1,
                                        border:`1px solid ${same ? C.border : t.line}`, background: same ? C.surface3 : t.bg, color: same ? C.muted : t.fg }}>
                                      <span style={{ display:"flex", alignItems:"center", gap:3, fontSize:fz(12), fontWeight:800, whiteSpace:"nowrap" }}>
                                        {same && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>}
                                        {k.label}
                                      </span>
                                      {k.cur && !same && <span style={{ fontSize:fz(10), fontWeight:600, opacity:0.85, fontVariantNumeric:"tabular-nums" }}>{md(k.cur)}</span>}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* 月ナビ */}
      <div style={{ display:"flex", alignItems:"center", padding:"10px 16px 6px", flexShrink:0, gap:8 }}>
        <button onClick={() => {
                const inner = carouselRef.current?.querySelector(':scope > div');
                if (!inner) return;
                const w = carouselRef.current.offsetWidth;
                // 1. DOMに直接トランジション付きでスライド
                inner.style.transition = 'transform 0.26s cubic-bezier(0.25,0,0,1)';
                inner.style.transform = `translateX(calc(-33.333% + ${w}px))`;
                setTimeout(() => {
                  // 2. アニメ完了後: トランジションなしで中央に戻す
                  inner.style.transition = 'none';
                  inner.style.transform = 'translateX(-33.333%)';
                  // 3. コンテンツ更新（位置0で瞬時に差し替え）
                  setViewDate(new Date(year, month-1, 1));
                  // 4. Reactのstateをリセット（念のため）
                  setDragX(0); setSnapping(false);
                }, 260);
              }}
          style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8,
            color:C.sub, cursor:"pointer", padding:"4px 10px", fontSize:fz(14) }}>‹</button>
        <button onClick={() => { setPickerYear(year); setShowMonthPicker(true); }}
          style={{ flex:1, textAlign:"center", fontWeight:800, fontSize:fz(16), color:C.text,
            background:"none", border:"none", cursor:"pointer", padding:"4px 0",
            display:"flex", alignItems:"center", justifyContent:"center", gap:5 }}>
          {year}年 {month+1}月
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </button>
        <button onClick={() => {
                const inner = carouselRef.current?.querySelector(':scope > div');
                if (!inner) return;
                const w = carouselRef.current.offsetWidth;
                inner.style.transition = 'transform 0.26s cubic-bezier(0.25,0,0,1)';
                inner.style.transform = `translateX(calc(-33.333% + ${-w}px))`;
                setTimeout(() => {
                  inner.style.transition = 'none';
                  inner.style.transform = 'translateX(-33.333%)';
                  setViewDate(new Date(year, month+1, 1));
                  setDragX(0); setSnapping(false);
                }, 260);
              }}
          style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8,
            color:C.sub, cursor:"pointer", padding:"4px 10px", fontSize:fz(14) }}>›</button>
      </div>
      {/* 月ピッカーオーバーレイ */}
      {showMonthPicker && (
        <div style={{ position:"absolute", inset:0, zIndex:9600 }} onClick={() => setShowMonthPicker(false)}>
          <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)",
            backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)", animation:"fadeIn 0.15s both" }} />
          <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"flex-start",
            justifyContent:"center", padding:"160px 16px 24px" }}>
            <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:300,
              background:C.surface, borderRadius:18,
              border:`1px solid ${C.border}`, overflow:"hidden",
              animation:"cardIn 0.25s cubic-bezier(0.25,0,0,1) both" }}>
              {/* ピッカーヘッダー: 年ナビ */}
              <div style={{ display:"flex", alignItems:"center", padding:"14px 16px 10px",
                borderBottom:`1px solid ${C.border}` }}>
                <button onClick={() => setPickerYear(p => p-1)}
                  style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8,
                    color:C.sub, cursor:"pointer", padding:"4px 12px", fontSize:fz(14), fontWeight:700 }}>‹</button>
                <span style={{ flex:1, textAlign:"center", fontWeight:800, fontSize:fz(16), color:C.text }}>
                  {pickerYear}年
                </span>
                <button onClick={() => setPickerYear(p => p+1)}
                  style={{ background:"none", border:`1px solid ${C.border}`, borderRadius:8,
                    color:C.sub, cursor:"pointer", padding:"4px 12px", fontSize:fz(14), fontWeight:700 }}>›</button>
              </div>
              {/* 月グリッド 3×4 */}
              <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:6, padding:"12px 14px 16px" }}>
                {Array.from({length:12},(_,i)=>i).map(m => {
                  const isCurrent = pickerYear===year && m===month;
                  const isThisMonth = pickerYear===today.getFullYear() && m===today.getMonth();
                  return (
                    <button key={m} onClick={() => {
                        setViewDate(new Date(pickerYear, m, 1));
                        setShowMonthPicker(false);
                      }}
                      style={{ padding:"10px 0", borderRadius:10, cursor:"pointer", fontWeight:700,
                        fontSize:fz(14), border:`2px solid ${isCurrent ? C.accent : isThisMonth ? C.accent+"44" : C.border}`,
                        background: isCurrent ? C.accent : "none",
                        color: isCurrent ? "#fff" : isThisMonth ? C.accent : C.text }}>
                      {m+1}月
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* 曜日ヘッダー */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", flexShrink:0, padding:"0 8px" }}>
        {["日","月","火","水","木","金","土"].map((d,i) => (
          <div key={d} style={{ textAlign:"center", fontSize:fz(11), fontWeight:700, padding:"4px 0",
            color: i===0?"#c03030":i===6?"#2060c0":C.muted }}>{d}</div>
        ))}
      </div>
      {/* カルーセル: 前月・当月・次月を横並び、指で掴んで移動 */}
      <div ref={carouselRef} style={{ flex:1, overflow:"hidden" }}
        onTouchStart={e => { swipeStartX.current = e.touches[0].clientX; }}
        onTouchMove={e => {
          if (swipeStartX.current === null) return;
          setDragX(e.touches[0].clientX - swipeStartX.current);
        }}
        onTouchEnd={() => {
          const dx = dragX;
          swipeStartX.current = null;
          if (Math.abs(dx) > 44) {
            const dir = dx < 0 ? 1 : -1;
            setSnapping(true);
            const w = carouselRef.current ? carouselRef.current.offsetWidth : 300;
            setDragX(dx < 0 ? -w : w);
            setTimeout(() => {
              setViewDate(new Date(year, month + (dx < 0 ? 1 : -1), 1));
              setDragX(0);
              setSnapping(false);
            }, 260);
          } else {
            setSnapping(true);
            setDragX(0);
            setTimeout(() => setSnapping(false), 220);
          }
        }}
        onTouchCancel={() => { swipeStartX.current = null; setDragX(0); }}>
        <div style={{
          display:"flex", width:"300%", height:"100%",
          transform: `translateX(calc(-33.333% + ${dragX}px))`,
          transition: snapping ? "transform 0.26s cubic-bezier(0.25,0,0,1)" : "none",
          willChange:"transform",
        }}>
          <div style={{ width:"33.333%", flexShrink:0, overflowY:"auto" }}>      {/* 日付グリッド */}
      {(() => {
        const _d1 = new Date(year, month - 1, 1), _y = _d1.getFullYear(), _m = _d1.getMonth();
        const _fd = new Date(_y, _m, 1).getDay();
        const _dim = new Date(_y, _m+1, 0).getDate();
        const _cells = [];
        for (let i=0; i<_fd; i++) _cells.push(null);
        for (let d=1; d<=_dim; d++) _cells.push(d);
        while (_cells.length%7!==0) _cells.push(null);
        const _hols = getHolidays(_y, _m);
        const _toKey = d => d ? `${_y}-${String(_m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}` : null;
        return (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:3, padding:"0 8px 12px" }}>
            {_cells.map((d,i) => {
              const key = _toKey(d);
              const dots = key ? (dateMark[key] || []) : [];
              const isToday = key === todayKey;
              const isSun = i%7===0, isSat = i%7===6;
              const isHoliday = d && _hols.has(d);
              return (
                <div key={i}
                  onClick={() => { if (d) setSelectedDate(key === selectedDate ? null : key); }}
                  style={{ minHeight: isWide ? 80 : 54, borderRadius:6, padding:"4px 2px",
                    background: isToday ? C.accentDim : d ? C.surface : "transparent",
                    border: isToday ? `1.5px solid ${C.accent}` : d ? `1px solid ${C.border}` : "1px solid transparent",
                    cursor: d ? "pointer" : "default" }}>
                  {d && <>
                    <div style={{ textAlign:"center", fontSize:fz(13), fontWeight: isToday?800:500,
                      color: isToday?C.accent:(isSun||isHoliday)?"#c03030":isSat?"#2060c0":C.text }}>{d}</div>
                    <div style={{ display:"flex", flexDirection:"column", gap:1, marginTop:2 }}>
                      {dots.slice(0,3).map((m,j) => {
                        const kindChar = m.kind==="event" ? "開" : m.kind==="app" ? "申" : "稿";
                        const bg = m.kind==="event" ? m.color : m.kind==="app" ? "#b06010" : "#7030a0";
                        return (
                          <div key={j} style={{
                            background: m.color+"18", borderLeft:`2px solid ${m.color}`,
                            borderRadius:"0 3px 3px 0", paddingLeft:2, paddingRight:1,
                            fontSize:fz(8), fontWeight:800, color: m.kind==="event" ? m.color : bg,
                            lineHeight:"13px", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis",
                            display:"flex", alignItems:"center", gap:1,
                          }}>
                            <span style={{ opacity:0.7 }}>{kindChar}</span>
                          </div>
                        );
                      })}
                      {dots.length > 3 && (
                        <div style={{ display:"flex", justifyContent:"center", gap:2, marginTop:1 }}>
                          {dots.slice(3, Math.min(dots.length, 6)).map((_,k) => (
                            <div key={k} style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.6 }} />
                          ))}
                          {dots.length > 6 && <div key="plus" style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.4 }} />}
                        </div>
                      )}
                    </div>
                  </>}
                </div>
              );
            })}
          </div>
        );
      })()}</div>
          <div style={{ width:"33.333%", flexShrink:0, overflowY:"auto" }}>      {/* 日付グリッド */}
      {(() => {
        const _d1 = new Date(year, month, 1), _y = _d1.getFullYear(), _m = _d1.getMonth();
        const _fd = new Date(_y, _m, 1).getDay();
        const _dim = new Date(_y, _m+1, 0).getDate();
        const _cells = [];
        for (let i=0; i<_fd; i++) _cells.push(null);
        for (let d=1; d<=_dim; d++) _cells.push(d);
        while (_cells.length%7!==0) _cells.push(null);
        const _hols = getHolidays(_y, _m);
        const _toKey = d => d ? `${_y}-${String(_m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}` : null;
        return (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:3, padding:"0 8px 12px" }}>
            {_cells.map((d,i) => {
              const key = _toKey(d);
              const dots = key ? (dateMark[key] || []) : [];
              const isToday = key === todayKey;
              const isSun = i%7===0, isSat = i%7===6;
              const isHoliday = d && _hols.has(d);
              return (
                <div key={i}
                  onClick={() => { if (d) setSelectedDate(key === selectedDate ? null : key); }}
                  style={{ minHeight: isWide ? 80 : 54, borderRadius:6, padding:"4px 2px",
                    background: isToday ? C.accentDim : d ? C.surface : "transparent",
                    border: isToday ? `1.5px solid ${C.accent}` : d ? `1px solid ${C.border}` : "1px solid transparent",
                    cursor: d ? "pointer" : "default" }}>
                  {d && <>
                    <div style={{ textAlign:"center", fontSize:fz(13), fontWeight: isToday?800:500,
                      color: isToday?C.accent:(isSun||isHoliday)?"#c03030":isSat?"#2060c0":C.text }}>{d}</div>
                    <div style={{ display:"flex", flexDirection:"column", gap:1, marginTop:2 }}>
                      {dots.slice(0,3).map((m,j) => {
                        const kindChar = m.kind==="event" ? "開" : m.kind==="app" ? "申" : "稿";
                        const bg = m.kind==="event" ? m.color : m.kind==="app" ? "#b06010" : "#7030a0";
                        return (
                          <div key={j} style={{
                            background: m.color+"18", borderLeft:`2px solid ${m.color}`,
                            borderRadius:"0 3px 3px 0", paddingLeft:2, paddingRight:1,
                            fontSize:fz(8), fontWeight:800, color: m.kind==="event" ? m.color : bg,
                            lineHeight:"13px", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis",
                            display:"flex", alignItems:"center", gap:1,
                          }}>
                            <span style={{ opacity:0.7 }}>{kindChar}</span>
                          </div>
                        );
                      })}
                      {dots.length > 3 && (
                        <div style={{ display:"flex", justifyContent:"center", gap:2, marginTop:1 }}>
                          {dots.slice(3, Math.min(dots.length, 6)).map((_,k) => (
                            <div key={k} style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.6 }} />
                          ))}
                          {dots.length > 6 && <div key="plus" style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.4 }} />}
                        </div>
                      )}
                    </div>
                  </>}
                </div>
              );
            })}
          </div>
        );
      })()}</div>
          <div style={{ width:"33.333%", flexShrink:0, overflowY:"auto" }}>      {/* 日付グリッド */}
      {(() => {
        const _d1 = new Date(year, month + 1, 1), _y = _d1.getFullYear(), _m = _d1.getMonth();
        const _fd = new Date(_y, _m, 1).getDay();
        const _dim = new Date(_y, _m+1, 0).getDate();
        const _cells = [];
        for (let i=0; i<_fd; i++) _cells.push(null);
        for (let d=1; d<=_dim; d++) _cells.push(d);
        while (_cells.length%7!==0) _cells.push(null);
        const _hols = getHolidays(_y, _m);
        const _toKey = d => d ? `${_y}-${String(_m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}` : null;
        return (
          <div style={{ display:"grid", gridTemplateColumns:"repeat(7,1fr)", gap:3, padding:"0 8px 12px" }}>
            {_cells.map((d,i) => {
              const key = _toKey(d);
              const dots = key ? (dateMark[key] || []) : [];
              const isToday = key === todayKey;
              const isSun = i%7===0, isSat = i%7===6;
              const isHoliday = d && _hols.has(d);
              return (
                <div key={i}
                  onClick={() => { if (d) setSelectedDate(key === selectedDate ? null : key); }}
                  style={{ minHeight: isWide ? 80 : 54, borderRadius:6, padding:"4px 2px",
                    background: isToday ? C.accentDim : d ? C.surface : "transparent",
                    border: isToday ? `1.5px solid ${C.accent}` : d ? `1px solid ${C.border}` : "1px solid transparent",
                    cursor: d ? "pointer" : "default" }}>
                  {d && <>
                    <div style={{ textAlign:"center", fontSize:fz(13), fontWeight: isToday?800:500,
                      color: isToday?C.accent:(isSun||isHoliday)?"#c03030":isSat?"#2060c0":C.text }}>{d}</div>
                    <div style={{ display:"flex", flexDirection:"column", gap:1, marginTop:2 }}>
                      {dots.slice(0,3).map((m,j) => {
                        const kindChar = m.kind==="event" ? "開" : m.kind==="app" ? "申" : "稿";
                        const bg = m.kind==="event" ? m.color : m.kind==="app" ? "#b06010" : "#7030a0";
                        return (
                          <div key={j} style={{
                            background: m.color+"18", borderLeft:`2px solid ${m.color}`,
                            borderRadius:"0 3px 3px 0", paddingLeft:2, paddingRight:1,
                            fontSize:fz(8), fontWeight:800, color: m.kind==="event" ? m.color : bg,
                            lineHeight:"13px", whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis",
                            display:"flex", alignItems:"center", gap:1,
                          }}>
                            <span style={{ opacity:0.7 }}>{kindChar}</span>
                          </div>
                        );
                      })}
                      {dots.length > 3 && (
                        <div style={{ display:"flex", justifyContent:"center", gap:2, marginTop:1 }}>
                          {dots.slice(3, Math.min(dots.length, 6)).map((_,k) => (
                            <div key={k} style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.6 }} />
                          ))}
                          {dots.length > 6 && <div key="plus" style={{ width:3, height:3, borderRadius:"50%", background:C.muted, opacity:0.4 }} />}
                        </div>
                      )}
                    </div>
                  </>}
                </div>
              );
            })}
          </div>
        );
      })()}</div>
        </div>
      </div>
      {/* 凡例 */}
      <div style={{ flexShrink:0, padding:"6px 12px 8px", borderTop:`1px solid ${C.border}` }}>
        <div style={{ display:"flex", gap:"4px 16px", flexWrap:"wrap", marginBottom:5 }}>
          {[
            { ch:"開", lb:"開催日",  border:C.accent,   bg:C.accent+"28"   },
            { ch:"申", lb:"申込締切", border:"#b06010", bg:"#b0601028" },
            { ch:"稿", lb:"入稿締切", border:"#7030a0", bg:"#7030a028" },
          ].map((item,i) => (
            <div key={i} style={{ display:"flex", alignItems:"center", gap:4 }}>
              <div style={{ background:item.bg, borderLeft:`2px solid ${item.border}`,
                borderRadius:"0 3px 3px 0", paddingLeft:3, paddingRight:3,
                fontSize:fz(9), fontWeight:800, color:item.border, lineHeight:"14px" }}>{item.ch}</div>
              <span style={{ fontSize:fz(10), color:C.muted }}>{item.lb}</span>
            </div>
          ))}
        </div>
        {(() => {
          // 凡例: いま表示している月に日付があるイベントだけ（カレンダー非表示・日付のないイベント・ほかの月だけのイベントは出さない）
          const ym = `${year}-${String(month+1).padStart(2,"0")}-`;
          const inMonth = d => typeof d === "string" && d.startsWith(ym);
          const visEvs = events.filter(ev => !ev.hiddenInCalendar && (inMonth(ev.date) || inMonth(ev.appDeadline) || (ev.submitDeadlines || []).some(s => inMonth(s.date))));
          const MAX = 4;
          const shown = legendExpanded ? visEvs : visEvs.slice(0, MAX);
          const hasMore = visEvs.length > MAX;
          // その月にイベントがなくても1行分の高さは残す（月を切り替えたときに上の線が動かないように）
          return (
            <div style={{ display:"flex", flexWrap:"wrap", gap:"2px 10px", alignItems:"center", lineHeight:1.5, minHeight: fz(10) * 1.5 }}>
              {shown.map(ev => (
                <div key={ev.id} style={{ display:"flex", alignItems:"center", gap:4 }}>
                  <div style={{ width:8, height:8, borderRadius:"50%", background:ev.color||EV_COLORS[0], flexShrink:0 }} />
                  <span style={{ fontSize:fz(10), color:C.sub, fontWeight:600 }}>{ev.name}</span>
                </div>
              ))}
              {hasMore && (
                <button onClick={() => setLegendExpanded(p => !p)}
                  style={{ background:"none", border:"none", cursor:"pointer", padding:"1px 4px",
                    fontSize:fz(10), color:C.accent, fontWeight:700 }}>
                  {legendExpanded ? "折りたたむ" : `他${visEvs.length - MAX}件…`}
                </button>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
}

// ── EVENTS TAB ───────────────────────────────────────────────
function EventsTab({ events, setEvents, activeEventId, setActiveEventId, isWide, resetSignal, eventsView, calendarType, addSignal, onExportEvent, onImportEvent }) {
  const [editingEvent, setEditingEvent] = useState(null); // null | "new" | event obj
  const [confirm, confirmModal] = useConfirm("deleteSkip_events");
  const [confirmCopy, confirmCopyModal] = useConfirm("copySkip_events");
  const btnMode = React.useContext(ActionMode) === "button";
  const { handleProps: dragEvents, cardProps: dragEventCard, scopeProps: eventsScopeProps } = useDragSort(events, setEvents);
  const [eventsPage, setEventsPage, eventsOff] = usePage(events.length);

  useEffect(() => { if (resetSignal) setEditingEvent(null); }, [resetSignal]);

  useEffect(() => { if (addSignal) setEditingEvent("new"); }, [addSignal]);

  const saveNew = (f) => {
    const id = uid();
    setEvents(p => [...p, { id, ...f, items:[], bundles:[], registerOrder:[] }]);
    setEditingEvent(null);
  };
  const toggleCalHide = (evId) => {
    setEvents(p => p.map(e => e.id===evId ? {...e, hiddenInCalendar:!e.hiddenInCalendar} : e));
  };
  const saveEdit = (ev, f) => {
    setEvents(p => p.map(e => e.id===ev.id ? { ...e, ...f, name: f.name.trim() ? f.name : ev.name } : e));   // ev: 編集画面を開いたときの物
  };
  const uniqueCopyName = (base, names) => {
    const baseName = base.replace(/（コピー\d*）$/, "");
    let candidate = `${baseName}（コピー）`;
    let n = 2;
    while (names.includes(candidate)) candidate = `${baseName}（コピー${n++}）`;
    return candidate;
  };
  const copyEvent = ev => {
    setEvents(p => {
      const idx = p.findIndex(x => x.id === ev.id);
      const names = p.map(e => e.name);
      // 中の番号も付け直すので、セットの中身と並び順も新しい番号に合わせる
      const id = uid(), itemId = new Map(ev.items.map(it => [it.id, uid()])), bundleId = new Map(ev.bundles.map(b => [b.id, uid()]));
      const { gid, sync, ...src } = ev;   // 写しは別の物（受け渡しの目印を引き継がない）
      const copy = { ...src, id, name:uniqueCopyName(ev.name, names),
        items: ev.items.map(it=>({...it,id:itemId.get(it.id)})),
        bundles: mapSets(ev.bundles, x => itemId.get(x) ?? x).map(b=>({...b,id:bundleId.get(b.id)})),
        registerOrder: (ev.registerOrder || []).map(o => ({ ...o, id:(o.kind === "bundle" ? bundleId : itemId).get(o.id) ?? o.id })) };
      const next = [...p];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };
  const handleCopyEvent = async ev => {
    const ok = await confirmCopy(`「${ev.name}」を複製しますか？`, { okLabel:"複製する", tone:"accent" });
    if (ok) copyEvent(ev);
  };
  const handleDelete = async id => {
    const ev = events.find(e=>e.id===id);
    const ok = await confirm(`「${ev?.name||"このイベント"}」を削除しますか？`);
    if (!ok) return;
    setEvents(p => { const next=p.filter(e=>e.id!==id); if(activeEventId===id&&next.length>0) setActiveEventId(next[0].id); return next.length>0?next:p; });
  };

  // イベント編集オーバーレイ（一覧・カレンダーの上に重ねる。閉じてもスクロール位置や表示中の月が変わらない）
  // editingEvent: "new" | { draft: { date } }（カレンダーの日付から追加） | 編集するイベント
  let editorJsx = null;
  if (editingEvent !== null) {
    const ev = editingEvent === "new" || editingEvent.draft ? null : editingEvent;
    editorJsx = (
      <FullScreen>
      <div style={{ position:"fixed", inset:0, zIndex:9000 }}
        onClick={() => setEditingEvent(null)}>
        <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)",
          backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)", animation:"fadeIn 0.3s both" }} />
        <KbFit style={{ display:"flex", alignItems:"center",
          justifyContent:"center", padding:"clamp(8px,4vh,48px) 12px" }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:"100%", maxWidth:420, maxHeight:"100%",
            display:"flex", flexDirection:"column", overflow:"hidden",
            boxSizing:"border-box", minWidth:0,
            background:C.surface2, borderRadius:18, border:`1px solid ${C.border}`,
            animation:"cardIn 0.55s cubic-bezier(0.25,0,0,1) both" }}>
            <EventForm event={editingEvent.draft || ev} allEvents={events}
              onSave={saveNew}
              onEdit={(f) => { saveEdit(ev, f); }}
              onBack={() => setEditingEvent(null)}
              onExport={ev && onExportEvent ? () => onExportEvent(ev.id) : undefined}
              onImport={!ev && onImportEvent ? () => onImportEvent(() => setEditingEvent(null)) : undefined}
              isEditing={!!ev} />
          </div>
        </KbFit>
      </div>
      </FullScreen>
    );
  }

  return (
    <div style={{ height:"100%", position:"relative" }}>
      {editorJsx}
      {eventsView === "calendar" && (
        <div style={{ position:"absolute", inset:0, display:"flex", flexDirection:"column" }}>
          <EventsCalendar events={events} calendarType={calendarType} isWide={isWide}
            onAddOnDate={date => setEditingEvent({ draft:{ date } })}
            onSetEventDate={(id, kind, date) => setEvents(p => p.map(e => e.id === id ? withEventDate(e, kind, date) : e))} />
        </div>
      )}
      {eventsView !== "calendar" && (
        <PagedScroll page={eventsPage} total={events.length} onChange={setEventsPage} pad={isWide ? [22, 22, 22] : [12, 12, 12]}
          style={{ position:"absolute", inset:0, height:"auto", background:C.bg }}>
         <div style={{ maxWidth: isWide ? 760 : undefined, margin:"0 auto" }}>
          {confirmModal}
          {confirmCopyModal}
          <div {...eventsScopeProps}>
          {events.slice(eventsOff, eventsOff+PAGE_SIZE).map((ev, i) => {
        const idx = eventsOff + i;
        const isActive = ev.id === activeEventId;
        const col = ev.color || EV_COLORS[0];
        return (
         <SwipeRow key={ev.id} radius={14} style={{ marginBottom:10 }}
           onLeft={events.length > 1 ? () => handleDelete(ev.id) : undefined} onRight={() => handleCopyEvent(ev)}>
          <div data-card-id={`event-${ev.id}`} {...dragEventCard(idx)}
            onClick={() => setEditingEvent(ev)}
            style={{ display:"flex", alignItems:"flex-start",
              background: isActive ? col+"18" : C.surface,
              border:`1px solid ${isActive ? col+"44" : C.border}`,
              borderRadius:14,
              boxShadow: isActive ? `0 2px 12px ${col}33` : "none",
              transition:"box-shadow 0.18s",
              zIndex:1,
              cursor:"pointer",
              userSelect:"none", position:"relative" }}>
            <DragHandle dragProps={dragEvents(idx)} />
            <div style={{ width:3, alignSelf:"stretch", background:col, flexShrink:0, margin:"8px 0", borderRadius:99 }} />
            <div style={{ flex:1, padding:"10px 14px 10px 4px" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:3, paddingRight: btnMode ? 12 : 0 }}>
                <span style={{ color: isActive?col:C.text, fontWeight:800, fontSize:fz(15), flex:1, minWidth:0 }}>{ev.name}</span>
                {/* 使うイベント（チェックボックス）。チェックの付いたイベントの商品・在庫をレジで使う */}
                <button role="checkbox" aria-checked={isActive} aria-label={isActive ? "使用中のイベント" : "このイベントを使用する"}
                  onClick={e => { e.stopPropagation(); if (!isActive) setActiveEventId(ev.id); }} className="no-press"
                  style={{ flexShrink:0, display:"flex", alignItems:"center", gap:6, height:36, margin:"-6px -4px -6px 0", padding:"0 4px 0 6px",
                    border:"none", background:"transparent", cursor: isActive ? "default" : "pointer" }}>
                  <span style={{ fontSize:fz(11), fontWeight:800, color: isActive ? col : C.muted, whiteSpace:"nowrap" }}>使用</span>
                  <span style={{ width:24, height:24, borderRadius:7, boxSizing:"border-box", flexShrink:0,
                    border:`2px solid ${isActive ? col : C.border}`, background: isActive ? col : C.surface,
                    display:"flex", alignItems:"center", justifyContent:"center", color:"#fff" }}>
                    {isActive && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>}
                  </span>
                </button>
              </div>
              <div style={{ color:C.muted, fontSize:fz(11), marginBottom:4 }}>
                単品 {ev.items.length}件 ／ セット {ev.bundles.length}件
              </div>
              {(ev.date || ev.appDeadline || (ev.submitDeadlines||[]).length>0) && (
                <div style={{ display:"flex", flexWrap:"wrap", gap:4, marginBottom:6 }}>
                  {ev.date && <span style={{ fontSize:fz(11), color:col, fontWeight:700,
                    background:col+"18", borderRadius:6, padding:"2px 7px", display:"inline-flex", alignItems:"center" }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{marginRight:3,flexShrink:0}}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                    開催日 {fmtDateFull(ev.date)}</span>}
                  {ev.appDeadline && <span style={{ fontSize:fz(11), color:"#b06010", fontWeight:700,
                    background:"#b0601018", borderRadius:6, padding:"2px 7px" }}>申込締切 {fmtDateFull(ev.appDeadline)}</span>}
                  {(ev.submitDeadlines||[]).map(s => s.date && (
                    <span key={s.id} style={{ fontSize:fz(11), color:"#7030a0", fontWeight:700,
                      background:"#7030a018", borderRadius:6, padding:"2px 7px" }}>{s.label} {fmtDateFull(s.date)}</span>
                  ))}
                </div>
              )}
              <div style={{ display:"flex", gap:8, flexWrap:"wrap", alignItems:"center" }}>
                {btnMode && <SmBtn onClick={() => handleCopyEvent(ev)}>複製</SmBtn>}
                <button
                    onClick={e => { e.stopPropagation(); toggleCalHide(ev.id); }}
                    className="reg-toggle"
                    style={{ marginLeft:"auto", padding:"4px 8px", borderRadius:8, border:"none", cursor:"pointer",
                      fontSize:fz(11), fontWeight:800, display:"inline-flex", alignItems:"center",
                      background: ev.hiddenInCalendar ? C.dangerDim : C.successDim,
                      color: ev.hiddenInCalendar ? C.danger : C.success }}>
                    {ev.hiddenInCalendar ? <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:3,flexShrink:0}}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>カレンダー非表示</> : <><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" style={{marginRight:3,flexShrink:0}}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>カレンダー表示</>}
                  </button>
              </div>
            </div>
          </div>
         </SwipeRow>
        );
          })}
          </div>
         </div>
        </PagedScroll>
      )}
    </div>
  );
}

// ── 端末どうしの受け渡し（PC と iPhone・iPad） ─────────────────────────
// 番号（id）は端末ごとに振っているので、ほかの端末の物と同じかどうかは目印（gid）で見分ける。
// 目印は、渡すとき（ファイルに書き出すときも）に、まだ無い物にだけ付ける（取引には、売れたときに付ける）。
//
// 渡すときは、イベントを「番号の代わりに目印で指し合う形」にする（packEvent）。受けた側は、自分のイベントも同じ形にして
// 合わせ（mergePacks）、自分の番号に戻す（unpackEvent）。
// - 売上は両方を足し合わせる。どちらかで消した取引は、消えたまま
// - 商品・日付・挨拶リストなどは、前に受け渡してから変えた方を使う。両方で変えていたら、どちらにするかを聞く
//   （同じ物の内容だけの話。片方にしか無い物は残す）
// - 在庫は「はじめの数（今の在庫＋その端末で出た数）」から、合わせた売上の分を引き直す
// - サークル帳はイベントをまたいで使うので、サークルごとに同じ決め方で合わせる（両方で変えていたら、渡す方）
//
// イベントには受け渡しの記録（sync）が付く:
//   hash・rev・past … 前に受け渡したときの中身の指紋と版、それより前の版の指紋
//   known・gone     … そのときにあった物・もう消した物の目印
//   ids             … 単品・セットの番号と目印の組（消したあとも、売上がどの商品のものか分かるように）
const newGid = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(9)))).replace(/\+/g, "-").replace(/\//g, "_");
const eventSales = (st, evId) => st.history.filter(h => (h.eventId ?? FIRST_EVENT_ID) === evId);

// 中身の指紋（同じ中身かを比べるだけの物）。項目の順番と、番号などの端末ごとの物には左右されない
function hashText(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const imgHash = new Map();   // 画像は長いので、一度計算した指紋を覚えておく
function canon(v) {
  if (typeof v === "string") {
    if (v.length < 200) return JSON.stringify(v);
    let h = imgHash.get(v); if (!h) { h = "#" + hashText(v); if (imgHash.size > 600) imgHash.clear(); imgHash.set(v, h); }
    return h;
  }
  if (Array.isArray(v)) return "[" + v.map(canon).join() + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).filter(k => k !== "lid" && v[k] !== undefined).sort().map(k => k + ":" + canon(v[k])).join() + "}";
  return String(v);
}

// ── どちらの内容が新しいか ──
// 今の中身の指紋（hash）と記録（sync）から、今の版を出す。記録のあとで変えていれば、1つ進んだ版になる
function verOf(sync, hash) {
  if (!sync || !sync.hash) return { hash, rev:1, past:[] };
  if (sync.hash === hash) return { hash, rev:sync.rev, past:sync.past || [] };
  return { hash, rev:sync.rev + 1, past:[...(sync.past || []).filter(x => x !== hash), sync.hash] };
}
// 片方がもう片方のあとの版なら、新しい方。別々に変えていて決められないときは null
function sideOf(mine, theirs) {
  if (mine.hash === theirs.hash) return "mine";
  const t = theirs.past.includes(mine.hash), m = mine.past.includes(theirs.hash);
  if (t && m) return theirs.rev === mine.rev ? null : theirs.rev > mine.rev ? "theirs" : "mine";
  return t ? "theirs" : m ? "mine" : null;
}
// 合わせ終わった中身（hash）に付ける記録。from: 元になった物の版
function stampOf(hash, from) {
  const top = Math.max(...from.map(v => v.rev));
  return { hash, rev: from.some(v => v.hash === hash && v.rev === top) ? top : top + 1,
    past: [...new Set(from.flatMap(v => [...v.past, v.hash]))].filter(x => x !== hash).slice(-60) };
}

// ── 目印 ──
// 目印の無い物に付ける。前の版で作った物は、番号と中身から決まる目印にする（同じバックアップを入れた 2 台で、同じ物に同じ目印が付くように）。
// 複製で同じ目印が付いた物は、あとから作った方（番号の大きい方）に付け直す
const saleKey = h => [h.date, h.time, h.total, ...(h.cart || []).map(c => `${c.name}×${c.qty}`)].join("\n");
const oldGid = {
  event: e => `${e.name}\n${e.date || ""}`, item: x => x.name, set: x => x.name, genre: x => x.name, greet: x => x.name, circle: x => `${x.name}\n${x.author || ""}`, sale: saleKey,
};
function giveGids(list, kind) {
  const num = x => typeof x.id === "number" ? x.id : Number(String(x.id).replace(/\D/g, "")) || 0;
  const first = {};
  list.forEach(x => { if (x.gid && (first[x.gid] === undefined || num(x) < first[x.gid])) first[x.gid] = num(x); });
  const used = new Set(); let changed = false;
  const out = list.map(x => {
    if (x.gid && first[x.gid] === num(x) && !used.has(x.gid)) { used.add(x.gid); return x; }
    changed = true; const { gid, sync, ...r } = x;
    let g = gid ? newGid() : "~" + hashText(`${kind}\n${x.id}\n${oldGid[kind](x)}`); if (used.has(g) || first[g] !== undefined) g = newGid();
    used.add(g); return { ...r, gid:g };
  });
  return changed ? out : list;
}
// 要る物（need）にだけ目印を付ける（もう付いている物は、重なりだけ直す）
function gidsFor(list, kind, need) {
  const made = giveGids(list, kind), out = list.map((x, i) => x.gid || need(x) ? made[i] : x);
  return out.every((x, i) => x === list[i]) ? list : out;
}
// evIds: 中の物（商品・売上など）まで目印を付けるイベント。all: サークル帳の全部にも付ける。変わらなければ同じ st を返す
function withGids(st, evIds = [], all = false) {
  const want = new Set(evIds);
  let events = gidsFor(st.events, "event", e => want.has(e.id)), history = st.history, greetings = st.greetings;
  const evs = events.map(e => {
    if (!want.has(e.id)) return e;
    const gs = genreList(e.genres), items = giveGids(e.items || [], "item"), bundles = giveGids(e.bundles || [], "set"), genres = gidsFor(gs, "genre", g => g.id !== GENRE_NONE);
    return items === e.items && bundles === e.bundles && genres === gs ? e : { ...e, items, bundles, genres };
  });
  if (evs.some((e, i) => e !== events[i])) events = evs;
  want.forEach(id => {
    const h = eventSales({ history }, id), h2 = giveGids(h, "sale");
    if (h2 !== h) { const m = new Map(h.map((x, i) => [x, h2[i]])); history = history.map(x => m.get(x) || x); }
    const g = greetings.filter(x => x.eventId === id), g2 = giveGids(g, "greet");
    if (g2 !== g) { const m = new Map(g.map((x, i) => [x, g2[i]])); greetings = greetings.map(x => m.get(x) || x); }
  });
  const cids = new Set(greetings.filter(g => want.has(g.eventId)).map(g => g.circleId)), circles = gidsFor(st.circles, "circle", c => all || cids.has(c.id));
  return events === st.events && history === st.history && greetings === st.greetings && circles === st.circles ? st : { ...st, events, history, greetings, circles };
}

// ── サークル帳 ──
// サークルは、別々に登録していても名前と作家名が同じなら同じ物とみなす（ファイルから読み込むときと同じ）
const circleKey = c => `${c.name || ""}\n${c.author || ""}`;
const packCircle = ({ id, gid, sync, ...c }) => ({ gid, c, v:verOf(sync, hashText(canon(c))) });
const packCircles = st => st.circles.map(packCircle);
// a に無い（空の）項目だけ b から入れる
const isEmpty = v => v == null || v === "" || (Array.isArray(v) && !v.length);
function fillIn(a, b) {
  const o = { ...a };
  for (const k in b) if (isEmpty(o[k]) && !isEmpty(b[k])) o[k] = b[k];
  return o;
}
// 相手のサークルを、自分のサークル帳に合わせる。at: 相手の目印から自分の番号へ
function putCircles(mine, list) {
  const circles = [...mine], at = new Map(); let added = 0, changed = 0;
  list.forEach(({ gid, c, v }) => {
    let i = circles.findIndex(x => x.gid === gid);
    if (i < 0) i = circles.findIndex(x => circleKey(x) === circleKey(c));
    if (i < 0) { i = circles.length; circles.push({ ...c, id:uid(), gid, sync:stampOf(v.hash, [v]) }); added++; }
    else {
      const old = circles[i], m = packCircle(old), use = sideOf(m.v, v);
      const next = use === "mine" ? m.c : use === "theirs" ? c : fillIn(c, m.c), hash = hashText(canon(next));
      // 別々に登録したサークルは目印が違う。どの端末でも同じ方（小さい方）にそろえる
      circles[i] = { ...next, id:old.id, gid: old.gid && old.gid < gid ? old.gid : gid, sync:stampOf(hash, [m.v, v]) };
      if (hash !== m.v.hash) changed++;
    }
    at.set(gid, circles[i].id);
  });
  return { circles, at, added, changed };
}
const receiveCircles = (st, list) => { bumpUid(st); const { circles, added, changed } = putCircles(st.circles, list); return { st:{ ...st, circles }, added, changed }; };

// ── イベント ──
// 出た数（単品は、セットの中身として出た分も入れる）。key: "item-目印" / "bundle-目印"
function usedBy(sales) {
  const m = {}, add = (k, n) => { m[k] = (m[k] || 0) + n; };
  sales.forEach(h => (h.cart || []).forEach(ci => {
    add(`${ci.kind}-${ci.gid}`, ci.qty);
    if (ci.kind === "bundle") (ci.components || []).forEach(c => add(`item-${c.gid}`, c.qty * ci.qty));
  }));
  return m;
}
const packGids = p => [...p.items, ...p.bundles, ...p.genres, ...p.greetings, ...p.sales].map(x => x.gid).filter(Boolean);
const idKey = (kind, id) => (kind === "bundle" ? "b" : "i") + id;
function idsOf(ev) {
  const o = { ...((ev.sync && ev.sync.ids) || {}) };
  (ev.items || []).forEach(x => { if (x.gid) o[idKey("item", x.id)] = x.gid; });
  (ev.bundles || []).forEach(x => { if (x.gid) o[idKey("bundle", x.id)] = x.gid; });
  return o;
}
// 売上のほかの中身の指紋。在庫は「はじめの数」で比べる（売れて減った分は、変えたことにしない）。サークルの中身は別に合わせる
const packHash = p => hashText(canon([p.event, p.items, p.bundles, p.genres, p.order, p.greetings.map(({ circle, ...g }) => g)]));

// dev: この端末の目印（受け渡す前に消した商品の取引など、指す先の目印が無いときに使う）
// fresh: まだどの端末とも受け渡したことがない。others: この端末にある、ほかのイベント
function packEvent(st, ev, dev) {
  const { id:lid, gid, sync, items = [], bundles = [], genres:rawGenres, registerOrder, ...meta } = ev;
  const genres = genreList(rawGenres), ids = idsOf(ev);
  const gG = new Map(genres.map(g => [g.id, g.gid])), cG = new Map(st.circles.map(c => [c.id, c.gid]));
  const ref = (kind, id) => ids[idKey(kind, id)] || `?${dev}:${idKey(kind, id)}`;
  const comps = l => (l || []).map(({ itemId, ...c }) => ({ ...c, gid:ref("item", itemId) }));
  const rec = ({ id, ...x }, more) => ({ ...x, ...more, lid:id });
  const sales = eventSales(st, lid).map(({ eventId, ...h }) => rec(h, { cart:(h.cart || []).map(({ id, components, ...ci }) =>
    ({ ...ci, gid:ref(ci.kind, id), ...(components ? { components:comps(components) } : null) })) }));
  const used = usedBy(sales);
  const init = (kind, x) => x.stock == null ? null : x.stock + (used[`${kind}-${x.gid}`] || 0);
  const genreId = x => (x.genreId != null && gG.get(x.genreId)) || null;
  const greets = st.greetings.filter(g => g.eventId === lid), cids = new Set(greets.map(g => g.circleId).filter(x => x != null));
  const here = new Set([...items, ...bundles].map(x => x.gid));
  const p = {
    gid, lid, fresh:!sync, others:st.events.filter(e => e.id !== lid && e.gid).map(e => e.gid), event:meta,
    items: items.map(x => rec(x, { genreId:genreId(x), stock:init("item", x) })),
    bundles: bundles.map(x => rec(x, { genreId:genreId(x), stock:init("bundle", x), components:comps(x.components) })),
    genres: genres.map(g => g.id === GENRE_NONE ? { none:true } : rec(g)),
    order: (registerOrder || []).map(o => ({ kind:o.kind, gid:ref(o.kind, o.id) })).filter(o => here.has(o.gid)),
    sales,
    greetings: greets.map(({ eventId, circleId, ...g }) => rec(g, { circle:circleId == null ? null : cG.get(circleId) || null })),
    circles: st.circles.filter(c => cids.has(c.id)).map(packCircle),
  };
  const now = new Set(packGids(p)), s = sync || {};
  p.gone = [...new Set([...(s.gone || []), ...(s.known || [])])].filter(g => !now.has(g));
  p.v = verOf(sync, packHash(p));
  return p;
}

// 別々に作った（同じファイルから読み込んだ）同じ名前のイベントを、同じ物として扱うための、目印の読み替え表。a の物の目印 → b の同じ物の目印
function sameThings(a, b) {
  const as = new Map([[a.gid, b.gid]]);
  const pair = (la, lb, key, rest) => {
    const free = new Set(lb), set = (x, y) => { if (x.gid !== y.gid) as.set(x.gid, y.gid); free.delete(y); };
    let left = la.filter(x => { const y = lb.find(y => y.gid === x.gid); if (y) free.delete(y); return !y; });
    left = left.filter(x => { const y = [...free].find(y => y.lid === x.lid && key(y) === key(x)); if (y) set(x, y); return !y; });   // 番号も同じ（バックアップから戻した物など）
    rest(left, [...free], key, set);
  };
  const byName = (l, m, key, set) => { const n = (l, k) => l.filter(x => key(x) === k).length; l.forEach(x => { const k = key(x), t = m.filter(y => key(y) === k); if (t.length === 1 && n(l, k) === 1) set(x, t[0]); }); };
  // 取引は、片方の取引がもう片方に全部ある（同じファイルから読み込んだ）ときだけ同じ物とみなす。別々に売った物を 1 つにまとめないように
  const allIn = (l, m, key, set) => {
    const [few, many] = l.length <= m.length ? [l, m] : [m, l], left = [...many], pairs = [];
    for (const x of few) { const i = left.findIndex(y => key(y) === key(x)); if (i < 0) return; pairs.push([x, left.splice(i, 1)[0]]); }
    pairs.forEach(([x, y]) => few === l ? set(x, y) : set(y, x));
  };
  const name = x => x.name || "", real = l => l.filter(g => !g.none), old = l => l.filter(h => h.gid[0] === "~");   // 売れたときに目印を付けた取引は、目印が違えば別の取引
  pair(a.items, b.items, name, byName); pair(a.bundles, b.bundles, name, byName); pair(real(a.genres), real(b.genres), name, byName);
  pair(a.greetings, b.greetings, name, byName); pair(old(a.sales), old(b.sales), saleKey, allIn);
  return as;
}
// 読み替え表（as）で、渡す形のイベントの目印を付け替える
function renamePack(p, as) {
  const g = x => as.get(x) || x, one = x => x.gid ? { ...x, gid:g(x.gid) } : x, genre = x => x.genreId ? { ...x, genreId:g(x.genreId) } : x;
  const comps = l => l.map(c => ({ ...c, gid:g(c.gid) })), set = x => x.components ? { ...x, components:comps(x.components) } : x;
  const q = { ...p, gid:g(p.gid), items:p.items.map(x => genre(one(x))), bundles:p.bundles.map(x => set(genre(one(x)))), genres:p.genres.map(one), order:p.order.map(one),
    greetings:p.greetings.map(one), sales:p.sales.map(h => ({ ...one(h), cart:h.cart.map(c => set(one(c))) })), gone:p.gone.map(g) };
  return { ...q, v:{ ...p.v, hash:packHash(q) } };
}
// 読み替え表で、この端末のイベントの目印を付け替える
function renameEvent(st, evId, as) {
  const one = x => as.has(x.gid) ? { ...x, gid:as.get(x.gid) } : x, mine = new Set(eventSales(st, evId));
  return { ...st, events:st.events.map(e => e.id !== evId ? e : { ...one(e), items:(e.items || []).map(one), bundles:(e.bundles || []).map(one), genres:genreList(e.genres).map(one) }),
    history:st.history.map(h => mine.has(h) ? one(h) : h), greetings:st.greetings.map(g => g.eventId === evId ? one(g) : g) };
}

// 同じ取引でも、受け渡す前に商品を消した端末では、どの商品か分からない（目印が「?…」）。もう片方で分かれば、そちらに合わせる。
// どちらも分かるのに食い違う（受け渡す前に片方で名前を変えた）ときは、どの端末でも同じ方（小さい方）にそろえる
function sureSale(h, t) {
  if (!t) return h;
  const rank = g => (g[0] === "?" ? "1" : "0") + g, sure = (a, b) => b && rank(b.gid) < rank(a.gid) ? { ...a, gid:b.gid } : a;
  return { ...h, cart:h.cart.map((c, i) => { const d = t.cart[i], x = sure(c, d); return x.components ? { ...x, components:x.components.map((k, j) => sure(k, d && d.components && d.components[j])) } : x; }) };
}
// 自分の物（mine）に相手の物（theirs）を合わせる。どちらの内容にするか決められないときは null（pick: "mine" / "theirs"）
function mergePacks(mine, theirs, pick) {
  const use = sideOf(mine.v, theirs.v) || pick;
  if (!use) return null;
  const A = use === "theirs" ? theirs : mine, B = A === mine ? theirs : mine;
  const goneA = new Set(A.gone), gone = new Set([...mine.gone, ...theirs.gone]);
  // A の内容を使い、B にしか無い物は後ろに足す（A が知っていて消した物は足さない。ただし need にある物は要る）
  const extra = (a, b, need) => { const has = new Set(a.map(x => x.gid)); return b.filter(x => x.gid && !has.has(x.gid) && (!goneA.has(x.gid) || (need && need.has(x.gid)))); };
  const bundles = [...A.bundles, ...extra(A.bundles, B.bundles)];
  const inSets = new Set(bundles.flatMap(b => (b.components || []).map(c => c.gid)));   // 足したセットの中身は、消した単品でも残す
  const items = [...A.items, ...extra(A.items, B.items, inSets)], genres = [...A.genres, ...extra(A.genres, B.genres)];
  const have = new Set([...items, ...bundles].map(x => x.gid)), placed = new Set(A.order.map(o => o.gid));
  const order = [...A.order.filter(o => have.has(o.gid)), ...B.order.filter(o => have.has(o.gid) && !placed.has(o.gid))];
  // 挨拶リスト: 同じサークルを両方で別々に足していたら、1 つにまとめる
  const same = [], cls = new Map();
  [...A.circles, ...B.circles].forEach(({ gid, c }) => { let s = same.find(x => x.gid === gid || x.key === circleKey(c)); if (!s) same.push(s = { gid, key:circleKey(c) }); if (!cls.has(gid)) cls.set(gid, s.gid); });
  const greetings = [...A.greetings], at = new Map();
  A.greetings.forEach((g, i) => { if (g.circle && !at.has(cls.get(g.circle))) at.set(cls.get(g.circle), i); });
  extra(A.greetings, B.greetings).forEach(g => {
    const i = g.circle ? at.get(cls.get(g.circle)) : undefined;
    if (i === undefined) { greetings.push(g); return; }
    const h = greetings[i], keep = h.gid < g.gid ? h.gid : g.gid;
    gone.add(keep === h.gid ? g.gid : h.gid);
    greetings[i] = { ...fillIn(h, g), gid:keep, done:!!(h.done || g.done) };
  });
  // 売上: 足し合わせ、どちらかで消した取引は外す。両方にそれぞれの分があれば、時刻の順に並べる
  const inMine = new Map(mine.sales.map(h => [h.gid, h])), inTheirs = new Map(theirs.sales.map(h => [h.gid, h]));
  const added = theirs.sales.filter(h => !inMine.has(h.gid));
  let sales = [...mine.sales.map(h => sureSale(h, inTheirs.get(h.gid))), ...added].filter(h => !gone.has(h.gid));
  if (added.length) {
    if (mine.sales.some(h => !inTheirs.has(h.gid))) {
      const when = h => `${h.date || ""} ${h.time || ""}`;
      sales = sales.map((h, i) => [h, i]).sort((a, b) => when(a[0]) < when(b[0]) ? -1 : when(a[0]) > when(b[0]) ? 1 : a[1] - b[1]).map(x => x[0]);
    } else { const left = new Set(sales.map(h => h.gid)); sales = theirs.sales.filter(h => left.has(h.gid)).map(h => sureSale(h, inMine.get(h.gid))); }   // 相手が全部持っていれば、相手の並びのまま
  }
  const inUse = new Set(greetings.filter(g => g.circle).map(g => cls.get(g.circle)));
  const m = { gid:mine.gid, lid:mine.lid, event:A.event, items, bundles, genres, order, sales, greetings, circles:theirs.circles.filter(c => inUse.has(cls.get(c.gid))) };
  const now = new Set(packGids(m));
  m.gone = [...gone].filter(g => !now.has(g));
  m.newSales = sales.filter(h => !inMine.has(h.gid)).length;
  m.lostSales = mine.sales.length + m.newSales - sales.length;
  return m;
}

// 合わせた物を、この端末の番号に戻して入れる。ev: 同じイベントがあれば、それ（無ければ新しく足す）。from: 元になった物の版
function unpackEvent(st, ev, p, dev, from) {
  bumpUid(st); bumpUid(p);
  const cMine = new Map(st.circles.filter(c => c.gid).map(c => [c.gid, c.id])), { circles, at:cAt } = putCircles(st.circles, p.circles);
  // 目印から番号へ。前からある物は同じ番号、この端末の番号のままの物（?端末:番号）はその番号、ほかは新しい番号
  const own = `?${dev}:`, num = new Map(ev ? Object.entries(idsOf(ev)).map(([k, g]) => [g, Number(k.slice(1))]) : []);
  const ids = { ...((ev && ev.sync && ev.sync.ids) || {}) };
  const link = (kind, g) => {
    if (g.startsWith(own)) return Number(g.slice(own.length + 1));
    if (!num.has(g)) num.set(g, uid());
    ids[idKey(kind, num.get(g))] = g;
    return num.get(g);
  };
  const kept = (list, make) => { const m = new Map((list || []).filter(x => x.gid).map(x => [x.gid, x.id])); return g => { if (!m.has(g)) m.set(g, make()); return m.get(g); }; };
  const oldSales = ev ? eventSales(st, ev.id) : [], oldGreets = ev ? st.greetings.filter(g => g.eventId === ev.id) : [];
  const saleId = kept(oldSales, uid), greetId = kept(oldGreets, uid), genreNo = kept(ev && ev.genres, () => "g" + uid());
  const evId = ev ? ev.id : uid(), hasGenre = new Set(p.genres.map(g => g.gid));
  const comps = l => (l || []).map(({ gid, ...c }) => ({ ...c, itemId:link("item", gid) }));
  const used = usedBy(p.sales), left = (kind, x) => x.stock == null ? null : Math.max(0, x.stock - (used[`${kind}-${x.gid}`] || 0));
  const genreId = x => x.genreId && hasGenre.has(x.genreId) ? genreNo(x.genreId) : null;
  const next = { ...p.event, id:evId, gid:p.gid,
    items: p.items.map(({ lid, ...x }) => ({ ...x, id:link("item", x.gid), genreId:genreId(x), stock:left("item", x) })),
    bundles: p.bundles.map(({ lid, ...x }) => ({ ...x, id:link("bundle", x.gid), genreId:genreId(x), stock:left("bundle", x), components:comps(x.components) })),
    genres: p.genres.map(({ lid, none, ...g }) => none ? { id:GENRE_NONE, name:"" } : { ...g, id:genreNo(g.gid) }),
    registerOrder: p.order.map(o => ({ kind:o.kind, id:link(o.kind, o.gid) })) };
  const sales = p.sales.map(({ lid, cart, ...h }) => ({ ...h, id:saleId(h.gid), eventId:evId,
    cart: cart.map(({ gid, components, ...ci }) => ({ ...ci, id:link(ci.kind, gid), ...(components ? { components:comps(components) } : null) })) }));
  const greets = p.greetings.map(({ lid, circle, ...g }) => ({ ...g, id:greetId(g.gid), eventId:evId, circleId:circle == null ? null : cAt.get(circle) ?? cMine.get(circle) ?? null }));
  const mineH = new Set(oldSales), mineG = new Set(oldGreets);
  const put = e => ({ ...st, circles, events: ev ? st.events.map(x => x.id === ev.id ? e : x) : [...st.events, e],
    history: [...st.history.filter(h => !mineH.has(h)), ...sales], greetings: [...st.greetings.filter(g => !mineG.has(g)), ...greets] });
  // 記録は、入れ終わったあとの中身から作る（次に比べるときに、何も変えていないのに「変えた」とならないように）
  const e = { ...next, sync:{ ids } }, q = packEvent(put(e), e, dev), now = new Set(packGids(q));
  return put({ ...next, sync:{ ...stampOf(q.v.hash, from), known:[...now], gone:p.gone.filter(g => !now.has(g)), ids } });
}

// 開いたばかりの、何も入っていないイベントか（受け取ったら、これは片付ける）
const BLANK_NAME = "新しいイベント";
const isBlankEvent = (st, e) => e.name === BLANK_NAME && !e.date && !e.appDeadline && !(e.submitDeadlines || []).length && !(e.items || []).length && !(e.bundles || []).length
  && !eventSales(st, e.id).length && !st.greetings.some(g => g.eventId === e.id);
// 相手のイベントと同じ、この端末のイベント。目印が同じ物か、どちらかがまだ受け渡したことのない、同じ名前の物（開催日が食い違えば別の物）
function twinOf(st, { gid, fresh, others, event }) {
  const ev = st.events.find(e => e.gid && e.gid === gid);
  if (ev || event.name === BLANK_NAME) return ev;
  const l = st.events.filter(e => (fresh || !e.sync) && !others.includes(e.gid) && e.name === event.name && (!e.date || !event.date || e.date === event.date));
  return l.length === 1 ? l[0] : undefined;
}
// 名前が同じだけの、別のイベントかもしれないか（毎回同じ名前を使っているなど）。まだ受け渡したことのない同じ名前のイベントで、
// どちらにも売上があるのに、同じ取引が 1 つも無いとき。だまって合わせると、2 回分の売上が混ざってしまう
function maybeOther(st, ev, p) {
  if (ev.sync && !p.fresh && ev.gid === p.gid) return false;
  const mine = eventSales(withGids(st, [ev.id]), ev.id), has = new Set(mine.flatMap(h => [h.gid, saleKey(h)]));
  return mine.length > 0 && p.sales.length > 0 && !p.sales.some(h => has.has(h.gid) || has.has(saleKey(h)));
}
// 相手から届いたイベントを入れる。返すのは { st, evId, added, newSales, lostSales } か、聞くことがあるとき
// { twin:true, evId }（同じ名前のイベントがある。same に "same" 合わせる / "apart" 別のイベントとして足す を入れて、もう一度）・
// { ask:true, evId }（両方で内容を変えている。pick に、どちらの内容にするかを入れて、もう一度）。
// as があれば、渡した側も目印を読み替える（渡した側のイベントが、この端末が前にほかの端末と受け渡した物と同じだったとき）
function receiveEvent(st0, p, dev, pick, same) {
  let st = withGids(st0), ev = twinOf(st, p), as;
  if (ev && !same && maybeOther(st, ev, p)) return { twin:true, evId:ev.id };
  if (ev && same === "apart") {
    if (ev.gid === p.gid) {   // 前の版で作った物は、名前などから決めた目印が同じになることがある。まだ受け渡したことのない方を付け直す
      const m = new Map([[p.gid, newGid()]]);
      if (p.fresh) { as = m; p = renamePack(p, m); } else st = renameEvent(st, ev.id, m);
    }
    ev = undefined;
  }
  if (!ev) {
    const blank = st.events.length === 1 && isBlankEvent(st, st.events[0]);
    const s2 = unpackEvent(blank ? { ...st, events:[] } : st, null, p, dev, [p.v]);
    return { st:s2, evId:s2.events[s2.events.length - 1].id, added:true, newSales:p.sales.length, lostSales:0, ...(as ? { as:Object.fromEntries(as) } : null) };
  }
  const id = ev.id, mineOf = () => { ev = st.events.find(e => e.id === id); return packEvent(st, ev, dev); };
  st = withGids(st, [id]); let mine = mineOf();
  if (mine.gid !== p.gid) {
    if (!ev.sync) { st = renameEvent(st, id, sameThings(mine, p)); mine = mineOf(); }   // この端末の物は、まだどことも受け渡していない → 相手の目印に合わせる
    else { as = sameThings(p, mine); p = renamePack(p, as); }
  }
  const m = mergePacks(mine, p, pick);
  if (!m) return { ask:true, evId:id };
  return { st:unpackEvent(st, ev, m, dev, [mine.v, p.v]), evId:id, added:false, newSales:m.newSales, lostSales:m.lostSales, ...(as ? { as:Object.fromEntries(as) } : null) };
}
// 渡し終えた側に記録を付ける（中身は変えない）。p: 渡した物、as0: 受け取った側からの目印の読み替え表
function markShared(st, p, as0) {
  if (as0) { const as = new Map(Object.entries(as0)); st = renameEvent(st, p.lid, as); p = renamePack(p, as); }
  const cv = new Map(p.circles.map(c => [c.gid, stampOf(c.v.hash, [c.v])])), ids = {};
  p.items.forEach(x => { ids[idKey("item", x.lid)] = x.gid; }); p.bundles.forEach(x => { ids[idKey("bundle", x.lid)] = x.gid; });
  return { ...st, events:st.events.map(e => e.gid === p.gid ? { ...e, sync:{ ...stampOf(p.v.hash, [p.v]), known:packGids(p), gone:p.gone, ids:{ ...ids, ...idsOf(e) } } } : e),
    circles:st.circles.map(c => cv.has(c.gid) ? { ...c, sync:cv.get(c.gid) } : c) };
}

// ── 送る形（PC 版のデータのファイルも同じ形） ──
// 同じ画像が取引ごとに入っているので、一度だけにする（文字の中では「@番号」で指す）
function foldImages(v) {
  const list = [], at = new Map();
  const walk = x => {
    if (typeof x === "string") { if (x.length < 200) return x.startsWith("@") ? "@@" + x.slice(1) : x; let i = at.get(x); if (i === undefined) { i = list.length; list.push(x); at.set(x, i); } return "@" + i; }
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") { const o = {}; for (const k in x) if (x[k] !== undefined) o[k] = walk(x[k]); return o; }
    return x;
  };
  const body = walk(v); return { body, long:list };
}
function unfoldImages({ body, long }) {
  const walk = x => {
    if (typeof x === "string") return x.startsWith("@@") ? "@" + x.slice(2) : x.startsWith("@") ? long[Number(x.slice(1))] : x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") { const o = {}; for (const k in x) o[k] = walk(x[k]); return o; }
    return x;
  };
  return walk(body);
}
const readFolded = d => d && d.body && Array.isArray(d.long) ? unfoldImages(d) : d;

// ── ここまで（端末どうしの受け渡し） ──

// ── PC と iPhone・iPad をつなぐ ─────────────────────────────────
// PC 版（hanpu/pc。Tauri の窓で、ページに window.__DR_DESK がある）が受け口になり、QR を出す。iPhone・iPad はアプリの中で QR を読み、
// 同じ Wi-Fi の中で直接つながる（WebRTC のデータチャネル）。間にサーバーは入らない。
// 頼みごとは全部 iPhone・iPad の側から出し（ask）、PC が返事をする（deskAnswer）。中身は { t:種類, … } の文字（JSON）
const LINK_VER = 1;
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 保存できなくても続ける */ } };
const DEV_KEY = "doujinPOS_dev", PC_KEY = "doujinPOS_pc", PC_SHOW_KEY = "doujinPOS_pcLink";
let devId = null;
const deviceId = () => { if (!devId) { devId = lsGet(DEV_KEY); if (!devId) lsSet(DEV_KEY, devId = newGid()); } return devId; };
// 今のデータの出し入れ（App が入れる）
const shareStore = { get:null, set:null, show:null };
const shareApi = { open:null };
const canDial = () => !DESK && AUTO_SAVE && typeof RTCPeerConnection !== "undefined";
// PC 版をまだ公開していないあいだ、iPhone・iPad のメニューには出さない（メニューの見出しを長押しすると出る）
const pcMenuOn = () => !!DESK || (canDial() && lsGet(PC_SHOW_KEY) === "1");

// この端末の一覧（相手が、渡す物があるかを見比べるため）。s・gone: 取引の目印、v: 中身の版（まだ受け渡していなければ null）
function shareList(st) {
  return {
    events: st.events.filter(e => e.sync || !isBlankEvent(st, e)).map(e => {
      const p = packEvent(st, e, deviceId());
      return { lid:e.id, gid:e.gid || null, fresh:!e.sync, name:e.name, date:e.date || "", color:e.color, n:p.sales.length, yen:p.sales.reduce((s, h) => s + (h.total || 0), 0),
        s:p.sales.map(h => h.gid).filter(Boolean), gone:p.gone, v:e.sync ? p.v : null };
    }),
    circles: packCircles(st).map(({ gid, c, v }) => ({ gid:gid || null, k:hashText(circleKey(c)), v })),
  };
}
// 渡す側の1行（g。from: 渡す側の一覧）と、受け取る側の一覧を見比べて、渡すと何が増える・変わるかを出す
function shareDiff(g, from, list) {
  let r = list.find(x => x.gid && x.gid === g.gid); const known = !!r;
  if (!r && g.name !== BLANK_NAME) { const l = list.filter(x => (g.fresh || x.fresh) && !from.some(y => y !== g && y.gid && y.gid === x.gid) && x.name === g.name && (!x.date || !g.date || x.date === g.date)); if (l.length === 1) r = l[0]; }
  if (!r) return { fresh:true, add:g.n, less:0, change:true };
  if (!known || !r.v || !g.v) return { fresh:false, add:0, less:0, change:true };   // 別々に作った同じ名前のイベント。何が増えるかは、合わせてみるまで分からない
  const has = new Set([...r.s, ...r.gone]), drop = new Set(g.gone);
  return { fresh:false, add:g.n - g.s.filter(x => has.has(x)).length, less:r.s.filter(x => drop.has(x)).length, change:sideOf(r.v, g.v) !== "mine" };
}
const circleDiff = (list, others) => list.filter(c => { const r = others.find(x => x.gid && x.gid === c.gid) || others.find(x => x.k === c.k); return !r || sideOf(r.v, c.v) !== "mine"; });
const markCircles = (st, list) => { const m = new Map(list.map(c => [c.gid, stampOf(c.v.hash, [c.v])])); return { ...st, circles:st.circles.map(c => m.has(c.gid) ? { ...c, sync:m.get(c.gid) } : c) }; };
// 渡す物を作る（目印の無い物に付けてから）
function takeOut(lid) {
  const st = withGids(shareStore.get(), [lid]); shareStore.set(st);
  const ev = st.events.find(e => e.id === lid);
  return ev ? packEvent(st, ev, deviceId()) : null;
}
const takeOutCircles = () => { const st = withGids(shareStore.get(), [], true); shareStore.set(st); return packCircles(st); };

// ── iPhone・iPad 側 ──
// QR の中身: [版 1][合言葉 24][PC の証明書の指紋 32][番号 2][アドレス 4 × 数]
function pcCode(text) {
  const m = /#pc=([\w-]{80,})/.exec(text || ""); if (!m) return null;
  let b; try { b = Uint8Array.from(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)); } catch (e) { return null; }
  if (b[0] !== 1 || b.length < 63) return null;
  const b64 = u => btoa(String.fromCharCode(...u)), ips = [];
  for (let i = 59; i + 4 <= b.length; i += 4) ips.push([...b.slice(i, i + 4)].join("."));
  return { ufrag:b64(b.slice(1, 7)), pwd:b64(b.slice(7, 25)), fp:[...b.slice(25, 57)].map(x => x.toString(16).padStart(2, "0").toUpperCase()).join(":"), port:b[57] << 8 | b[58], ips };
}
// PC からの返事の代わり。ふつうは相手とサーバー越しに取り交わすが、要る物は全部 QR に入っている
const pcSdp = c => ["v=0", "o=- 1 1 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=ice-lite", "a=group:BUNDLE 0", "a=msid-semantic: WMS",
  `m=application ${c.port} UDP/DTLS/SCTP webrtc-datachannel`, `c=IN IP4 ${c.ips[0]}`, "a=mid:0", `a=ice-ufrag:${c.ufrag}`, `a=ice-pwd:${c.pwd}`,
  `a=fingerprint:sha-256 ${c.fp}`, "a=setup:passive", "a=sctp-port:5000", "a=max-message-size:262144",
  ...c.ips.map((ip, i) => `a=candidate:${i + 1} 1 UDP ${2130706431 - i * 256} ${ip} ${c.port} typ host`), "a=end-of-candidates", ""].join("\r\n");
// PC につなぐ。返すのは { ask(頼みごと) → 返事, close(), onClose }。一つの知らせは [長さ 4 バイト][中身] を 16KB ずつに分けて流す
async function dialPc(code, ms) {
  const c = pcCode(code); if (!c) throw new Error("code");
  const pc = new RTCPeerConnection({ iceServers:[] }), ch = pc.createDataChannel("hanpu", { negotiated:true, id:0 });
  ch.binaryType = "arraybuffer"; ch.bufferedAmountLowThreshold = 256 * 1024;
  const wait = new Map(), link = { onClose:null };
  let no = 0, ended = false, line = Promise.resolve(), parts = [], have = 0, need = -1, slow = 0;
  // 返事を待っているのに、送る方も受ける方も 25 秒動かなければ、切れたことにする（PC の画面が固まったときなど）
  let given = 0, went = 0, still = 0;
  const watch = setInterval(() => { const n = given - ch.bufferedAmount; still = wait.size && n === went ? still + 1 : 0; went = n; if (still >= 10) end(); }, 2500);
  const end = () => {
    if (ended) return;
    ended = true; clearTimeout(slow); clearInterval(watch); try { pc.close(); } catch (e) { /* もう閉じている */ }
    wait.forEach(w => w.ng(new Error("closed"))); wait.clear();
    if (link.onClose) link.onClose();
  };
  const join = () => { const o = new Uint8Array(have); let p = 0; for (const b of parts) { o.set(b, p); p += b.length; } return o; };
  const got = u8 => {
    const m = JSON.parse(new TextDecoder().decode(u8)); if (m.bye) { end(); return; }   // PC を閉じた・PC の画面を読み込み直した
    const w = wait.get(m.a); if (w) { wait.delete(m.a); if (m.err) w.ng(new Error(m.err)); else w.ok(m); }
  };
  ch.onmessage = e => {
    still = 0; parts.push(new Uint8Array(e.data)); have += e.data.byteLength;
    for (;;) {
      if (need < 0) { if (have < 4) return; const j = join(); need = new DataView(j.buffer).getUint32(0); parts = [j.subarray(4)]; have = j.length - 4; }
      if (have < need) return;
      const j = join(), m = j.subarray(0, need); parts = [j.subarray(need)]; have = j.length - need; need = -1; got(m);
    }
  };
  ch.onclose = end;
  try {
    await pc.setLocalDescription(await pc.createOffer());
    await pc.setRemoteDescription({ type:"answer", sdp:pcSdp(c) });
    await new Promise((ok, ng) => {
      const t = setTimeout(() => ng(new Error("timeout")), ms);
      ch.onopen = () => { clearTimeout(t); ok(); };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState; clearTimeout(slow);
        if (s === "failed" || s === "closed") { clearTimeout(t); ng(new Error("failed")); if (ch.readyState !== "connecting") end(); }
        else if (s === "disconnected") slow = setTimeout(end, 4000);
      };
    });
  } catch (e) { end(); throw e; }
  const write = async u8 => {
    const h = new Uint8Array(4 + u8.length); new DataView(h.buffer).setUint32(0, u8.length); h.set(u8, 4);
    for (let i = 0; i < h.length; i += 16384) {
      while (ch.bufferedAmount > 1048576) { if (ended) return; await new Promise(r => { const f = () => { ch.removeEventListener("bufferedamountlow", f); clearTimeout(t); r(); }, t = setTimeout(f, 500); ch.addEventListener("bufferedamountlow", f); }); }
      if (ended) return;
      const b = h.subarray(i, i + 16384); ch.send(b); given += b.length;
    }
  };
  link.ask = msg => new Promise((ok, ng) => {
    if (ended) { ng(new Error("closed")); return; }
    const q = ++no; wait.set(q, { ok, ng });
    line = line.then(() => write(new TextEncoder().encode(JSON.stringify({ ...msg, q })))).catch(end);
  });
  link.close = end;
  return link;
}

// QR を読む部品（jsQR）は、使うときに初めて読み込む
let scanLib = null;
const loadScan = () => scanLib || (scanLib = new Promise((ok, ng) => {
  const s = document.createElement("script"); s.src = "scan.js";
  s.onload = () => ok(window.jsQR); s.onerror = () => { scanLib = null; ng(new Error("scan")); };
  document.head.appendChild(s);
}));
const readQr = (qr, cx, src, sw, sh, size, side) => {
  const k = Math.min(1, size / Math.min(sw, sh)), w = Math.round((side ? side : sw) * k), h = Math.round((side ? side : sh) * k);
  cx.canvas.width = w; cx.canvas.height = h;
  if (side) cx.drawImage(src, (sw - side) / 2, (sh - side) / 2, side, side, 0, 0, w, h); else cx.drawImage(src, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h), r = qr(d.data, w, h, { inversionAttempts:"dontInvert" });
  return r && pcCode(r.data) ? r.data : null;
};
function QrScan({ onCode }) {
  const video = useRef(null), file = useRef(null);
  const [state, setState] = useState("wait"); // wait / live / none（カメラが使えない）
  const [miss, setMiss] = useState(false);     // 写真に QR が見つからない
  const cb = useRef(onCode); cb.current = onCode;
  useEffect(() => {
    let alive = true, stream = null, timer = 0;
    const cx = document.createElement("canvas").getContext("2d", { willReadFrequently:true });
    const stop = () => { if (stream) stream.getTracks().forEach(t => t.stop()); };
    (async () => {
      try {
        const [qr, st] = await Promise.all([loadScan(), navigator.mediaDevices.getUserMedia({ audio:false, video:{ facingMode:"environment", width:{ ideal:1280 }, height:{ ideal:720 } } })]);
        stream = st; if (!alive) { stop(); return; }
        const v = video.current; v.srcObject = st; await v.play(); setState("live");
        const look = () => {
          if (!alive) return;
          const hit = v.videoWidth ? readQr(qr, cx, v, v.videoWidth, v.videoHeight, 720, Math.min(v.videoWidth, v.videoHeight)) : null;
          if (hit) { stop(); cb.current(hit); return; }
          timer = setTimeout(look, 110);
        };
        look();
      } catch (e) { if (alive) setState("none"); }
    })();
    return () => { alive = false; clearTimeout(timer); stop(); };
  }, []);
  const onFile = e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    setMiss(false);
    const img = new Image(), url = URL.createObjectURL(f);
    const done = hit => { URL.revokeObjectURL(url); if (hit) cb.current(hit); else setMiss(true); };
    img.onerror = () => done(null);
    img.onload = () => loadScan().then(qr => {
      const cx = document.createElement("canvas").getContext("2d", { willReadFrequently:true });
      done([900, 1600, 500].reduce((hit, s) => hit || readQr(qr, cx, img, img.naturalWidth, img.naturalHeight, s), null));
    }).catch(() => done(null));
    img.src = url;
  };
  return (
    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:12, padding:"6px 0 4px" }}>
      <div style={{ color:C.text, fontSize:fz(13), fontWeight:700, textAlign:"center" }}>PC の頒布レジに出した QR を映す</div>
      <div style={{ position:"relative", width:"min(100%, 300px)", aspectRatio:"1 / 1", borderRadius:16, overflow:"hidden", background:"#111" }}>
        <video ref={video} playsInline muted style={{ position:"absolute", inset:0, width:"100%", height:"100%", objectFit:"cover", display: state === "none" ? "none" : "block" }} />
        {state === "live" && <div aria-hidden="true" style={{ position:"absolute", inset:"14%", borderRadius:14, border:"3px solid rgba(255,255,255,0.9)", boxShadow:"0 0 0 400px rgba(0,0,0,0.28)" }} />}
        {state === "none" && <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center", color:"#ddd", fontSize:fz(13), fontWeight:700, textAlign:"center", padding:20 }}>カメラを使えません</div>}
      </div>
      <button onClick={() => file.current && file.current.click()} style={{ ...linkBtn(false), width:"auto", padding:"0 18px" }}>写真から読み取る</button>
      <input ref={file} type="file" accept="image/*" onChange={onFile} style={{ display:"none" }} />
      {miss && <div style={{ color:C.danger, fontSize:fz(12), fontWeight:700 }}>QR が見つかりませんでした</div>}
    </div>
  );
}

const linkBtn = (main, off) => ({ width:"100%", height:46, borderRadius:12, cursor: off ? "default" : "pointer", fontSize:fz(14), fontWeight:800, whiteSpace:"nowrap",
  border: main ? "none" : `1px solid ${C.border}`, background: main ? C.accent : C.surface, color: main ? "#fff" : C.sub, opacity: off ? 0.4 : 1 });
const LinkDot = ({ on }) => <span aria-hidden="true" style={{ width:8, height:8, borderRadius:"50%", flexShrink:0, background: on ? C.success : C.muted }} />;
const LinkCheck = ({ on, off }) => (
  <span aria-hidden="true" style={{ width:24, height:24, borderRadius:7, boxSizing:"border-box", flexShrink:0, opacity: off ? 0.5 : 1,
    border:`2px solid ${on ? C.accent : C.border}`, background: on ? C.accent : C.surface, display:"flex", alignItems:"center", justifyContent:"center", color:"#fff" }}>
    {on && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>}
  </span>
);
const shareWord = d => d.fresh ? ["新規"] : [d.add > 0 && `売上 +${d.add}件`, d.less > 0 && `取消 ${d.less}件`, d.change && "内容の変更"].filter(Boolean);
const doneWord = r => [r.newSales > 0 && `売上 +${r.newSales}件`, r.lostSales > 0 && `取消 ${r.lostSales}件`].filter(Boolean).join("・");
const shortDate = d => d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "";
const CIRCLES = "circles";

// どちらの内容にするか（両方で変えているとき）・同じ名前のイベントを合わせるか（twin）
function PickSide({ name, here, twin, onPick }) {
  const q = twin
    ? { text:`「${name}」は PC と ${here} の両方にあり、売上が別々です。\n同じイベントとして合わせますか？`, sub:"別の回のイベントなら「分ける」", list:[["合わせる", "same", true], ["分ける", "apart", true]] }
    : { text:`「${name}」は両方で内容を変えています。\nどちらの内容にしますか？`, sub:"売上は、どちらを選んでも両方の分が残ります", list:[[here, "here", true], ["PC", "pc", true]] };
  const btn = (label, v, main) => <button key={v || "x"} onClick={() => onPick(v)} style={{ ...linkBtn(main), flex:1, width:"auto", padding:"0 4px", fontSize:fz(13) }}>{label}</button>;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:9750, background:"rgba(0,0,0,0.45)", display:"flex", alignItems:"center", justifyContent:"center", padding:20 }} onClick={e => { e.stopPropagation(); onPick(null); }}>
      <div role="alertdialog" onClick={e => e.stopPropagation()} style={{ background:C.surface, borderRadius:18, padding:"22px 20px 20px", maxWidth:340, width:"100%", border:`1px solid ${C.border}`, boxSizing:"border-box" }}>
        <p style={{ color:C.text, fontSize:fz(14), fontWeight:700, textAlign:"center", lineHeight:1.7, margin:"0 0 6px", whiteSpace:"pre-line" }}>{q.text}</p>
        <div style={{ color:C.muted, fontSize:fz(12), textAlign:"center", lineHeight:1.6, marginBottom:16 }}>{q.sub}</div>
        <div style={{ display:"flex", gap:8 }}>{[...q.list.map(x => btn(...x)), btn("キャンセル", null, false)]}</div>
      </div>
    </div>
  );
}

function PcSheet({ first, onClose }) {
  const here = deviceKind() || "スマホ";
  const saved = useRef(null); if (saved.current === null) { try { saved.current = JSON.parse(lsGet(PC_KEY)) || {}; } catch (e) { saved.current = {}; } }
  const [mode, setMode] = useState(first || saved.current.code ? "dial" : "scan"); // scan / dial / fail / on
  const [pc, setPc] = useState({ name:saved.current.name || "PC", list:null });
  const [dir, setDir] = useState("give");
  const [off, setOff] = useState({});     // チェックを外した・付けた行
  const [busy, setBusy] = useState(null); // 受け渡し中の行
  const [done, setDone] = useState({});   // 終わった行 → 結果の言葉
  const [pick, setPick] = useState(null);
  const link = useRef(null), alive = useRef(true), busyRef = useRef(false), last = useRef(first || saved.current.code);
  const [why, setWhy] = useState("");

  const dial = async code => {
    last.current = code; setWhy(""); setMode("dial"); if (link.current) { link.current.onClose = null; link.current.close(); link.current = null; }
    try {
      // 1 回でつながらなければ、もう 1 回だけ初めからやり直す。初めてのときは、PC の側で「許可」を押すあいだも待つ
      let l = null;
      for (const ms of saved.current.name ? [5000, 5000] : [7000, 10000]) {
        try { l = await dialPc(code, ms); break; } catch (e) { if (!alive.current || e.message === "code") throw e; }
      }
      if (!l) throw new Error("timeout");
      if (!alive.current) { l.close(); return; }
      link.current = l; l.onClose = () => { if (link.current === l) { link.current = null; if (alive.current) { setMode("fail"); setBusy(null); busyRef.current = false; setPick(null); } } };
      const r = await l.ask({ t:"hi", v:LINK_VER, name:here });
      saved.current = { code:"#pc=" + /#pc=([\w-]+)/.exec(code)[1], name:r.name }; lsSet(PC_KEY, JSON.stringify(saved.current));
      if (!alive.current) return;
      const some = give => rowsOf(r.list, give).some(x => x.words.length);
      setPc({ name:r.name, list:r.list }); setOff({}); setDone({}); setDir(!some(true) && some(false) ? "take" : "give"); setMode("on");
    } catch (e) {
      if (!alive.current) return;
      if (e.message === "version" && link.current) { link.current.onClose = null; link.current.close(); link.current = null; }
      setWhy(e.message); setMode("fail");
    }
  };
  useEffect(() => {
    alive.current = true;
    if (first || saved.current.code) dial(first || saved.current.code);
    // 裏に回っているあいだに切れたら、戻ったときにつなぎ直す
    const back = () => { if (document.visibilityState === "visible" && !link.current && last.current && alive.current && modeRef.current === "fail") dial(last.current); };
    document.addEventListener("visibilitychange", back);
    return () => { alive.current = false; document.removeEventListener("visibilitychange", back); if (link.current) { link.current.onClose = null; link.current.close(); link.current = null; } };
  }, []);
  const modeRef = useRef(mode); modeRef.current = mode;

  // 渡す側・受け取る側の一覧を見比べて、行を作る
  const give = dir === "give";
  const rowsOf = (list, give) => {
    const mine = shareList(shareStore.get()), from = give ? mine : list, to = give ? list : mine;
    const rows = from.events.map(e => { const d = shareDiff(e, from.events, to.events); return { key:"e" + e.lid, lid:e.lid, name:e.name, sub:[shortDate(e.date), e.n ? `売上 ${e.n}件 ${fmt(e.yen)}` : ""].filter(Boolean).join("　"), words:shareWord(d) }; });
    const cd = circleDiff(from.circles, to.circles);
    if (from.circles.length) rows.push({ key:CIRCLES, name:"サークル帳", sub:`${from.circles.length}件`, words:cd.length ? [`${cd.length}件`] : [] });
    return rows;
  };
  const rows = useMemo(() => mode === "on" && pc.list ? rowsOf(pc.list, give) : [], [mode, give, pc.list, done]);
  const checked = r => done[r.key] === undefined && (off[r.key] === undefined ? r.words.length > 0 : off[r.key]);
  const todo = rows.filter(checked);
  const ask = m => link.current ? link.current.ask(m) : Promise.reject(new Error("closed"));
  const choose = (name, twin) => new Promise(ok => setPick({ name, twin, ok }));

  const runOne = async r => {
    if (r.key === CIRCLES) {
      if (give) {
        const all = takeOutCircles(), want = new Set(circleDiff(all.map(({ gid, c, v }) => ({ gid, k:hashText(circleKey(c)), v })), pc.list.circles).map(c => c.gid)), list = all.filter(c => want.has(c.gid));
        await ask({ t:"circles", list:foldImages(list) });
        shareStore.set(markCircles(shareStore.get(), list));
      } else {
        const list = unfoldImages((await ask({ t:"getCircles" })).list);
        shareStore.set(receiveCircles(shareStore.get(), list).st);
        await ask({ t:"gotCircles" });
      }
      return "";
    }
    if (give) {
      const p = takeOut(r.lid); if (!p) return null;
      const ev = foldImages(p); let same, a = await ask({ t:"put", ev, twin:true });   // twin: この端末は「同じ名前のイベント」を聞ける
      if (a.twin) { same = await choose(r.name, true); if (!same) return null; a = await ask({ t:"put", ev, same }); }
      if (a.ask) { const s = await choose(r.name); if (!s) return null; a = await ask({ t:"put", ev, same, pick: s === "here" ? "theirs" : "mine" }); }
      shareStore.set(markShared(shareStore.get(), p, a.r.as));
      return doneWord(a.r);
    }
    const p = unfoldImages((await ask({ t:"get", lid:r.lid })).ev);
    let same, a = receiveEvent(shareStore.get(), p, deviceId());
    if (a.twin) { same = await choose(r.name, true); if (!same) return null; a = receiveEvent(shareStore.get(), p, deviceId(), undefined, same); }
    if (a.ask) { const s = await choose(r.name); if (!s) return null; a = receiveEvent(shareStore.get(), p, deviceId(), s === "here" ? "mine" : "theirs", same); }
    shareStore.set(a.st);
    await ask({ t:"got", lid:r.lid, as:a.as });
    return doneWord(a);
  };
  const run = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    const ends = {};
    try {
      for (const r of todo) { setBusy(r.key); const w = await runOne(r); if (w !== null) { ends[r.key] = w; setDone({ ...ends }); } }
      const { list } = await ask({ t:"list" }); setPc(p => ({ ...p, list }));
    } catch (e) { if (link.current) link.current.close(); }   // 途中で切れたら、つなぎ直しの画面にする（終わった分はそのまま残る）
    busyRef.current = false;
    if (alive.current) { setBusy(null); setOff({}); }
  };
  const turn = d => { if (busyRef.current) return; setDir(d); setOff({}); setDone({}); };

  const head = (
    <div style={{ display:"flex", alignItems:"center", gap:8, minWidth:0 }}>
      <span style={{ fontSize:fz(15), fontWeight:800, color:C.text, flexShrink:0 }}>PC とつなぐ</span>
      {mode === "on" && <span style={{ display:"inline-flex", alignItems:"center", gap:5, minWidth:0, fontSize:fz(12), fontWeight:700, color:C.success }}><LinkDot on /><span style={{ overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{pc.name}</span></span>}
    </div>
  );
  return (
    <InfoSheet head={head} onClose={() => { if (!busyRef.current) onClose(); }}>
      {mode === "scan" && <QrScan onCode={dial} />}
      {mode === "dial" && <div style={{ padding:"44px 0 48px", textAlign:"center", color:C.sub, fontSize:fz(14), fontWeight:700 }}>つないでいます…</div>}
      {mode === "fail" && (
        <div style={{ padding:"18px 0 4px" }}>
          <div style={{ textAlign:"center", color:C.text, fontSize:fz(14), fontWeight:700, marginBottom:6 }}>PC につながりません</div>
          <div style={{ textAlign:"center", color:C.muted, fontSize:fz(12), lineHeight:1.7, marginBottom:18 }}>{why === "version" ? "PC と iPhone・iPad の頒布レジを、どちらも新しくしてください" : "PC の頒布レジを開き、同じ Wi-Fi につないでください"}
            {why !== "version" && !saved.current.name && <><br/>PC に Windows の確認が出ていたら「許可」を押してください</>}</div>
          <div style={{ display:"flex", gap:8 }}>
            <button onClick={() => dial(last.current)} style={linkBtn(true)}>つなぎ直す</button>
            <button onClick={() => setMode("scan")} style={linkBtn(false)}>QR を読み取る</button>
          </div>
        </div>
      )}
      {mode === "on" && (
        <>
          <SegCtrl options={[{ id:"give", label:"PC へ渡す" }, { id:"take", label:"PC から受け取る" }]} value={dir} onChange={turn} />
          <div style={{ margin:"10px 0 12px", border:`1px solid ${C.border}`, borderRadius:14, background:C.surface, overflow:"hidden" }}>
            {rows.length === 0 && <div style={{ padding:"30px 0", textAlign:"center", color:C.muted, fontSize:fz(13) }}>{give ? "渡すイベントがありません" : "PC にイベントがありません"}</div>}
            {rows.map((r, i) => {
              const fin = done[r.key], on = checked(r), now = busy === r.key;
              return (
                <button key={r.key} role="checkbox" aria-checked={on} disabled={!!busy || fin !== undefined} onClick={() => setOff(p => ({ ...p, [r.key]:!on }))} className="no-press"
                  style={{ width:"100%", display:"flex", alignItems:"center", gap:11, minHeight:56, padding:"8px 12px", border:"none", borderTop: i ? `1px solid ${C.border}` : "none", background:"none", textAlign:"left", cursor: busy ? "default" : "pointer" }}>
                  {fin !== undefined
                    ? <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={C.success} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}><polyline points="20 6 9 17 4 12"/></svg>
                    : <LinkCheck on={on} off={!!busy && !now} />}
                  <span style={{ flex:1, minWidth:0 }}>
                    <span style={{ display:"block", color:C.text, fontSize:fz(14), fontWeight:700, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{r.name}</span>
                    {r.sub && <span style={{ display:"block", color:C.muted, fontSize:fz(11), marginTop:1 }}>{r.sub}</span>}
                  </span>
                  <span style={{ flexShrink:0, maxWidth:"42%", textAlign:"right", fontSize:fz(12), fontWeight:800, lineHeight:1.4, color: fin !== undefined ? C.success : r.words.length ? C.accent : C.muted }}>
                    {now ? "…" : fin !== undefined ? fin || (give ? "渡しました" : "受け取りました") : r.words.length ? r.words.map(w => <span key={w} style={{ display:"block" }}>{w}</span>) : "同じ"}
                  </span>
                </button>
              );
            })}
          </div>
          <button onClick={run} disabled={!!busy || !todo.length} style={linkBtn(true, !busy && !todo.length)}>
            {busy ? (give ? "渡しています…" : "受け取っています…") : give ? "渡す" : "受け取る"}
          </button>
        </>
      )}
      {pick && <PickSide name={pick.name} twin={pick.twin} here={here} onPick={v => { const ok = pick.ok; setPick(null); ok(v); }} />}
    </InfoSheet>
  );
}
// カメラのアプリで QR を読むと、ホーム画面のアプリではなく Safari で開いてしまう（データは別）。そのままつなぐ前に知らせる
function PcFromLink({ code, onGo, onClose }) {
  return (
    <InfoSheet head={<span style={{ fontSize:fz(15), fontWeight:800, color:C.text }}>PC とつなぐ</span>} onClose={onClose}>
      <div style={{ color:C.text, fontSize:fz(14), fontWeight:600, lineHeight:1.8, padding:"8px 2px 16px" }}>ホーム画面の頒布レジを使っているときは、そのアプリの「メニュー」→「PC とつなぐ」で読み取ってください。</div>
      <div style={{ display:"flex", gap:8 }}>
        <button onClick={() => onGo(code)} style={linkBtn(true)}>この画面でつなぐ</button>
        <button onClick={onClose} style={linkBtn(false)}>閉じる</button>
      </div>
    </InfoSheet>
  );
}
function PhoneShare() {
  const [open, setOpen] = useState(null); // null / { first } / { from:コード }
  useEffect(() => {
    shareApi.open = () => setOpen({});
    if (canDial() && pcCode(location.hash)) {
      const code = location.hash; try { history.replaceState(null, "", location.pathname); } catch (e) { /* 消せなくても続ける */ }
      lsSet(PC_SHOW_KEY, "1"); setOpen({ from:code });
    }
    return () => { shareApi.open = null; };
  }, []);
  if (!open) return null;
  if (open.from) return <PcFromLink code={open.from} onGo={code => setOpen({ first:code })} onClose={() => setOpen(null)} />;
  return <PcSheet first={open.first} onClose={() => setOpen(null)} />;
}

// ── PC 側 ──
// iPhone・iPad からの頼みごとに返事をする。given: 渡した物（受け取った知らせが来たら、渡し終えた印を付ける）
async function deskAnswer(client, m, note) {
  const key = client.id + ":" + m.lid;
  if (m.t === "hi") {
    if (m.v !== LINK_VER) throw new Error("version");
    client.name = m.name || "iPhone"; client.given = new Map(); note.changed();
    return { v:LINK_VER, name:note.name, list:shareList(shareStore.get()) };
  }
  if (m.t === "list") return { list:shareList(shareStore.get()) };
  if (m.t === "put") {
    const p = unfoldImages(m.ev);
    if (!client.kept) { client.kept = true; await deskCall("data_keep").catch(() => {}); }   // 受け取る前のデータを、控えに取っておく
    const r = receiveEvent(shareStore.get(), p, deviceId(), m.pick, m.same || (m.twin ? undefined : "same"));
    if (r.twin || r.ask) return r.twin ? { twin:true } : { ask:true };
    shareStore.set(r.st);
    note.log({ name:p.event.name, word:doneWord(r) || "受け取りました", evId:p.sales.length ? r.evId : null, from:client.name });
    return { r:{ added:r.added, newSales:r.newSales, lostSales:r.lostSales, as:r.as } };
  }
  if (m.t === "get") { const p = takeOut(m.lid); if (!p) throw new Error("none"); client.given.set(key, p); return { ev:foldImages(p) }; }
  if (m.t === "got") { const p = client.given.get(key); if (p) { shareStore.set(markShared(shareStore.get(), p, m.as)); note.log({ name:p.event.name, word:"渡しました", from:client.name }); } return {}; }
  if (m.t === "circles") {
    const r = receiveCircles(shareStore.get(), unfoldImages(m.list)); shareStore.set(r.st);
    note.log({ name:"サークル帳", word:[r.added && `追加 ${r.added}件`, r.changed && `変更 ${r.changed}件`].filter(Boolean).join("・") || "受け取りました", from:client.name });
    return { added:r.added, changed:r.changed };
  }
  if (m.t === "getCircles") { const list = takeOutCircles(); client.given.set(CIRCLES, list); return { list:foldImages(list) }; }
  if (m.t === "gotCircles") { const list = client.given.get(CIRCLES); if (list) { shareStore.set(markCircles(shareStore.get(), list)); note.log({ name:"サークル帳", word:"渡しました", from:client.name }); } return {}; }
  throw new Error("unknown");
}
function DeskShare() {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(null);     // { svg, name } / { err }
  const [clients, setClients] = useState([]);
  const [log, setLog] = useState([]);
  const [showQr, setShowQr] = useState(false);
  const conn = useRef(new Map()), nameRef = useRef("PC");
  const start = (cmd = "link_start") => deskCall(cmd).then(i => { nameRef.current = i.name || "PC"; setInfo(i); }, e => setInfo({ err:String(e) }));
  useEffect(() => {
    const m = conn.current, refresh = () => setClients([...m.values()].filter(c => c.name).map(c => ({ id:c.id, name:c.name })));
    const note = { get name() { return nameRef.current; }, changed:() => { setShowQr(false); refresh(); },
      log: x => { const d = new Date(); setLog(p => [{ ...x, at:`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`, key:Math.random() }, ...p].slice(0, 30)); setOpen(true); } };
    const reply = (id, o) => deskCall("link_send", new TextEncoder().encode(JSON.stringify(o)), { headers:{ client:String(id) } });
    const un = DESK.event.listen("link", ({ payload:{ kind, client, msg } }) => {
      if (kind === "open") m.set(client, { id:client, line:Promise.resolve() });
      else if (kind === "close") { m.delete(client); refresh(); }
      else {
        const c = m.get(client); if (!c) return;
        c.line = c.line.then(async () => {   // 1つずつ順に返事をする
          const q = JSON.parse(new TextDecoder().decode(await deskCall("link_take", { id:msg })));
          let a; try { a = await deskAnswer(c, q, note); } catch (e) { a = { err:e.message || "error" }; }
          await reply(client, { ...a, a:q.q });
        }).catch(() => {});
      }
    });
    un.then(() => deskCall("link_resume")).then(i => { if (i) { nameRef.current = i.name || "PC"; setInfo(i); } }, () => {});   // 一度つないだことがあれば、開いたときから待つ（iPhone から QR なしでつながるように）
    shareApi.open = () => { setOpen(true); start(); };
    return () => { shareApi.open = null; un.then(f => f()); };
  }, []);
  // 開いているあいだに Wi-Fi をつなぎ替えたら、QR も作り直す
  useEffect(() => { if (!open) return undefined; const t = setInterval(() => start(), 4000); return () => clearInterval(t); }, [open]);
  useEffect(() => { if (!open) return undefined; const key = e => { if (e.key === "Escape") setOpen(false); }; window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key); }, [open]);
  if (!open) return null;
  const qr = info && info.svg && (!clients.length || showQr);
  return (
    <InfoSheet head={<span style={{ fontSize:fz(15), fontWeight:800, color:C.text }}>iPhone・iPad とつなぐ</span>} onClose={() => setOpen(false)}>
      {info && info.err && <div style={{ padding:"34px 0", textAlign:"center", color:C.text, fontSize:fz(13), fontWeight:700 }}>{info.err === "network" ? "Wi-Fi か LAN につないでください" : "受け口を用意できませんでした"}</div>}
      {clients.map(c => (
        <div key={c.id} style={{ display:"flex", alignItems:"center", gap:8, padding:"6px 2px 8px", color:C.success, fontSize:fz(13), fontWeight:800 }}><LinkDot on />{c.name} とつながっています</div>
      ))}
      {qr && (
        <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:10, padding:"8px 0 6px" }}>
          <div role="img" aria-label="つなぐための QR" style={{ width:232, height:232, padding:12, boxSizing:"border-box", background:"#fff", borderRadius:14, border:`1px solid ${C.border}` }} dangerouslySetInnerHTML={{ __html:info.svg }} />
          <div style={{ color:C.sub, fontSize:fz(12), fontWeight:700, textAlign:"center" }}>iPhone・iPad の頒布レジで「メニュー」→「PC とつなぐ」</div>
        </div>
      )}
      {log.length > 0 && (
        <div style={{ margin:"6px 0 2px", border:`1px solid ${C.border}`, borderRadius:14, background:C.surface, overflow:"hidden" }}>
          {log.map((x, i) => (
            <div key={x.key} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 12px", borderTop: i ? `1px solid ${C.border}` : "none" }}>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ color:C.text, fontSize:fz(14), fontWeight:700, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{x.name}</div>
                <div style={{ color:C.muted, fontSize:fz(11), marginTop:1 }}>{x.at}　{x.from}</div>
              </div>
              <span style={{ color:C.success, fontSize:fz(12), fontWeight:800, flexShrink:0 }}>{x.word}</span>
              {x.evId != null && <SmBtn accent onClick={() => { setOpen(false); shareStore.show(x.evId); }}>売上を見る</SmBtn>}
            </div>
          ))}
        </div>
      )}
      {info && info.svg && (
        <div style={{ display:"flex", justifyContent:"center", gap:8, marginTop:12 }}>
          {clients.length > 0 && <SmBtn onClick={() => setShowQr(v => !v)}>{showQr ? "QR をしまう" : "ほかの端末もつなぐ"}</SmBtn>}
          <button title="今までに読み取った端末は、つながらなくなります" onClick={() => start("link_reset")}
            style={{ padding:"6px 11px", borderRadius:8, cursor:"pointer", fontSize:fz(12), fontWeight:700, border:`1px solid ${C.border}`, color:C.sub, background:C.surface3 }}>QR を作り直す</button>
        </div>
      )}
    </InfoSheet>
  );
}
const ShareHost = React.memo(function ShareHost() { return DESK ? <DeskShare /> : <PhoneShare />; });

// ── MAIN APP ────────────────────────────────────────────────
// ── メニュー ─────────────────────────────────────────────────
// 開いている状態はこの部品の中だけで持つ（開くたびにアプリ全体を描き直さない）。
// ダークモード・スリープ防止は切り替えてもメニューを閉じない。
// メニューは常に描いておき、開閉は位置と背景の濃さを切り替えるだけにする（開くたびに作り直さないので最初のコマが詰まらない）。
// 板の影（大きなぼかし）は描くのが重いので付けず、下の境目は線で見せる。動きは位置だけ（透明度を変えると重い）
const menuApi = { open: null };
const openAppMenu = () => { if (menuApi.open) menuApi.open(); };
function MenuSwitch({ on }) {
  return (
    <span aria-hidden="true" style={{ width:44, height:26, borderRadius:99, flexShrink:0, boxSizing:"border-box",
      background: on ? C.accent : C.surface3, border:`1px solid ${on ? C.accent : C.border}`,
      display:"flex", alignItems:"center", padding:2 }}>
      <span style={{ width:20, height:20, borderRadius:"50%", background:"#fff",
        boxShadow:"0 1px 3px rgba(0,0,0,0.25)", transform: on ? "translateX(18px)" : "none", transition:"transform 0.15s" }} />
    </span>
  );
}
function AppMenu({ isDark, setIsDark, actionMode, setActionMode, onGuide, onShare, onExport, onImport, onReset }) {
  const [open, setOpen] = useState(false);
  const [pcOn, setPcOn] = useState(pcMenuOn);
  useEffect(() => { menuApi.open = () => { setPcOn(pcMenuOn()); setOpen(true); }; return () => { menuApi.open = null; }; }, []);
  // 見出しの長押しで「PC とつなぐ」を出し入れする（PC 版を公開するまでの仮の出し方）
  const hold = useRef(0);
  const holdStart = () => { clearTimeout(hold.current); if (!DESK && canDial()) hold.current = setTimeout(() => { lsSet(PC_SHOW_KEY, pcMenuOn() ? null : "1"); setPcOn(pcMenuOn()); }, 900); };
  const holdEnd = () => clearTimeout(hold.current);
  const [noSleep, setNoSleep] = useState(false);
  useEffect(() => {
    if (!noSleep) return undefined;
    let lock = null, on = true;
    // 裏に回ると端末の側で切れるので、戻ったときに付け直す
    const req = async () => {
      if (document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try { const l = await navigator.wakeLock?.request("screen"); if (on) lock = l; else l?.release(); } catch(e) { /* 使えない端末 */ }
    };
    req(); document.addEventListener("visibilitychange", req);
    return () => { on = false; document.removeEventListener("visibilitychange", req); try { lock?.release(); } catch(e) { /* もう切れている */ } };
  }, [noSleep]);
  const close = () => setOpen(false);
  const chev = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2.2"><polyline points="9 18 15 12 9 6"/></svg>;
  const items = [
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
      label:"操作ガイド", sub:"基本的な使い方を確認する",
      onClick:() => { close(); onGuide(); } },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>,
      label:"ダークモード", sub:"暗い配色で表示する", toggle:isDark,
      onClick:() => setIsDark(p => !p) },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>,
      label:"スリープ防止", sub:"画面が暗くならないようにする", toggle:noSleep,
      onClick:() => setNoSleep(p => !p) },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="3" y1="12" x2="21" y2="12"/></svg>,
      label:"複製・削除の操作", sub:"一覧の行の複製・削除のしかた",
      seg:[["swipe","スワイプ"],["button","ボタン"]], value:actionMode, onSeg:setActionMode },
    pcOn && { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M13 15H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1"/><path d="M6 19h6"/><rect x="16" y="10" width="6" height="11" rx="1.5"/></svg>,
      label: DESK ? "iPhone・iPad とつなぐ" : "PC とつなぐ", sub: DESK ? "同じ Wi-Fi の端末とデータを渡し合う" : "同じ Wi-Fi の PC とデータを渡し合う",
      onClick:() => { close(); onShare(); } },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>,
      label:"バックアップ", sub:"データをJSONファイルで書き出す",
      onClick:() => { close(); onExport(); } },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>,
      label:"バックアップから復元", sub:"JSONファイルからデータを読み込む",
      onClick:() => { close(); onImport(); } },
    { icon:<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2.2"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 .49-4.95"/></svg>,
      label:"データをリセット", sub:"全データを初期状態に戻す", color:C.danger,
      onClick:() => { close(); onReset(); } },
  ].filter(Boolean);
  return (
    <div aria-hidden={open ? undefined : "true"} onClick={close}
      style={{ position:"fixed", inset:0, zIndex:9800, pointerEvents: open ? "auto" : "none",
        visibility: open ? "visible" : "hidden", transition: open ? "none" : "visibility 0s linear 0.2s" }}>
      <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)", opacity: open ? 1 : 0, transition:"opacity 0.15s ease" }} />
      <div style={{ position:"absolute", top:0, left:0, right:0, maxHeight:"100%", overflowY:"auto", boxSizing:"border-box", background:C.surface,
        borderRadius:"0 0 20px 20px", borderBottom:`1px solid ${C.border}`,
        transform: open ? "none" : "translateY(-100%)", transition:"transform 0.2s cubic-bezier(0.2,0,0,1)", padding:"calc(16px + env(safe-area-inset-top)) 0 20px" }}
        onClick={e => e.stopPropagation()}>
        <div style={{ display:"flex", alignItems:"center", padding:"0 20px 14px", borderBottom:`1px solid ${C.border}`, marginBottom:8 }}>
          <span onPointerDown={holdStart} onPointerUp={holdEnd} onPointerCancel={holdEnd} onPointerLeave={holdEnd} onContextMenu={e => e.preventDefault()}
            style={{ fontSize:fz(16), fontWeight:800, color:C.text, userSelect:"none", WebkitUserSelect:"none", WebkitTouchCallout:"none" }}>メニュー</span>
          <button onClick={close} aria-label="閉じる" style={{ marginLeft:"auto", background:"none", border:"none",
            cursor:"pointer", color:C.muted, padding:4, display:"flex" }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
        {items.map((item, i) => item.seg ? (
          // 2つから選ぶ設定（押してもメニューは閉じない）
          <div key={i} style={{ width:"100%", display:"flex", alignItems:"center", gap:14, padding:"12px 20px", boxSizing:"border-box" }}>
            <div style={{ color:C.accent, flexShrink:0 }}>{item.icon}</div>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:fz(14), fontWeight:700, color:C.text }}>{item.label}</div>
              <div style={{ fontSize:fz(11), color:C.muted, marginTop:1 }}>{item.sub}</div>
            </div>
            <div role="radiogroup" aria-label={item.label} style={{ display:"inline-flex", flexShrink:0, padding:2, gap:2, borderRadius:10, background:C.surface3, border:`1px solid ${C.border}` }}>
              {item.seg.map(([v, l]) => {
                const on = item.value === v;
                return (
                  <button key={v} role="radio" aria-checked={on} onClick={() => item.onSeg(v)} className="no-press"
                    style={{ height:30, padding:"0 11px", borderRadius:8, border:"none", cursor:"pointer", whiteSpace:"nowrap",
                      fontSize:fz(12), fontWeight:800, background: on ? C.surface : "transparent", color: on ? C.accent : C.sub,
                      boxShadow: on ? "0 1px 2px rgba(0,0,0,0.14)" : "none" }}>{l}</button>
                );
              })}
            </div>
          </div>
        ) : (
          <button key={i} onClick={item.onClick} role={item.toggle !== undefined ? "switch" : undefined}
            aria-checked={item.toggle !== undefined ? !!item.toggle : undefined}
            className={item.toggle !== undefined ? "no-press" : undefined}
            style={{ width:"100%", display:"flex", alignItems:"center", gap:14, padding:"12px 20px",
              background:"none", border:"none", cursor:"pointer", textAlign:"left" }}>
            <div style={{ color: item.color || C.accent, flexShrink:0 }}>{item.icon}</div>
            <div style={{ flex:1 }}>
              <div style={{ fontSize:fz(14), fontWeight:700, color: item.color || C.text }}>{item.label}</div>
              <div style={{ fontSize:fz(11), color:C.muted, marginTop:1 }}>{item.sub}</div>
            </div>
            {item.toggle !== undefined ? <MenuSwitch on={!!item.toggle} /> : chev}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── 操作ガイド ─────────────────────────────────────────────────
// メニューと同じく、開いている状態はこの部品の中だけで持ち、常に描いておいて表示を切り替えるだけにする。
// 板の大きな影・透明度の動きは付けない（開くのが重くなるため）
const guideApi = { open: null };
// mode: 一覧の行の操作（"swipe" / "button"）。説明の文言をそれに合わせる
function GuideModal({ mode }) {
  const [open, setOpen] = useState(false);
  const btnMode = mode === "button";
  const rowOps = btnMode ? "一覧の行は右上の×で削除、「複製」ボタンで複製できます" : "一覧の行は左へスワイプすると削除、右へスワイプすると複製できます";
  useEffect(() => { guideApi.open = () => setOpen(true); return () => { guideApi.open = null; }; }, []);
  const close = () => setOpen(false);
  return (
    <div aria-hidden={open ? undefined : "true"} onClick={close}
      style={{ position:"fixed", inset:0, zIndex:9900, pointerEvents: open ? "auto" : "none",
        visibility: open ? "visible" : "hidden", transition: open ? "none" : "visibility 0s linear 0.15s" }}>
      <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)", opacity: open ? 1 : 0, transition:"opacity 0.15s ease" }} />
      <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,4vh,40px) 16px", pointerEvents:"none" }}>
        {/* 板は閉じたらすぐ消す（後ろの暗さだけ少しかけて戻す） */}
        <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:480, maxHeight:"min(80vh,calc(100svh - 60px))",
          background:C.surface, borderRadius:20, border:`1px solid ${C.border}`, boxSizing:"border-box",
          display:"flex", flexDirection:"column", pointerEvents: open ? "auto" : "none", visibility: open ? "visible" : "hidden" }}>
          <div style={{ display:"flex", alignItems:"center", padding:"16px 20px", borderBottom:`1px solid ${C.border}`, flexShrink:0 }}>
            <span style={{ fontSize:fz(16), fontWeight:800, color:C.text, flex:1 }}>操作ガイド</span>
            <button onClick={close} aria-label="ガイドを閉じる" style={{ background:"none", border:"none", cursor:"pointer", color:C.muted, padding:4, display:"flex" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div style={{ flex:1, overflowY:"auto", padding:"16px 20px" }}>
                {[
                  { title:<span style={{display:"inline-flex",alignItems:"center",gap:5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>レジタブ</span>,
                    desc:"商品をタップするとカートに追加されます。硬貨・お札ボタンで金額を入力するとお釣りが自動計算されます。「会計完了」ボタンで売上が記録されます。" },
                  { title:<span style={{display:"inline-flex",alignItems:"center",gap:5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>商品タブ</span>,
                    desc:"単品・セットの登録・編集ができます。画像も設定可能です。並び順タブでレジ画面の表示順を変更できます。ジャンルを付けると、レジと並び順がジャンルごとに区切られます。" + rowOps + "（メニューで" + (btnMode ? "スワイプ式" : "ボタン式") + "にも切り替えられます）。" },
                  { title:<span style={{display:"inline-flex",alignItems:"center",gap:5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>イベントタブ</span>,
                    desc:"イベントを複数登録できます。商品・在庫はイベントごとに独立管理されます。開催日・申込締切・入稿締切などの日付も設定でき、カレンダー表示で確認でき、日付を押すとその日に予定を追加できます。" + rowOps + "。" },
                  { title:<span style={{display:"inline-flex",alignItems:"center",gap:5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>売上タブ</span>,
                    desc:"リアルタイムで売上を確認できます。取引や商品を押すと中身・売れた時間を確認できます。取引履歴は" + (btnMode ? "行の右上の×で" : "行を左へスワイプすると") + "個別に削除（在庫を戻す）できます。CSVエクスポートも可能です。" },
                  { title:<span style={{display:"inline-flex",alignItems:"center",gap:5}}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>挨拶タブ</span>,
                    desc:"サークル帳にサークルを登録し、挨拶リストに追加して挨拶回りの進捗を管理できます。メモ機能もあります。" + (btnMode ? "行の右上の×を押すと" : "行を左へスワイプすると") + "、挨拶リストからは外れ（サークル帳には残ります）、サークル帳からは削除されます。" },
                ].map((item, i) => (
              <div key={i} style={{ marginBottom:16, padding:"12px 14px", background:C.surface2, borderRadius:12 }}>
                <div style={{ fontWeight:800, fontSize:fz(13), color:C.text, marginBottom:5 }}>{item.title}</div>
                <div style={{ fontSize:fz(13), color:C.sub, lineHeight:1.7 }}>{item.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
const MemoGuideModal = React.memo(GuideModal); // 配色（theme）・文字の大きさ（fs）・行の操作（mode）が変わったときだけ描き直す

// ── データのリセットの確認 ──────────────────────────────────────
// 開いている状態と入力は、この部品の中だけで持つ（開く・閉じる・入力のたびにアプリ全体を描き直さない）。
// 板の動き（拡大・ずらし）は付けず、後ろを暗くするだけにする
const resetApi = { open: null };
function ResetModal({ onConfirm }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  useEffect(() => { resetApi.open = () => { setInput(""); setOpen(true); }; return () => { resetApi.open = null; }; }, []);
  if (!open) return null;
  const close = () => setOpen(false);
  const ready = input === "リセット";
  return (
    <div style={{ position:"fixed", inset:0, zIndex:9900 }} onClick={close}>
      <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.55)", animation:"fadeIn 0.12s both" }} />
      <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center", padding:"40px 20px" }}>
        <div role="alertdialog" aria-label="データをリセット" onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:320, maxHeight:"100%",
          background:C.surface, borderRadius:20, border:`1px solid ${C.border}`, overflowX:"hidden", overflowY:"auto" }}>
          <div style={{ padding:"24px 20px 16px", textAlign:"center" }}>
            <div style={{ color:C.danger, marginBottom:12, display:"flex", justifyContent:"center" }}>
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke={C.danger} strokeWidth="2">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" fill={C.dangerDim} stroke={C.danger}/>
                <line x1="12" y1="9" x2="12" y2="13" stroke={C.danger} strokeWidth="2.5" strokeLinecap="round"/>
                <line x1="12" y1="17" x2="12" y2="17" stroke={C.danger} strokeWidth="3" strokeLinecap="round"/>
              </svg>
            </div>
            <div style={{ fontWeight:800, fontSize:fz(16), color:C.text, marginBottom:8 }}>データをリセット</div>
            <div style={{ fontSize:fz(13), color:C.sub, lineHeight:1.7 }}>全ての商品・売上・イベントデータが初期状態に戻ります。この操作は取り消せません。</div>
            <div style={{ marginTop:16, textAlign:"left" }}>
              <div style={{ fontSize:fz(12), color:C.sub, marginBottom:6 }}>確認のため「<span style={{ fontWeight:800, color:C.danger }}>リセット</span>」と入力してください</div>
              {/* 文字は 16px（iPhone で入力時に画面が拡大されないように） */}
              <input value={input} onChange={e => setInput(e.target.value)} placeholder="リセット" aria-label="確認の入力"
                style={{ width:"100%", padding:"10px 13px", borderRadius:10,
                  border:`1.5px solid ${ready ? C.danger : C.border}`,
                  background: ready ? C.dangerDim : C.surface,
                  fontSize:16, color:C.text, outline:"none", boxSizing:"border-box" }} />
            </div>
          </div>
          <div style={{ display:"flex", borderTop:`1px solid ${C.border}` }}>
            <button disabled={!ready} onClick={() => { close(); onConfirm(); }}
              style={{ flex:1, padding:"14px", background:"none", border:"none", borderRight:`1px solid ${C.border}`,
                cursor: ready ? "pointer" : "default", fontWeight:800, fontSize:fz(14),
                color: ready ? C.danger : C.muted, opacity: ready ? 1 : 0.4 }}>リセット</button>
            <button onClick={close}
              style={{ flex:1, padding:"14px", background:"none", border:"none",
                cursor:"pointer", fontWeight:700, fontSize:fz(14), color:C.sub }}>キャンセル</button>
          </div>
        </div>
      </KbFit>
    </div>
  );
}
const MemoResetModal = React.memo(ResetModal);

// タブの中身は、渡す値（配色 theme を含む）が前と同じなら描き直さない。
// 表示に戻したときや、メニューを開いたときなどに中身全体を作り直さずに済む
const EMPTY_ARR = [];
const MemoAppMenu = React.memo(AppMenu); // 開いていないときにアプリが描き直されても、メニューは描き直さない
const MemoRegisterTab = React.memo(RegisterTab);
const MemoItemsTab = React.memo(ItemsTab);
const MemoEventsTab = React.memo(EventsTab);
const MemoSalesTab = React.memo(SalesTab);
const MemoGreetingTab = React.memo(GreetingTab);

// ── 右上のイベント切り替え ──────────────────────────────────
// iPhone・iPad（指で操作）: iOS の選択（ホイール）をそのまま使う（見えない select を重ねる）。
// Windows・Mac（マウス）: ページ送りの一覧と同じ形の一覧を下に開く
const CAL_ICON_SM = (color) => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={color||C.accent} strokeWidth="2.5" style={{marginRight:4,flexShrink:0,verticalAlign:"middle"}}>
    <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/>
    <line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
  </svg>
);
function EventSwitcher({ events, activeEvent, onChange, small }) {
  const col = activeEvent.color || C.accent;
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const down = e => {
      const r = rootRef.current;
      if (!r || r.contains(e.target)) return;
      setOpen(false);
      // 外を押して閉じたときは、その一押しで下のボタンなどが反応しないようにする
      const t0 = performance.now();
      const eat = ev => { window.removeEventListener("click", eat, true); if (performance.now() - t0 < 800) { ev.stopPropagation(); ev.preventDefault(); } };
      window.addEventListener("click", eat, true);
      setTimeout(() => window.removeEventListener("click", eat, true), 800);
    };
    const key = e => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); };
  }, [open]);
  // 開いたとき、使っているイベントが一覧の真ん中に見えるようにする
  useLayoutEffect(() => {
    const m = menuRef.current;
    const on = m && m.querySelector('[aria-selected="true"]');
    if (on) m.scrollTop = Math.max(0, on.offsetTop - (m.clientHeight - on.offsetHeight) / 2);
  }, [open]);
  const chip = (
    <span style={{ fontSize:fz(small ? 11 : 12), color:col, fontWeight:700, padding: small ? "3px 9px" : "4px 12px",
      whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis", minWidth:0, userSelect:"none", display:"flex", alignItems:"center", pointerEvents:"none" }}>
      {CAL_ICON_SM(col)}<span style={{ overflow:"hidden", textOverflow:"ellipsis" }}>{activeEvent.name}</span>
    </span>
  );
  if (!FINE_POINTER) return (
    <div style={{ position:"relative", display:"inline-flex", minWidth:0, flexShrink:1, background:col + "22", borderRadius:20 }}>
      {chip}
      <select value={activeEvent.id} onChange={e => onChange(Number(e.target.value))} aria-label="使うイベント"
        style={{ position:"absolute", inset:0, opacity:0, cursor:"pointer", width:"100%", height:"100%", fontSize:16 }}>
        {events.map(ev => <option key={ev.id} value={ev.id}>{ev.name}</option>)}
      </select>
    </div>
  );
  const dark = C === THEMES.dark;
  return (
    <div ref={rootRef} style={{ position:"relative", display:"inline-flex", minWidth:0, flexShrink:1, "--pg-press":C.accentSoft, "--pg-hover":C.surface3 }}>
      <button onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label="使うイベント" className="no-press"
        style={{ display:"inline-flex", alignItems:"center", minWidth:0, maxWidth:"100%", padding:"0 9px 0 0", border:"none", borderRadius:20, cursor:"pointer",
          background:col + "22", boxShadow: open ? `0 0 0 2px ${col}66` : "none" }}>
        {chip}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke={col} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          style={{ display:"block", flexShrink:0, transform: open ? "rotate(180deg)" : "none", transition:"transform 0.15s ease" }}><polyline points="6 9 12 15 18 9" /></svg>
      </button>
      {open && (
        <div ref={menuRef} role="listbox" aria-label="イベント" style={{ position:"absolute", top:"calc(100% + 6px)", right:0, zIndex:60,
          minWidth:220, maxWidth:"min(340px, calc(100vw - 24px))", maxHeight:"min(360px, 60vh)", overflowY:"auto", boxSizing:"border-box",
          padding:4, borderRadius:12, background:C.surface, border:`1px solid ${C.border}`,
          boxShadow: dark ? "0 10px 28px rgba(0,0,0,0.55)" : "0 10px 28px rgba(60,45,20,0.2)" }}>
          {events.map(ev => {
            const on = ev.id === activeEvent.id;
            return (
              <button key={ev.id} role="option" aria-selected={on} onClick={() => { setOpen(false); if (!on) onChange(ev.id); }} className="no-press pg-opt"
                style={{ display:"flex", alignItems:"center", gap:8, width:"100%", minHeight:36, padding:"6px 12px", borderRadius:8, border:"none", textAlign:"left",
                  background: on ? C.accentDim : "transparent", color: on ? C.accent : C.text, cursor:"pointer", fontSize:fz(13), fontWeight: on ? 800 : 600 }}>
                <span aria-hidden="true" style={{ width:8, height:8, borderRadius:"50%", background:ev.color || C.accent, flexShrink:0 }} />
                <span style={{ flex:1, minWidth:0, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{ev.name}</span>
                {on && <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink:0 }}><polyline points="20 6 9 17 4 12"/></svg>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// イベントの記録がない取引（古いバックアップなど）を入れるイベントの id
const FIRST_EVENT_ID = 1;

export default function App() {
  useKbWatch();
  // 自動保存: 開いたときに前のデータを読み終わるまでは何も描かない（最初の状態が一瞬出ないように）。
  // 読めなかったときは最初の状態で始め、このあいだは保存しない（読めなかったデータを上書きしないように）
  const [booted, setBooted] = useState(!AUTO_SAVE);
  const [waiting, setWaiting] = useState(0); // 読み込みに時間がかかっているとき: 1 知らせを出す / 2 開き直すボタンも出す
  const canSave = useRef(false);
  const restoreRef = useRef(null);
  useEffect(() => {
    if (!AUTO_SAVE) return undefined;
    let alive = true;
    const slow = setTimeout(() => setWaiting(1), 1500), stuck = setTimeout(() => setWaiting(2), 12000);
    const end = () => { clearTimeout(slow); clearTimeout(stuck); };
    saveRead().then(d => {
      if (!alive) return;
      // 保存したデータがあれば戻す。初めて開いたときは、売上なしで始める
      if (restoreRef.current) restoreRef.current(d && Array.isArray(d.events) && d.events.length ? d : null);
      canSave.current = true;
      setBooted(true);
    }).catch(() => {
      if (!alive) return;
      setBooted(true);
      alert("保存してあるデータを読み込めませんでした。\n頒布レジを閉じて、もう一度開いてください。\n（このまま使うと、入れたデータは保存されません）");
    }).finally(end);
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) { /* 使えなくても続ける */ }
    return () => { alive = false; end(); };
  }, []);
  useEffect(() => {
    const s = document.createElement('style');
    s.textContent = [
      '@keyframes cardIn { 0% { opacity:0; transform:scale(0.92) translateY(28px); } 30% { opacity:1; } 100% { opacity:1; transform:scale(1) translateY(0); } }',
      '@keyframes slideDown { 0% { opacity:0; transform:translateY(-100%); } 100% { opacity:1; transform:translateY(0); } }',
      '@keyframes overlayExpand { from { clip-path: circle(0% at var(--ox) var(--oy)); } to { clip-path: circle(150% at var(--ox) var(--oy)); } }',
      '@keyframes fadeIn { from { opacity:0; } to { opacity:1; } }',
      '@keyframes ttCaret { 50% { opacity:0; } }',
      'button { transition: opacity 0.12s, transform 0.12s; }',
      'button:focus { outline: none; }',
      'html, body, button { touch-action: manipulation; }',
      'button:not(.no-press):active { opacity: 0.6; transform: scale(0.93); }',
      // ページ送り・削除（×）: 押している間は色の付いた背景でしっかり見せる。マウスのときはホバーでも薄く出す
      '.pg-btn:not(:disabled):active, .pg-face:active { background: var(--pg-press) !important; color: var(--pg-press-fg) !important; }',
      '.pg-opt:active { background: var(--pg-press) !important; }',
      '.del-x:active { background: var(--dx-press) !important; color: var(--dx-press-fg) !important; }',
      '.x-badge:active > span { background: var(--xb-press) !important; border-color: var(--xb-press) !important; color: #fff !important; }',
      '@media (hover: hover) and (pointer: fine) { .x-badge:hover > span { background: var(--xb-press) !important; border-color: var(--xb-press) !important; color: #fff !important; } }',
      '@media (hover: hover) and (pointer: fine) { .pg-btn:not(:disabled):hover, .pg-face:hover, .pg-opt:not([aria-selected="true"]):hover { background: var(--pg-hover) !important; } .del-x:hover { background: var(--dx-press) !important; color: var(--dx-press-fg) !important; } }',
      '@keyframes checkoutPop { 0%{transform:scale(1)} 40%{transform:scale(0.97)} 100%{transform:scale(1)} }',
      '[data-drag-scope], [data-olist-scope], [data-order-grid] { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }',
      '[data-defer] > [data-late] { display: none !important; }',
      '[data-drag-scope] input, [data-drag-scope] textarea, [data-olist-scope] input { -webkit-user-select: text; user-select: text; -webkit-touch-callout: default; }',
      '[data-drag-scope] img, [data-olist-scope] img, [data-order-grid] img { -webkit-user-drag: none; }',
      'input::selection { background: #1a357a; color: #fff; }',
      '::selection { background: #2a47a0; color: #fff; }',
    ].join('\n');
    document.head.appendChild(s);
    return () => document.head.removeChild(s);
  }, []);
  const [events, setEvents] = useState([
    { id: 1, name: "新しいイベント", color: "#2a47a0", date: "", appDeadline: "", submitDeadlines: [], items: INIT_ITEMS, bundles: INIT_BUNDLES,
      registerOrder: [...INIT_BUNDLES.map(b=>({kind:"bundle",id:b.id})), ...INIT_ITEMS.map(i=>({kind:"item",id:i.id}))] }
  ]);
  const [activeEventId, setActiveEventId] = useState(1);
  const [history, setHistory]     = useState([]);
  const [greetings, setGreetings] = useState(INIT_GREETINGS);
  const [circles, setCircles] = useState(INIT_CIRCLES);
  const [circleCropState, setCircleCropState] = useState(null);
  const [activeTab, setActiveTab] = useState("register");
  // 表示したことのあるタブ。起動して少し経ったら残りのタブも裏で用意し、初回の切り替えも軽くする
  const [mountedTabs, setMountedTabs] = useState(() => new Set(["register"]));
  useEffect(() => {
    setMountedTabs(p => p.has(activeTab) ? p : new Set(p).add(activeTab));
  }, [activeTab]);
  useEffect(() => {
    // 起動したらレジを出したあとすぐ、ほかのタブも1つずつ裏で作って描いておく（初めて開くときに作らずに済むように）。
    // 指が触れた直後だけ少し待つ。1つ作ったら、その描画が終わるのを待ってから次へ
    if (!booted) return undefined;
    let lastTouch = 0, timer, raf = 0, alive = true;
    const mark = () => { lastTouch = Date.now(); };
    window.addEventListener("pointerdown", mark, true);
    const later = React.startTransition || (f => f());
    const queue = ["items", "events", "sales", "greeting"];
    const step = () => {
      if (!alive) return;
      if (Date.now() - lastTouch < 300) { timer = setTimeout(step, 150); return; }
      const id = queue.shift(); if (!id) return;
      later(() => setMountedTabs(p => p.has(id) ? p : new Set(p).add(id)));
      timer = setTimeout(() => { raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => { timer = setTimeout(step, 80); }); }); }, 120);
    };
    timer = setTimeout(step, 200);
    return () => { alive = false; clearTimeout(timer); cancelAnimationFrame(raf); window.removeEventListener("pointerdown", mark, true); };
  }, [booted]);
  const showTab = id => id === activeTab || mountedTabs.has(id);
  const [tabResets, setTabResets] = useState({register:0,items:0,events:0,sales:0,greeting:0});
  const [itemsSub, setItemsSub] = useState("items");
  const [orderView, setOrderView] = useState("panel"); // 並び順は最初パネル表示（右下のボタンでリスト表示に切り替え）
  const [itemsEditTarget, setItemsEditTarget] = useState(null); // {type,id,returnTab?} or null
  const [registerEditCrop, setRegisterEditCrop] = useState(null);
  const [itemsEditing, setItemsEditing] = useState(null);
  const [itemsCropState, setItemsCropState] = useState(null);
  const [itemsReturnTab, setItemsReturnTab] = useState(null);
  const itemsReturnTabRef = React.useRef(null);
  const isItemsOverlay = itemsEditing !== null;
  const isRegisterOverlay = itemsEditTarget?.returnTab === "register";
  const [salesTab, setSalesTab] = useState("history");
  const [greetingSub, setGreetingSub] = useState("list");
  const [greetingNewCircle, setGreetingNewCircle] = useState(false);
  const [linkPopup, setLinkPopup] = useState(null); // {url}
  const [greetingDetail, setGreetingDetail] = useState(false); // 挨拶リスト詳細表示
  const [eventsView, setEventsView] = useState("list"); // "list"|"calendar"
  const [calendarType, setCalendarType] = useState("month"); // "month"|"agenda"

  // ItemsTab オーバーレイ用のフォームJSX
  const handleTabChange = id => {
    if (isRegisterOverlay) return;
    if (id !== 'items') { setItemsEditing(null); setItemsReturnTab(null); itemsReturnTabRef.current = null; }
    if (id === activeTab) setTabResets(p => ({...p, [id]: p[id]+1}));
    else {
      if (id === "items") { itemsReturnTabRef.current = null; setItemsReturnTab(null); }
      setActiveTab(id);
    }
  };
  const width  = useWinWidth();
  const { w: winW, h: winH } = useWinSize();
  // タブレット（iPad の縦・横）: 幅700以上かつ高さ600以上。マウスで使う画面（PC）は、窓が低くてもこちら
  const isWide = winW >= 700 && (winH >= 600 || FINE_POINTER);
  const isTabletPortrait = isWide && winH > winW;
  FS = isWide ? 1.15 : 1;
  // スマホ横向き: 幅600以上かつ高さ600未満
  const isLandscape = winW >= 600 && winH < 600 && !FINE_POINTER;
  // 横画面（iPad の横向き・スマホの横向き）では、単品・セットの一覧を2列にする
  const listTwoCol = (isWide && !isTabletPortrait) || isLandscape;
  // iPad のレジの右側（カート）の幅。並び順のパネル表示もこの分をあけて、レジと同じ並びに見せる
  const regPanelW = isTabletPortrait ? (winW < 800 ? 300 : 320) : 340;

  const activeEvent = events.find(e => e.id === activeEventId) || events[0];
  useEffect(() => { setItemsEditTarget(null); setItemsEditing(null); }, [activeEventId]); // 前のイベントの商品の編集画面は閉じる
  const eventsRef = useRef(events); eventsRef.current = events; // 会計のときに今の在庫を読む
  const items   = activeEvent.items;
  const bundles = activeEvent.bundles;
  const setItems   = useCallback(fn => setEvents(p => p.map(e => e.id===activeEventId ? {...e, items:   fn(e.items)}   : e)), [activeEventId]);
  const setBundles = useCallback(fn => setEvents(p => p.map(e => e.id===activeEventId ? {...e, bundles: fn(e.bundles)} : e)), [activeEventId]);
  // ジャンル（今のイベントのもの）
  const genres = useMemo(() => genreList(activeEvent.genres), [activeEvent.genres]);
  const setGenres = useCallback(fn => setEvents(p => p.map(e => e.id===activeEventId ? {...e, genres: fn(genreList(e.genres))} : e)), [activeEventId]);
  const genreOps = useMemo(() => ({
    reorder: list => setGenres(() => list),
    // 新しいジャンルは一番上に入れる
    add: (name, color) => { const id = "g" + uid(); setGenres(l => [{ id, name, color: color || nextGenreColor(l) }, ...l]); return id; },
    rename: (id, name) => setGenres(l => l.map(g => g.id === id ? { ...g, name } : g)),
    recolor: (id, color) => setGenres(l => l.map(g => g.id === id ? { ...g, color } : g)),
    // 消したジャンルの商品は「なし」にする
    remove: id => setEvents(p => p.map(e => {
      if (e.id !== activeEventId) return e;
      const clear = x => x.genreId === id ? { ...x, genreId:null } : x;
      return { ...e, genres: genreList(e.genres).filter(g => g.id !== id), items: e.items.map(clear), bundles: e.bundles.map(clear) };
    })),
    // その名前のジャンルを探し、無ければ作る（他のイベントから追加するとき。色も引き継ぐ）。名前 → id を返す
    ensure: list => {
      const ev = eventsRef.current.find(e => e.id === activeEventId);
      const cur = genreList(ev && ev.genres);
      const map = {}, made = [];
      list.forEach(x => {
        const n = x && (typeof x === "string" ? x : x.name);
        if (!n || map[n]) return;
        const g = cur.find(y => y.id !== GENRE_NONE && y.name === n);
        if (g) map[n] = g.id;
        else { const id = "g" + uid(); map[n] = id; made.push({ id, name:n, color: (typeof x === "object" && x.color) || nextGenreColor([...cur, ...made]) }); }
      });
      if (made.length) setGenres(l => [...made.filter(m => !l.some(y => y.name === m.name)), ...l]);
      return map;
    },
  }), [activeEventId, setGenres]);
  const genreCounts = useMemo(() => {
    const ids = new Set(genres.map(g => g.id)), m = {};
    [...items, ...bundles].forEach(p => { const g = p.genreId != null && ids.has(p.genreId) ? p.genreId : GENRE_NONE; m[g] = (m[g] || 0) + 1; });
    return m;
  }, [items, bundles, genres]);
  const onLongPressProduct = useCallback((product, origin) => {
    setItemsEditTarget({ type: product.isBundle ? "bundle" : "item", id: product.id, returnTab:"register", origin });
  }, []);
  const clearItemsEditTarget = useCallback(() => setItemsEditTarget(null), []);
  const onNewCircleDone = useCallback(() => setGreetingNewCircle(false), []);
  const openLinkPopup = useCallback(url => setLinkPopup({url}), []);

  // ItemsTab オーバーレイ用（items/bundles定義後）
  const itemsGoBack = () => {
    setItemsEditing(null);
    setItemsReturnTab(null);
    if (itemsReturnTabRef.current) { setActiveTab(itemsReturnTabRef.current); itemsReturnTabRef.current = null; }
  };
  // 新しく作った単品・セットは一番上に入れる（レジは上から並べるので、すぐ目に入るように）
  const itemsSaveNewItem = data => {
    const newId = uid();
    setItems(p => [{ id: newId, ...data }, ...p]);
    setEvents(p => p.map(e => e.id===activeEventId ? {...e, registerOrder:[{kind:"item",id:newId}, ...(e.registerOrder||[])]} : e));
    setItemsEditing(null);
  };
  const itemsSaveNewBundle = data => {
    const newId = uid();
    setBundles(p => [{ id: newId, ...data }, ...p]);
    setEvents(p => p.map(e => e.id===activeEventId ? {...e, registerOrder:[{kind:"bundle",id:newId}, ...(e.registerOrder||[])]} : e));
    setItemsEditing(null);
  };
  const itemsEditItemObj   = typeof itemsEditing==="object" && itemsEditing?.type==="item"   ? items.find(i=>i.id===itemsEditing.id)   : null;
  const itemsEditBundleObj = typeof itemsEditing==="object" && itemsEditing?.type==="bundle" ? bundles.find(b=>b.id===itemsEditing.id) : null;
  let itemsFormJsx = null;
  if (itemsEditing === "new-item")   itemsFormJsx = <ItemForm key="new-item" onSave={itemsSaveNewItem} onBack={itemsGoBack} onRequestCrop={setItemsCropState} genres={genres} genreOps={genreOps} genreCounts={genreCounts} />;
  else if (itemsEditing === "new-bundle") itemsFormJsx = <BundleForm key="new-bundle" items={items} onSave={itemsSaveNewBundle} onBack={itemsGoBack} onRequestCrop={setItemsCropState} genres={genres} genreOps={genreOps} genreCounts={genreCounts} />;
  else if (itemsEditItemObj)   itemsFormJsx = <ItemForm key={`item-${itemsEditItemObj.id}`} item={itemsEditItemObj} onSave={data => setItems(p => p.map(i => i.id===itemsEditItemObj.id ? {...i,...data} : i))} onBack={itemsGoBack} onRequestCrop={setItemsCropState} backLabel={itemsReturnTab === "register" ? "レジに戻る" : undefined} genres={genres} genreOps={genreOps} genreCounts={genreCounts} />;
  else if (itemsEditBundleObj) itemsFormJsx = <BundleForm key={`bundle-${itemsEditBundleObj.id}`} bundle={itemsEditBundleObj} items={items} onSave={data => setBundles(p => p.map(b => b.id===itemsEditBundleObj.id ? {...b,...data} : b))} onBack={itemsGoBack} onRequestCrop={setItemsCropState} backLabel={itemsReturnTab === "register" ? "レジに戻る" : undefined} genres={genres} genreOps={genreOps} genreCounts={genreCounts} />;

  // 他のイベントから追加: カレンダー非表示にしているイベントは出さない
  const otherEvents = React.useMemo(() => events.filter(e => e.id !== activeEventId && !e.hiddenInCalendar), [events, activeEventId]);

  // 今のイベントの取引だけ（売上タブ・売れた数）。イベントの記録がない取引は最初のイベントのもの
  const evHistory = React.useMemo(() => history.filter(h => (h.eventId ?? FIRST_EVENT_ID) === activeEventId), [history, activeEventId]);
  const soldMap = React.useMemo(() => {
    const m = {};
    evHistory.forEach(h => h.cart.forEach(ci => {
      const k = `${ci.kind}-${ci.id}`;
      m[k] = (m[k]||0) + ci.qty;
    }));
    return m;
  }, [evHistory]);

  const setRegOrder = useCallback((newOrderOrFn) => setEvents(p => p.map(e => {
    if (e.id !== activeEventId) return e;
    const newOrder = typeof newOrderOrFn === "function" ? newOrderOrFn(e.registerOrder||[]) : newOrderOrFn;
    return {...e, registerOrder: newOrder};
  })), [activeEventId]);


  const handleSale = useCallback((cart, total) => {
    // 端末の設定（12 時間表示など）で形が変わらないように、自分で組み立てる
    const now = new Date(), two = n => String(n).padStart(2, "0");
    const time = `${two(now.getHours())}:${two(now.getMinutes())}`;
    const date = `${now.getFullYear()}/${two(now.getMonth() + 1)}/${two(now.getDate())}`;
    const txId = uid();
    const itemUsage = {};
    const bundleUsage = {};
    cart.forEach(ci => {
      if (ci.kind==="item") itemUsage[ci.id] = (itemUsage[ci.id]||0) + ci.qty;
      if (ci.kind==="bundle") {
        bundleUsage[ci.id] = (bundleUsage[ci.id]||0) + ci.qty;
        ci.components.forEach(c => {
          itemUsage[c.itemId] = (itemUsage[c.itemId]||0) + c.qty * ci.qty;
        });
      }
    });
    // 各行に「売れたあとの残り」を記録する（商品別集計の詳細で、そのときの残部として出す）。在庫が無制限なら記録しない
    const ev = eventsRef.current.find(e => e.id === activeEventId);
    const leftOf = ci => {
      const o = ev && (ci.kind === "item" ? ev.items : ev.bundles).find(x => x.id === ci.id);
      if (!o || o.stock === null || o.stock === undefined) return undefined;
      return Math.max(0, o.stock - (ci.kind === "item" ? itemUsage[ci.id] : bundleUsage[ci.id]));
    };
    const lines = cart.map(ci => { const left = leftOf(ci); return left === undefined ? ci : { ...ci, left }; });
    setHistory(p => [...p, { id:txId, gid:newGid(), cart:lines, total, time, date, eventId:activeEventId }]);
    setItems(p => p.map(it =>
      it.stock!==null && itemUsage[it.id]
        ? { ...it, stock: Math.max(0, it.stock - itemUsage[it.id]) }
        : it
    ));
    setBundles(p => p.map(b =>
      b.stock!==null && bundleUsage[b.id]
        ? { ...b, stock: Math.max(0, b.stock - bundleUsage[b.id]) }
        : b
    ));
  }, [activeEventId]);

  // 取引削除（在庫を戻す）
  const handleDeleteTx = useCallback((txId) => {
    const tx = history.find(h => h.id === txId);
    if (!tx) return;
    // 在庫を戻す
    if ((tx.eventId ?? FIRST_EVENT_ID) === activeEventId) {
      const itemRestore = {}, bundleRestore = {};
      tx.cart.forEach(ci => {
        if (ci.kind==="item") itemRestore[ci.id] = (itemRestore[ci.id]||0) + ci.qty;
        if (ci.kind==="bundle") {
          bundleRestore[ci.id] = (bundleRestore[ci.id]||0) + ci.qty;
          ci.components.forEach(c => {
            itemRestore[c.itemId] = (itemRestore[c.itemId]||0) + c.qty * ci.qty;
          });
        }
      });
      setItems(its => its.map(it =>
        it.stock!==null && itemRestore[it.id]
          ? { ...it, stock: it.stock + itemRestore[it.id] }
          : it
      ));
      setBundles(bs => bs.map(b =>
        b.stock!==null && bundleRestore[b.id]
          ? { ...b, stock: b.stock + bundleRestore[b.id] }
          : b
      ));
    }
    setHistory(p => p.filter(h => h.id !== txId));
  }, [activeEventId, history]);


  const TABS = [
    { id:"register", label:"レジ",  icon:(<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>) },
    { id:"items",    label:"商品",  icon:(<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>) },
    { id:"events",   label:"イベント", icon:(<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>) },
    { id:"sales",    label:"売上",  icon:(<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>) },
    { id:"greeting", label:"挨拶",  icon:(<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg>) },
  ];

  const [eventsAddSignal, setEventsAddSignal] = useState(0);
  const appAddEvent = () => setEventsAddSignal(p => p+1);
  const backupRef = useRef(null); backupRef.current = { events, history, greetings, circles };
  // 受け渡し（PC とつなぐ）・書き出しが、今のデータを読む・合わせた結果を入れる
  shareStore.get = () => backupRef.current;
  shareStore.set = st => {
    const now = backupRef.current;
    if (st.events === now.events && st.history === now.history && st.greetings === now.greetings && st.circles === now.circles) return;
    backupRef.current = { events:st.events, history:st.history, greetings:st.greetings, circles:st.circles };
    setEvents(st.events); setHistory(st.history); setGreetings(st.greetings); setCircles(st.circles);
    if (!st.events.some(e => e.id === activeEventId)) setActiveEventId(st.events[0].id);
  };
  shareStore.show = evId => { setActiveEventId(evId); setActiveTab("sales"); };
  const savedRef = useRef(null); // 端末に入っている物と同じだと分かっている中身（これと同じあいだは、保存しなくてよい）
  // here: 開いているあいだに読み直すとき。使っているイベントはそのままにする
  restoreRef.current = (d, here) => {
    if (!d) { setHistory([]); return; }
    bumpUid(d);
    const list = (k, now) => Array.isArray(d[k]) ? d[k] : now, has = id => d.events.some(e => e.id === id);
    const st = { events:fixLostSets(d.events), history:list("history", history), greetings:list("greetings", greetings), circles:list("circles", circles),
      activeEventId: here && has(activeEventId) ? activeEventId : has(d.activeEventId) ? d.activeEventId : d.events[0].id };
    setEvents(st.events); setHistory(st.history); setGreetings(st.greetings); setCircles(st.circles); setActiveEventId(st.activeEventId);
    savedRef.current = st.events.every((e, i) => e === d.events[i]) ? st : null;   // 前の版のデータを直したとき（fixLostSets）は、直した物を保存する
  };
  // 変わったら少し待ってから保存する。閉じる・裏に回るときはすぐ保存する
  const saveNowRef = useRef(null);
  const saveFailed = useRef(false); // もう知らせたか（保存できるようになったら戻す）
  const kept = st => ["events", "history", "greetings", "circles"].every(k => savedRef.current && savedRef.current[k] === st[k]);
  saveNowRef.current = async leaving => {
    const st = { events, history, greetings, circles, activeEventId };
    if (!canSave.current || (kept(st) && savedRef.current.activeEventId === activeEventId)) return;
    try {
      const r = await saveWrite({ ...st, _v:1 }, leaving);
      if (r === "old") await rereadRef.current(); else if (r === "ok") savedRef.current = st;
      saveFailed.current = false;
    } catch (e) {
      if (saveFailed.current) return;
      saveFailed.current = true;
      alert("データを保存できません。端末の空き容量を確かめてください。\nこのまま閉じると、最後のほうの変更が消えます。メニューの「バックアップ」で書き出しておいてください。");
    }
  };
  // 同じブラウザのほかのタブで変えていたら、その内容を読み込む（この画面に戻ったとき・ほかのタブが保存したとき・保存しようとしたとき）
  const rereadRef = useRef(null);
  rereadRef.current = async () => {
    const d = await saveRead();
    if (!d || !Array.isArray(d.events) || !d.events.length) return;
    const lost = savedRef.current && !kept(backupRef.current);
    restoreRef.current(d, true);
    if (lost) alert("頒布レジをほかのタブでも開いていたので、そちらの内容に合わせました。\nこの画面で最後にした操作は入っていません。もう一度してください。");
  };
  useEffect(() => {
    if (!AUTO_SAVE || DESK) return undefined;
    let busy = false, more = false;
    const look = async () => {
      if (!canSave.current || document.visibilityState === "hidden") return;
      if (busy) { more = true; return; }
      busy = true;
      try { do { more = false; if (await saveStale()) await rereadRef.current(); } while (more); } catch (e) { /* 次に見るときに、もう一度 */ }
      busy = false;
    };
    document.addEventListener("visibilitychange", look); window.addEventListener("pageshow", look); window.addEventListener("focus", look);
    if (saveTabs) saveTabs.onmessage = look;
    return () => { document.removeEventListener("visibilitychange", look); window.removeEventListener("pageshow", look); window.removeEventListener("focus", look); if (saveTabs) saveTabs.onmessage = null; };
  }, []);
  useEffect(() => {
    if (!AUTO_SAVE || !booted) return undefined;
    // 会計はすぐに保存する。ほかの変更は、続けて変えているあいだに何度も保存しないように、少し待つ
    const t = setTimeout(() => saveNowRef.current(), savedRef.current && savedRef.current.history !== history ? 0 : 400);
    return () => clearTimeout(t);
  }, [events, history, greetings, circles, activeEventId, booted]);
  useEffect(() => {
    if (!AUTO_SAVE) return undefined;
    const now = () => { rushSale(); saveNowRef.current(true); };
    const vis = () => { if (document.visibilityState === "hidden") now(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pagehide", now);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("pagehide", now); };
  }, []);
  // PC 版: 窓を閉じるときは、保存し終わってから閉じる
  useEffect(() => {
    if (!DESK) return undefined;
    const un = DESK.event.listen("closing", () => { rushSale(); return saveNowRef.current().then(() => deskCall("close_now")); });
    return () => { un.then(f => f()); };
  }, []);
  const exportBackup = useCallback(() => {
    // 目印を付けてから書き出す（この控えから戻した端末とも、あとで受け渡しができるように）
    const all = withGids(shareStore.get(), backupRef.current.events.map(e => e.id), true); shareStore.set(all);
    const { events, history, greetings, circles } = all;
    // 先頭に BOM を付けて、どのアプリで開いても日本語が化けないようにする
    saveTextFile(`doujin-register-backup-${ymdToday()}.json`, "\uFEFF" + JSON.stringify(packSave({ events, history, greetings, circles, _v:1 }), null, 2), "application/json;charset=utf-8");
  }, []);
  // イベントごとのファイル: そのイベントの商品・セット・売上・挨拶リストと、挨拶リストのサークル
  // 読み込むときは番号を付け直して、今のデータに足す（今あるイベントは変えない。同じサークルはサークル帳のものを使う）
  const importEventData = useCallback(data => {
    bumpUid(data);
    const cur = backupRef.current;
    const ev = data.event;
    const itemId = {}, bundleId = {};
    (ev.items || []).forEach(it => { itemId[it.id] = uid(); });
    (ev.bundles || []).forEach(b => { bundleId[b.id] = uid(); });
    const idOf = (kind, id) => (kind === "bundle" ? bundleId[id] : itemId[id]) ?? id;
    const comps = cs => (cs || []).map(c => ({ ...c, itemId: itemId[c.itemId] ?? c.itemId }));
    const names = cur.events.map(e => e.name);
    let name = ev.name || "イベント";
    if (names.includes(name)) { let n = 2; while (names.includes(`${name}（${n}）`)) n++; name = `${name}（${n}）`; }
    const twin = !!ev.gid && cur.events.some(e => e.gid === ev.gid);   // 元のイベントがあれば別の物として足す（目印を引き継がない）
    const newEv = { ...ev, id: uid(), name, ...(twin ? { gid:undefined, sync:undefined } : null),
      items: (ev.items || []).map(it => ({ ...it, id: itemId[it.id] })),
      bundles: (ev.bundles || []).map(b => ({ ...b, id: bundleId[b.id], components: comps(b.components) })),
      registerOrder: (ev.registerOrder || []).map(o => ({ ...o, id: idOf(o.kind, o.id) })) };
    const hist = (data.history || []).map(h => ({ ...h, id: uid(), eventId: newEv.id,
      cart: (h.cart || []).map(ci => ({ ...ci, id: idOf(ci.kind, ci.id), ...(ci.components ? { components: comps(ci.components) } : null) })) }));
    const circleId = {}, addCircles = [];
    (data.circles || []).forEach(c => {
      const same = cur.circles.find(x => x.name === c.name && (x.author || "") === (c.author || ""));
      if (same) circleId[c.id] = same.id; else { const id = uid(); circleId[c.id] = id; addCircles.push({ ...c, id }); }
    });
    const grs = (data.greetings || []).map(g => ({ ...g, id: uid(), eventId: newEv.id, circleId: circleId[g.circleId] ?? g.circleId }));
    setEvents(p => [...p, newEv]);
    if (hist.length) setHistory(p => [...p, ...hist]);
    if (grs.length) setGreetings(p => [...p, ...grs]);
    if (addCircles.length) setCircles(p => [...p, ...addCircles]);
    return newEv;
  }, []);
  const exportEvent = useCallback(evId => {
    const st = withGids(shareStore.get(), [evId]); shareStore.set(st);
    const { events, history, greetings, circles } = st;
    const ev = events.find(e => e.id === evId); if (!ev) return;
    const grs = greetings.filter(g => g.eventId === evId);
    const cids = new Set(grs.map(g => g.circleId));
    const data = { kind:"hanpu-event", _v:1, event: ev,
      history: history.filter(h => (h.eventId ?? FIRST_EVENT_ID) === evId),
      greetings: grs, circles: circles.filter(c => cids.has(c.id)) };
    saveTextFile(`doujin-register-event-${safeFileName(ev.name)}-${ymdToday()}.json`, "\uFEFF" + JSON.stringify(packSave(data), null, 2), "application/json;charset=utf-8");
  }, []);
  const importEvent = useCallback(done => {
    pickTextFile(".json,application/json", text => {
      let data;
      try { data = openSave(JSON.parse(text)); } catch (e) { alert("読み込みに失敗しました"); return; }
      if (data && data.kind === "hanpu-event" && data.event) { importEventData(data); if (done) done(); return; }
      alert(data && Array.isArray(data.events) ? "全体のバックアップのファイルです。メニューの「バックアップから復元」で読み込んでください" : "読み込みに失敗しました");
    });
  }, [importEventData]);
  const importBackup = useCallback(() => {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = ".json";
    inp.onchange = e => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = re => {
        try {
          const data = openSave(JSON.parse(String(re.target.result).replace(/^\uFEFF/, "")));
          if (data && data.kind === "hanpu-event" && data.event) { importEventData(data); return; }   // イベントのファイルなら、そのイベントを足す
          if (!Array.isArray(data.events) || !data.events.length) throw new Error("not a backup");
          bumpUid(data);
          setEvents(fixLostSets(data.events));
          if (data.history) { const ev0 = data.events?.[0]?.id ?? FIRST_EVENT_ID; setHistory(data.history.map(h => h.eventId == null ? { ...h, eventId: ev0 } : h)); }
          if (data.greetings) setGreetings(data.greetings);
          if (data.circles) setCircles(data.circles);
          if (data.events?.[0]?.id) setActiveEventId(data.events[0].id);
        } catch(err) { alert("読み込みに失敗しました"); }
      };
      reader.readAsText(file);
    };
    inp.click();
  }, []);
  const [isDark, setIsDark] = useState(() => { try { return localStorage.getItem("doujinPOS_dark") === "1"; } catch(e) { return false; } });
  const [actionMode, setActionMode] = useState(() => { try { return localStorage.getItem("doujinPOS_actionMode") === "button" ? "button" : "swipe"; } catch(e) { return "swipe"; } });
  useEffect(() => { try { localStorage.setItem("doujinPOS_actionMode", actionMode); } catch(e) { /* 保存できなくても続ける */ } }, [actionMode]);
  const openGuide = useCallback(() => { if (guideApi.open) guideApi.open(); }, []);
  const openReset = useCallback(() => { if (resetApi.open) resetApi.open(); }, []);
  const openShare = useCallback(() => { if (shareApi.open) shareApi.open(); }, []);
  const doReset = useCallback(() => {
    setEvents([{ id: 1, name: "新しいイベント", color: "#2a47a0", date: "", appDeadline: "", submitDeadlines: [], items: INIT_ITEMS, bundles: INIT_BUNDLES,
      registerOrder: [...INIT_BUNDLES.map(b=>({kind:"bundle",id:b.id})), ...INIT_ITEMS.map(i=>({kind:"item",id:i.id}))] }]);
    setHistory([]);
    setGreetings(INIT_GREETINGS);
    setCircles(INIT_CIRCLES);
    setActiveEventId(1);
    setActiveTab("register");
  }, []);
  C = isDark ? THEMES.dark : THEMES.light;
  useEffect(() => {
    // iPhone の一番上（時計・カメラのところ）は、ページ（body）の地の色で塗られる。ヘッダーと同じ色にしておく
    // （アプリの地の色は、いちばん外側の枠が塗っている）
    document.body.style.background = C.surface;
    document.documentElement.style.background = C.surface;
    // ブラウザが描く部品（チェックボックス・日付の選択・スクロールバーなど）もダークモードに合わせる
    document.documentElement.style.colorScheme = isDark ? "dark" : "light";
    const tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute("content", C.surface);
    try { localStorage.setItem("doujinPOS_dark", isDark ? "1" : "0"); } catch(e) {}
  }, [isDark]);

  // 各タブの下に出す操作バー（タブの中に置くので、切り替えても表示領域の大きさが変わらない）
  const renderTabControls = (tab) => {
    const s = { flexShrink:0, display:"flex", alignItems:"center", gap:8,
      background:C.surface, borderTop:`1px solid ${C.border}`,
      padding:isWide ? "8px max(16px, calc((100% - 760px) / 2))" : "8px 12px",
      minHeight:54,
      boxShadow:"none" };
    if (tab === "items") return (
      <div style={s}>
        <div style={{ flex:1 }}>
          <SegCtrl options={[{id:"items",label:"単品"},{id:"bundles",label:"セット"},{id:"order",label:"並び順"}]}
            value={itemsSub} onChange={setItemsSub} />
        </div>
        {itemsSub !== "order"
          ? <button onClick={() => setItemsEditing(itemsSub==="items" ? "new-item" : "new-bundle")} aria-label={itemsSub==="items" ? "単品を追加" : "セットを追加"}
              style={{ background:C.accent, border:"none", borderRadius:10,
                color:"#fff", height:38, width:46, padding:0, cursor:"pointer",
                fontSize:fz(22), fontWeight:400, flexShrink:0, lineHeight:1,
                display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
          : <>
            <button onClick={() => setOrderView(p => p==="list"?"panel":"list")} aria-label={orderView==="list" ? "パネル表示にする" : "リスト表示にする"}
              style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:10, color:C.sub, height:38, width:46, padding:0, cursor:"pointer", flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center" }}>
              {orderView==="list" ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg> : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>}
            </button>
          </>
        }
      </div>
    );
    if (tab === "events") return (
      <div style={s}>
        <div style={{ flex:1 }}>
          <SegCtrl
            options={[
              {id:"list",   label:"リスト"},
              {id:"calendar", label:"カレンダー"},
            ]}
            value={eventsView} onChange={setEventsView} />
        </div>
        {eventsView === "calendar" ? (
          <button onClick={() => setCalendarType(p => p==="month"?"agenda":"month")}
            style={{ background:C.surface, border:`1px solid ${C.border}`, borderRadius:10, color:C.sub, height:38, width:46, padding:0, cursor:"pointer", flexShrink:0, display:"flex", alignItems:"center", justifyContent:"center" }}>
            {calendarType === "month" ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg> : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="16" y1="2" x2="16" y2="6"/></svg>}
          </button>
        ) : (
          <button onClick={appAddEvent} style={{ background:C.accent, border:"none", borderRadius:10,
            color:"#fff", height:38, width:46, padding:0, cursor:"pointer",
            fontSize:fz(22), fontWeight:400, flexShrink:0, lineHeight:1,
            display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        )}
      </div>
    );
    if (tab === "sales") return (
      <div style={s}>
        <div style={{ flex:1 }}>
          <SegCtrl options={[{id:"history",label:"取引履歴"},{id:"summary",label:"商品別集計"}]}
            value={salesTab} onChange={setSalesTab} />
        </div>
      </div>
    );
    if (tab === "greeting") return (
      <div style={s}>
        <div style={{ flex:1 }}>
          <SegCtrl options={[{id:"list",label:"挨拶リスト"},{id:"circles",label:"サークル帳"}]}
            value={greetingSub} onChange={setGreetingSub} />
        </div>
        {greetingSub === "list" && (
          <button onClick={() => setGreetingDetail(p => !p)}
            style={{ background:greetingDetail ? C.accentSoft : C.surface, border:`1px solid ${greetingDetail ? C.accent : C.border}`,
              borderRadius:10, height:38, width:46, padding:0, cursor:"pointer", flexShrink:0,
              display:"flex", alignItems:"center", justifyContent:"center", color:greetingDetail ? C.accent : C.sub }}>
            {greetingDetail ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="14" y2="18"/><circle cx="19" cy="18" r="3"/></svg> : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>}
          </button>
        )}
        {greetingSub === "circles" && (
          <button onClick={() => setGreetingNewCircle(true)}
            style={{ background:C.accent, border:"none", borderRadius:10,
              color:"#fff", height:38, width:46, padding:0, cursor:"pointer",
              fontSize:fz(22), fontWeight:400, flexShrink:0, lineHeight:1,
              display:"flex", alignItems:"center", justifyContent:"center" }}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        )}
      </div>
    );
    return null;
  };

    const renderContent = () => (
      <>
      {showTab("register") && (
        <TabPane key="register" active={activeTab === "register"}>
          <MemoRegisterTab theme={C} items={items} bundles={bundles} onSale={handleSale} isWide={isWide} isTabletPortrait={isTabletPortrait} panelW={regPanelW} isLandscape={isLandscape} resetSignal={tabResets.register} registerOrder={activeEvent?.registerOrder||EMPTY_ARR}
            onLongPressProduct={onLongPressProduct} genres={genres} />
        </TabPane>
      )}
      {showTab("items") && (
        <TabPane key="items" active={activeTab === "items"} controls={renderTabControls("items")}>
          <MemoItemsTab theme={C} items={items} setItems={setItems} bundles={bundles} setBundles={setBundles} otherEvents={otherEvents} isWide={isWide} isTabletPortrait={isTabletPortrait} regPanelW={regPanelW} twoCol={listTwoCol} resetSignal={tabResets.items} sub={itemsSub} setSub={setItemsSub} editTarget={itemsEditTarget?.returnTab !== "register" ? itemsEditTarget : null} clearEditTarget={clearItemsEditTarget} onReturnToTab={setActiveTab} editing={itemsEditing} setEditing={setItemsEditing} setCropState={setItemsCropState} soldMap={soldMap} registerOrder={activeEvent?.registerOrder||EMPTY_ARR} setRegisterOrder={setRegOrder} orderView={orderView} genres={genres} genreOps={genreOps} />
        </TabPane>
      )}
      {showTab("events") && (
        <TabPane key="events" active={activeTab === "events"} controls={renderTabControls("events")}>
          <MemoEventsTab theme={C} events={events} setEvents={setEvents} activeEventId={activeEventId} setActiveEventId={setActiveEventId} isWide={isWide} resetSignal={tabResets.events} eventsView={eventsView} calendarType={calendarType} addSignal={eventsAddSignal} onExportEvent={exportEvent} onImportEvent={importEvent} />
        </TabPane>
      )}
      {showTab("sales") && (
        <TabPane key="sales" active={activeTab === "sales"} controls={renderTabControls("sales")}>
          <MemoSalesTab theme={C} history={evHistory} onDeleteTx={handleDeleteTx} isWide={isWide} salesTab={salesTab} setSalesTab={setSalesTab} events={events} />
        </TabPane>
      )}
      {showTab("greeting") && (
        <TabPane key="greeting" active={activeTab === "greeting"} controls={renderTabControls("greeting")}>
          <MemoGreetingTab theme={C} greetings={greetings} setGreetings={setGreetings} circles={circles} setCircles={setCircles} activeEventId={activeEventId} isWide={isWide} onRequestCrop={setCircleCropState} sub={greetingSub} setSub={setGreetingSub} newCircleSignal={greetingNewCircle} onNewCircleDone={onNewCircleDone} setLinkPopupUrl={openLinkPopup} showDetail={greetingDetail} />
        </TabPane>
      )}
      </>
    );

  if (!booted) return (
    <div style={{ width:"100%", height:APP_VH, background:C.bg, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", gap:14,
      color:C.sub, fontSize:14, fontWeight:700, fontFamily:"'Hiragino Sans','Yu Gothic','Meiryo',sans-serif" }}>
      {waiting > 0 && "データを読み込んでいます…"}
      {waiting > 1 && <SmBtn onClick={() => location.reload()}>開き直す</SmBtn>}
    </div>
  );
  return (
    <div style={{ width:"100%", height:APP_VH, background:C.bg, color:C.text,
      display:"flex", flexDirection:"column", boxSizing:"border-box",
      paddingLeft:"env(safe-area-inset-left)", paddingRight:"env(safe-area-inset-right)", paddingBottom:"env(safe-area-inset-bottom)",
      fontFamily:"'Hiragino Sans','Yu Gothic','Meiryo',sans-serif" }}>

      {/* メニュー（開け閉めはメニューの中だけで行い、アプリ全体を描き直さない） */}
      <MemoAppMenu isDark={isDark} setIsDark={setIsDark} actionMode={actionMode} setActionMode={setActionMode} fs={FS}
        onGuide={openGuide} onShare={openShare} onExport={exportBackup} onImport={importBackup} onReset={openReset} />
      <ShareHost theme={C} fs={FS} />
      <MemoGuideModal theme={C} fs={FS} mode={actionMode} />
      {/* リセット確認（開け閉め・入力は部品の中だけで行い、アプリ全体を描き直さない） */}
      <MemoResetModal onConfirm={doReset} theme={C} fs={FS} />
      {/* 一番上（時計・カメラのところ）の色をヘッダーにそろえる帯。iPhone・iPad は、画面の上端に貼り付いた不透明な部品の色で塗り、
          無いとぼかしをかけるため。ヘッダーの余白の上に重なるだけで見た目は変わらない（ヘッダーの無いスマホ横向きでは出さない） */}
      {(isWide || !isLandscape) && (
        <div aria-hidden="true" style={{ position:"fixed", top:0, left:0, right:0, height:10, background:C.surface }} />
      )}
      {/* iPad トップバー */}
      {isWide && (
        <div style={{ background:C.surface, borderBottom:`1px solid ${C.border}`,
          padding:"env(safe-area-inset-top) 20px 0", height:"calc(56px + env(safe-area-inset-top))", flexShrink:0,
          display:"flex", alignItems:"center", gap:14,
          boxShadow:"none" }}>
          <button onClick={openAppMenu}
            style={{ color:C.text, fontSize:fz(15), fontWeight:800, background:"none", border:"none",
              cursor:"pointer", padding:"4px 0", display:"flex", alignItems:"center", gap:7, flexShrink:0, whiteSpace:"nowrap" }}>
            頒布レジ
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </button>
          <div style={{ marginLeft:"auto", minWidth:0, display:"flex", justifyContent:"flex-end" }}>
            <EventSwitcher events={events} activeEvent={activeEvent} onChange={setActiveEventId} />
          </div>
        </div>
      )}

      {/* ボディ */}
      <div style={{ flex:1, display:"flex", overflow:"hidden" }}>
        {isWide && !isTabletPortrait && (
          <TabRail tabs={TABS} active={activeTab} onChange={handleTabChange} disabled={isRegisterOverlay || isItemsOverlay} />
        )}
        {/* スマホ横向き: アイコンのみの縦タブバー */}
        {isLandscape && !isWide && (
          <div style={{ width:52, flexShrink:0, background:C.surface,
            borderRight:`1px solid ${C.border}`, display:"flex", flexDirection:"column",
            alignItems:"center", paddingTop:4, gap:2, overflowY:"auto" }}>
            {TABS.map(t => (
              <button key={t.id} {...tabTapProps(() => handleTabChange(t.id), activeTab===t.id)} className="no-press"
                style={{ width:44, height:44, borderRadius:10, border:"none", cursor:"pointer",
                  display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
                  gap:2, background: activeTab===t.id ? C.accentSoft : "transparent",
                  color: activeTab===t.id ? C.accent : C.muted }}>
                <span style={{ fontSize:fz(18) }}>{t.icon}</span>
              </button>
            ))}
          </div>
        )}

        <div style={{ flex:1, overflow:"hidden", display:"flex", flexDirection:"column", position:"relative" }}>
          {/* スマホ縦: ヘッダー */}
          {!isWide && !isLandscape && (
            <div style={{ background:C.surface, padding:"calc(11px + env(safe-area-inset-top)) 16px 11px",
              borderBottom:`1px solid ${C.border}`, flexShrink:0,
              display:"flex", alignItems:"center", justifyContent:"space-between", gap:12,
              boxShadow:"none" }}>
              <button onClick={openAppMenu}
                style={{ fontSize:fz(15), fontWeight:800, color:C.text, background:"none", border:"none",
                  cursor:"pointer", padding:"2px 0", display:"flex", alignItems:"center", gap:6, flexShrink:0, whiteSpace:"nowrap" }}>
                頒布レジ
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                </svg>
              </button>
              <EventSwitcher events={events} activeEvent={activeEvent} onChange={setActiveEventId} small />
            </div>
          )}

          <div style={{ flex:1, overflow:"hidden", position:"relative", isolation:"isolate" }}>
            <ActionMode.Provider value={actionMode}>{renderContent()}</ActionMode.Provider>

          </div>
          <div id={FULLSCREEN_HOST_ID} />

          {((!isWide && !isLandscape) || isTabletPortrait) && <TabBar tabs={TABS} active={activeTab} onChange={handleTabChange} disabled={isRegisterOverlay || isItemsOverlay} large={isTabletPortrait} />}
          {linkPopup && (
            <div style={{ position:"fixed", inset:0, zIndex:99999, background:"rgba(0,0,0,0.55)",
              display:"flex", alignItems:"center", justifyContent:"center", padding:"clamp(8px,2vh,20px)" }}
              onClick={() => setLinkPopup(null)}>
              <div onClick={e=>e.stopPropagation()} style={{ background:C.surface, borderRadius:20,
                padding:24, maxWidth:320, width:"100%", border:`1px solid ${C.border}` }}>
                <div style={{ color:C.text, fontWeight:800, fontSize:fz(15), marginBottom:6, textAlign:"center" }}>外部アプリで開きますか？</div>
                <div style={{ color:C.muted, fontSize:fz(11), marginBottom:18, textAlign:"center", wordBreak:"break-all" }}>{linkPopup.url}</div>
                <div style={{ display:"flex", gap:8 }}>
                  <button onClick={() => { if (DESK) openUrl(linkPopup.url); else window.open(linkPopup.url, "_blank"); setLinkPopup(null); }}
                    style={{ flex:1, padding:12, background:C.accent, border:"none",
                      borderRadius:12, color:"#fff", cursor:"pointer", fontWeight:800, fontSize:fz(14) }}>
                    開く
                  </button>
                  <button onClick={() => setLinkPopup(null)} style={{ flex:1, padding:12, background:C.surface3,
                    border:`1px solid ${C.border}`, borderRadius:12, color:C.sub, cursor:"pointer", fontWeight:700, fontSize:fz(13) }}>
                    キャンセル
                  </button>
                </div>
              </div>
            </div>
          )}
          {circleCropState && <CropScreen src={circleCropState.src} onDone={(url,mode)=>{circleCropState.onDone(url,mode);setCircleCropState(null);}} onCancel={() => setCircleCropState(null)} allowSquare />}
          {itemsCropState && <CropScreen src={itemsCropState.src} onDone={(url,mode)=>{itemsCropState.onDone(url,mode);setItemsCropState(null);}} onCancel={() => setItemsCropState(null)} allowSquare={!!itemsCropState.allowSquare} />}
          {isItemsOverlay && (() => {
            return (
              <>
                <div onClick={() => itemsGoBack()}
                  style={{ position:"absolute", inset:0, zIndex:50 }}>
                  <div style={{ position:"absolute", inset:0,
                    background:"rgba(0,0,0,0.55)", backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)",
                    animation:"fadeIn 0.4s ease both" }} />
                  <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center",
                    padding:"clamp(8px,4vh,48px) 12px" }}>
                    <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:520, maxHeight:"100%", minHeight:"min(560px,80%)", display:"flex", flexDirection:"column", overflow:"hidden",
                      background:C.surface2, borderRadius:18,
                      border:`1px solid ${C.border}`,
                      animation:"cardIn 0.65s cubic-bezier(0.25,0,0,1) both" }}>
                      {itemsFormJsx}
                    </div>
                  </KbFit>
                </div>
              </>
            );
          })()}
          {isRegisterOverlay && (() => {
            const editItem   = itemsEditTarget.type==="item"   ? items.find(i=>i.id===itemsEditTarget.id)   : null;
            const editBundle = itemsEditTarget.type==="bundle" ? bundles.find(b=>b.id===itemsEditTarget.id) : null;
            return (
              <>
                {registerEditCrop && <CropScreen src={registerEditCrop.src} onDone={(url,mode)=>{registerEditCrop.onDone(url,mode);setRegisterEditCrop(null);}} onCancel={() => setRegisterEditCrop(null)} allowSquare={!!registerEditCrop.allowSquare} />}
                <div onClick={() => { setItemsEditTarget(null); }}
                  style={{ position:"absolute", inset:0, zIndex:50 }}>
                  {/* 背景ぼかし: フェードインのみ */}
                  <div style={{ position:"absolute", inset:0,
                    background:"rgba(0,0,0,0.55)", backdropFilter:"blur(4px)", WebkitBackdropFilter:"blur(4px)",
                    animation:"fadeIn 0.4s ease both" }} />
                  <KbFit style={{ display:"flex", alignItems:"center", justifyContent:"center",
                  padding:"clamp(8px,4vh,48px) 12px" }}>
                <div onClick={e => e.stopPropagation()} style={{ width:"100%", maxWidth:520, maxHeight:"100%", display:"flex", flexDirection:"column", overflow:"hidden",
                  background:C.surface2, borderRadius:18,
                  border:`1px solid ${C.border}`,
                  animation:"cardIn 0.65s cubic-bezier(0.25,0,0,1) both" }}>
                  {editItem && (
                    <ItemForm key={`reg-item-${editItem.id}`} item={editItem}
                      onSave={data => setItems(p => p.map(i => i.id===editItem.id ? {...i,...data} : i))}
                      onBack={() => { setItemsEditTarget(null); }}
                      onRequestCrop={setRegisterEditCrop}
                      backLabel="レジに戻る" genres={genres} genreOps={genreOps} genreCounts={genreCounts} />
                  )}
                  {editBundle && (
                    <BundleForm key={`reg-bundle-${editBundle.id}`} bundle={editBundle} items={items}
                      onSave={data => setBundles(p => p.map(b => b.id===editBundle.id ? {...b,...data} : b))}
                      onBack={() => { setItemsEditTarget(null); }}
                      onRequestCrop={setRegisterEditCrop}
                      backLabel="レジに戻る" genres={genres} genreOps={genreOps} genreCounts={genreCounts} />
                  )}
                  </div>
                </KbFit>
                </div>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
