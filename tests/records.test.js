// 心拍記録の正確性とデータ消失の試験（第7回レビュー N1〜N4・第8回レビュー R1〜R8 と、その周り）。
// 本物の画面（index.html）・IndexedDB・localStorage・ページの再読み込みを使い、iPhone 側（Swift）と iCloud と時計だけを模擬する。
// 使い方：node tests/records.test.js [名前の一部]   別の版を試すとき：PAGE=/path/to/index.html node tests/records.test.js
// データはすべて架空。配布するアプリには入らない。
const { chromium } = require("playwright"), http = require("http"), fs = require("fs"), path = require("path");
const PAGE = process.env.PAGE || path.join(__dirname, "../index.html");
const NOW = Date.parse("2026-12-24T10:00:00Z");
let bad = 0;

// 画面より先に入れておく、iPhone 側と iCloud の代わり
function fake() {
  localStorage.setItem("hrPro", "1");
  const si = window.setInterval; window.setInterval = (f, ms, ...a) => si(f.name === "tick" ? () => { window.tickAt = Date.now(); f(); } : f, ms, ...a);
  const G = window.G = { dev: {}, recs: {}, cur: null, seq: 0, hold: false, asks: [], done: [], cuts: true, files: {}, up: true, failGet: false, holdGet: false, gets: [], puts: [], removed: [], failPut: 0, badGet: [], strict: false, log: null, ...JSON.parse(sessionStorage.G || "{}") };
  window.keep = (more) => { sessionStorage.G = JSON.stringify({ dev: G.dev, recs: G.recs, files: G.files, done: G.done, removed: G.removed, puts: G.puts, strict: G.strict, log: G.log, failPut: G.failPut, ...more }); };
  // 保存先の故障：fail = { get / put / getAll / delete: 残り回数 }。どれも本物のトランザクションを中断する
  // G.noSide：記録とは別の保存先（メモの下書き・消す前の控え）を、起動したときにまとめて読めない（2：開こうとしても、返事がないまま止まる）
  if (G.noSide === 2) { const open = IDBFactory.prototype.open; IDBFactory.prototype.open = function (n, ...a) { return n === "hrTeamMonitorState" ? {} : open.call(this, n, ...a); }; }
  // G.noSide = 3：別の保存先の返事が、3秒おくれる
  if (G.noSide === 3) { const open = IDBFactory.prototype.open; IDBFactory.prototype.open = function (n, ...a) { const q = open.call(this, n, ...a); if (n === "hrTeamMonitorState") Object.defineProperty(q, "onsuccess", { set(f) { q.addEventListener("success", (e) => setTimeout(() => f.call(q, e), 3000)); } }); return q; }; }
  // アプリが急に終わる：crash 回目の「保存・iPhone 側への知らせ」の直後から、保存も知らせも、いっさい届かなくなる（crash を 1・2・3… と変えて、すべての段の直前・直後を調べる）
  window.crash = G.crash || 0; const step = () => { if (window.crash > 0 && --window.crash === 0) window.dead = true; };
  window.fail = { ...(G.failDb ? { put: G.failDb } : {}), ...(G.failRead ? { get: G.failRead } : {}) }; const O = IDBObjectStore.prototype;
  for (const k of ["get", "put", "getAll", "delete"]) { const real = O[k]; O[k] = function (...a) { if (window.dead) { const r = real.apply(this, a); this.transaction.abort(); return r; } if (k === "put" || k === "delete") step(); if (k === "getAll" && G.noSide === 1 && this.name === "notes") { const r = real.apply(this, a); this.transaction.abort(); return r; } if (fail[k] > 0) { fail[k]--; const r = real.apply(this, a); this.transaction.abort(); return r; } return real.apply(this, a); }; }
  const LS = Storage.prototype, set = LS.setItem; LS.setItem = function (k, v) { if (window.dead && this === localStorage) return; if (window.lsFail && k === window.lsFail) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); };
  const send = (e, d = 5) => { const j = JSON.parse(JSON.stringify(e)); setTimeout(() => window.__nativeHR(j), d); };
  window.state = (id) => { const x = G.dev[id]; if (G.cuts) send({ type: "state", id, name: id, state: x.on ? "connected" : "connecting", link: x.link, ends: x.ends || [], seq: G.seq }, 0); };
  window.add = (id) => { G.dev[id] = { link: 0, on: true }; state(id); };
  window.cutJoin = (id) => { const x = G.dev[id]; (x.ends = x.ends || []).push([x.link, Date.now()]); x.link++; x.on = false; state(id); x.on = true; state(id); };
  window.hr = (id, bpm, quiet) => { const x = G.dev[id], t = Date.now(); if (G.cur) G.recs[G.cur].push([t, id, bpm, x.link]); if (!quiet) send({ type: "hr", id, bpm, contact: true, rr: [], link: x.link, seq: G.seq, t }, 0); };
  window.answer = () => { const a = G.asks[G.asks.length - 1], r = G.recs[a[0]]; window.__nativeHR(JSON.parse(JSON.stringify({ type: "samples", since: a[0], seq: a[1], known: !!r, samples: r || [], ...(G.log ? { cuts: G.log } : {}), ...(G.cutsLost ? { cutsLost: true } : {}), ...(G.end ? { end: G.end } : {}) }))); };
  window.list = () => !G.holdList && window.__nativeHR({ type: "cloud", state: "ready", items: Object.keys(G.files).map((n) => { const m = /^(\d+)__(\d+)\.(json|del)$/.exec(n); return { id: m[1], t: m[2], del: m[3] === "del", name: n, up: G.upYes?.includes(n) ? true : G.upNo?.includes(n) ? false : G.up, ...(G.mod ? { mod: G.mod[n] || 1 } : {}) }; }) });
  window.file = (s) => { G.files[`${s.id}__${s.updatedAt}.json`] = JSON.stringify(s); };
  window.webkit = { messageHandlers: { hr: { postMessage: (m) => {
    if (window.dead) return; if (/^(cloud(Put|Remove|Del|Get)|recDone)$/.test(m.cmd)) setTimeout(step, 0);
    if (m.cmd === "sync") { G.seq = m.seq; send({ type: "bt", state: "poweredOn" }); if (G.cuts) for (const id in G.dev) state(id); }
    if (m.cmd === "getSamples") { G.asks.push([m.since, m.seq]); if (!G.hold) setTimeout(answer, 5); }
    if (m.cmd === "recStart") { G.cur = m.id; G.recs[m.id] = []; }
    if (m.cmd === "recStop") { G.cur = null; G.recs[m.id] = G.recs[m.id].filter((x) => x[0] <= m.end); }
    if (m.cmd === "recDone") { delete G.recs[m.id]; G.done.push(m.id); }
    if (m.cmd === "cloudStart") setTimeout(list, 5);
    // G.wild（乱数の種）：返事を、なくす・遅らせる・2回届ける・失敗にする。中身を読む時機も変える（頼んだときのもの／返事をするときのもの）。あとから頼んだ返事が先に届くこともある
    if (m.cmd === "cloudGet" && G.wild) {
      G.gets.push(m.name); const r = (n) => (G.wild = (G.wild * 48271) % 2147483647) % n, k = r(8), was = G.files[m.name], late = r(2);
      const reply = () => { const j = late ? G.files[m.name] : was; window.__nativeHR(j && k !== 1 ? { type: "cloudItem", name: m.name, json: j, req: m.req } : { type: "cloudItemFailed", name: m.name, req: m.req }); };
      if (k) { setTimeout(reply, 5 + r(3) * r(1500)); if (k === 2) setTimeout(reply, 10 + r(4000)); }
    } else if (m.cmd === "cloudGet") { G.gets.push(m.name); (G.reqs = G.reqs || []).push(m); if (!G.holdGet) setTimeout(() => window.__nativeHR(G.files[m.name] && !G.failGet && !G.badGet.includes(m.name) ? { type: "cloudItem", name: m.name, json: G.rot ? "{こわれている" : G.files[m.name], req: m.req } : { type: "cloudItemFailed", name: m.name, req: m.req }), 5); }   // G.rot：読むときだけ、こわれる
    if (m.cmd === "cloudPut") { const n = `${m.id}__${m.t}.json`, no = G.failPut > 0, other = G.strict && G.files[n] !== undefined && G.files[n] !== m.json; G.tries = [...(G.tries || []), n]; if (no) G.failPut--; if (no || other) setTimeout(() => window.__nativeHR({ type: "cloudWriteFailed", name: n, exists: other }), 5); else { G.files[n] = G.spoil ? "{こわれている" : m.json; G.puts.push(n); } }   // G.spoil：書いたものが、こわれて残る
    if (m.cmd === "cloudDel") G.files[`${m.id}__${m.t}.del`] = "";
    if (m.cmd === "cloudRemove") { delete G.files[m.name]; G.removed.push(m.name); }
  } } } };
  window.idb = (put) => new Promise((ok) => { const q = indexedDB.open("hrTeamMonitor", 1); q.onupgradeneeded = () => q.result.createObjectStore("sessions", { keyPath: "id" });
    q.onsuccess = () => { const f = window.fail, d = window.dead; window.fail = {}; window.dead = false; const t = q.result.transaction("sessions", "readwrite"), o = t.objectStore("sessions"); for (const s of put || []) o.put(s); const g = o.getAll(); window.fail = f; window.dead = d; t.oncomplete = () => { q.result.close(); ok(g.result.sort((a, b) => a.start - b.start)); }; }; });
}

const T = [], test = (name, fn) => T.push([name, fn]);
const J = JSON.stringify;
function eq(got, want, what) { if (J(got) !== J(want)) throw new Error(`${what}：${J(got)} 期待 ${J(want)}`); }
function yes(c, what) { if (!c) throw new Error(what); }

// ---- 記録の見本 ----
const ID = NOW - 3600e3;
const rec = (hr, o = {}) => { const n = Object.values(hr)[0].length; return { id: ID, start: ID, end: ID + (n - 1) * 1000, t: Array.from({ length: n }, (_, i) => i), hr: Object.fromEntries(Object.entries(hr).map(([k, v]) => ["ble:" + k, v])), people: Object.fromEntries(Object.keys(hr).map((k) => ["ble:" + k, { name: "さくら", maxHr: 190, chara: "" }])), updatedAt: ID + 66000, ...o }; };
const up = (n, from = 90) => Array.from({ length: n }, (_, i) => from + i);
const done = { stopped: ID + 62200 };
const PNG = "data:image/png;base64,iVBORw0KGgo=";

// ---- 道具 ----
async function boot(b, base, o = {}) {
  const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage();
  p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.on("dialog", (d) => d.accept());
  await p.clock.install({ time: new Date(NOW - 5000) }); await p.clock.pauseAt(new Date(NOW)); await p.addInitScript(fake);   // 表示にかかった時間で、5秒ごとの「やり直し」の時機が変わらないように、先に時計を止める
  await p.goto(base); await p.clock.pauseAt(new Date(NOW + 5000));
  if (o.db) await p.evaluate((l) => idb(l), o.db);
  if (o.files) await p.evaluate((l) => l.forEach(file), o.files);
  return p;
}
// 時計を進める。IndexedDB の処理は本物の時間で進むので、少しずつ待つ
async function run(p, ms) { for (let k = 0; k < 4; k++) { await p.clock.runFor(ms / 4); await p.waitForTimeout(12); } }
const db = async (p) => (await p.evaluate(() => idb()));
const cloudOn = async (p) => { await p.evaluate(() => document.querySelector("#cloudBtn").click()); await run(p, 60); await sync(p); };
const sync = async (p, n = 4) => { for (let i = 0; i < n; i++) { await p.evaluate(() => list()); await run(p, 80); } };
const G = (p) => p.evaluate(() => ({ files: G.files, removed: G.removed, puts: G.puts, gets: G.gets, done: G.done, left: Object.keys(G.recs).length }));
const open = async (p) => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 100); await p.evaluate(() => document.querySelector(".sess").click()); await run(p, 60); };
const type = (p, v) => p.evaluate((v) => { const t = document.querySelector("#memoText"); t.focus(); t.value = v; t.dispatchEvent(new Event("input")); }, v);
const blur = (p) => p.evaluate(() => document.querySelector("#memoText").blur());
const mark = (p) => p.evaluate(() => document.querySelector("#memoSaved")?.textContent);
const reload = async (p, more) => { await p.evaluate((m) => keep(m), more || {}); await p.reload(); await run(p, 300); };
const col = (s, k = "A") => s.hr["ble:" + k];
const restore = async (p, list) => { await p.setInputFiles("#bkInput", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(J({ app: "hr-team-monitor", version: 1, sessions: list })) }); await run(p, 300); };

// ---- N1：途中保存のあと、停止時の保存に失敗して再起動 ----
// A は 8.10 秒に 168 → 8.30 秒に切断・再接続 → 8.80 秒に 155（iPhone 側だけ）→ 9.10 秒の行が 168 を使い回して途中保存 → 9.12 秒に停止
async function n1(b, base, o) {
  const p = await boot(b, base);
  await p.evaluate(() => { add("A"); add("B"); });
  await p.clock.runFor(1100); await p.clock.runFor(await p.evaluate(() => 1000 - (Date.now() - tickAt) % 1000 + 900));
  await p.evaluate(() => { window.t0 = Date.now(); document.querySelector("#recBtn").click(); });
  const at = async (ms) => { const n = await p.evaluate(() => Date.now() - t0); if (ms > n) await p.clock.runFor(ms - n); };
  for (let i = 0; i < 9; i++) { await at(i * 1000 + 50); await p.evaluate((i) => { if (i < 8) hr("A", 160 + i); hr("B", 120 + i); }, i); }
  await at(8100); await p.evaluate(() => hr("A", 168)); await at(8110);
  await at(8300); await p.evaluate((o) => { G.cuts = false; if (!o.keep) cutJoin("A"); }, o);
  await at(8800); await p.evaluate((o) => { if (o.real) hr("A", 155, true); hr("B", 140, true); }, o);
  await at(9101); await p.waitForTimeout(60);
  const mid = await db(p); eq(mid.length ? mid[0].t.length : 0, 10, "途中保存の行");
  if (o.told) { await at(9110); await p.evaluate(() => { G.cuts = true; state("A"); }); }   // 切断の知らせが、途中保存のあとに届く
  await at(9120); await p.evaluate((o) => { G.hold = true; if (!o.ok) fail.put = 1; document.querySelector("#recBtn").click(); }, o);
  await p.waitForTimeout(60); await at(9200); await p.waitForTimeout(30);
  eq((await G(p)).done.length, 0, "確定前の控えの片づけ");
  if (o.gone) await p.evaluate(() => { G.recs = {}; });
  if (o.restart) await p.evaluate(() => { G.log = Object.fromEntries(Object.entries(G.dev).map(([k, x]) => [k, x.ends || []])); for (const k in G.dev) G.dev[k] = { link: 0, on: true }; });   // アプリごと閉じた：接続番号は 0 に戻り、切断の時刻は控えにだけ残る
  await reload(p, o.late ? { cuts: false } : {}); if (o.late) { await run(p, 6000); await p.evaluate(() => { G.cuts = true; state("A"); state("B"); }); }
  if (o.read) { await p.evaluate(() => { fail.put = 1; }); }
  await run(p, 12000); await run(p, 30000);
  const [s] = await db(p), g = await G(p);
  eq([col(s)[8], col(s)[9]], [167, o.want], "A の8・9秒"); eq(col(s, "B").slice(8, 10), [o.bWant ?? 128, 128], "B の8・9秒");
  eq(col(s).slice(0, 8), up(8, 160), "A の0〜7秒"); yes(!s.pullTo, "確定していない"); eq(g.left, 0, "控えの残り"); eq(g.done.length, 1, "片づけの回数"); eq(!!s.lost, !!o.gone, "一部なしの印"); eq(p.errs, [], "JSエラー");
}
for (const told of [true, false]) {
  test(`【N1】途中保存 → 停止の保存に失敗 → 再起動（切断の知らせ${told ? "あり" : "なし"}）：155が入る`, (b, u) => n1(b, u, { told, real: 1, want: 155 }));
  test(`【N1】対照：停止の保存に成功（切断の知らせ${told ? "あり" : "なし"}）：155が入る`, (b, u) => n1(b, u, { told, real: 1, ok: 1, want: 155 }));
}
test("【N1】再接続後の実測がなければ、切れる前の168で埋めず空欄", (b, u) => n1(b, u, { told: true, want: null }));
test("【N1】接続が続いていれば168のまま", (b, u) => n1(b, u, { told: true, keep: 1, want: 168 }));
test("【N1】再起動後の確定にも1回失敗 → やり直して155が入る", (b, u) => n1(b, u, { told: true, real: 1, read: 1, want: 155 }));
test("【N1】控えがなくなっていても、168に戻さず空欄と「一部の心拍なし」", (b, u) => n1(b, u, { told: true, real: 1, gone: 1, want: null }));

// ---- N2：同じ秒に違う心拍 ----
const good = rec({ A: [171, 168, 155], B: [120, 121, 122] }, { stopped: ID + 2120, end: ID + 2120, updatedAt: ID + 3000, memo: "" });
const stale = (o = {}) => rec({ A: [171, 168, 168], B: [120, 121, 122] }, { lost: true, end: ID + 2120, updatedAt: ID + 68000, memo: "新しいメモ", ...o });
const fname = (s) => `${s.id}__${s.updatedAt}.json`;
const kept = (g, s) => fname(s) in g.files;
async function n2(b, base, mine, files, check) {
  const p = await boot(b, base, { db: mine, files }); await cloudOn(p); await sync(p, 3);
  const g = await G(p), l = await db(p); await check(l[0], g, p);
  const n = Object.keys(g.files).length, k = g.puts.length; await sync(p, 6); const h = await G(p);
  yes(h.puts.length === k && Object.keys(h.files).length <= n, "そろったあとも送り続ける・ファイルが増える");
  eq(p.errs, [], "JSエラー"); return p;
}
const isGood = (s) => { eq(col(s), [171, 168, 155], "A の心拍"); eq(col(s, "B"), [120, 121, 122], "B の心拍"); eq(s.memo, "新しいメモ", "メモ"); yes(!s.lost, "一部なしの印が残っている"); };
const newest = (g) => JSON.parse(g.files[Object.keys(g.files).filter((n) => n.endsWith(".json")).sort().pop()]);
test("【N2】手元が確定版155・新しいメモの未確定版168を受信 → 155とメモ", (b, u) => n2(b, u, [good], [good, stale()], (s, g) => { isGood(s); isGood(newest(g)); }));
test("【N2】手元が未確定版168＋メモ・確定版155を受信 → 155とメモ", (b, u) => n2(b, u, [stale()], [good, stale()], (s, g) => { isGood(s); isGood(newest(g)); }));
test("【N2】手元になし・両方を受信 → 155とメモ", (b, u) => n2(b, u, [], [good, stale()], (s, g) => { isGood(s); isGood(newest(g)); }));
test("【N2】確定した空欄を、未確定版の古い168で埋めない", (b, u) => n2(b, u, [{ ...good, hr: { "ble:A": [171, 168, null], "ble:B": [120, 121, 122] } }], [stale()], (s) => { eq(col(s), [171, 168, null], "A の心拍"); eq(s.memo, "新しいメモ", "メモ"); }));
test("【N2】バックアップ（取り込み待ちのまま書き出し）を戻した端末に、確定版が届く → 155", async (b, u) => {
  const p = await boot(b, u); await restore(p, [{ ...stale(), lost: undefined, pullTo: ID + 2120 }]); await p.evaluate((s) => file(s), good); await cloudOn(p); await sync(p, 3);
  isGood((await db(p))[0]); isGood(newest(await G(p))); });
const full = rec({ A: up(63) }, { ...done, end: ID + 62200, memo: "" }), two = rec({ A: [90, 168] }, { ...done, end: ID + 62200, updatedAt: ID + 70000, memo: "新しいメモ" });
for (const [n, mine] of [["手元が63行", [full]], ["手元が2行", [two]], ["手元になし", []]])
  test(`【N2】どちらも確定版で値が違う（${n}）→ 63行の91を使い、食い違う元のファイルは残す`, (b, u) => n2(b, u, mine, [full, two], (s, g) => {
    eq(col(s), up(63), "心拍"); eq(s.memo, "新しいメモ", "メモ"); yes(kept(g, two), "食い違う元のファイルが消えた"); }));
test("【N2】前の版の記録（確定の印なし）どうしで値が違う → 値の少ないほうの元のファイルを残す", (b, u) => n2(b, u, [], [{ ...full, stopped: undefined }, { ...two, stopped: undefined }], (s, g) => { eq(col(s), up(63), "心拍"); yes(kept(g, two), "元のファイルが消えた"); }));
test("【N2】手元だけにある食い違う値も、捨てる前に元データとして残す", (b, u) => n2(b, u, [{ ...two, updatedAt: ID + 60000 }], [full], (s, g) => { eq(col(s), up(63), "心拍"); yes(Object.values(g.files).some((j) => j && JSON.parse(j).hr["ble:A"][1] === 168), "168 の元データがない"); }));
test("【N2】2台が同じ2つの版を別の順で受けても、同じ内容に落ち着く", async (b, u) => {
  const out = []; for (const mine of [[full], [two]]) { const p = await boot(b, u, { db: mine, files: [full, two] }); await cloudOn(p); await sync(p, 6); const s = (await db(p))[0]; out.push([s.t, s.hr, s.memo]); } eq(out[0], out[1], "2台の内容"); });
test("【N2】値が違わなければ、まとめた版を確かめてから古い版を片づける", (b, u) => n2(b, u, [], [full, { ...two, hr: { "ble:A": [90, 91] } }], (s, g) => { eq(col(s), up(63), "心拍"); eq(s.memo, "新しいメモ", "メモ"); eq(Object.keys(g.files).length, 1, "残ったファイルの数"); }));
test("【N2】送り終わる前は、何も消さない", async (b, u) => { const p = await boot(b, u, { db: [good], files: [good, stale()] }); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 4); eq((await G(p)).removed, [], "消したファイル"); });
test("【N2】まとめた版の保存に失敗 → 何も消さず、次に155とメモ", async (b, u) => { const p = await boot(b, u, { db: [good], files: [good, stale()] }); await p.evaluate(() => { fail.put = 1e9; }); await cloudOn(p); eq((await G(p)).removed.filter((n) => n === fname(good)), [], "消したファイル"); await p.evaluate(() => { fail.put = 0; }); await sync(p, 5); isGood((await db(p))[0]); });

test("【N2】3つの版がどの順番で届いても、同じ内容に落ち着く", async (b, u) => {
  const a = good, c = stale(), d = rec({ A: [171, 168, 155, 150], B: [120, 121, 122, 123] }, { lost: true, updatedAt: ID + 90000, memo: "いちばん新しいメモ" }), out = [];
  for (const o of [[a, c, d], [d, c, a], [c, a, d], [c, d, a]]) { const p = await boot(b, u); await cloudOn(p); for (const s of o) { await p.evaluate((s) => file(s), s); await sync(p, 2); } await sync(p, 6); const s = (await db(p))[0]; out.push([s.t, s.hr, s.memo, !!s.lost]); await p.context().close(); }
  eq(out[0], [[0, 1, 2, 3], { "ble:A": [171, 168, 155, 150], "ble:B": [120, 121, 122, 123] }, "いちばん新しいメモ", false], "内容"); for (const x of out) eq(x, out[0], "順番による違い"); });
test("【N2】取り込み待ちの間に古い168の版が届いても、控えの155で確定する", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...good, stopped: undefined, pullTo: ID + 2120, hr: { "ble:A": [171, 168, null], "ble:B": [120, 121, 122] } }] });
  await p.evaluate(([id]) => { localStorage.setItem("hrTeamMonitor.pulls.v1", JSON.stringify([{ id, start: id, to: id + 2120, whole: true, tail: id + 2100, recent: [], redo: [["ble:A", 2, 168, id + 2100]] }])); G.recs[id] = [[id + 1800, "A", 155, 1]]; }, [ID]);
  await reload(p); await p.evaluate(() => { G.hold = true; }); await p.evaluate((s) => file(s), stale()); await cloudOn(p); await run(p, 40000); await p.evaluate(() => { G.hold = false; }); await run(p, 40000); await sync(p, 5);
  const [s] = await db(p); isGood(s); yes(!s.pullTo, "確定していない"); });

test("【N2】控えがなくなった取り込み待ちの記録に、前の版の完全な記録が届く → 心拍がそろい、確定の印は付けない", async (b, u) => {
  const p = await boot(b, u, { db: [rec({ A: [90, 91] }, { pullTo: ID + 62200 })] }); await p.evaluate(([id]) => localStorage.setItem("hrTeamMonitor.pulls.v1", JSON.stringify([{ id, start: id, to: id + 62200, whole: false, tail: 0 }])), [ID]);
  await p.evaluate((s) => file(s), { ...full, stopped: undefined, memo: "メモ", updatedAt: ID + 70000 }); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); G.hold = true; }); await reload(p); await run(p, 500); await sync(p, 2);
  await p.evaluate(() => { G.hold = false; answer(); }); await run(p, 500); await sync(p, 5); const [s] = await db(p); eq(col(s), up(63), "心拍"); eq([!!s.lost, !!s.pullTo, "stopped" in s, s.memo], [false, false, false, "メモ"], "印とメモ"); });

// ---- N3：メモ保存の直前の読み込みに失敗 ----
async function n3(b, base) {   // 画面は2行の古い内容、保存先は63行
  const p = await boot(b, base, { db: [{ ...two, hr: { "ble:A": [90, 91] }, memo: "前のメモ" }] }); await cloudOn(p); await open(p);
  await type(p, "書きかけ"); await p.evaluate((s) => idb([s]), { ...full, memo: "前のメモ", updatedAt: ID + 70001 });
  await p.evaluate((s) => file(s), { ...full, memo: "前のメモ", updatedAt: ID + 70001 }); return p;
}
for (const k of ["get", "put"]) test(`【N3】63行の記録のメモを保存する直前に${k === "get" ? "読み込み" : "書き込み"}が1回失敗 → 63行のまま、成功と出さず、自動でやり直す`, async (b, u) => {
  const p = await n3(b, u); const before = (await G(p)).puts.length;
  await p.evaluate((k) => { fail[k] = 1; }, k); await type(p, "手入力"); await blur(p); await run(p, 120);
  yes(!/保存しました/.test(await mark(p)), "失敗したのに「" + await mark(p) + "」"); eq((await db(p))[0].t.length, 63, "失敗したあとの行"); eq((await G(p)).puts.length, before, "失敗したのに送信");
  await run(p, 12000); await sync(p, 5); const [s] = await db(p), g = await G(p);
  eq(col(s), up(63), "心拍"); eq(s.memo, "手入力", "メモ"); yes(/保存しました/.test(await mark(p)), "やり直したあとの表示"); eq(col(newest(g)), up(63), "送った心拍"); eq(newest(g).memo, "手入力", "送ったメモ"); eq(p.errs, [], "JSエラー"); });
test("【N3】読み込みの失敗が続く間に画面を移っても、メモは残り、直ったら保存する", async (b, u) => {
  const p = await n3(b, u); await p.evaluate(() => { fail.get = 1e9; }); await type(p, "手入力"); await blur(p); await run(p, 100);
  await p.evaluate(() => document.querySelector("#rvBack").click()); await run(p, 200);
  yes((await p.evaluate(() => document.querySelector(".sess")?.textContent || "")).includes("手入力"), "一覧にメモがない"); eq((await db(p))[0].t.length, 63, "行");
  await p.evaluate(() => { fail.get = 0; }); await run(p, 12000); eq((await db(p))[0].memo, "手入力", "メモ"); eq(col((await db(p))[0]), up(63), "心拍"); });
test("【N3】失敗したままアプリを閉じても、次に開いたときにメモを保存する", async (b, u) => {
  const p = await n3(b, u); await p.evaluate(() => { fail.get = 1e9; }); await type(p, "手入力"); await blur(p); await run(p, 100); await reload(p); await run(p, 12000);
  const [s] = await db(p); eq(s.memo, "手入力", "メモ"); eq(col(s), up(63), "心拍"); });
test("【N3】失敗している間に写真を足しても、63行と写真とメモが残る", async (b, u) => {
  const p = await n3(b, u); await p.evaluate(() => { fail.get = 2; }); await type(p, "手入力"); await blur(p); await run(p, 60);
  await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }); await run(p, 300);
  await run(p, 12000); const [s] = await db(p); eq([s.t.length, s.memo, s.photos.length], [63, "手入力", 1], "行・メモ・写真"); });
test("【N3】やり直しを待つ間に記録を消したら、戻らない", async (b, u) => {
  const p = await n3(b, u); await p.evaluate(() => { fail.get = 1; }); await type(p, "手入力"); await blur(p); await run(p, 60); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 200); await run(p, 12000); eq((await db(p)).length, 0, "件数"); });
test("【N3】一覧の読み込みに失敗したとき「まだ記録がありません」と言わない", async (b, u) => {
  const p = await boot(b, u, { db: [full] }); await p.evaluate(() => { fail.getAll = 1; document.querySelector('#tabs [data-v=review]').click(); }); await run(p, 100);
  const t = await p.evaluate(() => document.querySelector("#rvBody").textContent); yes(!t.includes("まだ記録がありません") && t.includes("読み込めませんでした"), t.slice(0, 80));
  await p.evaluate(() => document.querySelector("#rvRetry").click()); await run(p, 100); eq(await p.evaluate(() => document.querySelectorAll(".sess").length), 1, "もう一度読んだ件数"); });
test("【N3】手元の記録が減っていたら、前に確かめた完全版を消さない", async (b, u) => {
  const p = await boot(b, u, { db: [full], files: [full, { ...two, hr: { "ble:A": [90, 91] } }] }); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 3);
  await p.evaluate((s) => idb([s]), { ...two, hr: { "ble:A": [90, 91] }, updatedAt: ID + 80000 }); await p.evaluate(() => { G.up = true; }); await sync(p, 6); eq(col((await db(p))[0]), up(63), "心拍"); eq(col(newest(await G(p))), up(63), "iCloud の心拍"); });

// ---- N4：時計がずれた端末の削除と、明示的な復元 ----
const del = (p, t) => p.evaluate(([id, t]) => { G.files = { [`${id}__${t}.del`]: "" }; list(); }, [ID, t]);
for (const [n, off] of [["進んでいる（1時間）", 3600e3], ["進んでいる（6秒）", 6000], ["そろっている", -1000], ["遅れている（1時間）", -3600e3 + 67000]])
  test(`【N4】消した端末の時計が${n} → 復元した記録は残り、送られる`, async (b, u) => {
    const p = await boot(b, u, { db: [full], files: [full] }); await cloudOn(p); await del(p, NOW + 5000 + off); await run(p, 100); eq((await db(p)).length, 0, "削除のあとの件数");
    await restore(p, [full]); eq((await db(p)).length, 1, "復元のあとの件数"); await sync(p, 5); const l = await db(p), g = await G(p); eq(l.length, 1, "同期のあとの件数"); eq(col(l[0]), up(63), "心拍"); yes(l[0].updatedAt > NOW + 5000 + off, "更新時刻が削除より古い");
    eq(Object.keys(g.files).filter((n) => n.endsWith(".json")).length, 1, "iCloud の記録"); await reload(p); await sync(p, 3); eq((await db(p)).length, 1, "開き直したあと"); });
test("【N4】同期がオフのまま復元し、あとでオンにして進んだ時計の削除の印を見つけた → 残る", async (b, u) => {
  const p = await boot(b, u); await restore(p, [full]); await p.evaluate(([id, t]) => { G.files = { [`${id}__${t}.del`]: "" }; }, [ID, NOW + 3600e3]); await cloudOn(p); await sync(p, 3); eq((await db(p)).length, 1, "件数"); yes(Object.keys((await G(p)).files).some((n) => n.endsWith(".json")), "送っていない"); });
test("【N4】復元したあとに、別の端末で改めて消したら消える", async (b, u) => {
  const p = await boot(b, u, { db: [full], files: [full] }); await cloudOn(p); await del(p, NOW + 60000); await run(p, 100); await restore(p, [full]); await sync(p, 3); eq((await db(p)).length, 1, "復元");
  await del(p, (await db(p))[0].updatedAt + 1000); await run(p, 100); await sync(p, 2); eq((await db(p)).length, 0, "改めて消したあと"); });
test("【N4】復元していない古い版が遅れて届いても、勝手に復活しない", async (b, u) => {
  const p = await boot(b, u, { db: [], files: [full] }); await p.evaluate(() => { G.holdGet = true; }); await cloudOn(p); await del(p, NOW + 60000); await run(p, 60);
  await p.evaluate((s) => __nativeHR({ type: "cloudItem", name: `${s.id}__${s.updatedAt}.json`, json: JSON.stringify(s) }), full); await run(p, 100); await sync(p, 2); eq((await db(p)).length, 0, "件数"); });
test("【N4】時計が進んだ端末で直した記録を、この端末で消す → 戻らない", async (b, u) => {
  const s = { ...full, updatedAt: NOW + 3600e3 }, p = await boot(b, u, { db: [s], files: [s] }); await cloudOn(p); await open(p); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 200); await sync(p, 4);
  eq((await db(p)).length, 0, "件数"); const n = Object.keys((await G(p)).files); yes(n.length === 1 && n[0].endsWith(".del") && Number(/__(\d+)/.exec(n[0])[1]) >= NOW + 3600e3, "ほかの端末に伝わらない " + n); });
test("【N4】復元の途中に iCloud から新しい版が入ったら、古いバックアップで上書きしない", async (b, u) => {
  const n = { ...full, memo: "新しいメモ", updatedAt: ID + 90000 }, p = await boot(b, u); await cloudOn(p); await p.evaluate((s) => idb([s]), n); await restore(p, [{ ...two, memo: "古い" }]); const [s] = await db(p); eq([s.memo, s.t.length], ["新しいメモ", 63], "内容"); });

// ---- 順番と故障をまぜる：2台で、メモの編集・同期・読み書きの失敗・再起動を順不同に行う（seed を決めた乱数なので、毎回同じ） ----
for (const seed of [1, 2, 3, 4, 5, 6]) test(`【乱数】2台・順不同・故障・再起動（${seed}）→ 2台とも正しい心拍と同じメモになり、ファイルも1つになる`, async (b, u) => {
  let x = seed * 7919; const rnd = (n) => (x = (x * 48271) % 2147483647) % n;
  const truth = up(63), wrong = truth.map((v, i) => (i % 9 === 4 ? truth[i - 1] : v)), a0 = rec({ A: truth }, { ...done, end: ID + 62200, memo: "" }), b0 = rec({ A: wrong.slice(0, 40) }, { lost: true, updatedAt: ID + 70000, memo: "B" });
  const A = await boot(b, u, { db: [a0] }), B = await boot(b, u, { db: [b0] }), ps = [A, B]; let files = {}; const log = [];
  const share = async (p) => { await p.evaluate((f) => { G.files = f; }, files); await sync(p, 1); files = await p.evaluate(() => G.files); };
  const whole = () => Object.values(files).some((j) => j && truth.every((v, i) => JSON.parse(j).hr["ble:A"][i] === v));
  for (const p of ps) { await p.evaluate(() => document.querySelector("#cloudBtn").click()); await run(p, 60); await share(p); }
  let memo = 0, sent = whole();
  for (let i = 0; i < 14; i++) {
    const w = rnd(2), p = ps[w], act = rnd(5); log.push("AB"[w] + act);
    await p.clock.runFor(1000 + rnd(3000));
    if (act === 0) { await p.evaluate(([k, n]) => { fail[k] = n; }, [["get", "put", "getAll"][rnd(3)], 1 + rnd(2)]); await share(p); await p.evaluate(() => { fail = {}; }); }
    if (act === 1) { await open(p); if (rnd(2)) await p.evaluate(() => { fail.get = 1; }); await type(p, "メモ" + ++memo); if (rnd(2)) await share(p); await blur(p); await run(p, 60); await p.evaluate(() => { fail = {}; }); }
    if (act === 2) { await p.evaluate((f) => { G.files = f; }, files); await reload(p); files = await p.evaluate(() => G.files); }
    if (act > 2) await share(p);
    sent = sent || whole(); if (sent) yes(whole(), `正しい心拍がそろった版が iCloud から消えた（${log.join(" ")}）`);
    eq(col((await db(A))[0]).slice(0, 63), truth, `A の心拍（${log.join(" ")}）`);
  }
  for (const p of ps) await run(p, 12000);
  for (let i = 0; i < 6; i++) for (const p of ps) await share(p);
  const [s] = await db(A), [t] = await db(B); eq(col(s), truth, "A の心拍 " + log.join(" ")); eq(col(t), truth, "B の心拍 " + log.join(" ")); eq(s.memo, t.memo, "2台のメモ " + log.join(" ")); eq(Object.keys(files).length, 1, "ファイルの数 " + log.join(" ")); eq([...A.errs, ...B.errs], [], "JSエラー");
});

// ---- 前の版のデータ ----
test("【互換】前の版の記録（更新時刻・確定の印・写真なし）を開いてメモを書いても、心拍は変わらない", async (b, u) => {
  const s = { ...full }; delete s.updatedAt; delete s.stopped; s.photos = [PNG]; const p = await boot(b, u, { db: [s] }); await open(p); await type(p, "メモ"); await blur(p); await run(p, 100); const [x] = await db(p); eq(col(x), up(63), "心拍"); eq([x.memo, x.photos, x.end], ["メモ", [PNG], s.end], "メモ・写真・終了"); });
test("【互換】同じ秒の行が2つある前の版の記録も、そのまま残り、送り続けない", (b, u) => { const s = { ...full, t: [0, 1, 1, 2], hr: { "ble:A": [90, 91, 95, 96] }, stopped: undefined }; return n2(b, u, [s], [{ ...s, memo: "新しいメモ", updatedAt: ID + 90000 }], (x) => { eq([x.t, col(x), x.memo], [[0, 1, 1, 2], [90, 91, 95, 96], "新しいメモ"], "内容"); }); });
test("【互換】確かめると直される形の古い記録でも、送り続けない", (b, u) => { const s = { ...full, end: ID + 5, stopped: undefined, hr: { "ble:A": up(63).map((v, i) => (i === 3 ? 5000 : v)) } }; return n2(b, u, [s], [s], (x) => { eq(x.t.length, 63, "行"); }); });
test("【互換】Web版：メモの保存と一覧", async (b, u) => {
  const p = await boot(b, u + "?web", { db: [full] }); await open(p); await p.evaluate(() => { fail.get = 1; }); await type(p, "メモ"); await blur(p); await run(p, 60); yes(!/保存しました/.test(await mark(p)), "失敗したのに成功と出た"); await run(p, 12000); const [s] = await db(p); eq([s.memo, s.t.length], ["メモ", 63], "内容"); });

// ======== 第8回レビュー R1〜R8 ========
const texts = async (p) => { const g = await G(p), l = await db(p); return Object.values(g.files).filter(Boolean).concat(l.map((s) => J(s))); };   // iCloud と手元にある、記録の中身すべて
const hearts = (j) => { const o = JSON.parse(j); return [o, ...(o.kept || [])].map((s) => col(s) || []); };
const someHas = async (p, want) => (await texts(p)).some((j) => hearts(j).some((h) => J(h) === J(want)));
const quiet = async (p, n = 6) => { const a = await G(p); await sync(p, n); const b = await G(p); yes(b.puts.length === a.puts.length && Object.keys(b.files).length === Object.keys(a.files).length, `そろったあとも送り続ける・ファイルが増える（${a.puts.length}→${b.puts.length}）`); };

// ---- R1：最新の版を読めないまま、同じ名前で上書き ----
const r1 = { mine: rec({ A: [171, 168, 155] }, { ...done, end: ID + 62200 }), old: rec({ A: [171, 168, 168] }, { lost: true, end: ID + 62200, updatedAt: ID + 68000 }), best: rec({ A: [171, 168, 155, 130] }, { ...done, end: ID + 62200, updatedAt: ID + 68001, memo: "最新のメモ" }) };
for (const strict of [false, true]) test(`【R1】最新の4行を読めない間に古い版を受信 → 4行目の130が残る（iPhone 側が同じ名前を${strict ? "置きかえない" : "置きかえる"}）`, async (b, u) => {
  const p = await boot(b, u, { db: [r1.mine], files: [r1.old, r1.best] }); await p.evaluate(([n, s]) => { G.badGet = [n]; G.strict = s; }, [fname(r1.best), strict]); await cloudOn(p); await sync(p, 2);
  let g = await G(p); eq(g.files[fname(r1.best)], J(r1.best), "最新の版のファイル"); eq([g.removed, g.puts], [[], []], "読めない間に消した・送った");
  await p.evaluate(() => { G.badGet = []; }); await sync(p, 6); const [s] = await db(p); eq([col(s), s.memo, !!s.lost], [[171, 168, 155, 130], "最新のメモ", false], "手元"); g = await G(p); eq(col(newest(g)), [171, 168, 155, 130], "iCloud"); eq(Object.keys(g.files).length, 1, "ファイルの数"); await quiet(p); });
test("【R1】最新の版が読めないままアプリを閉じても、次に読めたときに130が残る", async (b, u) => {
  const p = await boot(b, u, { db: [r1.mine], files: [r1.old, r1.best] }); await p.evaluate(() => { G.failGet = true; }); await cloudOn(p); await sync(p, 2); await reload(p); await sync(p, 5); eq(col((await db(p))[0]), [171, 168, 155, 130], "手元"); eq(col(newest(await G(p))), [171, 168, 155, 130], "iCloud"); });
test("【R1】最新の版が読めない間に書いたメモは送り、あとで130と両方残る", async (b, u) => {
  const p = await boot(b, u, { db: [r1.mine], files: [r1.old, r1.best] }); await p.evaluate((n) => { G.badGet = [n]; }, fname(r1.best)); await cloudOn(p); await open(p); await type(p, "手入力"); await blur(p); await run(p, 100); await sync(p, 3);
  const g = await G(p); eq(g.files[fname(r1.best)], J(r1.best), "最新の版のファイル"); eq(newest(g).memo, "手入力", "送ったメモ"); await p.evaluate(() => { G.badGet = []; }); await sync(p, 6); const [s] = await db(p); eq([col(s), s.memo], [[171, 168, 155, 130], "手入力"], "手元"); eq(col(newest(await G(p))), [171, 168, 155, 130], "iCloud"); });
test("【R1】一覧にまだ出ていない同じ名前のファイルがあっても、置きかえずに読み直してまとめる", async (b, u) => {
  const p = await boot(b, u, { db: [r1.mine] }); await p.evaluate(() => { G.strict = true; }); await p.evaluate((s) => { file(s); window.hide = window.list; }, { ...r1.best, updatedAt: r1.mine.updatedAt }); await p.evaluate(() => document.querySelector("#cloudBtn").click());
  await p.evaluate(() => window.__nativeHR({ type: "cloud", state: "ready", items: [] })); await run(p, 80); await sync(p, 6); const [s] = await db(p); eq([col(s), s.memo], [[171, 168, 155, 130], "最新のメモ"], "手元"); eq(col(newest(await G(p))), [171, 168, 155, 130], "iCloud"); await quiet(p); });

// ---- R2：競合した手元の原本の退避に失敗 ----
const r2a = rec({ A: [155, 114] }, { end: ID + 63000 }), r2b = rec({ A: [168, 114, 112] }, { end: ID + 63000, updatedAt: ID + 70000 });
for (const [n, k, re] of [["1回失敗", 1], ["3回失敗", 3], ["1回失敗して再起動", 1, 1], ["失敗が続いたまま再起動", 1e6, 1], ["失敗なし", 0]]) test(`【R2】155と168が競合・退避の書き込みが${n} → どちらの原本も残る`, async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }); await p.evaluate((k) => { G.failPut = k; }, k); await cloudOn(p); await sync(p, 1); yes(await someHas(p, [155, 114]), "失敗した直後に155の原本がない"); yes(await someHas(p, [168, 114, 112]), "168の原本がない");
  if (re) { await reload(p); yes(await someHas(p, [155, 114]), "再起動のあとに155の原本がない"); await p.evaluate(() => { G.failPut = 0; }); }
  await run(p, 3500); await sync(p, 6); const g = await G(p), f = Object.values(g.files).filter(Boolean).map((j) => J(col(JSON.parse(j)))); yes(f.includes(J([155, 114])), "iCloud に155の原本がない"); yes(f.includes(J([168, 114, 112])), "iCloud に168の原本がない"); eq((await db(p))[0].kept, undefined, "確かめたあとの控え"); await run(p, 3500); await quiet(p); });
test("【R2】退避の書き込みが失敗しても、送り終わる前（up=false）に控えを外さない", async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 4); eq((await G(p)).removed, [], "消したファイル"); yes(((await db(p))[0].kept || []).some((k) => J(col(k)) === J([155, 114])), "控えを外した"); await p.evaluate(() => { G.up = true; }); await sync(p, 4); eq((await db(p))[0].kept, undefined, "送り終わったあとの控え"); });
test("【R2】手元の置きかえの保存に失敗 → 手元は155のまま、次に両方残る", async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }); await p.evaluate(() => { fail.put = 1; }); await cloudOn(p); yes(await someHas(p, [155, 114]), "155がない"); await sync(p, 6); yes(await someHas(p, [155, 114]) && await someHas(p, [168, 114, 112]), "原本がそろっていない"); });
test("【R2】同期がオフの端末でも、バックアップに両方の原本が入り、戻しても残る", async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }); await p.evaluate(() => { G.failPut = 1e6; }); await cloudOn(p); await sync(p, 2); const [s] = await db(p), q = await boot(b, u); await restore(q, [s]); yes(await someHas(q, [155, 114]) && await someHas(q, [168, 114, 112]), "戻した端末に原本がそろっていない"); });
test("【R2】2台で競合しても、2台とも同じ内容になり、ファイルは増え続けない", async (b, u) => {
  const A = await boot(b, u, { db: [r2a] }), B = await boot(b, u, { db: [r2b] }); let files = {}; const share = async (p) => { await p.evaluate((f) => { G.files = f; }, files); await sync(p, 1); files = await p.evaluate(() => G.files); };
  for (const p of [A, B]) await p.evaluate(() => document.querySelector("#cloudBtn").click()); for (let i = 0; i < 6; i++) for (const p of [A, B]) await share(p); const n = Object.keys(files).sort(); for (let i = 0; i < 6; i++) for (const p of [A, B]) { await share(p); await p.clock.runFor(1500); }
  eq(Object.keys(files).sort(), n, "ファイル"); yes(n.length <= 3, "ファイルの数 " + n.length); eq(col((await db(A))[0]), col((await db(B))[0]), "2台の心拍"); for (const w of [[155, 114], [168, 114, 112]]) yes(Object.values(files).some((j) => J(col(JSON.parse(j))) === J(w)), "原本がない " + w); });

test("【R2】前の削除の印のあとに戻した記録でも、競合した原本が iCloud に残る", async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }); await p.evaluate(() => { G.failPut = 1e6; }); await cloudOn(p); await sync(p, 2); const [s] = await db(p), q = await boot(b, u); await q.evaluate(([id, t]) => { G.files[`${id}__${t}.del`] = ""; }, [ID, ID + 80000]); await cloudOn(q); await sync(q, 1); await restore(q, [s]); await sync(q, 6);
  const f = Object.values((await G(q)).files).filter(Boolean).map((j) => J(col(JSON.parse(j)))); yes(f.includes(J([155, 114])) && f.includes(J([168, 114, 112])), "iCloud に原本がそろっていない " + f); eq((await db(q))[0].kept, undefined, "確かめたあとの控え"); await quiet(q); });

// ---- R3：3つの版の到着順 ----
for (const last of [155, null]) for (const o of ["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"]) test(`【R3】3つの版が ${o} の順に届く（Cの末尾 ${last}）→ Cの末尾と新しいメモ`, async (b, u) => {
  const V = { A: rec({ A: [171, 168] }, { ...done, end: ID + 62200 }), B: rec({ A: [171, 168, 168] }, { lost: true, end: ID + 62200, updatedAt: ID + 68000 }), C: rec({ A: [171, 168, last] }, { ...done, end: ID + 62200, updatedAt: ID + 70000, memo: "新しいメモ" }) };
  const p = await boot(b, u); await cloudOn(p); for (const k of o) { await p.evaluate((s) => file(s), V[k]); await sync(p, 4); const g = await G(p); if (g.files) for (const n of g.removed) if (n === fname(V.C)) yes(Object.values(g.files).some((j) => J(col(JSON.parse(j))) === J([171, 168, last])), "Cの内容がないのに、Cの原本を消した"); }
  await sync(p, 4); const [s] = await db(p), g = await G(p); eq([col(s), s.memo, !!s.lost], [[171, 168, last], "新しいメモ", false], "手元"); eq([col(newest(g)), newest(g).memo], [[171, 168, last], "新しいメモ"], "iCloud"); eq(Object.keys(g.files).length, 1, "ファイルの数"); await quiet(p); });
test("【R3】確かめていない行を足しただけの記録は、その行を確定済みとして扱わない（保存・再起動・バックアップを通しても）", async (b, u) => {
  const a = rec({ A: [171, 168] }, { ...done, end: ID + 62200 }), x = rec({ A: [171, 168, 168] }, { lost: true, end: ID + 62200, updatedAt: ID + 68000 }), c = rec({ A: [171, 168, null] }, { ...done, end: ID + 62200, updatedAt: ID + 60000 });
  const p = await boot(b, u, { files: [a, x] }); await cloudOn(p); await sync(p, 3); await reload(p); const [s] = await db(p); eq(col(s), [171, 168, 168], "足した行"); const q = await boot(b, u, { files: [c] }); await restore(q, [s]); await cloudOn(q); await sync(q, 4); eq(col((await db(q))[0]), [171, 168, null], "あとから届いた確定した空欄"); });
test("【R3】まとめる計算そのもの：順番・回数を変えても同じ結果（乱数4000組）", async () => {
  const src = fs.readFileSync(PAGE, "utf8"), cut = (a, z) => { const i = src.indexOf(a), j = src.indexOf(z, i); if (i < 0 || j < 0) throw new Error("まとめる計算が見つからない"); return src.slice(i, j); };
  const code = cut("const verOf =", "function touch(") + cut("const tagOf =", "function bump(") + cut("const hrRank =", "// 取り込み待ちの記録に、") + cut("const endOf =", "\n") + "\nconst isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v); return { mergeRec, sig };";
  const { mergeRec, sig } = new Function(code)(); let x = 12345; const rnd = (n) => (x = (x * 48271) % 2147483647) % n;
  const one = () => { const t = [0, 1, 2, 3].filter(() => rnd(4)), r = rnd(3), col = () => t.map(() => [null, 150, 160, 170][rnd(4)]); const s = { id: 1, start: 1000, end: 9000, t, hr: { a: col() }, people: { a: { name: "さくら" } }, memo: ["", "あ", "い"][rnd(3)], photos: [], updatedAt: 100 + rnd(5) }; if (rnd(2)) { s.hr.b = col(); s.people.b = { name: "ひなた" }; } if (r === 2) s.stopped = 9000; if (r === 0) s.lost = true; return s; };
  const m = (a, b) => mergeRec(a, b).m; for (let i = 0; i < 4000; i++) { const [a, b, c] = [one(), one(), one()], k = sig(m(m(a, b), c)); for (const y of [m(m(b, a), c), m(a, m(b, c)), m(m(c, b), a), m(m(m(a, b), c), a), m(m(a, c), m(c, b))]) if (sig(y) !== k) throw new Error("順番で変わる " + J([a, b, c])); } });

// ---- R4：再起動のあと、新しい実測がなくても切断を見分ける ----
for (const ok of [0, 1]) { const w = ok ? "停止の保存に成功" : "停止の保存に失敗";
  test(`【R4】${w}・切断の知らせは再起動のあと・新しい実測なし → A は空欄、B はそのまま`, (b, u) => n1(b, u, { told: false, ok, want: null }));
  test(`【R4】${w}・切断の知らせが確定のあとに届く → 空欄に直す`, (b, u) => n1(b, u, { told: false, ok, late: 1, want: null }));
  test(`【R4】${w}・アプリごと閉じ、控えに残した切断の時刻だけで見分ける`, (b, u) => n1(b, u, { told: false, ok, restart: 1, want: null }));
  test(`【R4】対照：${w}・アプリごと閉じても、実測155があれば155`, (b, u) => n1(b, u, { told: false, ok, restart: 1, real: 1, want: 155 }));
  test(`【R4】対照：${w}・接続が続いていれば168（アプリごと閉じても）`, (b, u) => n1(b, u, { told: false, ok, restart: 1, keep: 1, want: 168 })); }

// ---- R5：控えがないのに、照合済みとして扱う ----
test("【R5】補正待ちの行があるのに控えがない（停止の保存は成功）→ 空欄と「一部の心拍なし」", (b, u) => n1(b, u, { told: true, real: 1, ok: 1, gone: 1, want: null }));
test("【R5】対照：控えがあり、実測がないと確かめた空欄には、印を付けない", (b, u) => n1(b, u, { told: true, ok: 1, want: null }));
test("【R5】控えがなかった記録は、ほかの端末の確定版の155に置きかわる", async (b, u) => {
  const s = rec({ A: [171, 168, null] }, { pullTo: ID + 2120, end: ID + 2120, updatedAt: ID + 90000 }), p = await boot(b, u, { db: [s] }); await p.evaluate(([id]) => localStorage.setItem("hrTeamMonitor.pulls.v1", JSON.stringify([{ id, start: id, to: id + 2120, whole: true, tail: id + 2100, recent: [], redo: [["ble:A", 2, 168, id + 2100]] }])), [ID]);
  await reload(p); await run(p, 6000); eq([col((await db(p))[0]), (await db(p))[0].lost], [[171, 168, null], true], "確定のあと"); await p.evaluate((s) => file(s), good); await cloudOn(p); await sync(p, 4); const [r] = await db(p); eq([col(r), !!r.lost], [[171, 168, 155], false], "同期のあと"); });

// ---- R6：メモの自動再保存の間に、消した・書き直した ----
async function r6(b, u, act) {
  const one = rec({ A: up(5) }, { ...done, memo: "一" }), two6 = { ...rec({ A: up(6) }, { ...done, memo: "二" }), id: ID - 9e5, start: ID - 9e5, end: ID - 9e5 + 62200, stopped: ID - 9e5 + 62200, updatedAt: ID - 9e5 + 66000 };
  const p = await boot(b, u, { db: [one, two6], files: [one, two6] }); await cloudOn(p); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 100);
  const go = async (i) => { await p.evaluate((i) => document.querySelectorAll(".sess")[i].click(), i); await run(p, 60); }, back = async () => { await p.evaluate(() => document.querySelector("#rvBack").click()); await run(p, 60); };
  for (const i of [0, 1]) { await go(i); await p.evaluate(() => { fail.get = 1; }); await type(p, "未保存" + i); await blur(p); await run(p, 40); await back(); }
  await go(1); await p.evaluate(() => { window.held = []; const A = EventTarget.prototype, d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, "oncomplete"); Object.defineProperty(IDBTransaction.prototype, "oncomplete", { configurable: true, set(f) { d.set.call(this, this.mode === "readwrite" && window.holdNext > 0 && window.holdNext-- ? () => held.push(f) : f); } }); window.holdNext = 1; });
  for (let i = 0; i < 60 && !(await p.evaluate(() => held.length)); i++) { await p.clock.runFor(100); await p.waitForTimeout(5); } yes(await p.evaluate(() => held.length), "1件目の保存を止められなかった");
  await act(p); await p.evaluate(() => held.splice(0).forEach((f) => f())); await run(p, 200); await run(p, 12000); await sync(p, 4); eq(p.errs, [], "JSエラー"); return [await db(p), await G(p), two6.id, p];
}
test("【R6】1件目の再保存の完了を待つ間に、2件目を削除 → 戻らない・送り直さない", async (b, u) => {
  const [l, g, id] = await r6(b, u, async (p) => { await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 150); eq((await db(p)).length, 1, "削除の直後の件数"); }); eq([l.length, l[0].memo], [1, "未保存0"], "残った記録"); const n = Object.keys(g.files).filter((n) => n.startsWith(id + "__")); yes(n.length === 1 && n[0].endsWith(".del"), "iCloud に送り直した " + n); });
test("【R6】1件目の再保存の完了を待つ間に、2件目を書き直して保存 → 新しい文が残る", async (b, u) => {
  const [l, g, id, p] = await r6(b, u, async (p) => { await type(p, "書き直した文"); await blur(p); await run(p, 150); }); eq(l.map((s) => s.memo).sort(), ["書き直した文", "未保存0"].sort(), "メモ"); const f = Object.entries(g.files).filter(([n]) => n.startsWith(id + "__")).map(([, j]) => JSON.parse(j).memo); eq(f, ["書き直した文"], "iCloud のメモ"); yes(!Object.values(g.files).some((j) => j && JSON.parse(j).memo === "未保存1"), "古い下書きを送った"); eq(await mark(p), "保存しました ✓", "表示"); eq(await p.evaluate(() => localStorage["hrTeamMonitor.memoDrafts.v1"]), "{}", "下書きの残り"); });
test("【R6】待つ間に2件目を書き直している途中（まだ保存していない）→ 古い下書きで上書きしない・成功と出さない", async (b, u) => {
  const [l] = await r6(b, u, async (p) => { await type(p, "書きかけの文"); await p.evaluate(() => held.splice(0).forEach((f) => f())); await run(p, 200); yes(!/保存しました/.test(await mark(p)), "書きかけなのに「" + await mark(p) + "」"); yes(!(await db(p)).some((s) => s.memo === "未保存1"), "古い下書きを保存した"); await run(p, 800); }); eq(l.map((s) => s.memo).sort(), ["書きかけの文", "未保存0"].sort(), "メモ"); });

// 写真を読み込んでいる間（終わりを試験から決める）に、消す・ほかの画面へ移る
const PNG1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
async function pick(b, u) {
  const p = await boot(b, u, { db: [{ ...full, memo: "一" }, { ...full, id: ID - 9e5, start: ID - 9e5, end: ID - 9e5 + 62200, stopped: ID - 9e5 + 62200, updatedAt: ID - 8e5, memo: "二" }], files: [{ ...full, memo: "一" }] }); await cloudOn(p); await open(p);
  await p.evaluate(() => { const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "onload"); Object.defineProperty(HTMLImageElement.prototype, "onload", { configurable: true, set(f) { d.set.call(this, () => { window.phDone = f; }); } }); });
  await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: PNG1 }); for (let i = 0; i < 40 && !(await p.evaluate(() => !!window.phDone)); i++) await run(p, 20); yes(await p.evaluate(() => !!window.phDone), "写真の読み込みが始まらない"); return p;
}
const phEnd = async (p) => { await p.evaluate(() => phDone()); await run(p, 150); await run(p, 6000); await sync(p, 3); };
test("【R6】写真を読み込んでいる間に、この端末で記録を削除 → 戻らない", async (b, u) => { const p = await pick(b, u); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 120); await phEnd(p); const l = await db(p); eq(l.map((s) => s.memo), ["二"], "残った記録"); const n = Object.keys((await G(p)).files).filter((n) => n.startsWith(ID + "__")); yes(n.length === 1 && n[0].endsWith(".del"), "iCloud " + n); eq(p.errs, [], "JSエラー"); });
test("【R6】写真を読み込んでいる間に、別の記録を開く → 写真は元の記録だけに入る", async (b, u) => { const p = await pick(b, u); await p.evaluate(() => document.querySelector("#rvBack").click()); await run(p, 60); await p.evaluate(() => document.querySelectorAll(".sess")[1].click()); await run(p, 60); await phEnd(p); eq(await p.evaluate(() => document.querySelectorAll("#memoPhotos .ph").length), 0, "別の記録の画面に出た写真"); eq((await db(p)).map((s) => [s.memo, (s.photos || []).length]).sort(), [["一", 1], ["二", 0]].sort(), "写真の数"); eq(p.errs, [], "JSエラー"); });
test("【R6】写真を読み込んでいる間に、別の端末で削除 → 書き足した記録として、写真も心拍も残る", async (b, u) => { const p = await pick(b, u); await p.evaluate(([id, t]) => { G.files[`${id}__${t}.del`] = ""; }, [ID, NOW + 100]); await sync(p, 1); await phEnd(p); const s = (await db(p)).find((s) => s.id === ID); eq([s && col(s), s && s.photos.length], [up(63), 1], "残った記録"); eq(p.errs, [], "JSエラー"); });

// ---- R7：時計のずれと、未保存のメモ ----
async function r7(b, u, ahead, other) {
  const T = NOW + 5000, s2 = rec({ A: [90, 91] }, { ...done, end: ID + 62200, memo: "元の文", updatedAt: T + ahead }), s63 = { ...full, memo: "元の文", updatedAt: ID + 66000 };
  const p = await boot(b, u, { db: [s2], files: [s2] }); await cloudOn(p); await open(p); await p.evaluate(() => document.querySelector("#memoText").focus()); await p.evaluate((s) => file(s), s63); await sync(p, 2); eq(col((await db(p))[0]), up(63), "63行になっていない");
  await type(p, "新しいメモ"); await p.evaluate(() => { fail.get = 1; }); await run(p, 720); yes(await p.evaluate(() => (localStorage["hrTeamMonitor.memoDrafts.v1"] || "").includes("新しいメモ")), "下書きがない"); if (other) await other(p); await reload(p); await run(p, 12000); return p;
}
for (const [n, a] of [["9.5秒進んでいる", 9500], ["1時間進んでいる", 3600e3], ["1ミリ秒だけ進んでいる", 6001], ["進んでいない", -60000]]) test(`【R7】心拍だけが同期で更新・ほかの端末の時計が${n} → 未保存のメモが戻る`, async (b, u) => {
  const p = await r7(b, u, a); const [s] = await db(p); eq([col(s), s.memo], [up(63), "新しいメモ"], "内容"); await sync(p, 5); const g = await G(p); eq([col(newest(g)), newest(g).memo], [up(63), "新しいメモ"], "iCloud"); });
test("【R7】未保存のまま閉じる前に、ほかの端末の新しいメモも入っていた → どちらの文も残る", async (b, u) => {
  const p = await r7(b, u, 9500, (p) => p.evaluate(async () => { const [s] = await idb(); await idb([{ ...s, memo: "ほかの端末の文", updatedAt: s.updatedAt + 5000 }]); })); const [s] = await db(p); yes(s.memo.includes("新しいメモ") && s.memo.includes("ほかの端末の文"), "メモ " + s.memo); eq(col(s), up(63), "心拍"); await reload(p); await run(p, 6000); eq((await db(p))[0].memo, s.memo, "開き直すたびに増えない"); });
test("【R7】前の版が残した下書き（直す前の文なし）で、版の時刻のほうが新しい → 下書きを捨てない", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full, memo: "元の文", updatedAt: NOW + 9000 }] }); await p.evaluate(([id, at]) => localStorage.setItem("hrTeamMonitor.memoDrafts.v1", JSON.stringify({ [id]: { memo: "新しいメモ", at } })), [ID, NOW + 8000]); await reload(p); await run(p, 6000); const [s] = await db(p); yes(s.memo.includes("新しいメモ") && s.memo.includes("元の文"), "メモ " + s.memo); });
test("【R7】メモを全部消した下書きは、消したまま戻る", async (b, u) => { const p = await boot(b, u, { db: [{ ...full, memo: "元の文" }] }); await open(p); await p.evaluate(() => { fail.get = 1; }); await type(p, ""); await blur(p); await run(p, 60); await reload(p); await run(p, 6000); eq((await db(p))[0].memo || "", "", "メモ"); });

test("【R7】前の版のアプリが直したメモ（新しい印を知らない）も、新しいほうとして入る・心拍は減らない", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full, memo: "元の文" }], files: [{ ...full, memo: "元の文" }] }); await cloudOn(p); await open(p); await type(p, "新しい版の文"); await blur(p); await run(p, 60); await sync(p, 3); const o = newest(await G(p)); yes(Number.isSafeInteger(o.noteAt), "印がない");
  for (const [n, f] of [["印を消して書く", (o) => { const { noteAt, noteTag, mix, ...x } = o; return x; }], ["印をそのまま残して書く", (o) => o]]) { const x = f(newest(await G(p))); await p.evaluate((s) => file(s), { ...x, memo: n, updatedAt: x.updatedAt + 60000 }); await sync(p, 4); const [s] = await db(p); eq([s.memo, col(s)], [n, up(63)], n); }
});

// ---- R8：復元した記録の送信が終わる前に、遅れて削除の印が届く ----
const delFile = (p, t) => p.evaluate(([id, t]) => { G.files[`${id}__${t}.del`] = ""; }, [ID, t]);
for (const re of [0, 1]) test(`【R8】復元した記録の送信に失敗${re ? "したまま再起動" : ""} → 遅れて進んだ時計の削除の印が届く → 63行が残り、送られる`, async (b, u) => {
  const p = await boot(b, u); await restore(p, [full]); await p.evaluate(() => { G.failPut = 1e6; }); await cloudOn(p); await sync(p, 2); eq((await G(p)).puts.length, 0, "保存できた数"); if (re) await reload(p);
  await delFile(p, NOW + 12000); await sync(p, 3); let l = await db(p); eq(l.length ? col(l[0]) : 0, up(63), "削除の印のあと"); await p.evaluate(() => { G.failPut = 0; }); await run(p, 3500); await sync(p, 5); l = await db(p); eq(l.length ? col(l[0]) : 0, up(63), "手元"); const g = await G(p); eq(col(newest(g)), up(63), "iCloud"); eq(Object.keys(g.files).length, 1, "ファイルの数");
  await delFile(p, l[0].updatedAt + 5000); await sync(p, 2); eq((await db(p)).length, 0, "送り終わったあとの、ほかの端末の削除"); await reload(p); await sync(p, 2); eq((await db(p)).length, 0, "消したまま"); });
test("【R8】送ったが、まだ送り終わっていない（up=false）間に削除の印 → 残る", async (b, u) => {
  const p = await boot(b, u); await restore(p, [full]); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 3); await p.evaluate(() => { G.files = {}; }); await delFile(p, NOW + 60000); await sync(p, 2); eq((await db(p)).length, 1, "件数"); });
test("【R8】復元した記録を、送り終わる前にこの端末で消す → 戻らない", async (b, u) => {
  const p = await boot(b, u); await restore(p, [full]); await p.evaluate(() => { document.querySelector("#restoreDlg").close(); G.failPut = 1e6; }); await cloudOn(p); await sync(p, 1); await open(p); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 150); await p.evaluate(() => { G.failPut = 0; }); await run(p, 3500); await sync(p, 4); eq((await db(p)).length, 0, "件数"); const n = Object.keys((await G(p)).files); yes(n.length === 1 && n[0].endsWith(".del"), "iCloud " + n); });
test("【R8】復元の保存の途中で閉じられても、印だけが先に付いて、前の削除で消えない", async (b, u) => {
  const p = await boot(b, u); await p.evaluate(([id, s]) => { localStorage.setItem("hrTeamMonitor.cloudRestored.v1", JSON.stringify([id])); return idb([s]); }, [ID, full]); await reload(p); await delFile(p, NOW + 60000); await cloudOn(p); await sync(p, 4); eq((await db(p)).length, 1, "件数"); });

// ---- 3台・時計のずれ・読み書きと通信の失敗・返事の順番の入れかえ・再起動をまぜる（乱数。毎回同じ） ----
for (const seed of [11, 12, 13, 14, 15, 16]) test(`【乱数3】3台・時計のずれ・通信と保存の失敗・再起動（${seed}）→ 3台とも正しい心拍と同じメモになり、ファイルも1つになる`, async (b, u) => {
  let x = seed * 7919; const rnd = (n) => (x = (x * 48271) % 2147483647) % n;
  const truth = up(40).map((v, i) => (i === 20 ? null : v)), old = truth.map((v, i) => (i % 7 === 6 ? truth[i - 1] ?? 100 : v));   // 20秒は、確定した空欄
  const a0 = rec({ A: truth }, { ...done, end: ID + 62200, memo: "" }), v = [a0, rec({ A: old.slice(0, 30) }, { lost: true, end: ID + 62200, updatedAt: ID + 70000 }), rec({ A: old.map((v, i) => (i === 20 ? 109 : v)) }, { lost: true, end: ID + 62200, updatedAt: ID + 71000, memo: "はじめ" })], ps = [], log = []; let files = {};
  for (let i = 0; i < 3; i++) { const p = await boot(b, u, { db: [v[i]] }); if (i) await p.clock.runFor([0, 7000, 90000][i]); ps.push(p); }
  const share = async (p, n = 1) => { await p.evaluate((f) => { G.files = f; }, files); await sync(p, n); files = await p.evaluate(() => G.files); };
  for (const p of ps) { await p.evaluate(() => { G.strict = true; document.querySelector("#cloudBtn").click(); }); await run(p, 60); }
  let memo = 0;
  for (let i = 0; i < 16; i++) {
    const w = rnd(3), p = ps[w], act = rnd(7); log.push("ABC"[w] + act); await p.clock.runFor(1000 + rnd(3000));
    if (act === 0) { await p.evaluate(([k, n]) => { fail[k] = n; }, [["get", "put", "getAll"][rnd(3)], 1 + rnd(2)]); await share(p); await p.evaluate(() => { fail = {}; }); }
    if (act === 1) { await open(p); if (rnd(2)) await p.evaluate(() => { fail.get = 1; }); await type(p, "メモ" + ++memo); if (rnd(2)) await share(p); await blur(p); await run(p, 60); await p.evaluate(() => { fail = {}; }); await share(p); }
    if (act === 2) { await p.evaluate((f) => { G.files = f; }, files); await reload(p); await p.evaluate(() => { G.strict = true; }); files = await p.evaluate(() => G.files); }
    if (act === 3) { await p.evaluate((n) => { G.failPut = n; }, 1 + rnd(2)); await share(p, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 4) { await p.evaluate((n) => { G.badGet = Object.keys(G.files).filter((_, i) => i % 2 === n); }, rnd(2)); await share(p, 2); await p.evaluate(() => { G.badGet = []; }); }
    if (act === 5) { await p.evaluate((f) => { G.files = f; G.holdGet = true; G.gets = []; list(); }, files); await run(p, 40); await p.evaluate(() => { G.holdGet = false; for (const n of [...new Set(G.gets)].reverse()) window.__nativeHR(G.files[n] ? { type: "cloudItem", name: n, json: G.files[n] } : { type: "cloudItemFailed", name: n }); }); await run(p, 80); files = await p.evaluate(() => G.files); }   // 返事が遅れ、逆の順番で届く
    if (act === 6) await share(p, 2);
    eq(col((await db(ps[0]))[0]), truth, `A の心拍（${log.join(" ")}）`);
  }
  for (const p of ps) await run(p, 12000);
  for (let i = 0; i < 6; i++) for (const p of ps) await share(p);
  const l = []; for (const p of ps) l.push((await db(p))[0]); for (const s of l) { eq(col(s), truth, "心拍 " + log.join(" ")); eq(s.memo, l[0].memo, "メモ " + log.join(" ")); eq(!!s.lost, false, "一部なしの印"); } eq(Object.keys(files).length, 1, "ファイルの数 " + log.join(" ")); for (const p of ps) eq(p.errs, [], "JSエラー");
});

// ---- 決められない競合：どの手順のあとでも、3つの原本がどこか（どれかの端末か iCloud）に必ず残っている ----
for (const seed of [21, 22, 23, 24, 212, 220]) test(`【乱数4】2台・決められない競合・通信と保存の失敗・再起動・復元（${seed}）→ 原本が一度も失われず、最後は2台とも同じで、ファイルも増え続けない`, async (b, u) => {
  let x = seed * 104729; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, log = [];
  const org = [[155, 114, 120], [168, 114, 112], [150, null, 131]], v = org.map((h, i) => rec({ A: h }, { end: ID + 63000, updatedAt: ID + 66000 + i * 2000, ...(i === 2 ? { lost: true } : {}) })); let files = { [fname(v[2])]: J(v[2]) };
  const ps = [await boot(b, u, { db: [v[0]] }), await boot(b, u, { db: [v[1]] })]; for (const p of ps) { await p.evaluate(() => { G.strict = true; document.querySelector("#cloudBtn").click(); }); await run(p, 60); }
  const put = (p) => p.evaluate((f) => { G.files = f; }, files), take = async (p) => { files = await p.evaluate(() => G.files); }, share = async (p, n = 1) => { await put(p); await sync(p, n); await take(p); };
  const alive = async () => { const all = Object.values(files).filter(Boolean); for (const p of ps) all.push(...(await db(p)).map((s) => J(s))); const h = all.flatMap(hearts).map(J); org.forEach((o, i) => yes(h.includes(J(o)), `原本${i + 1}がどこにもない（${log.join(" ")}）`)); };
  for (let i = 0; i < 14; i++) {
    const w = rnd(2), p = ps[w], act = rnd(7); log.push("AB"[w] + act); await p.clock.runFor(1000 + rnd(3000));
    if (act === 0) { await p.evaluate(([k, n]) => { fail[k] = n; }, [["get", "put", "getAll"][rnd(3)], 1 + rnd(2)]); await share(p); await p.evaluate(() => { fail = {}; }); }
    if (act === 1) { await p.evaluate((n) => { G.failPut = n; }, 1 + rnd(3)); await share(p, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 2) { await put(p); await p.evaluate(() => list()); await p.waitForTimeout(rnd(10)); await reload(p); await take(p); }   // 同期の途中で閉じる
    if (act === 3) { await p.evaluate((n) => { G.badGet = Object.keys(G.files).filter((_, i) => i % 2 === n); }, rnd(2)); await share(p, 2); await p.evaluate(() => { G.badGet = []; }); }
    if (act === 4) { await p.evaluate(() => { G.up = false; }); await share(p, 2); await p.evaluate(() => { G.up = true; }); }
    if (act === 5) await share(p, 2);
    if (act === 6) { const l = await db(p); await p.evaluate(async (l) => { await idb(l); }, l); await share(p, 3); }
    await alive();
  }
  const settle = async (n) => { for (let i = 0; i < n; i++) for (const p of ps) { await share(p); await p.clock.runFor(1500); } }; for (const p of ps) await run(p, 6000); await settle(6); await alive(); const n = Object.keys(files).sort(); await settle(4);
  eq(Object.keys(files).sort(), n, "落ち着いたあとのファイル " + log.join(" ")); yes(n.length <= 4, "ファイルの数 " + n.length); const [a, c] = [(await db(ps[0]))[0], (await db(ps[1]))[0]]; eq(col(a), col(c), "2台の心拍 " + log.join(" ")); for (const s of [a, c]) eq(s.kept, undefined, "送り終わったあとの控え"); for (const o of org) yes(Object.values(files).some((j) => J(col(JSON.parse(j))) === J(o)), "iCloud に原本がない " + J(o)); for (const p of ps) eq(p.errs, [], "JSエラー");
});

// ======== 第9回レビュー ①〜⑪ ========
const LSK = (k) => `hrTeamMonitor.${k}.v1`;
const lsFail = (p, k) => p.evaluate((k) => { window.lsFail = k; }, k);
const files = async (p, id = ID) => Object.entries((await G(p)).files).filter(([n]) => n.startsWith(id + "__"));
const lives = async (p, id = ID) => (await files(p, id)).filter(([n]) => n.endsWith(".json")).map(([, j]) => JSON.parse(j));
const wait = async (p, ms) => { while (ms > 0) { const k = Math.min(ms, 5000); await run(p, k); ms -= k; } };
const one = async (p) => { const l = await db(p); eq(l.length, 1, "手元の件数"); return l[0]; };
const nPh = (s) => (s.photos || []).length;
const h63 = (s) => (J(col(s)) === J(up(63)) ? "63行" : col(s));   // 63行がそろっているか（長い数字の並びを、知らせに出さない）
const swap = async (ps, n = 1, gap = 0) => { for (let i = 0; i < n; i++) for (const p of ps) { await p.evaluate((f) => { G.files = f; }, ps.files || {}); await sync(p, 1); ps.files = await p.evaluate(() => G.files); if (gap) await p.clock.runFor(gap); } };
const steady = async (ps, what = "") => { const a = Object.keys(ps.files).sort(); let sent = 0; for (const p of ps) sent -= (await G(p)).puts.length; await swap(ps, 5, 1500); for (const p of ps) sent += (await G(p)).puts.length; eq([Object.keys(ps.files).sort(), sent], [a, 0], "そろったあとのファイルと送信数 " + what); };

// ---- ①：復元した原本の退避が終わるまで、保護を外さない ----
async function v1(b, u, o = {}) {
  const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate(() => document.querySelector("#restoreDlg").close()); await p.evaluate((s) => file(s), r2b);
  await p.evaluate(() => { G.failPut = 1e6; }); await cloudOn(p); await sync(p, 6); eq((await G(p)).puts.length, 0, "送れた数"); yes(await someHas(p, [155, 114]), "155の原本がない");
  if (o.re) await reload(p, { failPut: 1e6 });
  await delFile(p, ID + 75000); await sync(p, 3); yes(await someHas(p, [155, 114]), "削除の印のあとに、155の原本がない"); eq((await db(p)).length, 1, "削除の印のあとの件数");
  if (o.re) await reload(p, { failPut: 1e6 }); await sync(p, 2); yes(await someHas(p, [155, 114]), "155の原本がない"); return p;
}
for (const re of [0, 1]) test(`【①】復元した155の原本の退避に失敗したまま${re ? "再起動をはさんで" : ""}、遅れた削除の印が届く → 155も70秒版も残り、送れたら両方が iCloud に残る`, async (b, u) => {
  const p = await v1(b, u, { re }); await p.evaluate(() => { G.failPut = 0; }); await run(p, 3500); await sync(p, 8); const s = await one(p), h = (await lives(p)).map((x) => J(col(x)));
  yes(h.includes(J([155, 114])) && h.includes(J([168, 114, 112])), "iCloud に原本がそろっていない " + h); eq([s.kept, s.back], [undefined, undefined], "確かめたあとの控えと印"); yes(!(await files(p)).some(([n]) => n.endsWith(".del")), "前の削除の印が残っている"); await run(p, 3500); await quiet(p);
  await delFile(p, (await one(p)).updatedAt + 60000); await sync(p, 3); eq([(await db(p)).length, (await lives(p)).length], [0, 0], "全部確かめたあとの、意図した削除"); eq(p.errs, [], "JSエラー"); });
test("【①】原本を送ったが送り終わっていない（up=false）間も、保護を外さない", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate((s) => file(s), r2b); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 6); await p.evaluate((n) => { for (const k in G.files) if (k !== n) delete G.files[k]; }, fname(r2b)); await delFile(p, ID + 75000); await sync(p, 3); yes(await someHas(p, [155, 114]), "155の原本がない"); await p.evaluate(() => { G.up = true; }); await run(p, 3500); await sync(p, 8); const h = (await lives(p)).map((x) => J(col(x))); yes(h.includes(J([155, 114])) && h.includes(J([168, 114, 112])), "iCloud に原本がそろっていない " + h); await quiet(p); });
test("【①】原本の1回目の送信だけ失敗し、本体は確かめられた → 原本を確かめるまで復元の印が残る", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate((s) => file(s), r2b); await p.evaluate(() => { G.failPut = 1; }); await cloudOn(p); await sync(p, 1); if (((await db(p))[0].kept || []).length) yes(await p.evaluate((k) => JSON.parse(localStorage[k] || "[]").length, LSK("cloudRestored")), "原本が残っているのに、復元の印が外れた"); await run(p, 3500); await sync(p, 6); eq((await one(p)).kept, undefined, "控え"); eq(await p.evaluate((k) => localStorage[k] || "[]", LSK("cloudRestored")), "[]", "確かめたあとの復元の印"); });
// 第11回レビュー R1：削除の時刻だけを直した（前は ID + 75000）。75秒は「戻すより前」の削除で、R1 では「消してはいけない」ほう。名前・ねらい・期待する件数（0件）は、そのまま
test("【①】対照：競合のない復元は、確かめたらすぐ保護が外れ、あとの削除が効く", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await cloudOn(p); await sync(p, 4); await delFile(p, (await one(p)).updatedAt + 60000); await sync(p, 2); eq((await db(p)).length, 0, "件数"); });
test("【①】退避が残っている間に、この端末で消したら消える", async (b, u) => {
  const p = await v1(b, u); await open(p); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 200); await p.evaluate(() => { G.failPut = 0; }); await run(p, 3500); await sync(p, 5); eq([(await db(p)).length, (await lives(p)).length], [0, 0], "件数"); });

// ---- ②：待機情報・切断の時刻の、片方だけの保存失敗 ----
// n1 と同じ流れ。A は 8.10 秒に168 → 8.30 秒に切断・再接続（知らせは止めておく）→ 9.10 秒の行 → 9.12 秒に停止。real：新しい接続の実測 [時刻, 心拍]（iPhone 側だけが受け取る）
async function v2(b, base, o = {}) {
  const p = await boot(b, base); await p.evaluate(() => { add("A"); add("B"); });
  await p.clock.runFor(1100); await p.clock.runFor(await p.evaluate(() => 1000 - (Date.now() - tickAt) % 1000 + 900));
  await p.evaluate(() => { window.t0 = Date.now(); document.querySelector("#recBtn").click(); });
  const at = async (ms) => { const n = await p.evaluate(() => Date.now() - t0); if (ms > n) await p.clock.runFor(ms - n); };
  for (let i = 0; i < 9; i++) { await at(i * 1000 + 50); await p.evaluate((i) => { if (i < 8) hr("A", 160 + i); hr("B", 120 + i); }, i); }
  await at(o.last || 8100); await p.evaluate(() => hr("A", 168)); await at(o.cut || 8300); await p.evaluate((keep) => { G.cuts = false; if (!keep) cutJoin("A"); }, !!o.keep);
  const real = async (ms) => { for (const [t, v] of o.real || []) if (t < 9105 === ms < 9105) { await at(t); await p.evaluate((v) => hr("A", v, true), v); } };
  await real(8800); if (o.b9) { await at(9050); await p.evaluate((v) => hr("B", v), o.b9); } await at(9101); await p.waitForTimeout(60); await real(9110); if (o.tell) await tell(p);
  await at(9120); await p.evaluate((o) => { G.hold = true; if (o.ls) window.lsFail = "hrTeamMonitor.pulls.v1"; if (o.put) fail.put = o.put; document.querySelector("#recBtn").click(); }, o);
  await p.waitForTimeout(80);
  if (o.after) { await at(9300); await p.evaluate((v) => { const x = G.dev.A; for (const k in G.recs) if (o_after(k)) G.recs[k].push([Date.now(), "A", v, x.link]); function o_after() { return true; } }, o.after); }
  await at(9400); await p.waitForTimeout(40); eq((await G(p)).done.length, 0, "確定前の控えの片づけ");
  p.t0 = await p.evaluate(() => t0); return p;
}
const ends = (p, log) => p.evaluate((log) => { G.log = log ? Object.fromEntries(Object.entries(G.dev).map(([k, x]) => [k, x.ends || []])) : null; for (const k in G.dev) G.dev[k] = { link: 0, on: true }; }, log);   // アプリごと閉じた
async function v2end(p, want, o = {}) {
  const s = await one(p), g = await G(p); eq([col(s)[8], col(s)[9]], [167, want], "A の8・9秒"); eq(col(s, "B").slice(8, 10), [128, "b" in o ? o.b : 128], "B の8・9秒"); eq(col(s, "B").slice(0, 8), up(8, 120), "B の0〜7秒"); eq(col(s).slice(0, 8), up(8, 160), "A の0〜7秒"); eq(col(s).length, 10, "行の数");
  yes(!s.pullTo && !s.pull && !s.live, "確定していない"); eq([g.left, g.done.length], [0, 1], "控えの残りと、片づけの回数"); eq(!!s.lost, !!o.lost, "一部なしの印"); eq(p.errs, [], "JSエラー"); return s;
}
for (const [w, o] of [["localStorage だけ", { ls: 1 }], ["DBだけ", { put: 1 }], ["両方", { ls: 1, put: 1e6 }], ["どちらも正常（対照）", {}]])
  for (const [n, r, want] of [["実測155あり", { real: [[8800, 155]] }, 155], ["実測なし", {}, null], ["接続継続", { keep: 1 }, 168]]) for (const app of [0, 1])
    test(`【②】停止時の保存の失敗：${w}・${n}・${app ? "アプリごと閉じる" : "画面だけ読み直す"} → A の9秒は ${want}（「きろく」を開かなくても確定する）`, async (b, u) => { const p = await v2(b, u, { ...o, ...r }); if (app) await ends(p, true); await reload(p); await wait(p, 12000); await v2end(p, want); });
test("【②】待機情報の localStorage だけ失敗し、再起動のあとの確定にも3回失敗 → 控えを片づけず、直ったら155で確定する", async (b, u) => { const p = await v2(b, u, { ls: 1, real: [[8800, 155]] }); await ends(p, true); await reload(p); await p.evaluate(() => { fail.put = 3; }); await wait(p, 60000); await v2end(p, 155); });
test("【②】起動時に取り込み待ちを探す読み込みが失敗しても、あとで見つけて確定する", async (b, u) => { const p = await v2(b, u, { ls: 1, real: [[8800, 155]] }); await ends(p, true); await p.evaluate(() => keep()); await p.addInitScript(() => { window.fail.get = 2; const c = IDBObjectStore.prototype.openCursor; let n = 2; if (c) IDBObjectStore.prototype.openCursor = function (...a) { const r = c.apply(this, a); if (n-- > 0) this.transaction.abort(); return r; }; }); await p.reload(); await wait(p, 40000); await v2end(p, 155); });
// iPhone 側の「切断の時刻」が、写しも含めて全部なくなった：A も B も、最後の行が使い回しかどうかを決められない。値を確定させず、控え（guess）に残して「一部の心拍なし」とする
for (const [n, r, want] of [["実測155あり", { real: [[8800, 155]] }, 155], ["実測なし", {}, null]]) test(`【②】切断の時刻が全部なくなった・${n} → 168を確定しない（${want}・一部の心拍なし）。決められない行の値は、記録の中に控えておく`, async (b, u) => { const p = await v2(b, u, r); await ends(p, false); await reload(p, { cutsLost: true }); await wait(p, 12000); const s = await v2end(p, want, { lost: 1, b: null }); eq((s.guess || []).map((h) => [h.k, h.off, h.v]), [["ble:A", 9, 168], ["ble:B", 9, 128]].slice(want ? 1 : 0), "控えておいた値"); });
test("【②】心拍の控えのファイルだけがない（切断の時刻はある）→ 168を残さず、空欄と「一部の心拍なし」", async (b, u) => { const p = await v2(b, u, { real: [[8800, 155]] }); await ends(p, true); await p.evaluate(() => { G.recs = {}; }); await reload(p); await wait(p, 12000); const s = await one(p); eq([col(s)[8], col(s)[9], !!s.lost], [167, null, true], "A の8・9秒"); eq(col(s, "B").slice(8, 10), [128, 128], "B の8・9秒"); });
test("【②】前の版の控え（切断の時刻なし・待機情報なし）は、これまでどおり取り込む", async (b, u) => { const p = await boot(b, u, { db: [rec({ A: [90, 91] }, { pullTo: ID + 4000, end: ID + 4000 })] }); await p.evaluate(([id]) => { G.recs[id] = [2, 3, 4].map((i) => [id + i * 1000, "A", 90 + i, 0]); }, [ID]); await reload(p); await wait(p, 6000); const s = await one(p); eq([col(s), !!s.lost, !!s.pullTo], [up(5), false, false], "心拍"); });
test("【②】前に調べた所の目印が、進んだ時計で付いていても（未来の記録が混ざる）、取り込み待ちを見つけて確定する", async (b, u) => { const p = await v2(b, u, { ls: 1, real: [[8800, 155]] }); await ends(p, true); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.scanned.v1", String(Date.now() + 90 * 864e5)); }); await reload(p); await wait(p, 12000); await v2end(p, 155); });
test("【②】待機情報を DB と localStorage の両方に書いても、画面のデータとバックアップには余分な項目を出さない", async (b, u) => { const p = await v2(b, u, { real: [[8800, 155]] }); await p.evaluate(() => { window.shared = null; const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => { if (m.cmd === "share") window.shared = m.text; f(m); }; }); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 100); await p.evaluate(() => document.querySelector("#bkOut").click()); await run(p, 100); const o = JSON.parse(await p.evaluate(() => shared)); eq(o.sessions.map((s) => [!!s.pull, !!s.live, !!s.guess]), [[false, false, false]], "バックアップの余分な項目"); });

// ---- ③：確定したあとで、切断が分かる ----
const lateCut = async (p, o = {}) => { await reload(p, { cuts: false, ...o }); await run(p, 6000); eq((await G(p)).done.length, 1, "先に確定していない"); };
const tell = (p) => p.evaluate(() => { G.cuts = true; state("A"); state("B"); });
for (const v of [155, 168]) for (const when of ["late", "first", "app"]) test(`【③-A】行のすぐあと（9.11秒）に新しい接続で${v}を実測・切断は${{ late: "確定のあとに分かる", first: "先に分かっている", app: "控えの時刻で分かる" }[when]} → ${v}を残す`, async (b, u) => {
  const p = await v2(b, u, { real: [[9110, v]] }); if (when === "app") { await ends(p, true); await reload(p); } else if (when === "first") await reload(p); else { await lateCut(p); await tell(p); await p.clock.runFor(500); await tell(p); } await wait(p, 12000); await v2end(p, v); });
test("【③-A】停止より後（9.30秒）の心拍は入れない", async (b, u) => { const p = await v2(b, u, { after: 171 }); await lateCut(p); await tell(p); await wait(p, 12000); await v2end(p, null); });
test("【③-A】停止より後の心拍があっても、停止前の155を使う", async (b, u) => { const p = await v2(b, u, { real: [[9110, 155]], after: 171 }); await lateCut(p); await tell(p); await wait(p, 12000); await v2end(p, 155); });
for (const k of ["get", "put"]) for (const n of [1, 3]) for (const re of [0, 1]) test(`【③-B】遅れた切断の知らせの直前に、DBの${k === "get" ? "読み込み" : "書き込み"}が${n}回失敗${re ? "したまま再起動" : "・同じ知らせがさらに2回"} → やり直して空欄になる`, async (b, u) => {
  const p = await v2(b, u); await lateCut(p); await p.evaluate(([k, n]) => { fail[k] = n; }, [k, re ? 1e6 : n]); await tell(p); if (re) { await run(p, 400); await ends(p, false); await reload(p); } else for (let i = 0; i < 2; i++) { await run(p, 500); await tell(p); } await wait(p, 42000); await v2end(p, null); });
test("【③-B】切断の知らせが何度届いても、版は増えない", async (b, u) => { const p = await v2(b, u); await lateCut(p); await tell(p); await wait(p, 6000); const a = (await one(p)).updatedAt; for (let i = 0; i < 5; i++) { await tell(p); await run(p, 500); } await wait(p, 6000); const s = await v2end(p, null); eq(s.updatedAt, a, "更新時刻"); });
test("【③-B】直した内容は、先に iCloud に送っていた168の版に戻されない", async (b, u) => { const p = await v2(b, u); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await lateCut(p); await sync(p, 4); const id = (await one(p)).id; await tell(p); await run(p, 600); await sync(p, 6); await v2end(p, null); const l = await lives(p, id); eq(l.map((s) => col(s)[9]), [null], "iCloud の9秒"); await quiet(p); });
test("【③-C】控えなしで確定したあとに切断が分かる → 空欄と「一部の心拍なし」", async (b, u) => { const p = await v2(b, u); await p.evaluate(() => { G.recs = {}; }); await lateCut(p); await tell(p); await wait(p, 12000); const s = await v2end(p, null, { lost: 1 }); yes(!s.stopped || s.lost, "確定した欠測として扱っている"); });
test("【③-C】控えなしの空欄は、ほかの端末の確定した155に置きかわり、168には戻らない", async (b, u) => { const p = await v2(b, u); await p.evaluate(() => { G.recs = {}; localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await lateCut(p); await sync(p, 4); await tell(p); await run(p, 600); await sync(p, 6); let s = await one(p); eq(col(s)[9], null, "送ってあった168に戻った");
  const { kept, guess, mix, lost, ...x } = s; await p.evaluate((s) => file(s), { ...x, hr: { ...x.hr, "ble:A": [...col(x).slice(0, 9), 155] }, stopped: p.t0 + 9120, updatedAt: x.updatedAt + 5000 }); await sync(p, 6); s = await one(p); eq([col(s)[9], !!s.lost], [155, false], "確定した155"); await quiet(p); });
test("【③】対照：接続が続いていれば、同じ知らせが何度来ても168のまま", async (b, u) => { const p = await v2(b, u, { keep: 1 }); await lateCut(p); for (let i = 0; i < 3; i++) { await tell(p); await run(p, 500); } await wait(p, 12000); await v2end(p, 168); });
test("【③】記録を開いている間に補正しても、画面・DB・iCloud がそろう", async (b, u) => { const p = await v2(b, u); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await lateCut(p); await sync(p, 3); await open(p); await type(p, "メモ"); await tell(p); await run(p, 200); await blur(p); await run(p, 300); await sync(p, 6); const s = await v2end(p, null); eq(s.memo, "メモ", "メモ"); const [f] = await lives(p, s.id); eq([f.memo, col(f)[9]], ["メモ", null], "iCloud"); });

// ---- ④：写真を読み込んでいる間に、同じ記録を開き直してメモを直す ----
const back = async (p) => { await p.evaluate(() => document.querySelector("#rvBack").click()); await run(p, 80); };
const reopen = async (p) => { await back(p); await p.evaluate(() => document.querySelectorAll(".sess")[0].click()); await run(p, 60); };
const full4 = async (p, memo, n) => { const s = (await db(p)).find((x) => x.id === ID), l = await lives(p); eq([h63(s), s.memo, nPh(s)], ["63行", memo, n], "手元"); eq(l.map((x) => [h63(x), x.memo, nPh(x)]), [["63行", memo, n]], "iCloud"); return s; };
test("【④】写真の読み込み中に同じ記録を開き直し、メモを直して保存 → 新しいメモ・写真1枚・63行がそろい、画面も同じ", async (b, u) => {
  const p = await pick(b, u); await reopen(p); await type(p, "新しい文"); await blur(p); await run(p, 150); await sync(p, 2); eq((await db(p)).find((x) => x.id === ID).memo, "新しい文", "写真の前のメモ"); await phEnd(p);
  await full4(p, "新しい文", 1); eq(await p.evaluate(() => [document.querySelector("#memoText").value, document.querySelectorAll("#memoPhotos .ph").length]), ["新しい文", 1], "画面"); eq(await mark(p), "保存しました ✓", "表示"); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【④】写真の読み込み中に開き直し、書いている途中で写真が終わる → 書きかけも写真も残る", async (b, u) => {
  const p = await pick(b, u); await reopen(p); await type(p, "書きかけ"); await p.evaluate(() => phDone()); await run(p, 200); eq(await p.evaluate(() => document.querySelector("#memoText").value), "書きかけ", "画面の文"); await blur(p); await wait(p, 6000); await sync(p, 3); await full4(p, "書きかけ", 1); });
test("【④】写真の読み込み中に、開き直してメモを直し、一覧に戻る → 新しいメモと写真", async (b, u) => {
  const p = await pick(b, u); await reopen(p); await type(p, "新しい文"); await blur(p); await run(p, 150); await back(p); await phEnd(p); await full4(p, "新しい文", 1); });
test("【④】開き直して直したメモの保存に失敗している間に写真が終わる → やり直しで両方残る・先に成功と出さない", async (b, u) => {
  const p = await pick(b, u); await reopen(p); await p.evaluate(() => { fail.get = 3; }); await type(p, "新しい文"); await blur(p); await run(p, 100); await p.evaluate(() => phDone()); await run(p, 80); yes(!/保存しました/.test(await mark(p)), "失敗しているのに「" + await mark(p) + "」"); await wait(p, 20000); await sync(p, 3); await full4(p, "新しい文", 1); eq(await mark(p), "保存しました ✓", "やり直したあとの表示"); });
test("【④】別の記録を開いている間に写真が終わっても、開いている記録に「保存しました」と出さない", async (b, u) => {
  const p = await pick(b, u); await back(p); await p.evaluate(() => document.querySelectorAll(".sess")[1].click()); await run(p, 60); await phEnd(p); eq(await mark(p), "", "別の記録の表示"); await full4(p, "一", 1); });
test("【④】写真の読み込み中に、ほかの端末の新しいメモが届いて画面が作り直される → 新しいメモと写真", async (b, u) => {
  const p = await pick(b, u); await p.evaluate((s) => file(s), { ...full, memo: "ほかの端末", updatedAt: ID + 90000 }); await sync(p, 3); await phEnd(p); await full4(p, "ほかの端末", 1); eq(await p.evaluate(() => [document.querySelector("#memoText").value, document.querySelectorAll("#memoPhotos .ph").length]), ["ほかの端末", 1], "画面"); });

// ---- ⑤：復元の印・下書きの書き込み失敗 ----
for (const re of [0, 1]) test(`【⑤-A】復元の印の localStorage への保存だけ失敗 → ${re ? "再起動のあと" : "そのまま"}、7秒先の削除の印が届いても63行が残る`, async (b, u) => {
  const p = await boot(b, u); await lsFail(p, LSK("cloudRestored")); await restore(p, [full]); await p.evaluate(() => { G.failPut = 1e6; }); await cloudOn(p); await sync(p, 2); if (re) await reload(p, { failPut: 1e6 }); await delFile(p, NOW + 12000); await sync(p, 3); eq(h63(await one(p)), "63行", "削除の印のあと");
  await p.evaluate(() => { G.failPut = 0; }); await run(p, 3500); await sync(p, 5); const s = await one(p); eq([h63(s), s.back], ["63行", undefined], "手元"); eq((await lives(p)).map((x) => [h63(x), "back" in x]), [["63行", false]], "iCloud"); await quiet(p); await delFile(p, s.updatedAt + 5000); await sync(p, 2); eq((await db(p)).length, 0, "確かめたあとの、新しい削除"); });
test("【⑤-A】復元の保存（DB）に失敗したら、印も残さず、復元できなかったと知らせる", async (b, u) => { const p = await boot(b, u); await p.evaluate(() => { fail.put = 1; }); await restore(p, [full]); eq((await db(p)).length, 0, "件数"); yes(/保存できませんでした/.test(await p.evaluate(() => document.querySelector("#rsBody").textContent)), "知らせがない"); eq(await p.evaluate((k) => localStorage[k] || "[]", LSK("cloudRestored")), "[]", "復元の印"); await restore(p, [full]); eq((await db(p)).length, 1, "もう一度戻した件数"); });
const v5 = async (b, u) => { const p = await boot(b, u, { db: [{ ...full, memo: "元の文" }] }); await open(p); return p; };
const said = (p) => p.evaluate(() => (document.querySelector("#toast")?.textContent || "") + "｜" + (document.querySelector("#memoWarn")?.innerText || ""));
for (const [n, f] of [["1回", { get: 1 }], ["続けて", { get: 1e6 }], ["書き込みが1回", { put: 1 }]]) test(`【⑤-B】メモの保存（DB・${n}）と下書きの localStorage に同時に失敗 → 別の保存先に残し、再起動しても戻る`, async (b, u) => {
  const p = await v5(b, u); await lsFail(p, LSK("memoDrafts")); await p.evaluate((f) => { fail = f; }, f); await type(p, "新しい文"); await blur(p); await run(p, 150); await reload(p); await wait(p, 12000); const s = await one(p); eq([h63(s), s.memo], ["63行", "新しい文"], "再起動のあと"); await reload(p); await wait(p, 6000); eq((await one(p)).memo, "新しい文", "もう一度開いても"); });
test("【⑤-B】どこにも残せないときは「残っています」と言わず、閉じると消えることと、写しかたを知らせる。直ったら自動で保存する", async (b, u) => {
  const p = await v5(b, u); await lsFail(p, LSK("memoDrafts")); await p.evaluate(() => { fail = { get: 1e6, put: 1e6 }; }); await type(p, "新しい文"); await blur(p); await run(p, 200); let t = await said(p); yes(!/残っています/.test(t) && /消え/.test(t) && /コピー/.test(t), "知らせ " + t); yes(!/保存しました/.test(await mark(p)), "表示 " + await mark(p)); eq(await p.evaluate(() => { const e = document.querySelector("#memoText"); return [e.value, e.disabled || e.readOnly]; }), ["新しい文", false], "文を写せる");
  await reopen(p); t = await said(p); yes(/消え/.test(t) && /コピー/.test(t), "開き直したときの知らせ " + t); eq(await p.evaluate(() => document.querySelector("#memoText").value), "新しい文", "開き直した文"); await p.evaluate(() => { fail = {}; window.lsFail = null; }); await wait(p, 12000); eq((await one(p)).memo, "新しい文", "直ったあと"); eq(await mark(p), "保存しました ✓", "直ったあとの表示"); yes(!/消え/.test((await said(p)).split("｜")[1]), "知らせが残っている"); });
test("【⑤-B】対照：下書きを残せたときは、これまでどおり「残っています」と知らせる", async (b, u) => { const p = await v5(b, u); await p.evaluate(() => { fail.get = 1; }); await type(p, "新しい文"); await blur(p); await run(p, 60); yes(/残っています/.test(await said(p)), await said(p)); await wait(p, 12000); eq((await one(p)).memo, "新しい文", "メモ"); });
test("【⑤-B】写真の保存に失敗したまま再起動しても、写真とメモが戻る", async (b, u) => { const p = await v5(b, u); await p.evaluate(() => { fail.get = 1e6; }); await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: PNG1 }); await run(p, 400); await type(p, "新しい文"); await blur(p); await run(p, 200); await reload(p); await wait(p, 12000); const s = await one(p); eq([h63(s), s.memo, nPh(s)], ["63行", "新しい文", 1], "再起動のあと"); });
test("【⑤-B】写真をどこにも残せないときは、閉じると消えることを知らせる", async (b, u) => { const p = await v5(b, u); await p.evaluate(() => { fail = { get: 1e6, put: 1e6 }; }); await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: PNG1 }); await run(p, 500); const t = await said(p); yes(/写真/.test(t) && /消え/.test(t) && !/残っています/.test(t), "知らせ " + t); });

// ---- ⑥：削除の印と、その後の復元版が、同時に届く ----
const old6 = rec({ A: [155, 114] }, { end: ID + 63000 }), new6 = rec({ A: [168, 114, 112] }, { end: ID + 63000, updatedAt: ID + 70000, memo: "新しいメモ" });
const v6 = async (b, u, mine = [old6]) => { const p = await boot(b, u, { db: mine, files: [new6] }); await delFile(p, ID + 68000); return p; };
const is6 = async (p) => { const s = await one(p); eq([col(s), s.memo, s.kept], [[168, 114, 112], "新しいメモ", undefined], "手元"); yes(!(await someHas(p, [155, 114])), "消す前の版がまざった・残った"); };
test("【⑥】68秒の削除の印と70秒の復元版が同時に届く → 70秒版を取り寄せ、消す前の版をまぜずに置きかえる", async (b, u) => { const p = await v6(b, u); await cloudOn(p); await sync(p, 6); await is6(p); await quiet(p); });
test("【⑥】はじめは読めず、削除の印が一覧から消え、再起動したあとでも、70秒版だけになる", async (b, u) => { const p = await v6(b, u); await p.evaluate(() => { G.failGet = true; }); await cloudOn(p); await sync(p, 6); eq(col(await one(p)), [155, 114], "読めない間は、いまの版を残す"); await p.evaluate((id) => { for (const n in G.files) if (n.endsWith(".del")) delete G.files[n]; }, ID); await reload(p); await sync(p, 6); await is6(p); await quiet(p); });
test("【⑥】置きかえの保存に失敗しても、いまの版は残り、次に置きかわる", async (b, u) => { const p = await v6(b, u); await p.evaluate(() => { fail.put = 2; }); await cloudOn(p); await sync(p, 8); await is6(p); });
test("【⑥】68秒より前の版の返事が遅れて届いても、受け入れない", async (b, u) => { const p = await v6(b, u, []); await cloudOn(p); await sync(p, 3); await p.evaluate((s) => __nativeHR({ type: "cloudItem", name: `${s.id}__${s.updatedAt}.json`, json: JSON.stringify(s) }), old6); await run(p, 200); await sync(p, 3); await is6(p); });
test("【⑥】書きかけのメモがあるときは、書いた文と70秒版の心拍が残る", async (b, u) => { const p = await v6(b, u); await open(p); await type(p, "書きかけ"); await cloudOn(p); await sync(p, 3); await blur(p); await run(p, 200); await sync(p, 6); const s = await one(p); eq([col(s), s.memo], [[168, 114, 112], "書きかけ"], "手元"); });
test("【⑥】対照：この端末で復元した記録は、消す前の版として扱わない", async (b, u) => { const p = await boot(b, u, { files: [new6] }); await restore(p, [old6]); await delFile(p, ID + 68000); await cloudOn(p); await sync(p, 8); eq(col(await one(p)), [168, 114, 112], "手元"); yes(await someHas(p, [155, 114]), "復元した155の原本がない"); });

// ---- ⑦：2台で、メモと写真を別々に変える ----
const pic = (n) => Buffer.from(["iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="][n], "base64");
const addPic = async (p, n) => { const k = await p.evaluate(() => document.querySelectorAll("#memoPhotos .ph").length); await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: pic(n) }); for (let i = 0; i < 40 && await p.evaluate(() => document.querySelectorAll("#memoPhotos .ph").length) === k; i++) await run(p, 20); await run(p, 60); };
const delPic = async (p, i = 0) => { await p.evaluate((i) => document.querySelectorAll("#memoPhotos [data-del]")[i].click(), i); await run(p, 80); };
const write7 = async (p, v) => { await type(p, v); await blur(p); await run(p, 80); };
async function v7(b, u, start = {}, n = 2) { const ps = []; for (let i = 0; i < n; i++) { const p = await boot(b, u, { db: [{ ...full, memo: "はじめ", ...start }] }); await open(p); if (i) await p.clock.runFor(4000 * i); ps.push(p); } ps.files = {}; for (const p of ps) await p.evaluate(() => { G.strict = true; }); return ps; }
const on7 = async (ps) => { for (const p of ps) { await p.evaluate(() => document.querySelector("#cloudBtn").click()); await run(p, 60); } await swap(ps, 8, 500); };
async function is7(ps, memo, n) { const l = []; for (const p of ps) l.push(await one(p)); for (const s of l) { eq([h63(s), s.memo, nPh(s)], ["63行", memo, n], "手元"); eq(s.photos || [], l[0].photos || [], "写真とその順番"); } const f = Object.entries(ps.files).filter(([k]) => k.endsWith(".json")).map(([, j]) => JSON.parse(j)); eq(f.map((x) => [x.memo, nPh(x)]), [[memo, n]], "iCloud"); await steady(ps); for (const p of ps) eq(p.errs, [], "JSエラー"); return l; }
test("【⑦】A：写真だけを追加／B：4秒後にメモだけを直す（写真は届いていない）→ 両方残る", async (b, u) => { const ps = await v7(b, u); await addPic(ps[0], 0); await write7(ps[1], "Bの文"); await on7(ps); await is7(ps, "Bの文", 1); });
test("【⑦】A：メモ／B：写真を追加 → 両方残る", async (b, u) => { const ps = await v7(b, u); await write7(ps[0], "Aの文"); await addPic(ps[1], 0); await on7(ps); await is7(ps, "Aの文", 1); });
test("【⑦】2台が別々の写真を追加 → 2枚とも残り、順番もそろう", async (b, u) => { const ps = await v7(b, u); await addPic(ps[0], 0); await addPic(ps[1], 1); await on7(ps); await is7(ps, "はじめ", 2); });
test("【⑦】2台が同じ写真を追加 → 1枚のまま増えない", async (b, u) => { const ps = await v7(b, u); await addPic(ps[0], 0); await addPic(ps[1], 0); await on7(ps); await is7(ps, "はじめ", 1); });
const two7 = async (b, u, n) => { const ps = await v7(b, u, {}, n); await addPic(ps[0], 0); await addPic(ps[0], 1); await on7(ps); await is7(ps, "はじめ", 2); for (const p of ps) { await back(p); await p.evaluate(() => document.querySelector(".sess").click()); await run(p, 60); } return ps; };
test("【⑦】A：写真を1枚消す／B：メモを直す → 消した写真は戻らず、もう1枚とメモは残る", async (b, u) => { const ps = await two7(b, u); await delPic(ps[0]); await write7(ps[1], "Bの文"); await swap(ps, 8, 500); await is7(ps, "Bの文", 1); });
test("【⑦】2台で同じ写真を消す → 1枚だけ消える", async (b, u) => { const ps = await two7(b, u); await delPic(ps[0]); await delPic(ps[1]); await swap(ps, 8, 500); await is7(ps, "はじめ", 1); });
test("【⑦】2台で別々の写真を消す → 2枚とも消える", async (b, u) => { const ps = await two7(b, u); await delPic(ps[0], 0); await delPic(ps[1], 1); await swap(ps, 8, 500); await is7(ps, "はじめ", 0); });
test("【⑦】消した写真を、あとから同じ端末で足し直す → 戻る", async (b, u) => { const ps = await two7(b, u); await delPic(ps[0], 0); await swap(ps, 4, 500); await reopen(ps[0]); const have = (await one(ps[0])).photos[0]; const which = have.endsWith(pic(0).toString("base64")) ? 1 : 0; await addPic(ps[0], which); await swap(ps, 8, 500); await is7(ps, "はじめ", 2); });
test("【⑦】オフラインで写真（A）とメモ（B）と別の写真（C）を変え、あとからつながる → 全部残る（3台）", async (b, u) => { const ps = await v7(b, u, {}, 3); await on7(ps); for (const p of ps) { await p.evaluate(() => { window.realList = list; window.list = () => {}; }); } await addPic(ps[0], 0); await write7(ps[1], "Bの文"); await addPic(ps[2], 1); for (const p of [ps[2], ps[0], ps[1]]) await p.evaluate(() => { window.list = realList; }); await swap(ps, 10, 3200); await is7(ps, "Bの文", 2); });
for (const when of [0, 1, 2]) test(`【⑦】写真とメモを変えたあと、同期の途中で再起動（${when}）→ 両方残る`, async (b, u) => { const ps = await v7(b, u); await addPic(ps[0], 0); await write7(ps[1], "Bの文"); for (const p of ps) await p.evaluate(() => document.querySelector("#cloudBtn").click()); await swap(ps, when); for (const p of ps) { await p.evaluate((f) => { G.files = f; list(); }, ps.files); await p.waitForTimeout(when * 7); await reload(p); await p.evaluate(() => { G.strict = true; }); ps.files = await p.evaluate(() => G.files); } await swap(ps, 8, 3200); await is7(ps, "Bの文", 1); });
test("【⑦】写真がない版が、消したのか届いていないのか分からない（前の版のアプリの記録）→ 写真を残す", async (b, u) => { const a = { ...full, memo: "はじめ", photos: [PNG], updatedAt: ID + 67000 }, x = { ...full, memo: "Bの文", updatedAt: ID + 71000 }, p = await boot(b, u, { db: [a], files: [a, x] }); await cloudOn(p); await sync(p, 8); const s = await one(p); eq([s.memo, s.photos], ["Bの文", [PNG]], "手元"); eq((await lives(p)).map((x) => [x.memo, nPh(x)]), [["Bの文", 1]], "iCloud"); await quiet(p); });
test("【⑦】2台が別々にメモを直した → 新しい文を使い、古い文も記録の中に残る（2台とも同じ・バックアップにも入る）", async (b, u) => { const ps = await v7(b, u); await write7(ps[0], "Aの文"); await write7(ps[1], "Bの文"); await on7(ps); const l = await is7(ps, "Bの文", 0); for (const s of l) yes(J(s.memoOld || []).includes("Aの文"), "古い文がない " + J(s.memoOld)); const q = await boot(b, u); await restore(q, [l[0]]); yes(J((await one(q)).memoOld || []).includes("Aの文"), "バックアップから戻した記録に、古い文がない"); });
test("【⑦】対照：1台で続けて書き直しただけなら、古い文をためない・同じ写真2枚はそのまま", async (b, u) => { const p = await boot(b, u, { db: [{ ...full, memo: "はじめ", photos: [PNG, PNG] }], files: [{ ...full, memo: "はじめ", photos: [PNG, PNG] }] }); await cloudOn(p); await open(p); for (const t of ["い", "いろ", "いろは"]) { await write7(p, t); await sync(p, 2); } await sync(p, 6); const s = await one(p); eq([s.memo, s.memoOld, nPh(s)], ["いろは", undefined, 2], "手元"); await quiet(p); });

// ---- ⑧：同じ内容で、時刻だけがちがう版 ----
const tagged = (b, u, s) => boot(b, u).then(async (p) => { const n = await p.evaluate((s) => { const h = (t) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return 4294967296 * (2097151 & b) + (a >>> 0); }; return h(`${s.memo || ""}|${(s.photos || []).map((p) => String(p).length)}`); }, s); await p.context().close(); return { ...s, noteTag: n }; });
for (const [n, first] of [["手元C・iCloud に A と C", "C"], ["手元A・iCloud に A と C", "A"], ["手元なし", ""]]) test(`【⑧】70秒に消した文が、68秒の文に戻らない（${n}）`, async (b, u) => {
  const A = await tagged(b, u, { ...full, memo: "", noteAt: ID + 66000, updatedAt: ID + 71000 }), B = await tagged(b, u, { ...full, memo: "68秒の文", noteAt: ID + 68000, updatedAt: ID + 68000 }), C = await tagged(b, u, { ...full, memo: "", noteAt: ID + 70000, updatedAt: ID + 70000 });
  const p = await boot(b, u, { db: first ? [{ A, C }[first]] : [], files: [A, C] }); await cloudOn(p); await sync(p, 7); const g = await lives(p); yes(g.some((x) => x.noteAt === ID + 70000), "70秒の消去が iCloud に残っていない " + J(g.map((x) => x.noteAt))); await quiet(p);
  const q = await boot(b, u, { files: g }); await cloudOn(q); await sync(q, 3); await q.evaluate((s) => file(s), B); await sync(q, 6); const s = await one(q); eq([s.memo || "", s.noteAt], ["", ID + 70000], "別の端末のメモ"); for (const x of await lives(q)) eq([x.memo || "", x.noteAt], ["", ID + 70000], "iCloud のメモ"); await quiet(q); });
test("【⑧】写真を消した時刻も失わない：同じ「写真なし」の古い版だけが残って、写真が戻ることはない", async (b, u) => { const ps = await v7(b, u, { photos: [PNG] }, 3), [a, b2, c] = ps; await delPic(a); const two = Object.assign([a, b2], { files: {} }); await write7(b2, "Bの文"); await on7(two); ps.files = two.files; await c.evaluate(() => document.querySelector("#cloudBtn").click()); await swap(ps, 8, 500); await is7(ps, "Bの文", 0); });
test("【⑧】くり返し同期しても、メモ・写真の時刻と更新時刻は進まない（無限に同期しない）", async (b, u) => { const ps = await v7(b, u); await addPic(ps[0], 0); await write7(ps[1], "Bの文"); await on7(ps); const a = []; for (const p of ps) { const s = await one(p); a.push([s.updatedAt, s.noteAt, s.memoAt]); } await swap(ps, 12, 4000); const c = []; for (const p of ps) { const s = await one(p); c.push([s.updatedAt, s.noteAt, s.memoAt]); } eq(c, a, "時刻"); });

// ---- ⑨：同期をオフにしたあとで届いた返事 ----
const toggle = async (p) => { await p.evaluate(() => document.querySelector("#cloudBtn").click()); await run(p, 60); };
const answer = (p) => p.evaluate(() => { G.holdGet = false; });   // このあとの要求には、ふつうに返事をする（前の要求の返事は来ないまま）
const reply = (p, name, more = {}) => p.evaluate(([n, m]) => window.__nativeHR({ type: "cloudItem", name: n, json: G.files[n], ...m }), [name, more]);
for (const [n, act] of [["オフの間に返事が届く", async (p) => { await toggle(p); await reply(p, fname(full)); await answer(p); await toggle(p); }], ["返事が届かないままオフ→オン", async (p) => { await toggle(p); await answer(p); await toggle(p); }], ["オフの間に失敗の返事が届く", async (p) => { await toggle(p); await p.evaluate((n) => __nativeHR({ type: "cloudItemFailed", name: n }), fname(full)); await answer(p); await toggle(p); }]])
  test(`【⑨】取得を頼んだまま${n} → もう一度オンにすれば取り直す（開き直さなくてよい）`, async (b, u) => { const p = await boot(b, u, { files: [full] }); await p.evaluate(() => { G.holdGet = true; }); await cloudOn(p); await act(p); await sync(p, 6); eq(h63(await one(p)), "63行", "手元"); const k = (await G(p)).gets.length; yes(k >= 2 && k <= 3, "取得の回数 " + k); await quiet(p); eq((await G(p)).gets.length, k, "そろったあとの取得"); });
test("【⑨】前の要求への遅い返事は、新しい要求の返事と取り違えない", async (b, u) => { const p = await boot(b, u, { files: [full] }); await p.evaluate(() => { G.holdGet = true; }); await cloudOn(p); await toggle(p); await toggle(p); await sync(p, 1); const r = await p.evaluate(() => G.reqs.map((m) => m.req)); eq(new Set(r).size, r.length, "要求の番号"); yes(r.length === 2, "要求の数 " + r);
  await p.evaluate(([n, q]) => __nativeHR({ type: "cloudItemFailed", name: n, req: q }), [fname(full), r[0]]); await sync(p, 2); eq((await p.evaluate(() => G.reqs.length)), 2, "古い失敗の返事で、待っている要求を取り消した"); await reply(p, fname(full), { req: r[1] }); await run(p, 100); await sync(p, 3); eq(h63(await one(p)), "63行", "手元"); });
for (const rev of [0, 1]) test(`【⑨】3つの版の返事が${rev ? "逆の順番で、" : ""}3回ずつ届いても、読めない知らせがあとから来ても、同じ結果になる`, async (b, u) => {
  const l = [rec({ A: [171, 168, 155] }, { memo: "前のメモ", updatedAt: ID + 60000 }), rec({ A: [171, 168, 155, 130] }, { memo: "最新のメモ", updatedAt: ID + 68001 }), rec({ A: [171, 168] }, { memo: "最初", updatedAt: ID + 50000 })], p = await boot(b, u, { files: l });
  await p.evaluate(() => { G.strict = true; G.holdGet = true; }); await cloudOn(p); await sync(p, 2);
  await p.evaluate(async (rev) => { const r = [...G.reqs]; if (rev) r.reverse(); G.holdGet = false; for (let k = 0; k < 3; k++) for (const m of r) __nativeHR({ type: "cloudItem", name: m.name, json: G.keep?.[m.name] || G.files[m.name], req: m.req }); for (const m of r) __nativeHR({ type: "cloudItemFailed", name: m.name, req: m.req }); }, rev);
  await run(p, 300); await sync(p, 8); const s = await one(p); eq([col(s), s.memo, (await lives(p)).length], [[171, 168, 155, 130], "最新のメモ", 1], "手元・ファイル数"); await quiet(p); });
test("【②】確定したあとに、同じ返事・「控えがない」という返事が何度届いても、記録は変わらない", async (b, u) => { const p = await v2(b, u, { real: [[8800, 155]] }); await p.evaluate(() => { G.hold = false; }); await wait(p, 12000); const s = await v2end(p, 155), a = await p.evaluate(() => G.asks.at(-1));
  await p.evaluate(([since, seq]) => { for (let k = 0; k < 3; k++) { __nativeHR({ type: "samples", since, seq, known: false, samples: [] }); __nativeHR({ type: "samples", since, seq, known: true, samples: [[since + 9000, "A", 99, 0]], cuts: {} }); } }, a); await wait(p, 3000); eq(J(await one(p)), J(s), "記録"); });
test("【⑨】返事がずっと来ないときは、時間をおいて取り直す", async (b, u) => { const p = await boot(b, u, { files: [full] }); await p.evaluate(() => { G.holdGet = true; }); await cloudOn(p); await sync(p, 3); eq((await G(p)).gets.length, 1, "続けて頼まない"); await p.evaluate(() => { G.holdGet = false; }); await p.clock.runFor(130000); await sync(p, 4); eq(h63(await one(p)), "63行", "手元"); });

// ---- ⑩：はじめから同じ名前で、中身がちがう ----
const a10 = rec({ A: [171, 168, 155] }), b10 = rec({ A: [171, 168, 155, 130] }, { memo: "新しいメモ" });
const is10 = async (p) => { const s = await one(p); eq([col(s), s.memo], [[171, 168, 155, 130], "新しいメモ"], "手元"); const l = await lives(p); eq(l.map((x) => [col(x), x.memo]), [[[171, 168, 155, 130], "新しいメモ"]], "iCloud"); };
for (const re of [0, 1]) test(`【⑩】手元と iCloud が同じ名前で、中身がちがう（同名の置きかえは禁止${re ? "・途中で再起動" : ""}）→ 読んで比べ、130とメモを取り込む`, async (b, u) => { const p = await boot(b, u, { db: [a10], files: [b10] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); if (re) await reload(p); await sync(p, 6); await is10(p); await reload(p); await sync(p, 6); await is10(p); await quiet(p); });
test("【⑩】手元だけに多い行がある・メモは iCloud だけ → 両方を合わせる", async (b, u) => { const p = await boot(b, u, { db: [rec({ A: [171, 168, 155, 130] })], files: [{ ...a10, memo: "新しいメモ" }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 8); await is10(p); await quiet(p); });
test("【⑩】一度確かめたファイルは、くり返し同期しても、開き直しても、読み直さない", async (b, u) => { const l = Array.from({ length: 12 }, (_, i) => ({ ...rec({ A: [90 + i, 91] }), id: ID - i * 1e6, start: ID - i * 1e6, end: ID - i * 1e6 + 1000 })), p = await boot(b, u, { db: l, files: l }); await cloudOn(p); await wait(p, 3000); await sync(p, 6); const k = (await G(p)).gets; eq([k.length, new Set(k).size], [12, 12], "確かめる回数"); await sync(p, 6); await reload(p); await sync(p, 6); eq((await G(p)).gets.length, 0, "開き直したあとの取得"); eq((await G(p)).puts.length, 0, "送った数"); });
test("【⑩】確かめたあとで、同じ名前の中身が入れかわった（変更の時刻がちがう）→ 読み直して取り込む", async (b, u) => { const p = await boot(b, u, { db: [a10], files: [a10] }); await p.evaluate(() => { G.strict = true; G.mod = {}; }); await cloudOn(p); await sync(p, 3); const k = (await G(p)).gets.length; await sync(p, 3); eq((await G(p)).gets.length, k, "変わっていないのに読み直した"); await p.evaluate(([s, n]) => { file(s); G.mod[n] = 2; }, [b10, fname(b10)]); await sync(p, 6); await is10(p); });
test("【⑩】一覧からいったん消えて、別の中身で戻ってきた → 読み直して取り込む", async (b, u) => { const p = await boot(b, u, { db: [a10], files: [a10] }); await p.evaluate(() => { G.strict = true; G.mod = {}; }); await cloudOn(p); await sync(p, 3); await p.evaluate(() => { G.files = {}; }); await sync(p, 1); await p.evaluate(([s, n]) => { G.files = {}; file(s); G.mod[n] = 2; }, [b10, fname(b10)]); await sync(p, 8); await is10(p); });
test("【⑩】2台が圏外で、同じ時刻の版を別々に作った → つながったら両方の内容がそろう", async (b, u) => { const A = await boot(b, u, { db: [a10] }), B = await boot(b, u, { db: [b10] }), ps = Object.assign([A, B], { files: {} }); for (const p of ps) { await p.evaluate(() => { G.strict = true; }); await toggle(p); } ps.files = { [fname(b10)]: J(b10) }; await swap(ps, 8, 500); for (const p of ps) { const s = await one(p); eq([col(s), s.memo], [[171, 168, 155, 130], "新しいメモ"], "手元"); } await steady(ps); });

// ---- ⑪：同じ秒の行がたくさんある、前の版の記録 ----
const h11 = [155, null, 165, 172, 180, 178, 177, 176, 175, 174, 173], a11 = { ...rec({ A: h11 }), t: h11.map(() => 0), end: ID }, b11 = { ...a11, memo: "新しいメモ", updatedAt: ID + 67000 };
for (const [n, mine] of [["手元が古い版", [a11]], ["手元が新しい版", [b11]], ["手元なし", []]]) test(`【⑪】同じ秒の11行・メモだけちがう2つの版（${n}）→ 30回以上同期しても、値と順番は変わらず、ファイルも増えない`, async (b, u) => {
  const p = await boot(b, u, { db: mine, files: [a11, b11] }); await cloudOn(p); for (let i = 0; i < 4; i++) { await sync(p, 9); await p.clock.runFor(4000); const s = await one(p); eq([s.t, col(s), s.memo], [a11.t, h11, "新しいメモ"], `${i + 1}回目`); } eq((await lives(p)).map((x) => [col(x), x.memo]), [[h11, "新しいメモ"]], "iCloud"); await quiet(p); });
test("【⑪】同じ秒の行が25行ずつ・2人・行の数がちがう版でも、順番が入れかわらない", async (b, u) => { const t = Array.from({ length: 50 }, (_, i) => (i < 25 ? 0 : 1)), A = t.map((_, i) => 100 + i), B = t.map((_, i) => 190 - i), x = { ...rec({ A, B }), t, end: ID + 1000 }, y = { ...x, t: t.slice(0, 40), hr: { "ble:A": A.slice(0, 40), "ble:B": B.slice(0, 40) }, memo: "新しいメモ", updatedAt: ID + 67000 }; const p = await boot(b, u, { db: [x], files: [x, y] }); await cloudOn(p); await sync(p, 9); const s = await one(p); eq([s.t, col(s), col(s, "B"), s.memo], [t, A, B, "新しいメモ"], "手元"); await quiet(p); });

// ======== 第10回レビュー 指摘1〜7 ========
const hs = async (p) => (await lives(p)).map((x) => J(col(x)));
const both = async (p, what = "") => { const h = await hs(p); yes(h.includes(J([155, 114])) && h.includes(J([168, 114, 112])), `iCloud に原本がそろっていない ${what}${h}`); };

// ---- 指摘1：原本だけ先に送れても、本体と原本の両方を同じ一覧で確かめるまで、原本を手元に残す ----
// r2a（66秒版）を復元し、iCloud に r2b（70秒版）。70秒版だけ「送り終わっていない」ままにする（原本の66秒版は送信も読み返しも成功する）
async function p1(b, u, o = {}) {
  const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate(() => document.querySelector("#restoreDlg").close()); await p.evaluate((s) => file(s), r2b);
  await p.evaluate((n) => { G.strict = true; G.upNo = [n]; }, fname(r2b)); await cloudOn(p); await sync(p, 5);
  yes((await hs(p)).includes(J([155, 114])), "原本が送れていない（試験の前提）"); const s = await one(p); eq(s.back, true, "本体を確かめる前の復元の印"); yes((s.kept || []).some((k) => J(col(k)) === J([155, 114])), "本体を確かめる前に、155の原本を手元から外した");
  if (o.re) await reload(p, { strict: true, upNo: [fname(r2b)] });
  return p;
}
for (const re of [0, 1]) for (const n of [1, 3]) test(`【指摘1】原本の送信だけ先に成功・本体は送信中${re ? "・再起動" : ""} → 遅れた削除が${n}回届いても、155の原本と70秒版の両方が削除より新しい位置に残る`, async (b, u) => {
  const p = await p1(b, u, { re }); for (let i = 0; i < n; i++) { await delFile(p, ID + 75000 + i * 2000); await sync(p, 4); } yes(await someHas(p, [155, 114]), "削除の印のあとに、155の原本がない");
  await p.evaluate(() => { G.upNo = []; }); await run(p, 4000); await sync(p, 8); await both(p); for (const x of await lives(p)) yes(x.updatedAt > ID + 75000 + (n - 1) * 2000, "削除の印より古い位置にある " + x.updatedAt); const s = await one(p); eq([col(s), s.kept, s.back], [[168, 114, 112], undefined, undefined], "手元"); await run(p, 3500); await quiet(p);
  await reload(p, { strict: true }); await sync(p, 6); await both(p, "再起動のあと "); await quiet(p);
  await delFile(p, (await one(p)).updatedAt + 60000); await sync(p, 3); eq([(await db(p)).length, (await lives(p)).length], [0, 0], "全部確かめたあとの、意図した削除"); await reload(p); await sync(p, 4); eq((await db(p)).length, 0, "再起動のあとに戻った"); eq(p.errs, [], "JSエラー"); });
for (const n of [1, 3, 10]) test(`【指摘1】本体と原本の両方を確かめたあと、手元の保存に${n}回失敗して再起動 → 保護は続き、遅れた削除で原本が消えない`, async (b, u) => {
  const p = await p1(b, u); await p.evaluate(() => { G.upNo = []; fail.put = 1e6; }); await sync(p, 2); await delFile(p, ID + 75000); await reload(p, { strict: true, failDb: n }); await sync(p, 6); yes(await someHas(p, [155, 114]), "155の原本がない"); await run(p, 4000); await p.evaluate(() => { fail = {}; }); await wait(p, 35000); await sync(p, 8); await both(p); await run(p, 3500); await quiet(p); });
test("【指摘1】原本を確かめたあと、一覧からその原本だけが消えた（ほかの端末の片づけ）→ 手元の原本から送り直す", async (b, u) => {
  const p = await p1(b, u); await p.evaluate(() => { for (const n in G.files) if (n.endsWith(".json") && JSON.parse(G.files[n]).hr["ble:A"][0] === 155) delete G.files[n]; }); await run(p, 3500); await sync(p, 4); yes((await hs(p)).includes(J([155, 114])), "原本を送り直していない"); await p.evaluate(() => { G.upNo = []; }); await run(p, 3500); await sync(p, 6); await both(p); await quiet(p); });
test("【指摘1】戻した70秒版（168）が使われ、iCloud にあった155の版は使われない（手元の心拍は変わらない）→ 守っている間に前の削除が届いても、155の原本も残る", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2b]); await p.evaluate(() => document.querySelector("#restoreDlg").close()); await p.evaluate((s) => file(s), r2a); await p.evaluate((n) => { G.strict = true; G.upNo = [n]; }, fname(r2b)); await cloudOn(p); await sync(p, 5); const s = await one(p); eq([col(s), s.back], [[168, 114, 112], true], "手元（試験の前提）"); await delFile(p, ID + 75000); await sync(p, 4); yes(await someHas(p, [155, 114]), "削除の印のあとに、155の原本がない");
  await p.evaluate(() => { G.upNo = []; }); await run(p, 4000); await sync(p, 8); await both(p); await reload(p, { strict: true }); await sync(p, 6); await both(p, "再起動のあと "); await run(p, 3500); await quiet(p); const e = await one(p); eq([col(e), e.kept, e.back], [[168, 114, 112], undefined, undefined], "手元"); eq(p.errs, [], "JSエラー"); });
for (const [n, T] of [["本体の時刻のちょうど1ミリ秒前にある", ID + 69999], ["時計が10分進んだ端末からの", NOW + 600000]]) test(`【指摘1】${n}前の削除の印 → 原本を置く時刻がなくて止まることなく、155の原本も70秒版も、印より新しい位置に残る`, async (b, u) => {
  const p = await p1(b, u); await delFile(p, T); await sync(p, 4); yes(await someHas(p, [155, 114]), "削除の印のあとに、155の原本がない"); await p.evaluate(() => { G.upNo = []; }); await run(p, 4000); await sync(p, 8); await wait(p, 60000); await sync(p, 8); await both(p); for (const x of await lives(p)) yes(x.updatedAt > T, "削除の印より古い位置にある " + (x.updatedAt - T));
  const s = await one(p); eq([col(s), s.kept, s.back], [[168, 114, 112], undefined, undefined], "手元"); await run(p, 3500); await quiet(p); await reload(p, { strict: true }); await sync(p, 6); await both(p, "再起動のあと "); eq(p.errs, [], "JSエラー"); });
test("【指摘1】守っている間（本体の送信を確かめられないまま）に、メモを1分あまりおきに8回直しても、原本を何度も送り直さない。確かめられたら、原本は本体のすぐ手前にそろう", async (b, u) => {
  const p = await p1(b, u), keep = async () => (await lives(p)).filter((x) => col(x)[0] === 155).length, puts = async () => (await G(p)).puts.length; await sync(p, 2); const n0 = await keep(); await p.evaluate(() => { G.up = false; }); await open(p); for (let i = 0; i < 8; i++) { await type(p, `直した文${i}`); await blur(p); await wait(p, 70000); await sync(p, 1); } yes((await one(p)).back, "守りの印がない（試験の前提）"); const n = await keep(), k = await puts(); yes(n <= n0 + 1, `原本のファイルの数 ${n0} → ${n}`); yes(k <= 14, `送った回数 ${k}`);
  await p.evaluate(() => { G.up = true; G.upNo = []; }); await wait(p, 130000); await sync(p, 8); await run(p, 3500); await sync(p, 6); await both(p); const s = await one(p), l = await lives(p); eq([s.memo, s.back, s.kept, l.length], ["直した文7", undefined, undefined, 2], "そろったあと"); yes(l.every((x) => s.updatedAt - x.updatedAt < 60000), "原本が本体のすぐ手前にない"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘1】前の削除が届いて守っている間に、メモを直しては再起動するのを5回くり返しても、まだ読み直していない原本を、もう一度送らない", async (b, u) => {
  const p = await p1(b, u), keep = async () => (await lives(p)).filter((x) => col(x)[0] === 155).length; await delFile(p, ID + 75000); await p.evaluate(() => { G.up = false; }); await sync(p, 4); yes((await one(p)).back, "守りの印がない（試験の前提）"); const n0 = await keep();
  for (let i = 0; i < 5; i++) { await open(p); await type(p, `直した文${i}`); await blur(p); await run(p, 300); await reload(p, { strict: true, up: false }); await sync(p, 3); } const n = await keep(); yes(n0 >= 1 && n <= n0 + 1, `原本のファイルの数 ${n0} → ${n}`);
  await p.evaluate(() => { G.up = true; }); await wait(p, 130000); await sync(p, 8); await run(p, 3500); await sync(p, 6); await both(p); const s = await one(p); eq([s.memo, s.back, s.kept, (await lives(p)).length], ["直した文4", undefined, undefined, 2], "そろったあと"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘1】iCloud に3時間書きこめなかったあとでも、書けるようになったら、10分あまりで原本まで送り、確かめ終わる（書けなかった分を、送った回数に入れない）", async (b, u) => {
  const p = await boot(b, u, { db: [r2a], files: [r2b] }), skip = async (n) => { for (let i = 0; i < n; i++) { await p.clock.fastForward(60000); await run(p, 60); } }; await p.evaluate(() => { G.strict = true; G.failPut = 1e9; }); await cloudOn(p); await sync(p, 4); await skip(180); yes(((await one(p)).kept || []).some((x) => col(x)[0] === 155), "書けない間に、155の原本を手元から外した");
  await p.evaluate(() => { G.failPut = 0; }); await skip(12); await sync(p, 4); await run(p, 3500); await sync(p, 4); await both(p); eq((await one(p)).kept, undefined, "確かめ終わったあとの控え"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘1】本体が先・原本があとに確かめられても、途中の削除で原本が消えない", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate((s) => file(s), r2b); await p.evaluate((n) => { G.strict = true; G.upNo = [n]; }, fname(r2a)); await cloudOn(p); await sync(p, 3); yes((await hs(p)).includes(J([155, 114])) && (await one(p)).back, "原本が送信中になっていない（試験の前提）"); await delFile(p, ID + 75000); await sync(p, 2); yes(await someHas(p, [155, 114]), "155の原本がない"); await p.evaluate(() => { G.upNo = []; }); await run(p, 3500); await sync(p, 8); await both(p); });
test("【指摘1】原本が2つ（155と140）あり、片方だけ送信に失敗し続ける → 両方とも手元に残り、送れたら3つともそろう", async (b, u) => {
  const c = rec({ A: [140, 114, 112, 111] }, { end: ID + 63000, updatedAt: ID + 71000 }), p = await boot(b, u); await restore(p, [r2a]); await p.evaluate((l) => l.forEach(file), [r2b, c]); await p.evaluate(() => { G.strict = true; const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => (m.cmd === "cloudPut" && G.no155 && JSON.parse(m.json).hr["ble:A"][0] === 155 ? 0 : f(m)); G.no155 = true; });
  await cloudOn(p); await sync(p, 6); await delFile(p, ID + 75000); await sync(p, 4); for (const w of [[155, 114], [168, 114, 112], [140, 114, 112, 111]]) yes(await someHas(p, w) || (await one(p)).hr["ble:A"][0] === w[0], "原本がない " + w); await p.evaluate(() => { G.no155 = false; }); await run(p, 3500); await sync(p, 10); const h = await hs(p); for (const w of [155, 168, 140]) yes(h.some((x) => x.startsWith(`[${w},`)), `iCloud に${w}の版がない ${h}`); eq((await one(p)).kept, undefined, "控え"); await run(p, 3500); await quiet(p); });

// 守りが終わったあとに届く、復元より前の古い削除：本体と原本の間に入ると、本体だけが残って原本が消える（ほかの端末が読んだとき・あとで確かめ直したときに片づけられる）
for (const how of ["守っている間にメモを直した", "前の削除のあとに70秒版が遅れて届いた", "控えが1日前・同期先がそのあとの版だった"]) test(`【指摘1】${how}復元で、全部確かめ終わったあとに、復元より前の古い削除が遅れて届く → 2台目が読んでも、確かめ直しても、本体だけが残って原本が消えることはない`, async (b, u) => {
  const n = how[0], a1 = n === "控" ? { ...r2a, updatedAt: ID - 86400e3 + 66000 } : n === "前" ? { ...r2a, ...done } : r2a, want = [n === "前" ? [155, 114, 112] : [155, 114], [168, 114, 112]].map(J), all = async (p, what) => { const h = await hs(p); yes(want.every((w) => h.includes(w)), `${what}：原本がない ${h}`); yes(h.length <= 3, `${what}：ファイルの数 ${h}`); };
  const p = await boot(b, u); await restore(p, [a1]); await p.evaluate(() => { document.querySelector("#restoreDlg").close(); G.strict = true; }); if (n === "前") { await delFile(p, ID + 68000); await p.evaluate(() => { G.up = false; }); await cloudOn(p); await sync(p, 4); yes((await one(p)).updatedAt > NOW - 60000, "復元した記録が、削除より新しい位置にない（試験の前提）"); } await p.evaluate((s) => file(s), r2b); await p.evaluate((n) => { G.upNo = [n]; }, fname(r2b)); if (n !== "前") await cloudOn(p); await sync(p, 6);
  if (n === "守") { await open(p); await type(p, "復元のあとに書いた文"); await run(p, 1500); await blur(p); await run(p, 500); await sync(p, 3); }
  await p.evaluate(() => { G.upNo = []; G.up = true; }); await run(p, 3500); await sync(p, 10); await run(p, 3500); await sync(p, 8); await all(p, "削除の前"); eq([(await one(p)).back, (await one(p)).kept], [undefined, undefined], "守りが終わっていない（試験の前提）"); await run(p, 3500); await quiet(p);
  await delFile(p, n === "控" ? ID - 3600e3 : ID + 75000); await sync(p, 6); await run(p, 3500); await sync(p, 4); eq((await db(p)).length, 1, "手元の件数"); await all(p, "古い削除のあと");
  const q = await boot(b, u), pass = async (x, y) => { const f = await x.evaluate(() => G.files); await y.evaluate((f) => { G.files = f; G.strict = true; }, f); }; await pass(p, q); await cloudOn(q); await sync(q, 8); await run(q, 3500); await sync(q, 4); eq((await db(q)).length, 1, "2台目の件数"); await all(q, "2台目が読んだあと"); await pass(q, p); await sync(p, 4); await all(p, "2台目のあと"); await wait(p, 660000); await open(p); await sync(p, 6); await all(p, "あとで記録を開いたあと");
  if (n === "守") eq((await one(p)).memo, "復元のあとに書いた文", "メモ"); await reload(p, { strict: true }); await sync(p, 6); await all(p, "再起動のあと"); await quiet(p); await delFile(p, (await one(p)).updatedAt + 60000); await sync(p, 3); eq([(await db(p)).length, (await lives(p)).length], [0, 0], "あとからの、意図した削除"); eq([p.errs, q.errs], [[], []], "JSエラー"); });

// ---- 指摘2：心拍のファイルがなくても、切断と停止の時刻が残っていれば使う ----
// 停止時の保存が全部失敗し、10行の途中保存だけが残る。iPhone 側には切断の時刻と停止の時刻だけがある（known=false）
async function p2(b, u, o = {}) {
  const p = await v2(b, u, { ls: 1, put: 1e6, real: [[8800, 155]], ...o }); await ends(p, o.log !== 0);
  await p.evaluate(([end, lost]) => { G.recs = {}; G.end = end; G.cutsLost = lost; }, [o.end === 0 ? 0 : p.t0 + 9120, !!o.cutsLost]);
  const mid = await one(p); yes(mid.live && !mid.pullTo && col(mid)[9] === 168, "途中保存だけになっていない（試験の前提）"); eq(await p.evaluate(() => localStorage["hrTeamMonitor.pulls.v1"] || "[]"), "[]", "待機情報（試験の前提）");
  await reload(p, { end: o.end === 0 ? 0 : p.t0 + 9120, cutsLost: !!o.cutsLost, failDb: o.failNow || 0, crash: o.crash || 0 }); return p;
}
test("【指摘2】途中保存だけ＋切断・停止の時刻だけ（心拍のファイルなし）→ A の9秒は168でも155でもなく空欄・「一部の心拍なし」、B の128は残る", async (b, u) => {
  const p = await p2(b, u); await wait(p, 17000); const s = await one(p); eq([col(s)[8], col(s)[9], !!s.lost, !!s.live], [167, null, true, false], "A の8・9秒"); eq(col(s, "B").slice(8, 10), [128, 128], "B"); eq(col(s).slice(0, 8), up(8, 160), "A の0〜7秒"); eq(s.end, p.t0 + 9120, "停止した時刻"); eq((await G(p)).done.length, 1, "控えの片づけ"); await reload(p); await wait(p, 6000); eq(J(await one(p)), J(s), "もう一度開いたあと"); await open(p); yes(/一部の心拍なし/.test(await p.evaluate(() => document.querySelector("#view-review, #rvBody, body").innerText)), "画面の知らせ"); eq(p.errs, [], "JSエラー"); });
for (const n of [1, 3, 10]) test(`【指摘2】直した結果の保存に${n}回失敗 → 保存できるまで、途中保存の印も iPhone 側の控えも片づけず、最後は空欄になる（途中で再起動）`, async (b, u) => {
  const p = await p2(b, u, { failNow: n }); const s0 = await one(p); yes(s0.live || s0.pullTo, "保存できていないのに、途中保存の印がない"); eq((await G(p)).done.length, 0, "保存できていないのに、控えを片づけた"); await reload(p, { end: p.t0 + 9120 }); await p.evaluate((n) => { fail.put = n - 1; }, n); await wait(p, n > 3 ? 240000 : 60000); const s = await one(p); eq([col(s)[9], col(s, "B")[9], !!s.lost, !!s.live], [null, 128, true, false], "A・B の9秒"); eq((await G(p)).done.length, 1, "控えの片づけ"); });
test("【指摘2】接続が続いていれば、同じ条件でも A の168は残り、「一部の心拍なし」だけが付く", async (b, u) => { const p = await p2(b, u, { keep: 1, real: [] }); await wait(p, 17000); const s = await one(p); eq([col(s)[9], col(s, "B")[9], !!s.lost, !!s.live], [168, 128, true, false], "A・B の9秒"); });
for (const lost of [1, 0]) test(`【指摘2】停止の時刻だけあり、切断の時刻が読めない${lost ? "" : "（なくなったという知らせもない）"} → 決められない行は空欄にし、値は控えておく`, async (b, u) => { const p = await p2(b, u, { log: 0, cutsLost: lost }); await wait(p, 17000); const s = await one(p); eq([col(s)[9], col(s, "B")[9], !!s.lost, !!s.live], [null, null, true, false], "A・B の9秒"); eq((s.guess || []).map((h) => [h.k, h.v]), [["ble:A", 168], ["ble:B", 128]], "控えておいた値"); });
test("【指摘2】切断の時刻だけあり、停止の時刻がない（前の形の控え）→ A の9秒は空欄・「一部の心拍なし」", async (b, u) => { const p = await p2(b, u, { end: 0 }); await wait(p, 17000); const s = await one(p); eq([col(s)[9], col(s, "B")[9], !!s.lost, !!s.live], [null, 128, true, false], "A・B の9秒"); });
test("【指摘2】心拍の行も停止の時刻もなく、「切断の時刻がなくなった」とだけ分かる → 停止はしているので確定し、決められない行は空欄・「一部の心拍なし」にして、値は控えておく", async (b, u) => { const p = await p2(b, u, { log: 0, end: 0, cutsLost: 1 }); await wait(p, 17000); const s = await one(p); eq([col(s).length, col(s)[8], col(s)[9], col(s, "B")[9], !!s.lost, !!s.live, !!s.stopped], [10, 167, null, null, true, false, true], "A・B の9秒"); eq((s.guess || []).map((h) => [h.k, h.v]), [["ble:A", 168], ["ble:B", 128]], "控えておいた値"); eq((await G(p)).done.length, 1, "控えの片づけ"); });
test("【指摘2】対照：停止した証拠が何もない（記録中の強制終了）→ これまでどおり、途中保存をそのまま残す", async (b, u) => { const p = await p2(b, u, { log: 0, end: 0 }); await wait(p, 17000); const s = await one(p); eq([col(s).length, col(s)[9], col(s, "B")[9], !!s.live, !!s.stopped], [10, 168, 128, false, false], "途中保存"); });
test("【指摘2】その秒に本当に測った168（8.6秒）のあと8.7秒に切断 → 切断を知らないまま確定し、あとから切断の知らせが届いても、168を消さない", async (b, u) => {
  const p = await v2(b, u, { last: 8600, cut: 8700 }); await lateCut(p); eq(col(await one(p))[9], 168, "先に確定した値（試験の前提）"); await tell(p); await run(p, 6000); const s = await one(p); eq([col(s)[8], col(s)[9], col(s, "B")[9], !!s.lost, s.cut], [167, 168, 128, false, undefined], "切断の知らせのあと"); await reload(p); await wait(p, 6000); eq(col(await one(p))[9], 168, "再起動のあと"); eq(p.errs, [], "JSエラー"); });
// 途中保存も残っていない：待機情報の「直前の行に使った心拍」だけで、数秒だけの記録を作らない（それまでの記録がないのに、測った記録のように見えてしまう）
test("【指摘2】記録そのものも心拍のファイルも残っていない（待機情報と、切断・停止の時刻だけがある）→ 直前の行の心拍だけで、数秒の記録を作らない", async (b, u) => {
  const p = await v2(b, u, { put: 1e6, real: [[8800, 155]] }); await ends(p, true); const [w] = await p.evaluate(() => JSON.parse(localStorage["hrTeamMonitor.pulls.v1"] || "[]")); yes(w && (w.recent || []).some((h) => h.v === 128), "待機情報に直前の行の心拍がない（試験の前提）");
  await p.evaluate(() => new Promise((ok) => { G.recs = {}; const q = indexedDB.open("hrTeamMonitor", 1); q.onsuccess = () => { const t = q.result.transaction("sessions", "readwrite"); t.objectStore("sessions").clear(); t.oncomplete = () => { q.result.close(); ok(); }; }; })); eq((await db(p)).length, 0, "保存先（試験の前提）");
  await reload(p, { end: p.t0 + 9120 }); await wait(p, 20000); eq((await db(p)).map((s) => [s.t, s.hr]), [], "心拍だけで作られた記録"); eq((await G(p)).done.length, 1, "控えの片づけ"); await reload(p, { end: p.t0 + 9120 }); await wait(p, 8000); eq((await db(p)).length, 0, "もう一度開いたあと"); eq(p.errs, [], "JSエラー"); });
for (const [n, rows] of [["残っている", 1], ["なくなった", 0]]) test(`【指摘2】8.6秒に測り、8.7秒に切れ、9秒の行に入った168（その秒の実測）は、使い回しではない → 記録中に切断の知らせが来て、iPhone 側の心拍の行が${n}場合も残る`, async (b, u) => {
  const p = await v2(b, u, { last: 8600, cut: 8700, tell: 1 }); await ends(p, true); await p.evaluate(([rows, end]) => { if (!rows) G.recs = {}; G.end = end; }, [rows, p.t0 + 9120]); await reload(p, { end: p.t0 + 9120 }); await wait(p, 17000); const s = await one(p); eq([col(s)[8], col(s)[9], col(s, "B")[9], !!s.lost, !!s.pullTo], [167, 168, 128, false, false], "A の8・9秒"); eq((await G(p)).done.length, 1, "控えの片づけ"); eq(p.errs, [], "JSエラー"); });
test("【指摘2】空欄にした結果は、ほかの端末の未確定の168（同じ値）では戻らず、確定した155では埋まる", async (b, u) => {
  const p = await p2(b, u); await wait(p, 17000); const s = await one(p), { kept, guess, mix, lost, cut, stopped, ...x } = s; await p.evaluate((l) => l.forEach(file), [0, 1].map((i) => ({ ...x, hr: { ...x.hr, "ble:A": [...col(x).slice(0, 9), 168] }, ...(i ? {} : { lost: true }), updatedAt: x.updatedAt + 2000 + i * 1000 }))); await cloudOn(p); await sync(p, 6); eq(col(await one(p))[9], null, "未確定の168"); await quiet(p);
  await p.evaluate((s) => file(s), { ...x, hr: { ...x.hr, "ble:A": [...col(x).slice(0, 9), 155] }, stopped: p.t0 + 9120, updatedAt: (await one(p)).updatedAt + 9000 }); await sync(p, 6); const e = await one(p); eq([col(e)[9], !!e.lost], [155, false], "確定した155"); await quiet(p); });

// ---- 指摘3：保存した日付に頼らず、起動だけで取り込み待ちを見つける ----
const DAY = 864e5;
for (const [w, d, note] of [["6日前", -6], ["7日前", -7], ["8日前", -8], ["30日前", -30], ["400日前", -400], ["3日先", 3], ["90日先", 90], ["8日前・目印に90日先の時刻", -8, 90]]) test(`【指摘3】時計がずれて ${w} の番号になった取り込み待ち → 「きろく」を開かなくても、起動だけで5行に確定する`, async (b, u) => {
  const id = NOW + d * DAY, old = { ...rec({ A: up(5) }), ...done, id: ID, start: ID }, mk = (o) => { const s = rec({ A: [90, 91] }); return { ...s, id, start: id, end: id + 4000, updatedAt: id + 4000, ...o }; }, p = await boot(b, u, { db: [old, mk({ pullTo: id + 4000, pull: { whole: true, tail: id + 1100, recent: [], redo: [] } })] });
  await p.evaluate(([id, at]) => { localStorage.setItem("hrTeamMonitor.scanned.v1", String(at)); G.recs[id] = [2, 3, 4].map((i) => [id + i * 1000, "A", 90 + i, 0]); G.log = {}; }, [id, NOW + (note || 0) * DAY - 30000]); await reload(p); await wait(p, 30000);
  const s = (await db(p)).find((x) => x.id === id), g = await G(p); eq([col(s), !!s.pullTo, !!s.lost], [up(5), false, false], "起動だけで確定した記録"); eq([g.left, g.done], [0, [id]], "控えの残りと片づけ"); await reload(p); await wait(p, 6000); eq((await G(p)).done.length, 1, "もう一度開いたあとの片づけ"); eq(J((await db(p)).find((x) => x.id === id)), J(s), "もう一度開いたあとの記録"); eq(p.errs, [], "JSエラー"); });
for (const d of [-8, -400, 90]) test(`【指摘3】${d}日の番号の、途中保存だけの記録（live）と、補正待ち（guess）の記録も、起動だけで見つける`, async (b, u) => {
  const id = NOW + d * DAY, i2 = id + 1e6, h = { k: "ble:A", off: 1, at: i2 + 1100, t: i2 + 200, link: 0, v: 91 }, base = (i, o) => ({ ...rec({ A: [90, 91] }), id: i, start: i, end: i + 1500, updatedAt: i + 2000, ...o });
  const p = await boot(b, u, { db: [base(id, { live: { recent: [], redo: [] } }), base(i2, { stopped: i2 + 1500, guess: [h], mix: { "ble:A": [1, 2, 2, 1, 0, 0] } })] }); await p.evaluate(([id, at]) => { localStorage.setItem("hrTeamMonitor.scanned.v1", String(at)); G.recs[id] = [2, 3].map((i) => [id + i * 1000, "A", 90 + i, 0]); G.log = {}; G.end = id + 3000; G.cuts = false; G.dev.A = { link: 1, on: true, ends: [[0, id + 1e6 + 700]] }; }, [id, NOW]); await reload(p, { end: id + 3000, cuts: false }); await wait(p, 15000);
  await p.evaluate(() => { G.cuts = true; state("A"); }); await wait(p, 5000); const l = await db(p), a = l.find((x) => x.id === id), c = l.find((x) => x.id === i2); eq([col(a), !!a.live, !!a.lost], [[90, 91, 92, 93], false, false], "途中保存だけの記録"); eq([col(c), c.guess], [[90, null], undefined], "補正待ちの記録"); });
test("【指摘3】前の版の途中保存（印なし）を取り込み中に、ほかの端末のメモが届いて印が付いた → 覚え書きが全部なくなっても、次の起動だけで見つけて確定する", async (b, u) => {
  const id = NOW - 8 * DAY, s0 = { ...rec({ A: [90, 91] }), id, start: id, end: id + 1000, updatedAt: id + 2000 }; delete s0.noteAt; const p = await boot(b, u, { db: [s0], files: [{ ...s0, memo: "ほかの端末で書いた文", updatedAt: id + 90000 }] });
  await p.evaluate(([id, k]) => { localStorage.setItem(k, JSON.stringify([{ id, start: id, to: id + 4000 }])); G.recs[id] = [2, 3, 4].map((i) => [id + i * 1000, "A", 90 + i, 0]); G.log = {}; }, [id, LSK("pulls")]); await reload(p, { hold: true }); await cloudOn(p); await sync(p, 6); await run(p, 3500); const m = await one(p); eq([!!m.pullTo, m.memo], [true, "ほかの端末で書いた文"], "取り込み中の記録（試験の前提）");
  await p.evaluate((k) => localStorage.removeItem(k), LSK("pulls"));
  await reload(p, { hold: false }); await wait(p, 15000); const s = await one(p); eq([col(s), !!s.pullTo, s.memo, (await G(p)).done], [up(5), false, "ほかの端末で書いた文", [id]], "起動だけで確定した記録"); eq(p.errs, [], "JSエラー"); });
test("【指摘3】写真つきの記録が300件あっても、2回目からの起動では、終わった記録を読み直さない。その中の古い取り込み待ちは見つける", async (b, u) => {
  const pic = PNG + "A".repeat(20000), l = Array.from({ length: 300 }, (_, i) => ({ ...rec({ A: up(30) }), ...done, id: ID - i * 9e6, start: ID - i * 9e6, end: ID - i * 9e6 + 29000, photos: [pic] })), id = l[250].id; Object.assign(l[250], { hr: { "ble:A": [90, 91] }, t: [0, 1], end: id + 4000, pullTo: id + 4000, stopped: undefined, pull: { whole: true, tail: id + 1100, recent: [], redo: [] } });
  const p = await boot(b, u, { db: l }); await p.addInitScript(() => { window.reads = 0; for (const [o, k] of [[IDBObjectStore.prototype, "get"], [IDBObjectStore.prototype, "getAll"], [IDBCursor.prototype, "continue"]]) { const f = o[k]; o[k] = function (...a) { if ((this.name || this.source?.name) === "sessions") window.reads++; return f.apply(this, a); }; } }); await p.evaluate((id) => { G.recs[id] = [2, 3, 4].map((i) => [id + i * 1000, "A", 90 + i, 0]); G.log = {}; }, id);
  await reload(p); await wait(p, 15000); const s = (await db(p)).find((x) => x.id === id); eq([col(s), !!s.pullTo], [up(5), false], "取り込み待ちだった記録"); await reload(p); await wait(p, 6000); const k = await p.evaluate(() => reads); yes(k <= 5, "2回目の起動で読んだ記録の数 " + k); });

test("【指摘3】起動したとき、記録の番号の一覧を2回続けて読めなくても、あとでやり直して、取り込み待ちを見つける（「きろく」を開かない）", async (b, u) => {
  const p = await boot(b, u, { db: [rec({ A: [90, 91] }, { pullTo: ID + 4000, end: ID + 4000, pull: { whole: true, tail: ID + 1100, recent: [], redo: [] } })] }); await p.evaluate((id) => { G.recs[id] = [2, 3, 4].map((i) => [id + i * 1000, "A", 90 + i, 0]); G.log = {}; }, ID);
  await p.addInitScript(() => { let n = 2; for (const k of ["getAllKeys", "openCursor", "openKeyCursor"]) { const f = IDBObjectStore.prototype[k]; IDBObjectStore.prototype[k] = function (...a) { const r = f.apply(this, a); if (n > 0) { n--; window.missed = (window.missed || 0) + 1; this.transaction.abort(); } return r; }; } });
  await reload(p); await wait(p, 40000); eq(await p.evaluate(() => window.missed), 2, "読めなかった回数（試験の前提）"); const s = await one(p); eq([col(s), !!s.pullTo, !!s.lost], [up(5), false, false], "記録"); eq((await G(p)).done, [ID], "受け取り完了の知らせ"); eq(p.errs, [], "JSエラー"); });
test("【指摘3】待機情報のある記録を、起動したときに1回だけ読めず、iPhone の返事も遅い → 途中保存として閉じずに、待機情報の「停止した時刻」で確定する", async (b, u) => {
  const p = await v2(b, u, { put: 1e6 }); await ends(p, false); await p.evaluate(() => { G.recs = {}; }); const m = await one(p); yes(m.live && !m.stopped, "途中保存だけになっていない（試験の前提）"); await p.addInitScript(() => { window.fail.get = 1; G.hold = true; }); await reload(p); await run(p, 8000); eq(await p.evaluate(() => fail.get), 0, "読めなかった回数（試験の前提）");
  await p.evaluate(() => { G.hold = false; answer(); }); await wait(p, 17000); const s = await one(p); eq([col(s).length, s.stopped, !!s.lost, !!s.live, !!s.pullTo], [10, p.t0 + 9120, true, false, false], "記録"); eq((await G(p)).done.length, 1, "受け取り完了の知らせ"); eq(p.errs, [], "JSエラー"); });

// ---- 指摘4：未確定の同じ値が届いても、切断の照合待ちは残る ----
// A だけ 8.30 秒に切断・新しい実測なし。切断を知らないまま確定し（9秒は仮の168）、そこへ別の版が合流してから、切断の知らせが届く
async function p4(b, u, make, o = {}) {
  const p = await v2(b, u, o); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await lateCut(p); await sync(p, 3); const s = await one(p); eq(col(s)[9], o.want0 ?? 168, "仮の値（試験の前提）");
  const { guess, mix, kept, ...x } = s, row = (v) => ({ ...x.hr, "ble:A": [...col(x).slice(0, 9), v] }); for (const m of [].concat(make(x, row, s))) { await p.evaluate((s) => file(s), m); await sync(p, 4); } return p;
}
const late4 = async (p) => { await tell(p); await run(p, 4000); await sync(p, 6); };
const V4 = {
  "一部なし・停止の印あり": (x) => ({ ...x, lost: true, updatedAt: x.updatedAt + 2000 }), "一部なし・停止の印なし": (x) => ({ ...x, stopped: undefined, lost: true, updatedAt: x.updatedAt + 2000 }), "前の版（印なし）": (x) => ({ ...x, stopped: undefined, updatedAt: x.updatedAt + 2000 }),
};
for (const [n, f] of Object.entries(V4)) for (const re of [0, 1]) test(`【指摘4】同じ168の未確定の版（${n}）が先に合流${re ? "・再起動" : ""} → そのあとの切断の知らせで A は空欄、B は128`, async (b, u) => {
  const p = await p4(b, u, f); if (re) { await reload(p, { cuts: false }); await sync(p, 3); } await late4(p); const s = await one(p); eq([col(s)[8], col(s)[9], col(s, "B")[9], (s.guess || []).filter((h) => h.k === "ble:A")], [167, null, 128, []], "手元"); eq((await lives(p, s.id)).map((q) => [col(q)[9], col(q, "B")[9]]), [[null, 128]], "iCloud"); eq(await p.evaluate(() => localStorage["hrTeamMonitor.cutFixes.v1"] || "[]"), "[]", "直す予定の残り"); await quiet(p);
  await p.evaluate((s) => file(s), { ...f(s), hr: { ...s.hr, "ble:A": [...col(s).slice(0, 9), 168] }, mix: undefined, cut: undefined, updatedAt: s.updatedAt + 9000 }); await sync(p, 6); eq(col(await one(p))[9], null, "あとから、同じ未確定の168がもう一度届いた"); await quiet(p); });
for (const [n, v] of [["155", 155], ["同じ168", 168]]) for (const when of ["前", "あと"]) test(`【指摘4】切断の知らせの${when}に、確定した${n}の版が届く → ${v}を残す`, async (b, u) => {
  const mk = (x, row) => ({ ...x, hr: row(v), stopped: x.stopped, updatedAt: x.updatedAt + 2000 }), p = await p4(b, u, when === "前" ? mk : () => []); await late4(p); if (when === "あと") { const { guess, mix, kept, cut, lost, ...x } = await one(p); await p.evaluate((s) => file(s), { ...x, hr: { ...x.hr, "ble:A": [...col(x).slice(0, 9), v] }, updatedAt: x.updatedAt + 9000 }); await sync(p, 6); } const s = await one(p); eq([col(s)[9], col(s, "B")[9]], [v, 128], "手元"); await sync(p, 4); eq((await lives(p, s.id)).map((q) => col(q)[9]), [v], "iCloud"); await quiet(p); });
for (const [n, v] of [["155", 155], ["同じ168", 168]]) test(`【指摘4】確定した${n}の版が合流したあと、iCloud の同期をオフにしてから切断の知らせが届く（iCloud から読み直せない）→ ${v}を残す`, async (b, u) => {
  const p = await p4(b, u, (x, row) => ({ ...x, hr: row(v), stopped: x.stopped, updatedAt: x.updatedAt + 2000 })); await toggle(p); await tell(p); await run(p, 9000); eq([col(await one(p))[9], col(await one(p), "B")[9]], [v, 128], "手元"); await reload(p); eq(col(await one(p))[9], v, "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘4】切断の照合待ちの記録が、ほかの端末で「消してからバックアップで戻した」版に丸ごと置きかわっても、あとから切断の知らせが届けば、使い回しの168は空欄になる", async (b, u) => {
  const p = await p4(b, u, () => []), s = await one(p), { guess, kept, ...x } = s; yes((guess || []).some((h) => h.k === "ble:A"), "照合待ちでない（試験の前提）"); await p.evaluate(([id, d, v]) => { G.files[`${id}__${d}.del`] = ""; file(v); }, [s.id, s.updatedAt + 1000, { ...x, memo: "戻した記録", updatedAt: s.updatedAt + 5000 }]); await sync(p, 6);
  const r = await one(p); eq([r.memo, col(r)[9]], ["戻した記録", 168], "置きかわった記録（試験の前提）"); await late4(p); await run(p, 3500); await sync(p, 6); const e = await one(p), w = [167, null, 128, "戻した記録"], v = (q) => [col(q)[8], col(q)[9], col(q, "B")[9], q.memo]; eq(v(e), w, "切断の知らせのあと"); eq((await lives(p, s.id)).map(v), [w], "iCloud"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘4】未確定の168と155が食い違い、155の版を原本として iCloud に残していた → 168が使い回しだと分かったら、155の版を読み直して使う（空欄のままにしない）", async (b, u) => {
  const p = await p4(b, u, (x, row, s) => ({ ...x, hr: row(155), mix: s.mix, updatedAt: x.updatedAt + 2000 })); await run(p, 3500); await sync(p, 6); const v = (s) => [col(s)[8], col(s)[9], col(s, "B")[9]]; eq(v(await one(p)), [167, 168, 128], "切断を知らない間（試験の前提）"); yes((await lives(p, (await one(p)).id)).some((q) => col(q)[9] === 155), "155の原本が iCloud にない（試験の前提）");
  await late4(p); await run(p, 3500); await sync(p, 6); eq(v(await one(p)), [167, 155, 128], "手元"); await run(p, 3500); await sync(p, 6); yes((await lives(p, (await one(p)).id)).some((q) => J(v(q)) === J([167, 155, 128])), "iCloud"); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘4】別の版の末尾が空欄なら、切断の知らせで空欄になる", async (b, u) => { const p = await p4(b, u, (x, row) => ({ ...x, hr: row(null), lost: true, updatedAt: x.updatedAt + 2000 })); await late4(p); const s = await one(p); eq([col(s)[9], col(s, "B")[9]], [null, 128], "手元"); });
test("【指摘4】接続が続いていれば、未確定の同じ168が合流しても168のまま", async (b, u) => { const p = await p4(b, u, V4["一部なし・停止の印なし"], { keep: 1 }); await late4(p); eq(col(await one(p))[9], 168, "手元"); });
test("【指摘4】再接続のあとに測った同じ168は、未確定の版が合流しても、切断の知らせのあとも残る", async (b, u) => { const p = await p4(b, u, V4["一部なし・停止の印なし"], { real: [[9110, 168]] }); await late4(p); eq(col(await one(p))[9], 168, "手元"); });
for (const k of [1, 3, 10]) test(`【指摘4】未確定の同じ168が合流したあと、直した内容の保存に${k}回失敗 → やり直して空欄になる`, async (b, u) => { const p = await p4(b, u, V4["一部なし・停止の印あり"]); await p.evaluate((k) => { fail.put = k; }, k); await late4(p); await wait(p, 45000); await sync(p, 6); const s = await one(p); eq([col(s)[9], col(s, "B")[9]], [null, 128], "手元"); await quiet(p); });
test("【指摘4】空欄にしたあとの記録をバックアップから別の端末に戻しても、あとから届く未確定の168（前の版・一部なし）では埋まらない。バックアップにも使い回しの印が入る", async (b, u) => {
  const p = await p4(b, u, V4["一部なし・停止の印なし"]); await late4(p); const [s] = await lives(p, (await one(p)).id); eq([col(s)[9], s.cut], [null, { "ble:A": [[9, 168]] }], "iCloud"); const q = await boot(b, u); await restore(q, [s]); const r = await one(q); eq([col(r)[9], r.cut], [null, { "ble:A": [[9, 168]] }], "戻した記録");
  const { stopped, mix, cut, lost, noteAt, noteTag, memoAt, memoTag, memoUp, memoOld, phLog, ...x } = s, row = { ...x.hr, "ble:A": [...col(x).slice(0, 9), 168] }; await q.evaluate((l) => l.forEach(file), [{ ...x, hr: row, updatedAt: x.updatedAt + 2000 }, { ...x, hr: row, lost: true, updatedAt: x.updatedAt + 3000 }]); await cloudOn(q); await sync(q, 10); eq([col(await one(q))[9], col(await one(q), "B")[9]], [null, 128], "手元"); eq((await lives(q, s.id)).filter((x) => x.cut).map((x) => col(x)[9]), [null], "iCloud の統合版"); await run(q, 3500); await quiet(q); });
test("【指摘4】経過時間がマイナスから始まるバックアップ（読むときに0秒へそろえる）でも、使い回しの印の秒がいっしょに動き、あとから届く未確定の168で埋まらない", async (b, u) => {
  const x = { ...rec({ A: [155, null, 112, 113], B: Array(4).fill(128) }), t: [-2, -1, 0, 1], lost: true, cut: { "ble:A": [[-1, 168]] } }, p = await boot(b, u); await restore(p, [x]); const s = await one(p); eq([s.t, col(s), s.cut], [[0, 1, 2, 3], [155, null, 112, 113], { "ble:A": [[1, 168]] }], "戻した記録の秒・心拍・使い回しの印");
  await p.evaluate((s) => file(s), { ...rec({ A: [155, 168, 112, 113], B: Array(4).fill(128) }), lost: true, updatedAt: x.updatedAt + 3000 }); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 4); const e = await one(p); eq([col(e), col(e, "B")], [[155, null, 112, 113], Array(4).fill(128)], "未確定の168が届いたあと"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
for (const n of [2, 3, 4]) test(`【指摘4】${n}台：未確定の168を持つ端末が混ざっていても、切断を知った端末の空欄に全部がそろい、168は戻らない`, async (b, u) => {
  const p = await p4(b, u, V4["前の版（印なし）"]), s0 = await one(p), ps = [p], old = { ...V4["前の版（印なし）"](s0), guess: undefined, mix: undefined }; ps.files = await p.evaluate(() => G.files); for (let i = 1; i < n; i++) { const q = await boot(b, u, { db: [{ ...old, updatedAt: s0.updatedAt + i * 777, ...(i === 2 ? { lost: true } : {}) }] }); await q.clock.runFor(i * 40000); await q.evaluate(() => { G.strict = true; }); await toggle(q); ps.push(q); }
  await p.evaluate(() => { G.strict = true; }); await swap(ps, 3, 700); await tell(p); await run(p, 4000); await swap(ps, 7, 1500); for (const q of ps) { const s = await one(q); eq([col(s)[8], col(s)[9], col(s, "B")[9]], [167, null, 128], "手元"); } await steady(ps); });

// ---- 指摘5：前の版で写真を足した時刻を、文を直した時刻と取り違えない ----
const tagText = (t) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909); return 4294967296 * (2097151 & b) + (a >>> 0); };
const newMemo = (memo, at, ups = [], o = {}) => { const s = { ...full, memo, memoAt: ID + at, memoTag: tagText(memo), memoUp: ups.map(tagText), noteAt: ID + at, updatedAt: ID + at, ...o }; return { ...s, noteTag: tagText(`${memo}|${(s.photos || []).map((p) => String(p).length)}`) }; };
const oldMemo = (memo, at, o = {}) => ({ ...full, memo, updatedAt: ID + at, ...o });   // 前の版：文だけの時刻がない
const perms = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => perms([...l.slice(0, i), ...l.slice(i + 1)]).map((r) => [x, ...r])));
async function p5(b, u, V, order, want, n, o = {}) {
  const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (const k of order) { await p.evaluate((s) => file(s), V[k]); await sync(p, 5); if (o.re) await reload(p, { strict: true }); }
  await run(p, 3500); await sync(p, 5); const s = await one(p); eq([h63(s), s.memo || "", nPh(s)], ["63行", want, n], "手元 " + order); eq((await lives(p)).map((x) => [h63(x), x.memo || "", nPh(x)]), [["63行", want, n]], "iCloud " + order); await quiet(p); eq(p.errs, [], "JSエラー"); return s;
}
const V5 = { A: newMemo("mid", 67000, ["before"]), B: oldMemo("before", 75200, { photos: [PNG] }), C: newMemo("", 70200, ["mid", "before"]) };
for (const o of perms(["A", "B", "C"])) for (const re of [0, 1]) test(`【指摘5】「mid」に直した版A・前の版で写真だけ足した版B・文を消した版C が ${o.join("→")} の順に届く${re ? "（1つごとに再起動）" : ""} → 文は空のまま、写真は1枚`, (b, u) => p5(b, u, V5, o, "", 1, { re }));
test("【指摘5】画面で直して消した本物の版でも、6通りの順番で、消した文が戻らない", async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("before", 63000)] }); await open(p); await write7(p, "mid"); const A = await one(p); await p.clock.runFor(3200); await write7(p, ""); const C = await one(p), V = { A, C, B: { ...oldMemo("before", 0, { photos: [PNG] }), updatedAt: C.updatedAt + 5000 } }; for (const o of perms(["A", "B", "C"])) await p5(b, u, V, o, "", 1); });
const V5b = { A: newMemo("mid", 67000, ["before"]), B: oldMemo("mid", 75200, { photos: [PNG] }), C: newMemo("", 70200, ["mid", "before"]) };
for (const o of perms(["A", "B", "C"])) test(`【指摘5】前の版が「mid」のまま写真を足した（${o.join("→")}）→ 消した文は戻らない`, (b, u) => p5(b, u, V5b, o, "", 1));
const V5c = { A: newMemo("mid", 67000, ["before"]), B: oldMemo("before", 75200, { photos: [PNG] }), C: newMemo("", 70200, ["mid", "before"]), D: newMemo("別の端末の文", 72000, ["before"]) };
for (const k of ["A", "B", "C", "D"]) test(`【指摘5】さらに別の端末で書いた文も入れた4つの版（はじめが${k}の6通りの順番）→ すべて同じ文・写真1枚になり、消した文は戻らない`, async (b, u) => { for (const o of perms(["A", "B", "C", "D"])) if (o[0] === k) await p5(b, u, V5c, o, "別の端末の文", 1); });
const V5d = { A: newMemo("", 70000, ["x"]), B: oldMemo("", 80000, { photos: [PNG] }), D: newMemo("文", 75000, ["はじめ"]) };
test("【指摘5】消した版と同じ「文なし」のまま前の版で写真を足しても、そのあいだに別の端末で書いた文は、どの順番でも残る", async (b, u) => { for (const o of perms(["A", "B", "D"])) await p5(b, u, V5d, o, "文", 1); });
test("【指摘5】同じ文・同じ時刻でも、書きかえる前の文の記録がちがう版は、同じものとして片づけない", async (b, u) => { const X = newMemo("", 70200, ["mid", "before"]), Y = newMemo("", 70200, [], { updatedAt: ID + 71200 }); for (const o of [["X", "Y", "B"], ["Y", "X", "B"], ["B", "Y", "X"], ["B", "X", "Y"]]) await p5(b, u, { X, Y, B: V5.B }, o, "", 1); });
test("【指摘5】前の版どうし（文だけの時刻がない）は、これまでどおり新しいほうの文・写真は両方", async (b, u) => { for (const o of [["P", "Q"], ["Q", "P"]]) await p5(b, u, { P: oldMemo("古い文", 67000, { photos: [PNG] }), Q: oldMemo("新しい文", 71000) }, o, "新しい文", 1); });
test("【指摘5】そろえた記録をバックアップから戻しても、消した文は戻らない（同じ版がもう一度届いても）", async (b, u) => { const s = await p5(b, u, V5, ["A", "B", "C"], "", 1), q = await boot(b, u); await restore(q, [s]); await q.evaluate((l) => l.forEach(file), [V5.B, V5.A]); await cloudOn(q); await sync(q, 10); const r = await one(q); eq([r.memo || "", nPh(r)], ["", 1], "戻した記録"); await run(q, 3500); await quiet(q); });
test("【指摘5】2台で続けて使っても（消したあと写真を足す・書き直す）、同じ内容になり、送り続けない", async (b, u) => { const ps = await v7(b, u); await on7(ps); await write7(ps[0], "mid"); await swap(ps, 4, 500); await write7(ps[0], ""); await addPic(ps[1], 0); await swap(ps, 8, 500); await is7(ps, "", 1); await write7(ps[1], "mid"); await swap(ps, 8, 500); await is7(ps, "mid", 1); });

// ---- 指摘5（2回目の見直し）：文の時刻を、文を直していない操作で進めない ----
// 前の版の記録（文の時刻がない）に、新しい版で写真を足した・書いて元に戻しただけ：文の時刻は元のまま。もっとあとに別の端末で書いた文が、本文に残る
const act5 = { "写真を足した": (p) => addPic(p, 0), "書いて元に戻した": async (p) => { const t = (await one(p)).memo || ""; await type(p, t + "あ"); await type(p, t); await blur(p); await run(p, 600); } };
for (const k in act5) for (const mine of ["", "古い文"]) test(`【指摘5】前の版の記録（文「${mine}」）に新しい版で${k} → 文の時刻は進まず、その前に別の端末で書いた文が本文に残る（再起動・もう1台でも同じ）`, async (b, u) => {
  const n = k === "写真を足した" ? 1 : 0, p = await boot(b, u, { db: [oldMemo(mine, 64000)] }); await open(p); await act5[k](p); await run(p, 600); await p.evaluate((s) => file(s), newMemo("別の端末の文", 3000000, ["その前の文"]));
  await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6); const want = ["別の端末の文", n]; let s = await one(p); eq([s.memo, nPh(s)], want, "手元"); eq((await lives(p)).map((x) => [x.memo, nPh(x)]), [want], "iCloud"); await quiet(p);
  await reload(p, { strict: true }); await sync(p, 4); s = await one(p); eq([s.memo, nPh(s)], want, "再起動のあと"); const q = await boot(b, u, { db: [oldMemo(mine, 64000)], files: (await lives(p)) }); await cloudOn(q); await sync(q, 6); s = await one(q); eq([s.memo, nPh(s)], want, "もう1台"); eq([...p.errs, ...q.errs], [], "JSエラー"); });
for (const k in act5) test(`【指摘5】前の版の記録に新しい版で${k}あとでも、それより前に別の端末で文を消していれば、消したまま`, async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("古い文", 64000)] }); await open(p); await act5[k](p); await run(p, 600); await p.evaluate((s) => file(s), newMemo("", 3000000, ["古い文"])); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  eq((await one(p)).memo || "", "", "手元"); eq((await lives(p)).map((x) => x.memo || ""), [""], "iCloud"); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo || "", "", "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】ほかの端末で「書いて元に戻しただけ」の版を合わせても、文の時刻は進まない（そのあとに届く、別の端末の文が本文に残る）", async (b, u) => {
  const x = { ...oldMemo("古い文", 3400000), memoAt: ID + 64000, memoTag: tagText("古い文"), memoEst: true, noteAt: ID + 3400000, noteTag: tagText("古い文|") }, p = await boot(b, u, { db: [oldMemo("古い文", 64000)], files: [x] });
  await cloudOn(p); await sync(p, 6); await p.evaluate((s) => file(s), newMemo("別の端末の文", 3000000, ["その前の文"])); await sync(p, 6); await run(p, 3500); await sync(p, 6); eq((await one(p)).memo, "別の端末の文", "手元"); eq((await lives(p)).map((s) => s.memo), ["別の端末の文"], "iCloud"); await quiet(p); eq(p.errs, [], "JSエラー"); });
// 前の版の記録（版の時刻 3400000）に、新しい版で写真を足した版 x：文の時刻は「推測」。別の端末で文を書きかえた版 y（3000000）より、推測の時刻のほうが新しい
for (const via of ["iCloud", "バックアップ"]) test(`【指摘5】「文の時刻は推測」という印は、${via}を通っても残る → 推測の時刻のほうが新しくても、書きかえる前の文は戻らない`, async (b, u) => {
  const was = "書きかえる前の文", x = { ...oldMemo(was, 3500000, { photos: [PNG] }), memoAt: ID + 3400000, memoTag: tagText(was), memoEst: true, noteAt: ID + 3500000, noteTag: tagText(`${was}|${PNG.length}`) }, y = newMemo("書きかえたあとの文", 3000000, [was]), want = ["書きかえたあとの文", 1];
  const p = await boot(b, u, { files: via === "iCloud" ? [x, y] : [y] }); if (via !== "iCloud") await restore(p, [x]); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const s = await one(p); eq([s.memo, nPh(s)], want, "手元"); eq((await lives(p)).map((q) => [q.memo, nPh(q)]), [want], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo, want[0], "再起動のあと"); eq(p.errs, [], "JSエラー"); });
// 文だけが別のアプリで直され、時刻と印（memoAt・memoTag）が直す前の文のまま残っている記録
const staleMemo = (memo, was, at, now, o = {}) => ({ ...full, memo, memoAt: ID + at, memoTag: tagText(was), noteAt: ID + at, noteTag: tagText(`${was}|${(o.photos || []).map((p) => String(p).length)}`), updatedAt: ID + now, ...o });
for (const [n, back] of [["文なし", ""], ["前の文", "前の文"]]) for (const est of [0, 1]) for (const on of [0, 1])
  test(`【指摘5】印が「${n}」のまま、文が「あとの文」に変わっている記録（${est ? "推測の時刻" : "確かな時刻"}・同期${on ? "あり" : "なし"}）→ 画面で「${back}」に戻すと、そのまま残る`, async (b, u) => {
    const s = staleMemo("あとの文", back, 64000, 70000, { photos: [PNG], ...(est ? { memoEst: true } : {}) }), p = await boot(b, u, { db: [s], files: on ? [s] : [] }); if (on) { await cloudOn(p); await sync(p, 4); }
    await open(p); await write7(p, back); await run(p, 600); eq((await one(p)).memo || "", back, "直した直後の文"); eq(await p.evaluate(() => document.querySelector("#memoText")?.value), back, "画面の文");
    if (on) { await run(p, 3500); await sync(p, 6); eq((await one(p)).memo || "", back, "同期のあとの文"); eq((await lives(p)).map((x) => x.memo || ""), [back], "iCloud の文"); await quiet(p); }
    await reload(p, { strict: true }); await run(p, 500); eq((await one(p)).memo || "", back, "再起動のあとの文"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】印が「文なし」のまま、文が「あとの文」に変わっている記録 → 画面で文を消したあとに、前の版のアプリが「あとの文」のまま写真を足した版が届いても、消した文は戻らない", async (b, u) => {
  const p = await boot(b, u, { db: [staleMemo("あとの文", "", 64000, 70000)] }); await p.evaluate(() => { G.strict = true; }); await open(p); await write7(p, ""); await run(p, 600); const t = (await one(p)).updatedAt; await p.evaluate((s) => file(s), { ...oldMemo("あとの文", 0, { photos: [PNG] }), updatedAt: t + 60000 }); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const s = await one(p); eq([s.memo || "", nPh(s)], ["", 1], "手元"); eq((await lives(p)).map((x) => [x.memo || "", nPh(x)]), [["", 1]], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo || "", "", "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】前の版の記録に写真を足し、文を「mid」に直してから、はじめと同じ文に書き直した → いちばん新しい文なので、その前に別の端末で書いた文が届いても、本文に残る（別の端末の文は控えに残る）", async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("はじめの文", 64000)] }); await p.evaluate(() => { G.strict = true; }); await open(p); await addPic(p, 0); await run(p, 600); await write7(p, "mid"); await p.clock.runFor(3200); await write7(p, "はじめの文"); await run(p, 600); await p.evaluate((s) => file(s), newMemo("別の端末の文", 3000000, ["その前の文"])); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const w = ["はじめの文", 1, ["別の端末の文"]], v = (x) => [x.memo, nPh(x), (x.memoOld || []).map((q) => q[1]).filter((q) => q === "別の端末の文")]; eq(v(await one(p)), w, "手元"); eq((await lives(p)).map(v), [w], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq(v(await one(p)), w, "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】同じ文・同じ時刻で、その時刻が確かかどうかだけがちがう版を受け取っても、確かなほうを受けつぐ → そのファイルがなくなり、書き直す前の版が届いても、書き直した文が残る", async (b, u) => {
  const q = newMemo("書き直した文", 70000), p = await boot(b, u, { db: [oldMemo("書き直した文", 70000)], files: [q] }); await cloudOn(p); await sync(p, 6); await p.evaluate(([n, s]) => { delete G.files[n]; file(s); }, [fname(q), newMemo("別の文", 68000, ["書き直した文"])]); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  eq((await one(p)).memo, "書き直した文", "手元"); eq((await lives(p)).map((x) => x.memo), ["書き直した文"], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo, "書き直した文", "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】メモの時刻が、記録の版の時刻より前だと分かっている記録に写真を足す → 文の時刻は前のまま。そのあいだに別の端末で書いた文が、本文に残る", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...oldMemo("古い文", 3400000), noteAt: ID + 64000, noteTag: tagText("古い文|") }] }); await open(p); await addPic(p, 0); await run(p, 600); await p.evaluate((s) => file(s), newMemo("別の端末の文", 3000000, ["その前の文"])); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const w = ["別の端末の文", 1], s = await one(p); eq([s.memo, nPh(s)], w, "手元"); eq((await lives(p)).map((x) => [x.memo, nPh(x)]), [w], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo, w[0], "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】前の版のアプリで写真を足した記録に、この端末でも写真を足す → その前にほかの端末で消していた文は戻らない（写真は2枚とも残る）", async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("mid", 64000, { photos: [PNG] })] }); await open(p); await addPic(p, 0); await run(p, 600); await p.evaluate((s) => file(s), newMemo("", 60000, ["mid"])); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const v = (s) => [s.memo || "", nPh(s)]; eq(v(await one(p)), ["", 2], "手元"); eq((await lives(p)).map(v), [["", 2]], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq(v(await one(p)), ["", 2], "再起動のあと"); eq(p.errs, [], "JSエラー"); });
test("【指摘5】前の版の記録に写真を足した保存が失敗し、下書きから戻ったあとでも、その前にほかの端末で消していた文は戻らない（写真は残る）", async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("mid", 64000)] }); await open(p); await p.evaluate(() => { fail.get = 1e6; }); await addPic(p, 0); await run(p, 720); eq(nPh((await db(p))[0]), 0, "保存できてしまった（試験の前提）");
  await reload(p); await run(p, 12000); eq(nPh(await one(p)), 1, "下書きの写真"); await p.evaluate((s) => file(s), newMemo("", 60000, ["mid"])); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6);
  const v = (s) => [s.memo || "", nPh(s)]; eq(v(await one(p)), ["", 1], "手元"); eq((await lives(p)).map(v), [["", 1]], "iCloud"); await quiet(p); await reload(p, { strict: true }); await sync(p, 4); eq(v(await one(p)), ["", 1], "再起動のあと"); eq(p.errs, [], "JSエラー"); });
// 写真を足した端末の版（add）→ 前の版のアプリが受け取って、文を直した版（old：足した時刻の記録が捨てられている）→ それを見て、写真を消す。消す端末の時計が、足した端末より遅れていても、消した写真は戻らない
for (const late of [0, 20000]) test(`【指摘5】前の版のアプリを通って、足した時刻が分からなくなった写真を${late ? "、時計が20秒遅れた端末で" : ""}消す → 足した端末の版があとから届いても、戻らない（再起動・もう1台でも同じ）`, async (b, u) => {
  const at = NOW - 60000 + late * 4, add = { ...newMemo("", at - ID, [], { photos: [PNG], phLog: { [tagText(PNG).toString(36)]: at } }) }, old = { ...full, memo: "前の版で直した文", photos: [PNG], updatedAt: at + 1000 }, want = ["前の版で直した文", 0], is = async (p, w) => { const s = await one(p); eq([s.memo, nPh(s)], want, w); };
  const p = await boot(b, u, { db: [old], files: [old] }); await cloudOn(p); await sync(p, 3); await open(p); await delPic(p); await run(p, 600); await is(p, "消した直後"); await p.evaluate((s) => file(s), add); await sync(p, 6); await run(p, 3500); await sync(p, 6); await is(p, "足した端末の版が届いたあと"); await quiet(p);
  await reload(p, { strict: true }); await sync(p, 4); await is(p, "再起動のあと"); const l = await lives(p); eq(l.map((x) => [x.memo, nPh(x)]), [want], "iCloud"); const q = await boot(b, u, { db: [add], files: [...l, add] }); await cloudOn(q); await sync(q, 6); await run(q, 3500); await sync(q, 4); await is(q, "足した端末"); eq([...p.errs, ...q.errs], [], "JSエラー"); });
// ---- 乱数10・11：まとめる計算だけを、本物の関数で何千通りも試す（tests/merge-models.js）----
for (const [mode, n, ok] of [["", 3000, []], ["skew", 3000, []], ["mix", 2000, ["書きかえた文が戻った", "いちばん新しい文が本文でない"]], ["mix,skew", 2000, ["書きかえた文が戻った", "いちばん新しい文が本文でない"]]])   // 前の版の端末が混ざると、文の時刻と書きかえの記録が捨てられるので、本文の選び方だけは決められないことがある（文そのものは、必ず本文か控えに残る）
  test(`【乱数10】文と写真の${n}通りの順番（${[mode.includes("mix") ? "前の版の端末が1台" : "2〜3台とも新しい版", mode.includes("skew") ? "時計のずれあり" : "時計のずれなし"].join("・")}）→ ${ok.length ? "全部の端末がそろい、文も写真もなくならない" : "いちばん新しい文が本文になり、書きかえた文は戻らず、使わなかった文と写真も残って、そろう"}`, async (b, u) => {
    const p = await (await b.newContext()).newPage(); await p.addInitScript(fake); await p.goto(u + "?model"); const r = await p.evaluate(([n, mode]) => noteModel([1, n, mode]), [n, mode]); for (const k of ok) delete r.stat[k]; eq(r.stat, {}, r.out.filter((x) => Object.keys(r.stat).some((k) => x.includes(k))).join("／")); await p.context().close(); });
for (const [from, to] of [[1, 4000], [4001, 8000], [8001, 12000]]) test(`【乱数11】心拍とメモの、どんな3つの版でも（${from}〜${to}組め）→ 測っていない値・使い回しの値は入らず、使わなかった値は黙って消えず、合わせ合えば必ず同じになる`, async (b, u) => {
  const p = await (await b.newContext()).newPage(); await p.addInitScript(fake); await p.goto(u + "?model"); const r = await p.evaluate((x) => heartModel(x), [from, to]); eq(r.stat, {}, r.out.join("／")); await p.context().close(); });

// ---- 指摘6：読んでいる途中で中身が変わったファイルを、確かめ終わったことにしない ----
const v6m = (p, s, mod) => p.evaluate(([s, n, m]) => { file(s); G.mod[n] = m; }, [s, fname(s), mod]);
async function p6(b, u, o = {}) { const p = await boot(b, u, { db: o.db || [a10], files: [a10] }); await p.evaluate(() => { G.strict = true; G.mod = {}; G.holdGet = true; }); await cloudOn(p); eq((await G(p)).gets.length, 1, "はじめの取得（試験の前提）"); return p; }
const old6r = (p) => p.evaluate(([j, n]) => window.__nativeHR({ type: "cloudItem", name: n, json: j, req: G.reqs[0].req }), [J(a10), fname(a10)]);
const mods = (p) => p.evaluate(() => { const o = G.mod; sessionStorage.mod = JSON.stringify(o); });
const re6 = async (p) => { const m = await p.evaluate(() => G.mod); await reload(p, { strict: true, mod: m }); };
for (const free of [0, 1]) test(`【指摘6】取得の途中で同じ名前の中身が変わり、そのあとで古い返事が届く${free ? "（2回目の要求にはふつうに返事が来る）" : "（2回目の要求の返事は来ないまま）"} → 新しい中身を読み直し、130とメモがそろう`, async (b, u) => {
  const p = await p6(b, u); if (free) await p.evaluate(() => { G.holdGet = false; }); await v6m(p, b10, 2); await sync(p, 3); await old6r(p); await p.evaluate(() => { G.holdGet = false; }); await run(p, 3000); await sync(p, 8); await is10(p); const k = (await G(p)).gets.length; yes(k <= 4, "取得の回数 " + k); await re6(p); await sync(p, 6); await is10(p); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】古い返事だけを受けて再起動しても、新しい中身を読み直す", async (b, u) => { const p = await p6(b, u); await v6m(p, b10, 2); await sync(p, 3); await old6r(p); await run(p, 400); await p.evaluate(() => { G.holdGet = false; }); await re6(p); await sync(p, 8); await is10(p); await quiet(p); });
test("【指摘6】古い返事が先に届き、そのあとの一覧で中身の変更が分かる → 読み直す", async (b, u) => { const p = await p6(b, u); await v6m(p, b10, 2); await p.evaluate(() => { G.holdGet = false; }); await old6r(p); await sync(p, 8); await is10(p); await re6(p); await sync(p, 6); await is10(p); });
test("【指摘6】取得の途中で3回変わり、返事が逆の順番・重複して届いても、最後の中身がそろう", async (b, u) => {
  const p = await p6(b, u), c1 = { ...a10, memo: "一つめ" }, c2 = { ...a10, memo: "二つめ" }; for (const [i, s] of [c1, c2, b10].entries()) { await v6m(p, s, i + 2); await sync(p, 2); } const l = await p.evaluate(() => G.reqs.map((m) => m.req)); await p.evaluate(([l, n, js]) => { G.holdGet = false; for (let k = 0; k < 2; k++) for (let i = l.length - 1; i >= 0; i--) window.__nativeHR({ type: "cloudItem", name: n, json: js[i] ?? js.at(-1), req: l[i] }); }, [l, fname(a10), [a10, c1, c2, b10].map(J)]); await run(p, 3500); await sync(p, 8); await is10(p); await re6(p); await sync(p, 6); await is10(p); await quiet(p); });
test("【指摘6】古い失敗の返事では、新しい要求を取り消さず、間をおいて必ず読み直す", async (b, u) => { const p = await p6(b, u); await v6m(p, b10, 2); await sync(p, 2); await p.evaluate((n) => window.__nativeHR({ type: "cloudItemFailed", name: n, req: G.reqs[0].req }), fname(a10)); await p.evaluate(() => { G.holdGet = false; }); await wait(p, 5000); await sync(p, 6); await is10(p); });
test("【指摘6】画面を読み直したあとに、前の画面が頼んだ古い返事が届いても、新しい中身の確認には使わない", async (b, u) => { const p = await p6(b, u), r = await p.evaluate(() => G.reqs[0].req); await v6m(p, b10, 2); await p.evaluate(() => { sessionStorage.n = 1; }); const m = await p.evaluate(() => G.mod); await reload(p, { strict: true, mod: m, holdGet: true }); await sync(p, 2); await p.evaluate(([j, n, r]) => window.__nativeHR({ type: "cloudItem", name: n, json: j, req: r }), [J(a10), fname(a10), r]); await p.evaluate(() => { G.holdGet = false; }); await run(p, 3500); await sync(p, 8); await is10(p); });
test("【指摘6】取り込み待ちの間に、同じ名前の中身が変わった → 確定したあと、130とメモがそろう", async (b, u) => { const p = await boot(b, u, { db: [{ ...a10, pullTo: ID + 2000, end: ID + 2000, pull: { whole: true, tail: ID + 2000, recent: [], redo: [] } }], files: [a10] }); await p.evaluate((id) => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); G.recs[id] = []; G.log = {}; }, ID); await reload(p, { hold: true, strict: true, mod: {} }); await sync(p, 3); await v6m(p, b10, 2); await sync(p, 3); await p.evaluate(() => { G.hold = false; }); await wait(p, 40000); await sync(p, 8); const s = await one(p); eq([col(s), s.memo], [[171, 168, 155, 130], "新しいメモ"], "手元"); await quiet(p); });

// ---- 指摘6・指摘1（2回目の見直し）：読めなかったとき・こわれていて読めないファイルがあるとき ----
test("【指摘6】読み取りに30回失敗したあとでも、電波が戻ったら、すぐに読んで合わせる", async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [{ ...a10, hr: { "ble:A": [171, 168, 155, 130] }, t: [0, 1, 2, 3], updatedAt: a10.updatedAt + 5000 }] }); await p.evaluate(() => { G.failGet = true; }); await cloudOn(p); for (let i = 0; i < 30; i++) { await sync(p, 1); await p.clock.runFor(2000); }
  await p.evaluate(() => { G.failGet = false; }); await sync(p, 1); await run(p, 400); eq(col(await one(p)), [171, 168, 155, 130], "電波が戻ってすぐの心拍"); });
test("【指摘6】手元の保存が10分続けて失敗し、何度も読み直したあとでも、書けるようになったら1分あまりで合わせ終わる（失敗した分を、読んだ回数に入れない）", async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [b10] }); await p.evaluate(() => { G.strict = true; G.mod = {}; fail.put = 1e9; }); await cloudOn(p); for (let i = 0; i < 40; i++) { await p.evaluate(() => list()); await run(p, 15000); }
  const g = await G(p); yes(g.gets.length > 12, "読み直した回数（試験の前提） " + g.gets.length); eq(col(await one(p)), col(a10), "保存できない間（試験の前提）"); await p.evaluate(() => { fail = {}; }); for (let i = 0; i < 5; i++) { await p.evaluate(() => list()); await run(p, 15000); }
  const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); eq((await lives(p)).map((x) => [col(x), x.memo]), [[col(b10), b10.memo]], "iCloud"); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】返事がなくなり、そのあと一覧も届かないときでも、2分あまりで自分から確かめ直して読む", async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [b10] }); await p.evaluate(() => { G.strict = true; G.holdGet = true; }); await cloudOn(p); await sync(p, 1); eq((await G(p)).gets.length, 1, "はじめの取得"); await p.evaluate(() => { G.holdGet = false; }); await wait(p, 135000); const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); eq((await G(p)).gets.length, 2, "取得の回数"); eq(p.errs, [], "JSエラー"); });
test("【指摘6】こわれた中身への遅い返事が、読める中身に変わったあとに届いても、新しい中身を読むのをやめない（新しいほうの返事はなくなった）", async (b, u) => {
  const n = fname(b10), p = await boot(b, u, { db: [a10] }); await p.evaluate((n) => { G.strict = true; G.holdGet = true; G.files[n] = "{こわれた"; G.mod = { [n]: 1 }; }, n); await cloudOn(p); await sync(p, 1); await p.evaluate(([n, j]) => { G.files[n] = j; G.mod = { [n]: 2 }; }, [n, J(b10)]); await sync(p, 1);
  await p.evaluate((n) => { const { req } = G.reqs[0]; G.holdGet = false; __nativeHR({ type: "cloudItem", name: n, json: "{こわれた", req }); }, n); await wait(p, 135000); await sync(p, 6); await run(p, 3500); await sync(p, 4); const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); eq((await lives(p)).map((x) => [col(x), x.memo]), [[col(b10), b10.memo]], "iCloud"); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】同期をオフにする前に頼んだ分の返事は、もう一度オンにしたあとに遅れて届いても使わない（オンにしたあとに読み直した中身だけを使う）", async (b, u) => {
  const n = fname(b10), p = await boot(b, u, { db: [a10], files: [b10] }); await p.evaluate(() => { G.strict = true; G.holdGet = true; }); await cloudOn(p); await sync(p, 1); await toggle(p); await toggle(p); await sync(p, 1); const r = await p.evaluate(() => G.reqs.map((m) => m.req)); eq(r.length, 2, "要求の数");
  await p.evaluate(([n, j, req]) => __nativeHR({ type: "cloudItem", name: n, json: j, req }), [n, J({ ...b10, memo: "オフにする前に読んだ文" }), r[0]]); await run(p, 200); const s = await one(p); eq([col(s), s.memo || ""], [col(a10), a10.memo || ""], "オフにする前の返事が届いたあと");
  await p.evaluate(() => { G.holdGet = false; }); await reply(p, n, { req: r[1] }); await run(p, 200); await sync(p, 6); await run(p, 3500); await sync(p, 4); const e = await one(p); eq([col(e), e.memo], [col(b10), b10.memo], "読み直したあと"); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】同じ名前の中身が短い間に何度も変わり、間をあけて読むようになったあとでも、1時間読んでいなければ数え直し、次に変わったときから、またすぐに読む", async (b, u) => {
  const n = fname(b10), p = await boot(b, u, { db: [b10], files: [b10] }); await p.evaluate((n) => { G.strict = true; G.mod = { [n]: "1798106400000001-300" }; }, n); await cloudOn(p); await sync(p, 3); const reads = async () => (await G(p)).gets.length; let k = 1;
  const change = async (times) => { const a = await reads(); for (let i = 0; i < times; i++) { await p.evaluate(([n, k]) => { G.mod[n] = `17981064000${String(k).padStart(5, "0")}-300`; }, [n, ++k]); await sync(p, 1); await run(p, 2500); } return (await reads()) - a; };
  const first = await change(16); yes(first >= 8 && first <= 12, `続けて16回変わったときに読んだ回数 ${first}`); for (let i = 0; i < 80; i++) { await p.clock.fastForward(60000); await run(p, 60); } await sync(p, 2); const again = await change(6); yes(again >= 6, `1時間あまりたって、また6回変わったときに読んだ回数 ${again}`); const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); eq(p.errs, [], "JSエラー"); });
test("【指摘6】メモを書いている間に一覧が30回届いても、書き終わったらすぐに、ほかの端末の新しいメモと心拍を入れる（どちらの文も残る）", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...a10, memo: "はじめ" }] }); await open(p); await type(p, "書きかけ"); await p.evaluate((s) => file(s), { ...b10, updatedAt: b10.updatedAt + 5000 }); await cloudOn(p); for (let i = 0; i < 30; i++) { await sync(p, 1); await p.clock.runFor(300); }
  await blur(p); await run(p, 1500); const s = await one(p); eq([col(s), s.memo, (s.memoOld || []).map((x) => x[1])], [[171, 168, 155, 130], "書きかけ", ["新しいメモ"]], "書き終わってすぐ"); await run(p, 3500); await sync(p, 6); await quiet(p); });
const BAD = "{こわれている", okFiles = (g) => Object.entries(g.files).filter(([n, j]) => n.endsWith(".json") && j !== BAD).map(([n]) => n), rBody = rec({ A: [168, 114, 112] }, { ...done, end: ID + 62200, updatedAt: ID + 70000 }), rKept = rec({ A: [155, 114] }, { ...done, end: ID + 62200, updatedAt: ID + 64000 });
// 返事が届いてから、手元に合わせるまでの間（保存先の順番待ち）：slow6 は、保存先をほかの処理が使っていて、読み書きが待たされている状態
const slow6 = (p) => p.evaluate(() => new Promise((ok) => { const q = indexedDB.open("hrTeamMonitor", 1); q.onsuccess = () => { const t = q.result.transaction("sessions", "readwrite"), o = t.objectStore("sessions"), spin = () => { if (window.slow) o.count().onsuccess = spin; }; window.slow = true; spin(); t.oncomplete = () => q.result.close(); ok(); }; }));
test("【指摘6】返事が届いたあと、手元に合わせる前に、同じ名前の中身がもう一度変わった → 届いていた155の原本も、あとの140の原本も、手元の168も残る", async (b, u) => {
  const v155 = rKept, v140 = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [rBody], files: [v155] }); await p.evaluate((n) => { G.strict = true; G.holdGet = true; G.mod = { [n]: 1 }; }, fname(v155)); await cloudOn(p); eq((await G(p)).gets.length, 1, "はじめの取得（試験の前提）");
  await slow6(p); await p.evaluate(([j, n]) => { window.__nativeHR({ type: "cloudItem", name: n, json: j, req: G.reqs[0].req }); }, [J(v155), fname(v155)]); await v6m(p, v140, 2); await p.evaluate(() => { list(); G.holdGet = false; window.slow = false; }); await run(p, 3500); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept], [[168, 114, 112], undefined], "手元"); await quiet(p); await re6(p); await sync(p, 6); eq((await hs(p)).length, 3, "再起動のあとの版の数"); eq(p.errs, [], "JSエラー"); });
test("【指摘6】停止した記録の取り込み待ちの間に、受け取ってあった155の版が、同じ名前のまま140に変わった → 確定したあと、155の原本も、140の原本も、手元の168も残る", async (b, u) => {
  const v155 = rKept, v140 = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [{ ...rec({ A: [168, 114, 112] }, { end: ID + 2000, updatedAt: ID + 70000 }), pullTo: ID + 2000, pull: { whole: true, tail: ID + 2000, recent: [], redo: [] } }], files: [v155] }); await p.evaluate((id) => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); G.recs[id] = []; G.log = {}; }, ID);
  await reload(p, { hold: true, strict: true, mod: { [fname(v155)]: 1 } }); await sync(p, 3); eq((await G(p)).gets.length, 1, "はじめの取得（試験の前提）"); await v6m(p, v140, 2); await sync(p, 3); eq((await G(p)).gets.length, 2, "変わったあとの取得（試験の前提）"); yes((await one(p)).pullTo, "取り込み待ちでない（試験の前提）"); await p.evaluate(() => { G.hold = false; }); await wait(p, 40000); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept, s.pullTo], [[168, 114, 112], undefined, undefined], "手元"); await quiet(p); eq(p.errs, [], "JSエラー"); });
for (const re of [0, 1]) test(`【指摘6】停止した記録を確定するとき、待っている間に届いた確定版（155・値が多い）のほうを使っても、手元で確定した140の原本は残る${re ? "（確定の直後に再起動）" : ""}`, async (b, u) => {
  const r155 = rec({ A: [155, 114, 112, 111] }, { end: ID + 63000, stopped: ID + 62200, updatedAt: ID + 71000 }), p = await boot(b, u, { db: [{ ...rec({ A: [140, 114, 112] }, { end: ID + 2000, updatedAt: ID + 70000 }), pullTo: ID + 2000, pull: { whole: true, tail: ID + 2000, recent: [], redo: [] } }], files: [r155] }); await p.evaluate((id) => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); G.recs[id] = []; G.log = {}; }, ID);
  await reload(p, { hold: true, strict: true }); await sync(p, 3); yes((await one(p)).pullTo, "取り込み待ちでない（試験の前提）"); await p.evaluate(() => { G.hold = false; answer(); }); for (let i = 0; i < 40 && (await one(p)).pullTo; i++) await run(p, 1000); if (re) await reload(p, { strict: true }); const s1 = await one(p); yes(!s1.pullTo && col(s1)[0] === 155 && (s1.kept || []).some((x) => col(x)[0] === 140) || (await hs(p)).includes(J([140, 114, 112])), "確定した直後に、140の原本がどこにもない");
  await sync(p, 8); await run(p, 3500); await sync(p, 6); const h = await hs(p); for (const w of [[155, 114, 112, 111], [140, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept, s.pullTo], [[155, 114, 112, 111], undefined, undefined], "手元"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】停止した記録の取り込み待ちの間に、同じ要求への返事が重なって届き、3回目だけ中身が140だった。そのファイルはすぐに片づけられた → 確定したあと、155の原本も、140の原本も、手元の168も残る", async (b, u) => {
  const v155 = rKept, v140 = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [{ ...rec({ A: [168, 114, 112] }, { end: ID + 2000, updatedAt: ID + 70000 }), pullTo: ID + 2000, pull: { whole: true, tail: ID + 2000, recent: [], redo: [] } }], files: [v155] }); await p.evaluate((id) => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); G.recs[id] = []; G.log = {}; }, ID);
  await reload(p, { hold: true, strict: true, mod: { [fname(v155)]: 1 } }); await sync(p, 3); yes((await one(p)).pullTo, "取り込み待ちでない（試験の前提）"); await p.evaluate(([n, x, y]) => { const { req } = G.reqs[0]; for (const json of [x, y]) __nativeHR({ type: "cloudItem", name: n, json, req }); delete G.files[n]; }, [fname(v155), J(v155), J(v140)]); await run(p, 200); await p.evaluate(() => { G.hold = false; }); await wait(p, 40000); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept, s.pullTo], [[168, 114, 112], undefined, undefined], "手元"); await quiet(p); eq(p.errs, [], "JSエラー"); });
for (const [n, how] of [["同じ名前のまま140に変わった", (p, f, x) => v6m(p, x, 2)], ["前の版のアプリの端末に片づけられた", (p, f) => p.evaluate((n) => { delete G.files[n]; }, f)]]) for (const re of [0, 1]) test(`【指摘6】155の版を読んで合わせたあと、本体の送信を確かめ終わる前に、そのファイルが${n}${re ? "・すぐに再起動" : ""} → 155の原本も、手元の168も残る`, async (b, u) => {
  const v155 = rKept, v140 = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [rBody], files: [v155] }); await p.evaluate(([n, m]) => { G.strict = true; G.mod = { [n]: 1 }; G.upNo = [m]; }, [fname(v155), fname(rBody)]); await cloudOn(p); await sync(p, 5); eq([(await G(p)).gets.filter((x) => x === fname(v155)).length >= 1, col(await one(p))], [true, [168, 114, 112]], "読んで合わせた（試験の前提）"); await how(p, fname(v155), v140); if (re) await reload(p, { strict: true, mod: { [fname(v155)]: 2 }, upNo: [fname(rBody)] }); await sync(p, 4); await p.evaluate(() => { G.upNo = []; }); await run(p, 3500); await sync(p, 8); await wait(p, 60000); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], ...(n.includes("140") ? [[140, 114]] : []), [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept], [[168, 114, 112], undefined], "手元"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
for (const fail1 of [0, 1]) test(`【指摘6】同じ名前の中身が変わり、新しい要求の返事が先に${fail1 ? "失敗で" : ""}届き、前に頼んだ155の返事があとから届く → 届いた155の原本も捨てない`, async (b, u) => {
  const v155 = rKept, v140 = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [rBody], files: [v155] }); await p.evaluate((n) => { G.strict = true; G.holdGet = true; G.mod = { [n]: 1 }; }, fname(v155)); await cloudOn(p); await v6m(p, v140, 2); await sync(p, 2); eq((await G(p)).gets.length, 2, "要求の数（試験の前提）");
  const back = (i, s) => p.evaluate(([i, n, j]) => { const req = G.reqs[i].req; window.__nativeHR(j ? { type: "cloudItem", name: n, json: j, req } : { type: "cloudItemFailed", name: n, req }); }, [i, fname(v155), s && J(s)]); await back(1, fail1 ? null : v140); await p.waitForTimeout(40); await back(0, v155); await p.waitForTimeout(40); yes(await someHas(p, [155, 114]), "届いた155の原本がない"); await p.evaluate(() => { G.holdGet = false; }); await run(p, 3500); await sync(p, 6); await wait(p, 60000); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept], [[168, 114, 112], undefined], "手元"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】原本を送る名前に、まだ読めていないファイルがある → 読めるまで、その名前では送らない。読めたら、155の原本は別の名前で送り、もとの140も残る", async (b, u) => {
  const x = { ...rKept, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [{ ...rBody, kept: [rKept] }], files: [x] }); await p.evaluate((n) => { G.strict = true; G.badGet = [n]; }, fname(x)); await cloudOn(p); await sync(p, 4); await run(p, 3500); await sync(p, 4); yes(!(await p.evaluate(() => G.tries || [])).includes(fname(x)), "読めていないファイルと同じ名前で送ろうとした"); yes(await someHas(p, [155, 114]), "155の原本が手元にない");
  await p.evaluate(() => { G.badGet = []; }); await wait(p, 60000); await sync(p, 8); await run(p, 3500); await sync(p, 6); const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept], [[168, 114, 112], undefined], "手元"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】片づける直前（元データを外す保存の途中）に、片づけるはずの古いファイルの中身が140に変わった → 読んでいない140を片づけず、155・140・168がすべて残る", async (b, u) => {
  const old = { ...rBody, hr: { "ble:A": [168, 114] }, t: [0, 1], updatedAt: ID + 60000 }, v140 = { ...old, hr: { "ble:A": [140, 114] } }, p = await boot(b, u, { db: [rKept], files: [rBody, old] }); await p.evaluate((n) => { G.strict = true; G.mod = { [n]: 1 };
    const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, ...a) { const r = put.call(this, v, ...a); if (this.name === "sessions" && window.had && !window.held && !v.kept) { window.held = window.slow = true; const spin = () => { if (window.slow) this.count().onsuccess = spin; }; spin(); } if (v.kept) window.had = true; return r; }; }, fname(old));
  await toggle(p); for (let i = 0; i < 40 && !(await p.evaluate(() => window.held)); i++) await sync(p, 1); yes(await p.evaluate(() => window.held), "元データを外す保存（試験の前提）"); await v6m(p, v140, 2); await p.evaluate(() => list()); await p.waitForTimeout(40); await p.evaluate(() => { window.slow = false; }); await run(p, 1000); await sync(p, 8); await run(p, 3500); await sync(p, 6);
  const h = await hs(p); for (const w of [[155, 114], [140, 114], [168, 114, 112]]) yes(h.includes(J(w)), `${w} の版がない ${h}`); const s = await one(p); eq([col(s), s.kept], [[168, 114, 112], undefined], "手元"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘6】返事が届いて、手元に合わせる順番を待っている間に、前の確認が続きを進めても、同じ中身を二重に頼まない", async (b, u) => {
  const x = { ...b10, updatedAt: b10.updatedAt + 5000 }, p = await boot(b, u, { db: [a10], files: [x] }); await p.evaluate(() => { G.strict = true; G.mod = {}; G.holdGet = true; const get = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = function (...a) { const r = get.apply(this, a), spin = () => { if (window.slow) this.count().onsuccess = spin; }; spin(); return r; }; }); await cloudOn(p); eq((await G(p)).gets.length, 1, "はじめの取得（試験の前提）");
  await p.evaluate(() => { window.slow = true; list(); }); await p.waitForTimeout(80); await p.evaluate(([j, n]) => window.__nativeHR({ type: "cloudItem", name: n, json: j, req: G.reqs[0].req }), [J(x), fname(x)]); await p.waitForTimeout(20); await p.evaluate(() => { window.slow = false; }); await p.waitForTimeout(40); eq((await G(p)).gets.length, 1, "取得の回数");
  await p.evaluate(() => { G.holdGet = false; }); await run(p, 1000); await sync(p, 4); await run(p, 3500); await sync(p, 4); eq((await G(p)).gets.filter((n) => n === fname(x)).length, 1, "そのあとの、同じファイルの取得の回数"); const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); await quiet(p); });
for (const re of [0, 1]) test(`【指摘6】手元と同じ名前のファイルがこわれていて読めない（${re ? "戻した記録" : "ふつうの記録"}）→ 別の名前で1回だけ送り直し、読んで確かめ終わる`, async (b, u) => {
  const s0 = { ...rBody, ...(re ? { back: true } : {}) }, p = await boot(b, u, { db: [s0] }); await p.evaluate(([n, j]) => { G.files[n] = j; G.strict = true; }, [fname(s0), BAD]); await cloudOn(p); await sync(p, 6); await run(p, 3500); await sync(p, 6); await wait(p, 70000); await sync(p, 6);
  const s = await one(p), g = await G(p), l = okFiles(g); eq([l.length, g.puts.length, s.back, col(s)], [1, 1, undefined, [168, 114, 112]], "読めるファイルの数・送った回数・復元の印・手元の心拍"); eq(col(JSON.parse(g.files[l[0]])), [168, 114, 112], "送り直した心拍"); await quiet(p); });
test("【指摘6】こわれたファイルを読んだら、次の一覧を待たずに、手元の記録を別の名前で送る", async (b, u) => {
  const p = await boot(b, u, { db: [rBody] }); await p.evaluate(([n, j]) => { G.files[n] = j; G.strict = true; const f = window.list; let n1 = 0; window.list = () => { if (n1++ < 1) f(); }; document.querySelector("#cloudBtn").click(); }, [fname(rBody), BAD]); await run(p, 1500); const g = await G(p); eq([g.gets.filter((n) => n === fname(rBody)).length, g.puts.length], [1, 1], "取得・送信の回数"); eq(col(JSON.parse(g.files[g.puts[0]])), [168, 114, 112], "送った心拍"); });
test("【指摘6】こわれたファイルが6つ続いても、残りの記録の確認が止まらない", async (b, u) => {
  const l = Array.from({ length: 14 }, (_, i) => ({ ...rec({ A: [90 + i, 91] }), id: ID - i * 1e6, start: ID - i * 1e6, end: ID - i * 1e6 + 1000 })), p = await boot(b, u, { db: l, files: l });
  await p.evaluate(() => { G.strict = true; G.holdGet = true; const f = window.list; let n = 0; window.list = () => { if (n++ < 1) f(); }; document.querySelector("#cloudBtn").click(); }); await run(p, 1000); eq((await G(p)).gets.length, 6, "はじめに読む数");
  await p.evaluate((j) => { G.holdGet = false; for (const m of G.reqs.splice(0)) window.__nativeHR({ type: "cloudItem", name: m.name, json: j, req: m.req }); }, BAD); await run(p, 3000); eq(new Set((await G(p)).gets.filter((n) => l.some((s) => fname(s) === n))).size, 14, "読んだ記録の数"); });
test("【指摘6】手元の記録そのものが読めない形（長すぎるメモ）なら、名前を変えて送り直さず、ファイルが増えない", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...rBody, memo: "あ".repeat(1000001) }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (let i = 0; i < 12; i++) { await sync(p, 3); await wait(p, 130000); } eq(Object.keys((await G(p)).files).length, 1, "ファイルの数"); const s = await one(p); eq([col(s), s.memo.length], [[168, 114, 112], 1000001], "手元の記録"); });
test("【指摘1】こわれていて読めないファイルと同じ名前になる原本も、別の名前で1回だけ送り、確かめ終わる（155の原本と70秒版の両方が残る）", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...rBody, kept: [rKept], back: true }] }); await p.evaluate(([n, j]) => { G.files[n] = j; G.strict = true; }, [fname(rKept), BAD]); await cloudOn(p); for (let i = 0; i < 3; i++) { await sync(p, 10); await run(p, 3500); await sync(p, 4); await wait(p, 40000); }
  const s = await one(p), g = await G(p); eq([s.kept, s.back, g.puts.length], [undefined, undefined, 2], "控え・復元の印・送った回数"); eq(okFiles(g).map((n) => J(col(JSON.parse(g.files[n])))).sort(), [J([155, 114]), J([168, 114, 112])], "iCloud の心拍"); await quiet(p); });
test("【指摘1】残した原本が読めない形（長すぎるメモ）なら、名前を変えて送り直さず、ファイルが増えない（手元の原本は残る）", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...rBody, kept: [{ ...rKept, memo: "あ".repeat(1000001) }], back: true }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (let i = 0; i < 12; i++) { await sync(p, 3); await wait(p, 130000); }
  const s = await one(p); yes(Object.keys((await G(p)).files).length <= 2, "ファイルの数"); eq([s.kept?.length, col(s.kept[0]), s.back], [1, [155, 114], true], "手元の原本"); });

// ---- 指摘7：更新が同じ秒・同じ大きさで、変わったことが一覧に出ない ----
const a59 = { ...a10, hr: { "ble:A": [171, 168, 159] } };
const is7b = async (p) => { const h = await hs(p); yes(h.includes(J([171, 168, 155])) && h.includes(J([171, 168, 159])), "155 と 159 の両方の版が残っていない " + h); const s = await one(p); eq(s.kept, undefined, "控え"); };
const SEC = "1798106400000000-300", FINE = "1798106400123456-300";   // 変更の時刻（100万分の1秒）と大きさ：秒までしか分からないもの／細かく分かるもの
for (const [n, mod] of [["印だけ（1のまま）", 1], ["秒までの時刻", SEC], ["情報なし", undefined]]) for (const re of [0, 1]) if (re === 0 || mod !== undefined) test(`【指摘7】確かめたあと、変更の印（${n}）が同じまま155が159に変わった → ${re ? "再起動のあと" : "しばらくして"}もう一度確かめ、どちらの原本も残す`, async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [a10] }); await p.evaluate(([n, m]) => { G.strict = true; if (m !== undefined) G.mod = { [n]: m }; }, [fname(a10), mod]); await cloudOn(p); await sync(p, 3); eq((await G(p)).gets.length, 1, "はじめの確認"); await p.evaluate((s) => file(s), a59); await sync(p, 3); if (re) await reload(p, { strict: true, ...(mod !== undefined ? { mod: { [fname(a10)]: mod } } : {}) }); else await wait(p, 25000); await sync(p, 6); await run(p, 3500); await sync(p, 6); await is7b(p); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【指摘7】変更の時刻が細かく分かれば、同じ秒・同じ大きさでも、変わったことがすぐ分かる", async (b, u) => { const p = await boot(b, u, { db: [a10], files: [a10] }); await p.evaluate(([n, m]) => { G.strict = true; G.mod = { [n]: m }; }, [fname(a10), FINE]); await cloudOn(p); await sync(p, 3); await p.evaluate(([s, n]) => { file(s); G.mod[n] = "1798106400123457-300"; }, [a59, fname(a59)]); await sync(p, 6); await run(p, 3500); await sync(p, 6); await is7b(p); await quiet(p); });
test("【指摘7】変わっていないとき：細かい時刻なら読み直さず、秒までなら1回だけもう一度確かめる（5分たっても、開き直しても増えない）", async (b, u) => {
  for (const [mod, n] of [[FINE, 12], [SEC, 24]]) { const l = Array.from({ length: 12 }, (_, i) => ({ ...rec({ A: [90 + i, 91] }), id: ID - i * 1e6, start: ID - i * 1e6, end: ID - i * 1e6 + 1000 })), p = await boot(b, u, { db: l, files: l }), m = Object.fromEntries(l.map((s) => [fname(s), mod])); await p.evaluate((m) => { G.mod = m; }, m); await cloudOn(p); await wait(p, 3000); await sync(p, 4); for (let i = 0; i < 6; i++) { await wait(p, 50000); await sync(p, 2); } const g = await G(p); eq([g.gets.length, g.puts.length], [n, 0], "取得・送信の回数 " + mod); await reload(p, { mod: m }); await sync(p, 6); await wait(p, 30000); await sync(p, 3); eq((await G(p)).gets.length, 0, "開き直したあとの取得 " + mod); } });
test("【指摘7】変更の印が届かないときは、確かめ終わったあと、5分たっても自分から一覧や中身を頼まない", async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [a10] }); await p.evaluate(() => { window.asks = 0; const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => { if (m.cmd === "cloudStart") asks++; return f(m); }; }); await cloudOn(p); await sync(p, 3); const n = async () => [await p.evaluate(() => asks), (await G(p)).gets.length], a = await n(); eq(a[1], 1, "はじめの確認"); await wait(p, 300000); eq(await n(), a, "一覧を頼んだ回数・取得の回数"); eq(p.errs, [], "JSエラー"); });
test("【指摘7】確かめ終わった記録も、画面で開いたときと、日をおいて起動したとき（1回に3件まで）に、もう一度確かめる", async (b, u) => {
  const l = Array.from({ length: 12 }, (_, i) => ({ ...rec({ A: [90 + i, 91] }), id: ID - i * 1e6, start: ID - i * 1e6, end: ID - i * 1e6 + 1000 })), p = await boot(b, u, { db: l, files: l }), m = Object.fromEntries(l.map((s) => [fname(s), FINE])); await p.evaluate((m) => { G.mod = m; }, m); await cloudOn(p); await wait(p, 3000); await sync(p, 4); eq((await G(p)).gets.length, 12, "はじめの確認");
  await p.clock.runFor(700000); await p.evaluate((s) => file(s), { ...l[0], hr: { "ble:A": [90, 99] } }); await open(p); await run(p, 300); await sync(p, 6); await run(p, 3500); await sync(p, 4); const h = (await lives(p, l[0].id)).map((x) => J(col(x))); yes(h.includes("[90,91]") && h.includes("[90,99]"), "開いた記録の両方の版 " + h); yes((await G(p)).gets.length <= 16, "取得の回数 " + (await G(p)).gets.length);
  await p.clock.fastForward(2 * DAY); await run(p, 300); await reload(p, { mod: await p.evaluate(() => G.mod) }); await sync(p, 6); const k = (await G(p)).gets.filter((n) => !n.startsWith(l[0].id + "__")).length; eq(k, 3, "日をおいて起動したときの取得"); });

// ---- 指摘1〜7の組み合わせ ----
// 1段ごとにアプリを落とす：復元 → 2つの版を合わせる → 本体と原本を送る → 読み返して確かめる → 守る印と控えを外す → 片づけ。どの段の直前・直後でも、守る印があるうちに届いた前の削除で何も消えず、印がなければ、もう両方とも iCloud にある
for (const del of [1, 0]) test(`【組合せ】復元と同期の、すべての段の直前・直後でアプリを落とす${del ? "・落ちている間に前の削除が届く" : ""} → 155の原本も70秒版も消えず、最後は両方そろう`, async (b, u) => {
  const seen = new Set(); let k = 1, dead = true;
  for (; dead && k < 60; k++) {
    const p = await boot(b, u); await restore(p, [r2a]); await p.evaluate(([s, k]) => { file(s); G.strict = true; window.crash = k; }, [r2b, k]); await cloudOn(p); for (let i = 0; i < 6; i++) { await sync(p, 2); await run(p, 900); }
    dead = await p.evaluate(() => !!window.dead); await p.evaluate(() => keep({ holdList: true })); await p.reload(); await run(p, 100); const s = await one(p), near = [J(col(s)), ...(s.kept || []).map((x) => J(col(x)))], h = await hs(p); seen.add(`${!!s.back}${near.length}${h.length}`);
    if (!s.back) { await both(p, `${k}：印を外したのに `); yes(!s.kept, "印だけ外れた " + k); } else yes(near.includes(J([155, 114])), `${k}：手元に155の原本がない ${near}`);
    const all = near.includes(J([168, 114, 112])) || !del; if (s.back && del) await delFile(p, ID + 75000); await p.evaluate(() => { G.holdList = false; }); await run(p, 3500); await sync(p, 8); await run(p, 3500); await sync(p, 6); const z = await hs(p); yes(z.includes(J([155, 114])) && (!all || z.includes(J([168, 114, 112]))), `${k}：原本がない ${z}`); eq([(await one(p)).back, (await one(p)).kept], [undefined, undefined], "片づけ " + k); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); await p.context().close();
  } yes(k > 6 && !dead, "段の数 " + k); yes(seen.size >= 3 && [...seen].some((x) => x.startsWith("true")) && [...seen].some((x) => x.startsWith("false")), "落とした時機がかたよっている " + [...seen]); });
// 停止したあとの確定も同じように：心拍のファイルがない途中保存（指摘2）と、切断の補正（指摘4）を、1段ごとに落とす
test("【組合せ】途中保存の確定（心拍のファイルなし・切断と停止の時刻だけ）を、すべての段の直前・直後で落とす → 必ず空欄と「一部の心拍なし」になり、控えはそのあとで片づく", async (b, u) => {
  for (let k = 1, dead = true; dead; k++) { const p = await p2(b, u, { crash: k }); await wait(p, 6000); dead = await p.evaluate(() => !!window.dead); const g = await G(p), m = await one(p); if (g.done.length) eq([col(m)[9], !!m.live, !!m.pullTo], [null, false, false], k + "：保存の前に控えを片づけた"); await reload(p, { end: p.t0 + 9120 }); await wait(p, 17000); const s = await one(p); eq([col(s)[8], col(s)[9], col(s, "B")[9], !!s.lost, !!s.live, !!s.pullTo], [167, null, 128, true, false, false], "A・B の9秒 " + k); eq(p.errs, [], "JSエラー"); await p.context().close(); yes(k < 30, "終わらない"); } });
test("【組合せ】遅れて届いた切断の補正を、すべての段の直前・直後で落とす → 必ず A だけ空欄になり、iCloud の未確定の168でも戻らない", async (b, u) => {
  for (let k = 1, dead = true; dead; k++) { const p = await p4(b, u, V4["一部なし・停止の印なし"]); await p.evaluate((k) => { window.crash = k; }, k); await tell(p); await run(p, 4000); await sync(p, 4); dead = await p.evaluate(() => !!window.dead); await reload(p, { cuts: false }); await wait(p, 8000); await tell(p); await run(p, 4000); await sync(p, 6); const s = await one(p); eq([col(s)[9], col(s, "B")[9], s.guess?.some((h) => h.k === "ble:A")], [null, 128, undefined].map((x, i) => (i === 2 ? s.guess ? false : undefined : x)), "A・B の9秒 " + k); eq((await lives(p, s.id)).every((x) => col(x)[9] !== 168 || !x.cut), true, "iCloud " + k); eq(p.errs, [], "JSエラー"); await p.context().close(); yes(k < 40, "終わらない"); } });
test("【組合せ】保存の失敗が10分続く：復元の確認・切断の補正・途中保存の確定が、どれも空きができたあとに正しく終わる（それまで何も失わない）", async (b, u) => {
  const p = await p1(b, u); await p.evaluate(() => { G.upNo = []; fail.put = 1e9; }); await delFile(p, ID + 75000); for (let i = 0; i < 5; i++) { await wait(p, 120000); await sync(p, 1); } const m = await one(p); yes(m.back && m.kept?.length, "失敗している間に、守る印か原本が外れた"); await p.evaluate(() => { fail = {}; }); await sync(p, 3); await run(p, 3500); await sync(p, 8); await both(p); await run(p, 3500); await quiet(p);
  const q = await p4(b, u, V4["一部なし・停止の印なし"]); await q.evaluate(() => { fail.put = 1e9; }); await late4(q); await wait(q, 300000); eq(col(await one(q))[9], 168, "保存できない間（試験の前提）"); yes((await one(q)).guess, "保存できていないのに、照合待ちが消えた"); await reload(q, { cuts: false }); await wait(q, 60000); await sync(q, 6); eq([col(await one(q))[9], col(await one(q), "B")[9]], [null, 128], "再起動のあと、覚えておいた補正をやり直す");
  const r = await p2(b, u, { failNow: 1e9 }); await wait(r, 300000); const o = await one(r); yes(o.live || o.pullTo, "途中保存の印が消えた"); eq((await G(r)).done.length, 0, "控えを片づけた"); await r.evaluate(() => { fail = {}; }); await wait(r, 60000); const t = await one(r); eq([col(t)[9], col(t, "B")[9], !!t.lost, !!t.live, (await G(r)).done.length], [null, 128, true, false, 1], "途中保存の確定"); for (const x of [p, q, r]) eq(x.errs, [], "JSエラー"); });
test("【組合せ】ちがう版のアプリの端末が、知らない項目を落として送り直し続けても、送信とファイルが増え続けず、手元の内容は変わらない。相手が止まれば、こちらの版にそろう", async (b, u) => {
  const x = { ...rec({ A: [155, null, 112] }), lost: true, cut: { "ble:A": [[1, 168]] }, ...(({ memo, memoAt, memoTag, memoUp }) => ({ memo, memoAt, memoTag, memoUp }))(newMemo("直した文", 67000, ["前の文"])) }, p = await boot(b, u, { db: [x] }); await cloudOn(p); await sync(p, 6); const s0 = await one(p); eq((await lives(p)).length, 1, "はじめのファイル");
  const other = () => p.evaluate(() => { const n = Object.keys(G.files).sort().pop(), s = JSON.parse(G.files[n]); if (!s.cut) return; delete s.cut; s.memoUp = (s.memoUp || []).map((q) => q[0] ?? q); s.updatedAt += 7; G.files = { [`${s.id}__${s.updatedAt}.json`]: JSON.stringify(s) }; });   // 新しい版を受け取るたびに、自分の知っている項目だけにして送り直し、古いファイルを片づける端末
  const a = (await G(p)).puts.length; for (let i = 0; i < 90; i++) { await other(); await sync(p, 1); await run(p, 1500); } const n = (await G(p)).puts.length - a; yes(n >= 1 && n <= 7, `2分あまりの間に送った回数 ${n}`);
  const s = await one(p); eq([col(s), s.memo, s.cut, s.lost], [col(s0), s0.memo, s0.cut, true], "手元の内容"); await open(p); await type(p, "相手が書き直している間に書いた文"); await run(p, 1200); await blur(p); await run(p, 300); await sync(p, 3); await run(p, 3500); eq((await one(p)).memo, "相手が書き直している間に書いた文", "手元の文"); yes((await lives(p)).some((x) => x.memo === "相手が書き直している間に書いた文"), "中身が変わったのに、すぐに送っていない");
  await wait(p, 600000); await sync(p, 6); await run(p, 3500); await sync(p, 6); const l = await lives(p); eq([l.length, l[0].memo, l[0].cut], [1, "相手が書き直している間に書いた文", s0.cut], "相手が止まったあとの iCloud"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【組合せ】同じ中身の送り直しに間をあけている最中でも、ほかの端末の実測が届いて中身が変わったら、待たずにすぐ送る（その版を、ちがう版のアプリの端末がすぐに書き直しても、また送る）", async (b, u) => {
  const x = { ...rec({ A: [155, null, 112] }), lost: true, cut: { "ble:A": [[1, 168]] } }, p = await boot(b, u, { db: [x] }); await cloudOn(p); await sync(p, 6);
  const other = () => p.evaluate(() => { const n = Object.keys(G.files).sort().pop(), s = JSON.parse(G.files[n]); if (!s.cut) return; delete s.cut; s.updatedAt += 7; G.files = { [`${s.id}__${s.updatedAt}.json`]: JSON.stringify(s) }; }), sent = async () => (await lives(p)).some((q) => J(col(q)) === J([155, 160, 112]) && J(q.cut) === J(x.cut));
  for (let i = 0; i < 12; i++) { await other(); await sync(p, 1); await run(p, 1500); } yes(!(await lives(p)).some((q) => q.cut), "送り直しに間があいていない（試験の前提）");
  await p.evaluate((s) => file(s), { ...rec({ A: [155, 160, 112] }), ...done, updatedAt: ID + 2000 }); await sync(p, 4); await run(p, 3500); await sync(p, 2); eq([col(await one(p)), (await one(p)).cut], [[155, 160, 112], x.cut], "手元"); yes(await sent(), "中身が変わったのに、すぐに送っていない");
  await other(); yes(!(await sent()), "書き直されていない（試験の前提）"); await sync(p, 2); await run(p, 3500); await sync(p, 2); yes(await sent(), "新しい中身の1回目の送り直しに、間があいた"); eq(p.errs, [], "JSエラー"); });
for (const back of [0, 1, 2]) test(`【組合せ】前の版のアプリの端末が、いちばん新しいファイルのほかを片づけ続けても${["", "（復元の守りの間）", "（使わなかったのが iCloud の版のほう）"][back]}、原本の送信が増え続けず、手元に残る。相手が止まれば、原本も iCloud にそろう`, async (b, u) => {
  const [mine, other] = back > 1 ? [r2b, r2a] : [r2a, r2b], p = await boot(b, u, back === 1 ? {} : { db: [mine] }); if (back === 1) { await restore(p, [mine]); await p.evaluate(() => document.querySelector("#restoreDlg").close()); } await p.evaluate(([s, n]) => { file(s); G.strict = true; G.upNo = [n]; }, [other, back ? fname(r2b) : ""]); await toggle(p);
  const tidy = () => p.evaluate(() => { const n = Object.keys(G.files).sort().pop(); G.files = { [n]: G.files[n] }; }), a = (await G(p)).puts.length; for (let i = 0; i < 90; i++) { await tidy(); await sync(p, 1); await run(p, 1500); } const n = (await G(p)).puts.length - a; yes(n >= 1 && n <= 8, `2分あまりの間に送った回数 ${n}`);
  const s = await one(p); eq([col(s), (s.kept || []).map((x) => col(x)), !!s.back], [[168, 114, 112], [[155, 114]], back === 1], "手元の記録と原本"); await p.evaluate(() => { G.upNo = []; }); await wait(p, 600000); await sync(p, 6); await run(p, 3500); await sync(p, 6); await both(p); eq([(await one(p)).kept, (await one(p)).back], [undefined, undefined], "片づけ"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
for (const [when, ms] of [["返事の前", 2], ["返事のあと", 50]]) test(`【組合せ】読むたびに変更の印が変わる（実機の動きが想定とちがった場合。${when}に変わる）→ 読み直しが増え続けず、心拍とメモはそろう。印が落ち着けば確かめ終わる`, async (b, u) => {
  const p = await boot(b, u, { db: [a10], files: [b10] }); await p.evaluate((ms) => { G.strict = true; G.mod = {}; let n = 1e6; const get = webkit.messageHandlers.hr.postMessage; webkit.messageHandlers.hr.postMessage = (m) => { get(m); if (m.cmd === "cloudGet" && !window.calm) setTimeout(() => { G.mod[m.name] = `${++n * 1e6 + 7}-1`; list(); }, ms); }; }, ms); await toggle(p); const skip = async (n) => { for (let i = 0; i < n; i++) { await p.clock.fastForward(60000); await run(p, 100); } };
  for (let i = 0; i < 60; i++) { await sync(p, 1); await run(p, 2500); } const n = (await G(p)).gets.length; yes(n >= 2 && n <= 14, `2分あまりの間に読んだ回数 ${n}`); const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); await skip(30); const m = (await G(p)).gets.length; yes(m - n <= 6, `そのあとの30分に読んだ回数 ${m - n}`);
  await p.evaluate(() => { window.calm = true; }); await skip(12); await sync(p, 4); const e = await one(p); eq([col(e), e.memo, Object.keys((await G(p)).files).length], [col(b10), b10.memo, 1], "落ち着いたあと"); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【組合せ】使い回しの印が上限をこえるほど多い版どうしを合わせても、読み直し・送り直しが止まり、2台とも同じ内容になる", async (b, u) => {
  const cut = (from, n) => ({ "ble:A": Array.from({ length: n }, (_, i) => [from + i, 168]) }), x = { ...rec({ A: [155, null, 112] }), lost: true }, ps = [await boot(b, u, { db: [{ ...x, cut: cut(1, 1900) }] }), await boot(b, u, { db: [{ ...x, cut: cut(900, 1900), updatedAt: x.updatedAt + 3000 }] })]; ps.files = {}; for (const p of ps) await cloudOn(p); await swap(ps, 10, 1500); await steady(ps); await swap(ps, 16, 1500); const l = []; for (const p of ps) l.push(await one(p)); eq(l[0].cut, l[1].cut, "使い回しの印"); eq([l[0].cut["ble:A"].length, l[0].cut["ble:A"][0], l.map((s) => col(s)[1])], [2000, [1, 168], [null, null]], "印の数・はじめの印・2行目"); let g = 0; for (const p of ps) g -= (await G(p)).gets.length; await swap(ps, 6, 1500); for (const p of ps) { g += (await G(p)).gets.length; eq(p.errs, [], "JSエラー"); } eq(g, 0, "そろったあとの読み取り"); });
test("【組合せ】原本が残る記録・切断を補正した記録・メモを直した記録がまざった20件を、150回同期・5回再起動しても、ファイル・送信・読み取りが増え続けない", async (b, u) => {
  const l = Array.from({ length: 20 }, (_, i) => { const id = ID - i * 1e6, x = { ...rec({ A: [i % 3 ? 90 + i : 155, 114], B: [80, 81] }), id, start: id, end: id + 63000, updatedAt: id + 66000 }; return i % 3 === 1 ? { ...x, hr: { ...x.hr, "ble:A": [90 + i, null] }, lost: true, cut: { "ble:A": [[1, 114]] }, mix: { "ble:A": [1, 0, 3, 1, 0, 0] } } : i % 3 === 2 ? { ...x, ...(({ memo, memoAt, memoTag, memoUp }) => ({ memo, memoAt, memoTag, memoUp }))(newMemo("直した文", 67000, ["前の文"])) } : x; });
  const other = l.map((x, i) => ({ ...x, cut: undefined, mix: undefined, memoAt: undefined, memoTag: undefined, memoUp: undefined, ...(i % 3 === 0 ? { hr: { "ble:A": [168, 114], "ble:B": [80, 81] } } : i % 3 === 2 ? { memo: "前の文" } : { hr: { ...x.hr, "ble:A": [90 + i, 114] } }), updatedAt: x.updatedAt + 3000 }));
  const p = await boot(b, u, { db: l, files: other }); await p.evaluate((n) => { G.strict = true; G.mod = Object.fromEntries(n.map((x) => [x, "1798106400123456-300"])); }, other.map(fname)); await cloudOn(p); await wait(p, 8000); await sync(p, 12); await run(p, 3500); await sync(p, 12); const a = await G(p), n = Object.keys(a.files).length; yes(n <= 28, "ファイルの数 " + n); const s0 = await db(p); s0.forEach((s) => { const i = (ID - s.id) / 1e6; if (i % 3 === 1) eq(col(s)[1], null, "補正した空欄 " + i); if (i % 3 === 2) eq(s.memo, "直した文", "文 " + i); if (i % 3 === 0) yes([155, 168].includes(col(s)[0]), "心拍 " + i); });
  for (let i = 0; i < 20; i += 3) { const h = (await lives(p, ID - i * 1e6)).map((x) => col(x)[0]).sort(); yes(h.includes(155) && h.includes(168), `原本 ${i}：${h}`); }
  await wait(p, 30000); await sync(p, 6); const c = await G(p); for (let k = 0; k < 15; k++) { await sync(p, 10); await p.clock.runFor(4000); } const d = await G(p); eq([d.puts.length - c.puts.length, d.gets.length - c.gets.length, Object.keys(d.files).sort()], [0, 0, Object.keys(a.files).sort()], "150回の同期で増えた 送信・読み取り・ファイル");
  let last = -1; for (let k = 0; k < 5; k++) { await reload(p, { strict: true, mod: d.mod || (await p.evaluate(() => G.mod)) }); await sync(p, 6); await wait(p, 5000); await sync(p, 4); const e = await G(p); eq([e.puts.length - d.puts.length, Object.keys(e.files).sort()], [0, Object.keys(a.files).sort()], "再起動のあとの送信・ファイル"); if (k > 1) eq(e.gets.length, last, "再起動1回あたりの読み取り"); last = e.gets.length; yes(last <= n, "読み取りの回数 " + last); } eq(J(await db(p)), J(s0), "手元の内容"); eq(p.errs, [], "JSエラー"); });

// ======== 長い記録・人数の多い記録 ========
for (const [n, real, want] of [["実測155あり", 1, 155], ["実測なし", 0, null]]) test(`【長時間】2時間・8人・待機情報は記録の中だけ（localStorage なし）・${n} → 起動だけで A の最後の行が ${want} に確定し、ほかの57599マスは変わらない。古い版と同期しても1ファイル`, async (b, u) => {
  const N = 7200, ids = "ABCDEFGH".split(""), v = (k, i) => 90 + (i * 7 + k * 13) % 100, hr = Object.fromEntries(ids.map((id, k) => [id, Array.from({ length: N }, (_, i) => v(k, i))])), stop = ID + (N - 1) * 1000 + 120, last = ID + (N - 1) * 1000, cut = last - 500;
  hr.A[N - 1] = hr.A[N - 2]; const r = { ...rec(hr, { end: stop, pullTo: stop }), pull: { whole: true, tail: last, redo: [], recent: ids.map((id, k) => ({ k: "ble:" + id, off: N - 1, at: last, t: last - 900, link: 0, v: hr[id][N - 1] })) } };
  const p = await boot(b, u, { db: [r] }); await p.evaluate(([id, ids, N, cut, real]) => { const o = []; for (let i = 0; i < N; i++) ids.forEach((x, k) => { if (x !== "A" || i < N - 1) o.push([id + i * 1000 - (i ? 60 : 0), x, 90 + (i * 7 + k * 13) % 100, 0]); }); if (real) o.push([cut + 300, "A", 155, 1]); G.recs[id] = o; G.log = { A: [[0, cut]] }; }, [ID, ids, N, cut, real]);
  const t0 = Date.now(); await reload(p); await wait(p, 6000); const s = await one(p), all = (q) => ids.map((id, k) => col(q, id).filter((x, i) => x !== (id === "A" && i === N - 1 ? want : v(k, i))).length);
  eq([all(s), s.t.length, !!s.pullTo, !!s.pull, !!s.lost], [ids.map(() => 0), N, false, false, false], "違うマスの数"); yes(Date.now() - t0 < 30000, "時間がかかりすぎる"); eq((await G(p)).left, 0, "控えの残り");
  await p.evaluate((s) => file(s), { ...r, pull: undefined, pullTo: undefined, lost: true, updatedAt: ID + 1000 }); await cloudOn(p); await sync(p, 8); const l = await lives(p); eq(l.map((q) => [all(q), "pull" in q, "guess" in q]), [[ids.map(() => 0), false, false]], "iCloud"); yes((await G(p)).puts.length <= 3, "送った数 " + (await G(p)).puts.length); await quiet(p); eq(p.errs, [], "JSエラー"); });
test("【長時間】記録が60件あっても、同期のたびに全部を読み直したり、送り直したりしない（開き直しても）", async (b, u) => {
  const l = Array.from({ length: 60 }, (_, i) => ({ ...rec({ A: up(30, 90 + i), B: up(30, 80 + i) }), id: ID - i * 1e6, start: ID - i * 1e6, end: ID - i * 1e6 + 29000 })), p = await boot(b, u, { db: l, files: l }); await cloudOn(p); await wait(p, 8000); await sync(p, 12); const a = await G(p); eq([a.gets.length, new Set(a.gets).size, a.puts.length], [60, 60, 0], "確かめる読み込み・送信"); await sync(p, 10); await reload(p); await sync(p, 5); const c = await G(p); eq([c.gets.length, c.puts.length, Object.keys(c.files).length, (await db(p)).length], [0, 0, 60, 60], "そのあとの読み込み・送信・ファイル・手元"); });

// ======== 故障を組み合わせた乱数試験 ========
// 1色だけの、本物の PNG（色を変えて、別々の写真にする）
const zlib = require("zlib");
function color(n) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const part = (t, d) => { const l = Buffer.alloc(4), e = Buffer.alloc(4), x = Buffer.concat([Buffer.from(t), d]); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(x)); return Buffer.concat([l, x, e]); };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])), part("IDAT", zlib.deflateSync(Buffer.from([0, (n * 37) % 256, (n * 91) % 256, (n * 151) % 256]))), part("IEND", Buffer.alloc(0))]);
}
const screen5 = (p) => p.evaluate(() => [document.querySelector("#memoText").value, document.querySelectorAll("#memoPhotos .ph").length]);
// メモ・写真：どの端末で書いた文も、だれも書きかえていないなら、本文か「使わなかった文」の控えに残る。写真は、消したもの以外が全部残る
for (const seed of [31, 32, 33, 34, 35, 36, 37, 38]) test(`【乱数5】${seed % 2 ? 2 : 3}台・メモと写真を別々に直す・時計のずれ・保存（DB・localStorage）と通信の失敗・同期のオフとオン・再起動・復元（${seed}）→ 書いた文と写真が失われず、画面・DB・iCloud・バックアップがそろう`, async (b, u) => {
  let x = seed * 15485863 % 2147483647; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, log = [], ps = [], n = seed % 2 ? 2 : 3;
  const base = { ...full, memo: "はじめ" }; let fs5 = {}, text = 0, pic = 0; const heads = new Set(["はじめ"]), photos = new Map(), on = [];
  for (let i = 0; i < n; i++) { const p = await boot(b, u, { db: [base] }); if (i) await p.clock.runFor([0, 9000, 200000][i]); await p.evaluate(() => { G.strict = true; }); await toggle(p); on[i] = true; await open(p); ps.push(p); }
  const share = async (i, k = 1) => { const p = ps[i]; await p.evaluate((f) => { G.files = f; }, fs5); if (on[i]) await sync(p, k); fs5 = await p.evaluate(() => G.files); };
  const view = async (p) => { if (!(await p.evaluate(() => !!document.querySelector("#memoText") && document.querySelector("#rvBody").offsetParent !== null))) await open(p); };
  const calm = async (p) => { await p.evaluate(() => { fail = {}; window.lsFail = null; G.failPut = 0; G.badGet = []; }); await wait(p, 11000); };
  for (let k = 0; k < 15; k++) {
    const i = rnd(n), p = ps[i], act = rnd(9), bad5 = rnd(4); log.push("ABC"[i] + act + (act < 3 ? bad5 : "")); await p.clock.runFor(1000 + rnd(3000));
    if (act < 3) {   // 直す（4回に3回は、保存の失敗といっしょに）
      await view(p); const [was] = await screen5(p);
      if (bad5 === 1 || bad5 === 3) await p.evaluate(([g, c]) => { fail[g] = c; }, [["get", "put"][rnd(2)], 1 + rnd(3)]);
      if (bad5 === 2 || bad5 === 3) await lsFail(p, LSK("memoDrafts"));
      if (act === 0) { const v = `文${++text}`; await type(p, v); if (rnd(3) === 0) await share(i); await blur(p); await run(p, 80); heads.delete(was); heads.add(v); }
      if (act === 1) { await addPic5(p, ++pic); }
      if (act === 2 && (await screen5(p))[1]) { photos.set(await p.evaluate(() => { const e = document.querySelector("#memoPhotos .ph"), q = e.style.backgroundImage.slice(5, -2); e.querySelector("[data-del]").click(); return q; }), true); await run(p, 80); }
      const told = await p.evaluate(() => !document.querySelector("#memoWarn").hidden);   // 「いま閉じると消える」と知らせている間は、閉じない（どこにも残せないのは避けられない）
      if (bad5 && rnd(2) && !told) { await p.evaluate(() => { fail = {}; window.lsFail = null; }); await reload(p); await p.evaluate(() => { G.strict = true; }); }
      await calm(p); await share(i);
    }
    if (act === 3) { await p.evaluate((c) => { G.failPut = c; }, 1 + rnd(3)); await share(i, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 4) { await p.evaluate((f) => { G.files = f; }, fs5); await p.evaluate(() => { G.holdGet = true; list(); }); await run(p, 40); await toggle(p); await p.evaluate(() => { G.holdGet = false; }); await toggle(p); on[i] = !on[i] ? on[i] : true; await run(p, 60); fs5 = await p.evaluate(() => G.files); }
    if (act === 5) { await p.evaluate((f) => { G.files = f; if (document.querySelector("#cloudBtn").getAttribute("aria-checked") === "true") list(); }, fs5); await p.waitForTimeout(rnd(12)); await reload(p); await p.evaluate(() => { G.strict = true; }); fs5 = await p.evaluate(() => G.files); }
    if (act === 6) { await p.evaluate(([g, c]) => { fail[g] = c; }, [["get", "put", "getAll"][rnd(3)], 1 + rnd(2)]); await share(i, 2); await p.evaluate(() => { fail = {}; }); }
    if (act === 7) { await p.evaluate((q) => { G.badGet = Object.keys(G.files).filter((_, i) => i % 2 === q); }, rnd(2)); await share(i, 2); await p.evaluate(() => { G.badGet = []; }); }
    if (act === 8) await share(i, 2);
    for (const q of [p]) { const s = (await db(q))[0]; eq(h63(s), "63行", "心拍 " + log.join(" ")); }
  }
  for (const p of ps) await calm(p);
  for (let k = 0; k < 7; k++) for (let i = 0; i < n; i++) { await share(i); await ps[i].clock.runFor(1500); }
  const l = []; for (const p of ps) l.push(await one(p));
  for (const s of l) { eq([h63(s), s.memo, s.photos || [], s.memoOld || []], ["63行", l[0].memo, l[0].photos || [], l[0].memoOld || []], "端末どうし " + log.join(" ")); eq([s.back, s.kept], [undefined, undefined], "片づけ忘れ"); }
  const have = J([l[0].memo, l[0].memoOld || []]); for (const h of heads) if (h !== "はじめ") yes(have.includes(`"${h}"`), `書いた「${h}」がない ${have}（${log.join(" ")}）`);
  for (const [q, dead] of photos) eq((l[0].photos || []).includes(q), !dead, `写真（${log.join(" ")}）`);
  const live = Object.entries(fs5).filter(([k]) => k.endsWith(".json")).map(([, j]) => JSON.parse(j)); eq(live.map((s) => [h63(s), s.memo, s.photos || []]), [["63行", l[0].memo, l[0].photos || []]], "iCloud " + log.join(" "));
  ps.files = fs5; await steady(ps, log.join(" "));
  for (const p of ps) { await back(p).catch(() => {}); await open(p); eq(await screen5(p), [l[0].memo, nPh(l[0])], "画面 " + log.join(" ")); eq(p.errs, [], "JSエラー"); }
  const q = await boot(b, u); await restore(q, [l[0]]); const r = await one(q); eq([h63(r), r.memo, r.photos || [], r.memoOld || []], ["63行", l[0].memo, l[0].photos || [], l[0].memoOld || []], "バックアップ");
  async function addPic5(p, k) { const had = new Set((await db(p))[0]?.photos || []); await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: color(k) }); await run(p, 300); const c = await p.evaluate(() => [...document.querySelectorAll("#memoPhotos .ph")].map((e) => e.style.backgroundImage.slice(5, -2))); const add = c.filter((q) => !photos.has(q) && !had.has(q)); eq(add.length, 1, "足した写真"); photos.set(add[0], false); }
});

// 記録の確定：切断・再接続・実測・知らせの遅れ・保存の失敗（DB・localStorage）・閉じる時機を、乱数で組み合わせる。
// 正しい答えは、測った心拍と切れた時刻だけから、下の決まりで別に計算する（画面のプログラムは使わない）：
// ・毎秒の行：それまでに届いた最後の心拍（5秒以内）。ただし、測ったあとその行までに切れていれば使わない
// ・使えなければ、その秒に本当に測った心拍か、空欄（最後の行だけは、停止までに測ったものを使ってよい）
for (const seed of [41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52]) test(`【乱数6】2〜4人・切断と再接続・遅れた知らせ・停止時の保存の失敗・再起動・遅れた切断の知らせ（${seed}）→ 切断した人だけが直り、画面・DB・Swiftの控え・iCloud・バックアップがそろう`, async (b, u) => {
  let x = seed * 32452843 % 2147483647; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, ids = ["A", "B", "C", "D"].slice(0, 2 + rnd(3));
  const ls = rnd(2), put = [0, 0, 1, 1e6][rnd(4)], end = ["", "画面だけ", "アプリごと"][rnd(3)], late = end === "アプリごと" ? 0 : rnd(2), secs = put && end ? 9 : 6 + rnd(6), stop = secs * 1000 + 115 + rnd(300), hold = stop - 200 - rnd(1300), after = rnd(4);
  const log = `${ids.length}人 ${secs}秒 localStorage失敗${ls} DB失敗${put} 閉じる「${end}」 遅い知らせ${late} 確定の失敗${after}`, ev = [], beats = {}, ends6 = {};
  for (const id of ids) {
    beats[id] = []; ends6[id] = []; let link = 0, down = 0;
    const beat = (t) => { if (t < stop - 5) { const v = 100 + rnd(90); ev.push([t, "hr", id, v]); beats[id].push([t, v, link]); } };
    for (let i = 0; i <= secs; i++) {
      if (!(down && rnd(3))) { down = 0; beat(i * 1000 + 20 + rnd(60)); }
      const c = i * 1000 + 110 + rnd(780); if (i > 1 && c < stop - 60 && rnd(i >= secs - 1 ? 2 : 6) === 0) { ev.push([c, "cut", id]); ends6[id].push([link, c]); link++; down = 1; if (rnd(2)) { beat(c + 20 + rnd(300)); } }
    }
    beats[id].sort((q, r) => q[0] - r[0]);
  }
  ev.sort((q, r) => q[0] - r[0]);
  const p = await boot(b, u); await p.evaluate((l) => l.forEach((i) => add(i)), ids);
  await p.clock.runFor(1100); await p.clock.runFor(await p.evaluate(() => 1000 - (Date.now() - tickAt) % 1000 + 900));
  await p.evaluate(() => { window.t0 = Date.now(); document.querySelector("#recBtn").click(); });
  const at = async (ms) => { const n = await p.evaluate(() => Date.now() - t0); if (ms > n) await p.clock.runFor(ms - n); };
  let held = false; for (const [ms, k, id, v] of ev) { await at(ms); if (!held && ms >= hold) { held = true; await p.evaluate(() => { G.cuts = false; }); } if (k === "cut") await p.evaluate((i) => cutJoin(i), id); else await p.evaluate(([i, v, q]) => hr(i, v, q), [id, v, held]); }
  await at(secs * 1000 + 105); await p.waitForTimeout(60); await at(stop);
  await p.evaluate(([l, n]) => { G.cuts = false; G.hold = true; if (l) window.lsFail = "hrTeamMonitor.pulls.v1"; if (n) fail.put = n; document.querySelector("#recBtn").click(); }, [ls, put]); await p.waitForTimeout(60);
  const t0 = await p.evaluate(() => t0), real = Object.fromEntries(ids.map((i) => [i, ends6[i].map(([l, t]) => [l, t0 + t])]));
  if (end === "アプリごと") await ends(p, true); else if (!late) await p.evaluate((r) => { G.log = r; }, real);
  if (end) await reload(p, late || end ? { cuts: false } : {}); await p.evaluate((n) => { fail.put = n; }, after);
  if (!end) await p.evaluate(() => { G.hold = false; window.lsFail = null; });
  await wait(p, after || put ? 80000 : 15000); if (late) { await p.evaluate((l) => { G.cuts = true; l.forEach((i) => state(i)); }, ids); await wait(p, 15000); if (rnd(2)) { await p.evaluate((l) => l.forEach((i) => state(i)), ids); await run(p, 500); } }
  const s = await one(p), sec = (t) => Math.round(t / 1000); eq(s.t, up(secs + 1, 0), "行 " + log); yes(!s.pullTo && !s.pull && !s.live && !s.lost, "確定していない・一部なしの印 " + log); eq((await G(p)).left, 0, "Swift の控えの残り");
  for (const id of ids) for (let i = 0; i <= secs; i++) {
    const T = i * 1000 + 100, d = beats[id].filter(([t]) => t <= T && t < hold).pop(), cuts = ends6[id].map((q) => q[1]).filter((c) => d && c >= d[0] && c < T);
    const same = beats[id].filter(([t]) => sec(t) === i && (t <= T || t >= hold || i === secs || (put && end))), v = same.map((q) => q[1]), got = col(s, id)[i];   // 停止の保存に失敗して閉じたときは、控えの実測から作り直すので、行のあとの実測が入ることもある
    // 空欄にしてよいのは、その秒に測った心拍がないときか、測った心拍の知らせを受けたうえで空欄だった（切断中だった）とき。知らせが届いていない実測・使い回しを消した秒の実測は、なくさない
    const must = same.some(([t]) => t >= hold) || cuts.some((c) => c >= hold), good = d && !cuts.length && T - d[0] <= 5000 ? [d[1], ...(i === secs ? v : [])] : v.length ? (must ? v : [null, ...v]) : [null];
    yes(good.includes(got), `${id} の${i}秒：${got} 期待 ${J(good)}（${log}・心拍 ${J(beats[id])}・切断 ${J(ends6[id])}・知らせが止まった時刻 ${hold}・停止 ${stop}）`);
  }
  await cloudOn(p); await sync(p, 5); const all = ids.map((i) => col(s, i)), l = await lives(p, s.id); eq(l.map((q) => ids.map((i) => col(q, i))), [all], "iCloud"); yes(!l.some((q) => q.guess || q.pull || q.live || q.back), "iCloud に端末の中だけの項目がある"); await quiet(p);
  const q = await boot(b, u, { db: [] }); await restore(q, l); const r = await one(q); eq(ids.map((i) => col(r, i)), all, "バックアップ"); await open(p); yes(await p.evaluate(() => !!document.querySelector("#pCard")), "画面"); eq(p.errs, [], "JSエラー");
});

// 端末どうしの同期：2〜4台（時計のずれ・前の版の記録も混ざる）で、返事の消失・遅れ・重複・逆順、送信の失敗、保存の失敗、再起動、メモと写真、同じ名前のままの中身の入れかわり、
// 「まだ送り終わっていない」、遅れた切断の知らせを、乱数で混ぜる。正しい答えは、画面のプログラムを使わずに、はじめに決めた内容から計算する：
// A の0秒：版ごとに値がちがう（155・168・140）→ どの元データも iCloud のどこかに残る（「一部の心拍なし」の版だけは、確定した版があれば、そちらが正しい）／A の9秒：切れる前の168の使い回し → 空欄か、確定した版の155だけ／
// B：ずっと接続していた → 128のまま／C：端末ごとに別の行だけを持っている → 全部の行がそろう／書いた文は、本文か「使わなかった文」の控えに残り、写真は消したもの以外が残る
const sim = (seed) => { let x = seed * 49979687 % 2147483647; return (n) => (x = (x * 48271) % 2147483647) % n; }, hasText = (t, h) => new RegExp(`${h}(?![0-9])`).test(t);
for (const seed of [71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82]) test(`【乱数7】2〜4台・返事の消失と遅れと重複と逆順・保存と送信の失敗・再起動・同じ名前の中身の入れかわり・遅れた切断の知らせ（${seed}）→ 使い回しの168は消え、ほかの心拍・原本・文・写真は全部残って、そろう`, async (b, u) => {
  const rnd = sim(seed), n = 2 + rnd(3), sure = rnd(2), ps = [], log = [`${n}台 確定版${sure ? "あり" : "なし"}`], heads = new Set(), photos = new Map(), mods = {}; let fs7 = {}, clock = 1, text = 0, pic7 = 0, told = false;
  const first = [155, 168, 140, 155], C = Array.from({ length: 10 }, (_, i) => 100 + i), h9 = { k: "ble:A", off: 9, at: ID + 9100, t: ID + 8100, link: 0, v: 168 };
  const lost7 = rnd(2), mk = (i) => { const conf = i > 0 && sure && i === n - 1, A = [first[i], ...up(8, 161), conf ? 155 : 168], c = C.map((v, k) => (k % n === i ? v : null));
    const s = { ...rec({ A, B: Array(10).fill(128), C: c }), end: ID + 9120, updatedAt: ID + 20000 + rnd(50000) }; if (conf) { s.stopped = ID + 9120; s.mix = { "ble:C": c.map((v) => [1, v == null ? 0 : 2, v == null ? 0 : 23]).flat() }; }
    if (i === 0) { s.stopped = ID + 9120; s.mix = { "ble:A": [1, 1, 23, 8, 2, 23, 1, 0, 0], "ble:C": c.map((v) => [1, v == null ? 0 : 2, v == null ? 0 : 23]).flat() }; s.guess = [h9]; } else if (!conf && lost7) s.lost = true; return s; };
  for (let i = 0; i < n; i++) { const p = await boot(b, u, { db: [mk(i)] }); if (i) await p.clock.runFor([0, 7000, 0, 90000][i]); else await reload(p, { cuts: false }); await p.evaluate((w) => { G.strict = true; G.mod = {}; G.wild = w; G.cuts = false; }, 1000 + seed * 7 + i); await toggle(p); ps.push(p); }
  const share = async (i, k = 1) => { const p = ps[i]; for (const f in fs7) if (!mods[f] || mods[f][0] !== fs7[f]) mods[f] = [fs7[f], `${1798106400000000 + ++clock * 137}-1`];
    await p.evaluate(([f, m]) => { G.files = f; for (const k in m) G.mod[k] = m[k]; }, [fs7, Object.fromEntries(Object.entries(mods).map(([k, v]) => [k, v[1]]))]); await sync(p, k); fs7 = await p.evaluate(() => G.files); };
  const back7 = async (i, o = {}) => { const p = ps[i]; await reload(p, { strict: true, cuts: false, mod: await p.evaluate(() => G.mod), wild: 5000 + rnd(9999), ...o }); if (told && !i) await tell7(); };
  const tell7 = async () => { told = true; await ps[0].evaluate((cut) => { G.dev.A = { link: 1, on: true, ends: [[0, cut]] }; G.dev.B = { link: 0, on: true, ends: [] }; G.cuts = true; state("A"); state("B"); }, ID + 8300); await run(ps[0], 100); };
  for (let k = 0; k < 16; k++) {
    const i = rnd(n), p = ps[i], act = rnd(9); log.push("ABCD"[i] + act); await p.clock.runFor(500 + rnd(2500));
    if (act === 0) { await p.evaluate(([g, c]) => { fail[g] = c; }, [["get", "put", "getAll"][rnd(3)], 1 + rnd(3)]); await share(i); await p.evaluate(() => { fail = {}; }); }
    if (act === 1) { await p.evaluate((c) => { G.failPut = c; }, 1 + rnd(3)); await share(i, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 2) { await share(i); await p.waitForTimeout(rnd(15)); await back7(i, { failDb: rnd(3) }); fs7 = await p.evaluate(() => G.files); }
    if (act === 3) { await open(p); const was = await p.evaluate(() => document.querySelector("#memoText").value), v = `文${++text}`; await write7(p, v); for (const h of heads) if (hasText(was, h)) heads.delete(h); heads.add(v); await share(i); }   // 保存に失敗した文も、下書きに残って、あとで必ず入る
    if (act === 4) { await open(p); const c = async () => p.evaluate(() => [...document.querySelectorAll("#memoPhotos .ph")].map((e) => e.style.backgroundImage.slice(5, -2))), a = await c(); await p.setInputFiles("#phInput", { name: "a.png", mimeType: "image/png", buffer: color(++pic7) }); await run(p, 300); for (const q of await c()) if (!a.includes(q)) photos.set(q, false); await share(i); }
    if (act === 5) { await open(p); const q = await p.evaluate(() => { const e = document.querySelector("#memoPhotos .ph"); if (!e) return null; const q = e.style.backgroundImage.slice(5, -2); e.querySelector("[data-del]").click(); return q; }); await run(p, 80); if (q) photos.set(q, true); await share(i); }
    if (act === 6 && !told) { await tell7(); await share(0); }
    if (act === 7) { const f = Object.keys(fs7).filter((x) => x.endsWith(".json")); if (f.length) { const q = f[rnd(f.length)], s = JSON.parse(fs7[q]); fs7 = { ...fs7, [q]: J({ ...s, memoOld: [...(s.memoOld || []), [ID + 1, `入れかえ${k}`]].sort((x, y) => y[0] - x[0]) }) }; heads.add(`入れかえ${k}`); } await share(i, 2); }   // 同じ名前のまま、中身が増えた：増えた分も、だれかが読む前に片づけられずに残る
    if (act === 8) { const f = Object.keys(fs7); await p.evaluate((l) => { G.upNo = l; }, f.filter(() => rnd(2))); await share(i, 2); }
    const s = await one(p); eq(col(s, "B"), Array(10).fill(128), "途中の B " + log.join(" "));
  }
  if (!told) await tell7();
  for (const p of ps) { await p.evaluate(() => { G.wild = 0; G.upNo = []; G.failPut = 0; fail = {}; }); await wait(p, 10000); }
  for (let k = 0; k < 4; k++) { for (let i = 0; i < n; i++) await share(i, 2); for (const p of ps) await wait(p, k ? 5000 : 130000); }   // 返事の来なかった要求は、2分で頼み直す
  for (let k = 0; k < 6; k++) for (let i = 0; i < n; i++) { await share(i); await ps[i].clock.runFor(1500); }
  const w = log.join(" "), l = []; for (const p of ps) l.push(await one(p)); const body = Object.entries(fs7).filter(([k]) => k.endsWith(".json")).map(([, j]) => JSON.parse(j)), top = body.reduce((a, c) => (c.updatedAt > a.updatedAt ? c : a));
  for (const s of [...l, top]) { const a = col(s); yes(first.slice(0, n).includes(a[0]), "A の0秒 " + a[0]); eq([a.slice(1, 9), a[9], col(s, "B"), col(s, "C")], [up(8, 161), sure ? 155 : null, Array(10).fill(128), C], "心拍 " + w); }
  for (const s of l) { eq([col(s), s.memo, s.photos || [], s.memoOld || []], [col(l[0]), l[0].memo, l[0].photos || [], l[0].memoOld || []], "端末どうし " + w); eq([s.back, s.kept, s.guess], [undefined, undefined, undefined], "片づけ忘れ " + w); }
  for (const v of new Set(first.slice(0, n).filter((_, i) => !(sure && lost7 && i && i < n - 1)))) yes(body.some((s) => col(s)[0] === v), `A の0秒が${v}の原本がない ${J(body.map((s) => col(s)[0]))}（${w}）`);
  const have = J([l[0].memo, l[0].memoOld || []]); for (const h of heads) yes(hasText(have, h), `書いた「${h}」がない ${have}（${w}）`); for (const [q, dead] of photos) eq((l[0].photos || []).includes(q), !dead, `写真（${w}）`);
  ps.files = fs7; let gets = 0; for (const p of ps) gets -= (await G(p)).gets.length; await steady(ps, w); for (const p of ps) { gets += (await G(p)).gets.length; eq(p.errs, [], "JSエラー"); } yes(gets === 0, `そろったあとも読み続ける ${gets}（${w}）`); yes(body.length <= n + 2, `ファイルの数 ${body.length}（${w}）`);
});

// 本体の送信をまだ確かめられない間は、iCloud のファイルに何が起きてもよい（同じ名前のまま別の中身になる・前の版のアプリに片づけられる）。
// 一度受け取って合わせた心拍は、使わなかったものも含めて、手元（本体か、使わなかった元データ）か iCloud のどこかに必ず残り、最後は iCloud にそろう。受け取った文と写真は、手元に全部残る
for (const seed of [121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132]) test(`【乱数12】確かめ終わる前の、同じ名前の入れかわり・前の版のアプリの片づけ・保存と送信の失敗・返事の遅れと消失・再起動（${seed}）→ 一度受け取った心拍・文・写真は、使わなかったものも全部残る`, async (b, u) => {
  const rnd = sim(seed), mk = (n, t) => { const x = rec({ A: [100 + ++no, 114, 112, 111, 110].slice(0, n) }, { ...done, end: ID + 62200, updatedAt: t }); return no % 2 ? newMemo(`文${no}`, 66000 + rnd(3000), [], { ...x, photos: [PNG.slice(0, -1) + "A".repeat(4 * no + 1)] }) : x; }, inc = (a, w) => w.every((x, i) => a[i] === x), p = await boot(b, u, { db: [rBody] }), want = new Map([[J(col(rBody)), col(rBody)]]), notes = new Set(), log = []; let no = 0, m = 0;
  const set = (n, s) => p.evaluate(([n, j, m]) => { G.files[n] = j; G.mod[n] = m; }, [n, J(s), ++m]), hear = () => p.evaluate(() => { if (G.told) return; const f = window.__nativeHR; G.told = []; window.__nativeHR = (e) => { if (e.type === "cloudItem") G.told.push(e.json); return f(e); }; }), told = async () => { await p.waitForTimeout(25); return p.evaluate(() => [G.told.splice(0), fail.put || 0]); };
  await p.evaluate((w) => { G.strict = true; G.mod = {}; G.up = false; G.wild = w; }, seed * 77); await set(fname(rKept), rKept); await cloudOn(p);
  const noted = (s, w) => (w.startsWith("文") ? hasText(J([s.memo, s.memoOld || []]), w) : (s.photos || []).includes(w));
  const check = async () => { const s = await one(p); yes(!!s, "手元の記録が消えた " + log.join(" ")); const all = [col(s), ...(s.kept || []).map((x) => col(x)), ...(await lives(p)).map((x) => col(x))]; for (const w of want.values()) yes(all.some((a) => inc(a, w)), `${w} が、手元にも iCloud にもない（${log.join(" ")}）`); for (const w of notes) yes(noted(s, w), `文か写真 ${w.slice(0, 60)} が手元にない（${log.join(" ")}）`); };
  for (let k = 0; k < 16; k++) {
    await hear(); const [, bad] = await told(); await sync(p, 1); await p.clock.runFor(400 + rnd(3000)); if (!bad) for (const j of (await told())[0]) { const x = JSON.parse(j); want.set(J(col(x)), col(x)); for (const w of [x.memo, ...(x.photos || [])]) if (w) notes.add(w); } await check();
    const act = rnd(8), names = Object.keys((await G(p)).files).filter((n) => n.endsWith(".json")), top = (await one(p)).updatedAt; log.push(act);
    if (act <= 1 && names.length) { const n = names[rnd(names.length)]; await set(n, mk(2 + rnd(3), Number(n.slice(0, -5).split("__")[1]))); }   // 同じ名前のまま、別の中身になった
    if (act === 2) { const t = top - 9000 + rnd(12000); if (!names.includes(`${ID}__${t}.json`)) await set(`${ID}__${t}.json`, mk(2 + rnd(3), t)); }   // 別の端末の版が、もう1つ届いた
    if (act === 3) await p.evaluate(() => { const n = Object.keys(G.files).sort().pop(); if (n) G.files = { [n]: G.files[n] }; });   // 前の版のアプリの端末が、いちばん新しいファイルのほかを片づけた
    if (act === 4) await p.evaluate((n) => { fail.put = n; }, [1, 3, 10][rnd(3)]);
    if (act === 5) await p.evaluate((n) => { G.failPut = n; }, [1, 3, 10][rnd(3)]);
    if (act === 6) { await sync(p, 1); await p.waitForTimeout(rnd(15)); await reload(p, { strict: true, up: false, mod: await p.evaluate(() => G.mod), wild: 100 + rnd(9999), failDb: [0, 1, 3][rnd(3)] }); }
    await check();
  }
  await p.evaluate(() => { G.wild = 0; G.failPut = 0; fail = {}; G.up = true; }); await sync(p, 2); await wait(p, 130000); await sync(p, 8); await wait(p, 60000); await sync(p, 6); await run(p, 3500); await sync(p, 6); const s = await one(p), h = (await lives(p)).map((x) => col(x)), w = log.join(" ");
  for (const v of want.values()) yes(h.some((a) => inc(a, v)), `iCloud に ${v} がない ${J(h)}（${w}）`); const top = (await lives(p)).sort((x, y) => y.updatedAt - x.updatedAt)[0]; for (const v of notes) yes(noted(s, v) && noted(top, v), `文か写真 ${v.slice(0, 60)} がない（${w}）`); eq([s.kept, s.back], [undefined, undefined], "片づけ忘れ " + w); yes(h.length <= no + 2, `ファイルの数 ${h.length}（${w}）`); await run(p, 3500); await quiet(p); eq(p.errs, [], "JSエラー");
});

// 復元した記録と、遅れて届く前の削除の印：戻した記録（復元の印がある間）は、送信の順番・失敗・再起動・保存の失敗が重なっても、心拍も原本も消えない。全部を確かめたあとの、意図した削除は効く
// 99番からの奇数：戻した記録のほうが使われ、iCloud にあった版が使われない向き（手元の心拍は変わらないが、読んだ原本は残す）
for (const seed of [91, 92, 93, 94, 95, 96, 97, 98, 99, 101, 103, 105]) test(`【乱数8】復元・送信の順番の逆転・遅れた削除・保存の失敗（1〜10回）・再起動（${seed}）→ 復元した記録も、一度手元に取り込んだ原本も消えず、確かめたあとの削除は効いて戻らない`, async (b, u) => {
  const rnd = sim(seed), p = await boot(b, u), c = rec({ A: [140, 114, 112, 111] }, { end: ID + 63000, updatedAt: ID + 71000 }), flip = seed > 98 && seed % 2 === 1, mine = !flip ? r2a : rnd(2) ? r2b : c, cs = flip ? [r2a, r2b, c].filter((s) => s !== mine).slice(0, 1 + rnd(2)) : rnd(2) ? [r2b, c] : [r2b], every = [mine, ...cs].map((s) => J(col(s))), want = new Set([every[0]]), log = [`${cs.length + 1}版`]; let del = ID + 74000, dels = 0;
  await restore(p, [mine]); await p.evaluate(([l, w]) => { l.forEach(file); G.strict = true; G.mod = {}; G.wild = w; }, [cs, seed * 31]); await p.evaluate(() => { G.up = false; }); await cloudOn(p);
  // told：iPhone 側から届いた中身。保存の失敗も再起動もなく処理し終えたものは、手元で使わなくても、そのあとずっと、手元か iCloud のどこかに残る
  const hear = () => p.evaluate(() => { if (G.told) return; const f = window.__nativeHR; G.told = []; window.__nativeHR = (e) => { if (e.type === "cloudItem") G.told.push(e.json); return f(e); }; }), told = async () => { await p.waitForTimeout(25); return p.evaluate(() => [G.told.splice(0), fail.put || 0]); };
  for (let k = 0; k < 14; k++) {
    await hear(); const [, bad] = await told();
    const act = rnd(7); log.push(act); await p.clock.runFor(400 + rnd(3000)); if (!bad) for (const j of (await told())[0]) { const v = J(col(JSON.parse(j))); if (every.includes(v)) want.add(v); } const guard = !!(await one(p))?.back;
    if (act === 0) { await p.evaluate((n) => { fail.put = n; }, [1, 3, 10][rnd(3)]); await sync(p, 2); }
    if (act === 1) await p.evaluate((n) => { G.failPut = n; }, [1, 3, 10][rnd(3)]);
    if (act === 2) { await sync(p, 1); await p.waitForTimeout(rnd(15)); await reload(p, { strict: true, up: false, mod: {}, wild: 100 + rnd(9999), failDb: [0, 1, 3][rnd(3)], upNo: await p.evaluate(() => G.upNo || []), upYes: await p.evaluate(() => G.upYes || []) }); }
    if (act === 3 && guard) { del += 1000 + rnd(3000); dels++; await delFile(p, Math.max(del, (await one(p)).updatedAt - rnd(3))); }   // 前の削除の印（復元の印がある間に届く）
    if (act === 4) { await p.evaluate((q) => { G.upYes = Object.keys(G.files).filter((_, i) => (i + q) % 2); }, rnd(2)); await sync(p, 2); }   // 一部のファイルだけ、送り終わる
    if (act >= 5) await sync(p, 2);
    const all = [...(await lives(p)).map((x) => J(col(x)))], s = await one(p); yes(!!s, "手元の記録が消えた " + log.join(" ")); const near = [J(col(s)), ...(s.kept || []).map((x) => J(col(x)))]; for (const v of every) if (near.includes(v)) want.add(v); for (const v of want) yes([...all, ...near].includes(v), `原本 ${v} が、手元にも iCloud にもない（${log.join(" ")}）`);
  }
  await p.evaluate(() => { G.wild = 0; G.failPut = 0; fail = {}; G.up = true; G.upYes = []; }); await sync(p, 2); await wait(p, 130000); await sync(p, 6); await run(p, 3500); await sync(p, 6); const w = log.join(" "), s = await one(p), h = await hs(p); for (const v of want) yes(h.includes(v), `iCloud に原本 ${v} がない ${h}（${w}）`); eq([s.back, s.kept], [undefined, undefined], "片づけ忘れ " + w); yes(h.length <= every.length + 1, `ファイルの数 ${h.length}（${w}）`); await run(p, 3500); await quiet(p);
  await delFile(p, s.updatedAt + 60000); await sync(p, 3); await reload(p); await sync(p, 4); eq([(await db(p)).length, (await lives(p)).length], [0, 0], "確かめたあとの削除 " + w); eq(p.errs, [], "JSエラー");
});

// 2〜3台で、削除・復元・メモが行き来する。途中では、復元の印がある間は（この端末で消さないかぎり）消えない。最後に、全部届いたあとの1つの操作（削除・復元・メモ）の結果に、全端末がそろう
for (const seed of [111, 112, 113, 114, 115, 116, 117, 118, 119, 120]) test(`【乱数9】2〜3台・時計のずれ・削除と復元とメモの行き来・遅れた削除の知らせ・保存と送信の失敗・終わらない送信・返事の消失と遅れ・再起動（${seed}）→ 守っている間は消えず、最後の操作のとおりに全部の端末がそろう`, async (b, u) => {
  const rnd = sim(seed), n = 2 + rnd(2), ps = [], log = [`${n}台`]; let fs9 = {}, text = 0; const mods = {}; let clock = 1;
  for (let i = 0; i < n; i++) { const p = await boot(b, u, { db: [[r2a, r2b, r2a][i]] }); if (i) await p.clock.runFor([0, 5000, 120000][i]); await p.evaluate(() => { G.strict = true; G.mod = {}; }); await toggle(p); ps.push(p); }
  const got = [];   // それぞれの端末が、前につながったときに持っていたファイル。つながっていない間に書いた・消したファイルは、次につながったときに届く
  const share = async (i, k = 1) => { const p = ps[i], cur = await p.evaluate(() => G.files), was = got[i] || {}; for (const f in cur) if (was[f] !== cur[f]) fs9[f] = cur[f]; for (const f in was) if (!(f in cur)) delete fs9[f];
    for (const f in fs9) if (!mods[f] || mods[f][0] !== fs9[f]) mods[f] = [fs9[f], `${1798106400000000 + ++clock * 137}-1`]; await p.evaluate(([f, m]) => { G.files = f; for (const k in m) G.mod[k] = m[k]; }, [fs9, Object.fromEntries(Object.entries(mods).map(([k, v]) => [k, v[1]]))]); await sync(p, k); fs9 = await p.evaluate(() => G.files); got[i] = { ...fs9 }; };
  const all9 = async (k = 6) => { for (let j = 0; j < k; j++) { for (let i = 0; i < n; i++) await share(i, 2); for (const p of ps) await wait(p, 4000); } }, has = async (p) => (await db(p)).find((s) => s.id === ID);
  const del9 = async (p) => { await open(p); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 200); }, back9 = async (p) => { await restore(p, [r2a]); await p.evaluate(() => document.querySelector("#restoreDlg").close()); }, memo9 = async (p, v) => { await open(p); await write7(p, v); };
  for (let k = 0; k < 14; k++) {
    const i = rnd(n), p = ps[i], act = rnd(9), was = await has(p); log.push("ABC"[i] + act); await p.clock.runFor(500 + rnd(4000)); let gone9 = false;
    if (act === 0 && was) { await memo9(p, `文${++text}`); }
    if (act === 1 && was) { await del9(p); gone9 = true; }
    if (act === 2 && !was) await back9(p);
    if (act === 3) await reload(p, { strict: true, mod: await p.evaluate(() => G.mod), failDb: rnd(3) });
    if (act === 4) { await p.evaluate((c) => { fail.put = c; }, 1 + rnd(3)); await share(i); await p.evaluate(() => { fail = {}; }); }
    if (act === 5) { await p.evaluate((c) => { G.failPut = c; }, 1 + rnd(3)); await share(i, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 6 || act === 7) await share(i, 1 + rnd(2));
    if (act === 8) { await p.evaluate(([l, w]) => { G.upNo = l; G.wild = w; }, [Object.keys(fs9).filter(() => rnd(2)), rnd(2) ? 3000 + rnd(9999) : 0]); await share(i, 2); }
    if (was?.back && !gone9) yes(await has(p), "復元の印があるのに消えた " + log.join(" "));
  }
  for (const p of ps) { await p.evaluate(() => { fail = {}; G.failPut = 0; G.upNo = []; G.wild = 0; }); } await all9(1); for (const p of ps) await wait(p, 130000); await all9(6); let l = []; for (const p of ps) l.push(await has(p)); const w = () => log.join(" "); eq(new Set(l.map((s) => !!s)).size, 1, "途中の削除と復元で、端末どうしがそろわない " + w());
  for (const act of [["del", "back", "memo"], ["back", "memo", "del"], ["memo", "del", "back"]][rnd(3)]) {
    const i = rnd(n), p = ps[i], now = await has(p); log.push(act + "ABC"[i]); for (const q of ps) { await q.clock.fastForward(150000); await run(q, 200); } if (act === "del" ? !now : act === "memo" ? !now : now) continue;
    if (act === "del") await del9(p); if (act === "back") await back9(p); if (act === "memo") await memo9(p, "最後の文"); await all9(5); l = []; for (const q of ps) l.push(await has(q)); eq(l.map((s) => !!s), l.map(() => act !== "del"), `最後の操作 ${act} のあと、記録があるか ${w()}`);
    if (act === "del") { eq((await lives(p)).length, 0, "消したあとの iCloud の記録 " + w()); for (const q of ps) { await reload(q, { strict: true, mod: await q.evaluate(() => G.mod) }); } await all9(3); for (const q of ps) yes(!(await has(q)), "消した記録が戻った " + w()); }
    else { const h = Object.entries(fs9).filter(([k]) => k.endsWith(".json")).map(([, j]) => J(col(JSON.parse(j)))); if (act === "back") yes(h.includes(J([155, 114])), `復元した155の記録・原本がない ${h}（${w()}）`); if (act === "memo") for (const s of l) eq(s.memo, "最後の文", "文 " + w()); for (const s of l) eq([col(s), s.memo, s.back, s.kept], [col(l[0]), l[0].memo, undefined, undefined], "端末どうし " + w()); }
  }
  ps.files = fs9; await steady(ps, w()); for (const p of ps) eq(p.errs, [], "JSエラー"); yes(Object.keys(fs9).length <= 5, `ファイルの数 ${Object.keys(fs9).length}（${w()}）`);
});

// ======== 第11回レビュー R1〜R10 ========
// 【11-R…】は、第11回レビューの番号。はじめに「直す前の版（c6b8e93）で失敗する」再現、続けて、正しい動きが変わっていないことを見る対照
const note1 = async (p) => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); return p.evaluate(() => document.querySelector("#rvBody").textContent); };
const closeDlg = (p) => p.evaluate(() => document.querySelector("#restoreDlg").close()), rest = async (p, k = 6) => { await sync(p, k); await run(p, 3500); await sync(p, k); };   // 送る・読み返す・確かめる、が終わるまで
const clean = (p) => eq(p.errs, [], "JSエラー");

// ---- R1：手動で戻したことは、新しい操作。それより前の削除では、本体も原本も消えない ----
// 66秒版 [155,114] を、開始の約1時間後に、削除を知らない端末で戻す。two：iCloud に70秒版 [168,114,112] がある
async function u1(b, u, two, o = {}) {
  const p = await boot(b, u); await restore(p, [r2a]); await closeDlg(p); if (two) await p.evaluate((s) => file(s), r2b); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p);
  const s = await one(p); eq([s.back, s.kept], [undefined, undefined], "全部確かめて、復元の守りが外れている（試験の前提）"); if (o.re) await reload(p, { strict: true }); return p;
}
const V155 = J([155, 114]), V168 = J([168, 114, 112]);
const safe1 = async (p, two, what) => { const h = await hs(p); yes(h.includes(V155) && (!two || h.includes(V168)), `${what}：iCloud の版 ${J(h)}`); const s = await one(p); eq(col(s), two ? [168, 114, 112] : [155, 114], what + "：手元"); };
for (const two of [0, 1]) for (const re of [0, 1]) test(`【11-R1】戻した記録（${two ? "70秒版と原本の2つ" : "1つ"}）の守りが外れたあと${re ? "・再起動のあと" : ""}に、戻すより前（75秒）の削除が初めて届く → 本体も原本も、手元にも iCloud にも、あとから読む空の端末にも残る`, async (b, u) => {
  const p = await u1(b, u, two, { re }); await delFile(p, ID + 75000); await sync(p, 7); await run(p, 3500); await sync(p, 4); await safe1(p, two, "75秒の削除のあと"); await reload(p, { strict: true }); await rest(p, 3); await safe1(p, two, "再起動のあと"); await run(p, 3500); await quiet(p);
  const q = await boot(b, u); await q.evaluate((f) => { G.files = f; G.strict = true; }, (await G(p)).files); await cloudOn(q); await rest(q); await safe1(q, two, "空の端末"); await quiet(q);
  await q.evaluate((t) => { G.files[t] = ""; }, `${ID}__${(await one(q)).updatedAt + 60000}.del`); await sync(q, 3); eq([(await db(q)).length, (await lives(q)).length], [0, 0], "戻したあとの、意図した削除"); await reload(q, { strict: true }); await sync(q, 3); eq((await db(q)).length, 0, "消した記録が戻った"); clean(p); clean(q); });
// 2〜4台：A が66秒版を戻す。ほかの端末は70秒版を持っている。68秒の削除（・75秒の削除）が、いろいろな時に届く
for (const n of [2, 3, 4]) for (const when of ["戻す前からある", "1巡したあと", "そろったあと"]) test(`【11-R1】${n}台：68秒と75秒の削除が${when} → 戻した155の原本も、70秒版の168も、iCloud に残り、全部の端末がそろう`, async (b, u) => {
  const ps = []; for (let i = 0; i < n; i++) { const p = await boot(b, u, i ? { db: [{ ...r2b, updatedAt: ID + 70000 }] } : {}); await p.evaluate(() => { G.strict = true; }); if (i > 1) await p.clock.runFor(i * 20000); ps.push(p); } ps.files = { [fname(r2b)]: J(r2b) };
  const dels = (k) => { for (const t of k) ps.files[`${ID}__${ID + t}.del`] = ""; }; if (when === "戻す前からある") dels([68000]); await restore(ps[0], [r2a]); await closeDlg(ps[0]); for (const p of ps) { await p.evaluate((f) => { G.files = f; }, ps.files); await toggle(p); ps.files = await p.evaluate(() => G.files); }
  await swap(ps, 1, 700); if (when === "1巡したあと") dels([68000]); await swap(ps, 7, 1500); dels(when === "そろったあと" ? [68000, 75000] : [75000]); await swap(ps, 8, 1500);
  const h = Object.entries(ps.files).filter(([k]) => k.endsWith(".json")).map(([, j]) => J(col(JSON.parse(j)))); yes(h.includes(V155) && h.includes(V168), "iCloud の版 " + J(h)); for (const p of ps) { const s = await one(p); eq([col(s), s.back, s.kept], [[168, 114, 112], undefined, undefined], "手元"); clean(p); } await steady(ps, "1"); });
// 66秒版の復元・68秒の削除・70秒版・75秒の削除が届く順番を、全部（24通り）ためす。同期は、復元のあとにオンにする
for (const first of [0, 1, 2, 3]) test(`【11-R1】66秒版の復元・68秒の削除・70秒版・75秒の削除の順番（はじめが「${["復元", "68秒の削除", "70秒版", "75秒の削除"][first]}」の6通り）→ 戻した155は必ず残る。70秒版は、75秒の削除より先に読んでいれば残る`, async (b, u) => {
  for (const o of perms([0, 1, 2, 3])) if (o[0] === first) { const p = await boot(b, u), at = (k) => o.indexOf(k), name = o.map((k) => ["復元66", "削除68", "版70", "削除75"][k]).join("→"); await p.evaluate(() => { G.strict = true; });
    for (const k of o) { if (k === 0) { await restore(p, [r2a]); await closeDlg(p); await cloudOn(p); } if (k === 1) await delFile(p, ID + 68000); if (k === 2) await p.evaluate((s) => file(s), r2b); if (k === 3) await delFile(p, ID + 75000); if (at(0) <= at(k)) await rest(p, 3); }
    await rest(p); const two = at(2) < at(3) && at(0) < at(3); await safe1(p, two, name); eq((await lives(p)).length, two ? 2 : 1, "ファイルの数 " + name); await run(p, 3500); await quiet(p); clean(p); await p.context().close(); } });
for (const two of [0, 1]) test(`【11-R1】守りを外す前後のどこで${two ? "（原本あり）" : ""}アプリが急に終わっても、そのあとに届く75秒の削除で、戻した記録は消えない`, async (b, u) => {
  for (let k = 1; k <= 14; k++) { const p = await boot(b, u); await restore(p, [r2a]); await closeDlg(p); if (two) await p.evaluate((s) => file(s), r2b); await p.evaluate((k) => { G.strict = true; window.crash = k; }, k); await cloudOn(p); await rest(p, 4); const dead = await p.evaluate(() => !!window.dead); await p.evaluate(() => { window.dead = false; localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await reload(p, { strict: true, crash: 0 }); await delFile(p, ID + 75000); await rest(p); await safe1(p, two, `${k}段目で終了`); await p.context().close(); if (!dead) break; } });
for (const n of [1, 3, 10]) test(`【11-R1】守りを外すときの保存・送信に${n}回ずつ失敗 → やり直したあとも、75秒の削除で消えない`, async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await closeDlg(p); await p.evaluate((s) => file(s), r2b); await p.evaluate((n) => { G.strict = true; G.failPut = n; }, n); await cloudOn(p); await p.evaluate((n) => { fail.put = n; }, n); await rest(p); await wait(p, 130000); await p.evaluate(() => { fail = {}; G.failPut = 0; }); await wait(p, 130000); await rest(p); await delFile(p, ID + 75000); await rest(p); await safe1(p, 1, "75秒の削除のあと"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】戻した記録を1回送ったところで、戻した端末が使えなくなる（守りを外す前）→ 受け取った端末だけでも、そのあとに届く68秒の削除では消えない", async (b, u) => {
  const q = await boot(b, u); await restore(q, [r2a]); await closeDlg(q); await q.evaluate((n) => { G.strict = true; G.upNo = [n]; }, fname(r2a)); await cloudOn(q); const f = (await G(q)).files; eq(Object.keys(f), [fname(r2a)], "はじめに送ったファイル（試験の前提）"); await q.context().close();
  const p = await boot(b, u); await p.evaluate((f) => { G.files = f; G.strict = true; }, f); await cloudOn(p); await rest(p); eq(col(await one(p)), [155, 114], "受け取った記録（試験の前提）"); await delFile(p, ID + 68000); await rest(p); eq((await db(p)).map((s) => col(s)), [[155, 114]], "手元"); eq((await lives(p)).map((s) => col(s)), [[155, 114]], "iCloud"); yes(!/控え/.test(await note1(p)), "控えの知らせが出る"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】対照：戻した記録を、時計が1時間戻ってしまった端末で消す → 受け取って守っていた別の端末からも消え、消した端末にも戻ってこない", async (b, u) => {
  const q = await boot(b, u); await restore(q, [r2a]); await closeDlg(q); await q.evaluate((n) => { G.strict = true; G.upNo = [n]; }, fname(r2a)); await cloudOn(q); const p = await boot(b, u); await p.evaluate((f) => { G.files = f; G.strict = true; }, (await G(q)).files); await cloudOn(p); await rest(p); eq(col(await one(p)), [155, 114], "受け取った記録（試験の前提）");
  await q.clock.setSystemTime(new Date(NOW - 3600e3)); await open(q); await q.evaluate(() => document.querySelector("#rvDel").click()); await run(q, 300); const d = Object.keys((await G(q)).files).filter((n) => n.endsWith(".del")); eq(d.length, 1, "消した印（試験の前提）"); const ps = [p, q]; ps.files = { ...(await G(p)).files, [d[0]]: "" }; await swap(ps, 6, 1500); eq([(await db(p)).length, (await db(q)).length, Object.keys(ps.files).filter((n) => n.endsWith(".json")).length], [0, 0, 0], "2台の手元と iCloud の件数"); for (const x of ps) await reload(x, { strict: true }); await swap(ps, 3, 1500); eq([(await db(p)).length, (await db(q)).length], [0, 0], "開き直したあと"); for (const x of ps) clean(x); });
test("【11-R1】対照：戻した記録を受け取った別の端末で消す → 全部の端末から消え、控えも残らず、開き直しても戻らない", async (b, u) => {
  const p = await u1(b, u, 1), q = await boot(b, u), ps = [p, q]; ps.files = (await G(p)).files; await q.evaluate((f) => { G.files = f; G.strict = true; }, ps.files); await toggle(q); await swap(ps, 5, 1500); await open(q); await q.evaluate(() => document.querySelector("#rvDel").click()); await run(q, 200); ps.files = await q.evaluate(() => G.files); await swap(ps, 5, 1500);
  for (const x of ps) { eq((await db(x)).length, 0, "手元の件数"); await x.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(x, 100); yes(!/控え/.test(await x.evaluate(() => document.querySelector("#rvBody").textContent)), "意図した削除なのに、控えの知らせが出ている"); } eq(Object.keys(ps.files).filter((n) => n.endsWith(".json")), [], "iCloud の記録"); for (const x of ps) { await reload(x, { strict: true }); } await swap(ps, 3, 1500); for (const x of ps) { eq((await db(x)).length, 0, "開き直したあと"); clean(x); } });
test("【11-R1】戻した時刻より新しい削除だが、戻した記録を知らない端末のもの（時計が10分進んでいる）→ 前後を決められないので、消す前に控えを残し、「きろく」から元に戻せる", async (b, u) => {
  const p = await u1(b, u, 1); await delFile(p, NOW + 600000); await sync(p, 5); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); const t = await p.evaluate(() => document.querySelector("#rvBody").textContent); yes(/控え/.test(t) || (await db(p)).length === 1, "消えたうえに、控えもない " + t.slice(0, 80)); if ((await db(p)).length) { await safe1(p, 1, "消さなかった場合"); return; }
  await reload(p, { strict: true }); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 300); await p.evaluate(() => document.querySelector("#restoreDlg").close()); await rest(p); await safe1(p, 1, "控えから戻したあと"); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); yes(!/控え/.test(await p.evaluate(() => document.querySelector("#rvBody").textContent)), "戻したあとも控えの知らせが残る"); await run(p, 3500); await quiet(p); clean(p); });
// 戻した記録でなくても、この端末で直したまま、まだ iCloud に届いたと確かめていない内容は、ほかの端末は知らない
const tagTime = (t, v) => t - (t % 997) + tagText(`${ID}|${v}`) % 997;   // 版 v を見て消した、という目印つきの削除の時刻
for (const [name, off] of [["送れないうちに", 0], ["同期をオフにしている間に", 1]]) for (const pic of [0, 1]) for (const re of [0, 1]) test(`【11-R1】ふつうの記録に、${name}書いた文${pic ? "と写真" : ""}を知らない端末の、あとからの削除が届く${re ? "（再起動をはさむ）" : ""} → 記録は消えるが控えが残り、「元に戻す」で、文も心拍も戻る`, async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); if (off) { await p.evaluate(() => document.querySelector("#cloudBtn").click()); await run(p, 100); } else await p.evaluate(() => { G.failPut = 1e6; }); await open(p); await write7(p, "送っていない文"); if (pic) await addPic(p, 1); await sync(p, 3); if (re) await reload(p, { strict: true, failPut: off ? 0 : 1e6 });
  await delFile(p, NOW + 600000); await p.evaluate(() => { G.failPut = 0; }); if (off) await p.evaluate(() => document.querySelector("#cloudBtn").click()); await sync(p, 6); await run(p, 3500); await sync(p, 3); eq((await db(p)).length, 0, "削除は効く"); yes(/控えが1件/.test(await note1(p)), "控えがない"); await reload(p, { strict: true }); yes(/控えが1件/.test(await note1(p)), "開き直すと控えがない");
  await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 300); await p.evaluate(() => document.querySelector("#restoreDlg").close()); await rest(p); const s = await one(p); eq([h63(s), s.memo, nPh(s)], ["63行", "送っていない文", pic], "戻した記録"); eq((await lives(p)).map((x) => [h63(x), x.memo, nPh(x)]), [["63行", "送っていない文", pic]], "iCloud"); yes(!/控え/.test(await note1(p)), "戻したあとも控えの知らせが残る"); await run(p, 3500); await quiet(p); clean(p); });
for (const [name, seen] of [["送り終わって確かめた文のある記録を、別の端末で消す", 0], ["直したばかりで、まだ確かめ終わっていない版を、別の端末で見て消す", 1]]) test(`【11-R1】対照：${name} → ふつうに消え、控えの知らせも出ない。開き直しても戻らない`, async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); await open(p); await write7(p, "送った文"); if (!seen) await rest(p); const v = (await one(p)).updatedAt; await delFile(p, seen ? tagTime(NOW + 600000, v) : NOW + 600000); await sync(p, 6); await run(p, 3500); await sync(p, 3); eq((await db(p)).length, 0, "件数"); yes(!/控え/.test(await note1(p)), "控えの知らせが出る"); await reload(p, { strict: true }); await sync(p, 4); eq((await db(p)).length, 0, "開き直したあとの件数"); eq(await trashOf(p), [], "控え"); await quiet(p); clean(p); });
const back1 = async (p) => { await note1(p); await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 400); await p.evaluate(() => { const d = document.querySelector("#restoreDlg"); if (d.open) d.close(); }); };
for (const re of [0, 1]) test(`【11-R1】取り込み待ち（iPhone 側の返事を待っている）の記録に、別の端末の、あとからの削除が届く${re ? "・再起動" : ""} → 心拍がそろって確定するまで消さず、控えを残してから消す。「元に戻す」で、待っていた心拍も戻る`, async (b, u) => {
  const p = await u9(b, u, { n: 0 }), id = p.c.id; await p.evaluate(([id, t]) => { G.files = { [`${id}__${t}.del`]: "" }; }, [id, p.c.updatedAt + 36e5]); await sync(p, 3); eq((await db(p)).length, 1, "確定する前の件数"); if (re) { await reload(p, { hold: true, strict: true }); await sync(p, 2); eq((await db(p)).length, 1, "確定する前の件数（再起動）"); }
  await fin9(p); await wait(p, 45000); eq((await db(p)).length, 0, "削除は効く"); yes(/控えが1件/.test(await note1(p)), "控えがない"); await back1(p); await rest(p); const ok = (s) => [col(s)?.length, col(s)?.[9], col(s, "B")?.[9]]; eq(ok(await one(p)), [10, 155, 128], "戻した記録"); eq((await lives(p, id)).map(ok), [[10, 155, 128]], "iCloud"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】停止した証拠のない途中保存の記録を確かめている間に、別の端末の、あとからの削除が届く → 途中保存のまま残すと決めてから、控えを残して消す", async (b, u) => {
  const p = await v2(b, u, { ls: 1, put: 1e6 }); await ends(p, false); await p.evaluate(() => { G.recs = {}; localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await reload(p, { hold: true, strict: true }); await run(p, 300); const s = (await db(p))[0]; yes(s.live, "途中保存（試験の前提）"); await p.evaluate((n) => { G.files[n] = ""; }, `${s.id}__${s.updatedAt + 36e5}.del`); await sync(p, 3); eq((await db(p)).length, 1, "確かめる前の件数");
  await p.evaluate(() => { G.hold = false; window.answer?.(); }); await wait(p, 60000); eq((await db(p)).length, 0, "削除は効く"); yes(/控えが1件/.test(await note1(p)), "控えがない"); await back1(p); await rest(p); const e = await one(p); eq([col(e).slice(0, 9), !!e.live], [col(s).slice(0, 9), false], "戻した記録"); eq((await lives(p, s.id)).length, 1, "iCloud"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】使わなかった原本をまだ送り終えていない記録に、それを知らない端末の、あとからの削除が届く → 控えに本体と原本の両方が残り、「元に戻す」で、どちらも iCloud にそろう", async (b, u) => {
  const p = await boot(b, u, { db: [r2b], files: [r2b] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); await p.evaluate(([n, s]) => { G.upNo = [n]; file(s); }, [fname(r2a), r2a]); await sync(p, 2); await p.evaluate((n) => { G.failPut = 1e6; delete G.files[n]; G.upNo = []; }, fname(r2a)); yes(((await one(p)).kept || []).some((k) => J(col(k)) === V155), "まだ送り終えていない原本（試験の前提）");
  await delFile(p, NOW + 600000); await sync(p, 5); eq((await db(p)).length, 0, "削除は効く"); yes(/控えが1件/.test(await note1(p)), "控えがない"); await p.evaluate(() => { G.failPut = 0; }); await back1(p); await rest(p); await wait(p, 40000); await safe1(p, 1, "戻したあと"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】送れないうちに書いた文と写真がある記録に、それを知らない端末の削除と、そのあとに戻された版が、いっしょに届く → 丸ごと入れかえる前に控えを残し、「元に戻す」で、写真も文も戻る", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); await p.evaluate(() => { G.failPut = 1e6; }); await open(p); await write7(p, "送っていない文"); await addPic(p, 1); await sync(p, 2); await p.evaluate(([d, s]) => { G.files = { [d]: "" }; file(s); G.failPut = 0; }, [`${ID}__${NOW + 600000}.del`, { ...full, memo: "戻したあとの文", updatedAt: NOW + 700000 }]); await sync(p, 6); await run(p, 3500); await sync(p, 3); let s = await one(p); eq([h63(s), s.memo, nPh(s)], ["63行", "戻したあとの文", 0], "入れかわった版"); yes(/控えが1件/.test(await note1(p)), "控えがない");
  await back1(p); await rest(p); s = await one(p); eq([h63(s), s.memo, nPh(s), J(s).includes("送っていない文")], ["63行", "戻したあとの文", 1, true], "元に戻したあと"); yes((await lives(p)).some((x) => nPh(x) === 1 && J(x).includes("送っていない文")), "iCloud"); yes(!/控えが/.test(await note1(p)), "戻したあとも控えの知らせが残る"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R1】戻した記録25件に、前後を決められない削除が一度に届く → 控えは20件まで。入らなかった5件は消さずに残し、1件もなくならない。片づけたら続きが進み、全部を元に戻せる", async (b, u) => {
  const l = Array.from({ length: 25 }, (_, i) => ({ ...rec({ A: [100 + i, 120 + i, 140 + i] }, { updatedAt: ID + 66000 + i * 1e4, end: ID + 3000 + i * 1e4 }), id: ID + i * 1e4, start: ID + i * 1e4 })), want = l.map((s) => [s.id, J(col(s))]).sort(), p = await boot(b, u); await restore(p, l); await closeDlg(p); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (let i = 0; i < 40 && (await db(p)).some((s) => s.back); i++) { await sync(p, 1); await run(p, 3500); } eq((await db(p)).map((s) => [s.id, J(col(s)), !!s.back]).sort(), want.map((x) => [...x, false]), "戻して、iCloud にあると確かめた記録（試験の前提）"); await p.evaluate(([l, t]) => { for (const id of l) G.files[`${id}__${t}.del`] = ""; }, [l.map((s) => s.id), NOW + 600000]); await sync(p, 6);
  const ids = async () => [(await db(p)).map((s) => s.id), (await trashOf(p)).map((k) => Number(k.split(":")[1]))], a = await ids(); eq([a[0].length, a[1].length, new Set(a.flat()).size], [5, 20, 25], "一覧・控え・合わせた件数"); yes(/控えが20件.*いっぱい/.test(await note1(p)), "知らせ"); await reload(p, { strict: true }); await sync(p, 4); const c = await ids(); eq([c[0].length, c[1].length, new Set(c.flat()).size], [5, 20, 25], "開き直したあと"); await back1(p); await rest(p, 6); const d = await ids(); eq([d[0].length, d[1].length, new Set(d.flat()).size], [20, 5, 25], "1回目に戻したあと"); await back1(p); await rest(p, 6);
  eq((await db(p)).map((s) => [s.id, J(col(s))]).sort(), want, "全部を戻したあと"); eq((await p.evaluate(() => Object.entries(G.files).filter(([n]) => n.endsWith(".json")).map(([, j]) => JSON.parse(j)))).map((s) => [s.id, J(col(s))]).sort(), want, "iCloud"); eq(await trashOf(p), [], "控え"); await run(p, 3500); await quiet(p); clean(p); });
const seed1 = (p, l) => p.evaluate((l) => new Promise((ok) => { const q = indexedDB.open("hrTeamMonitorState", 1); q.onsuccess = () => { const t = q.result.transaction("notes", "readwrite"); for (const [id, at, s] of l) t.objectStore("notes").put({ key: "trash:" + id, value: { at, s } }); t.oncomplete = () => { q.result.close(); ok(); }; }; }), l);
for (const old of [1, 0]) test(`【11-R1】控えが20件でいっぱいのときに、前後を決められない削除が届く・${old ? "1件だけ31日前の控え → それと入れかえて、新しい控えを残す" : "どれも30日以内 → 控えは1件も捨てず、記録も消さずに残す。控えを片づけたら、次の確認で、控えを残して消す"}`, async (b, u) => {
  const p = await u1(b, u, 1), l = Array.from({ length: 20 }, (_, i) => { const id = ID - (i + 1) * 1e7; return [id, NOW - (old && i === 7 ? 31 : 2) * DAY, { ...r2a, id, start: id, end: id + 3000 }]; }), ids = async () => (await trashOf(p)).map((k) => Number(k.split(":")[1])); await seed1(p, l); await reload(p, { strict: true }); await delFile(p, NOW + 600000); await sync(p, 5); const t = await ids();
  if (old) eq([(await db(p)).length, t.length, t.includes(ID), l.filter(([id]) => !t.includes(id)).map(([id]) => id)], [0, 20, true, [l[7][0]]], "一覧・控えの数・新しい控え・なくなった控え"); else { eq([(await db(p)).length, t.length, t.includes(ID)], [1, 20, false], "一覧・控えの数・新しい控え"); await safe1(p, 1, "消さずに残した記録"); yes(/いっぱい/.test(await note1(p)), "知らせ"); await p.evaluate(() => document.querySelector("#trashDel").click()); await run(p, 300); await sync(p, 3); eq([(await db(p)).length, await ids()], [0, [ID]], "片づけたあとの一覧と控え"); } clean(p); });
test("【11-R1】控えを置く保存先が、返事をしないまま止まっているときに、前後を決められない削除が届く → 控えを残せないので消さない。ほかの記録の同期は止まらず、直ったら控えを残す", async (b, u) => {
  const p = await u1(b, u, 1); await reload(p, { strict: true, noSide: 2 }); await wait(p, 25000); await p.evaluate(([n, s]) => { G.files[n] = ""; file(s); list(); }, [`${ID}__${NOW + 600000}.del`, c5]); await wait(p, 70000); await sync(p, 3); eq(await has5(p), [100, 101, 102], "ほかの記録"); const s = (await db(p)).find((x) => x.id === ID); yes(s && J(col(s)) === J([168, 114, 112]), "戻した記録 " + J(s && col(s)));
  await reload(p, { strict: true }); await sync(p, 6); await run(p, 3500); await sync(p, 3); eq((await db(p)).filter((x) => x.id === ID).length, 0, "直ったあと：削除が効く"); eq(await trashOf(p), [`trash:${ID}`], "控え"); await quiet(p); clean(p); });
test("【11-R1】戻した記録に、戻したことを知らない版が届いて1つにまとまる → 送る前の保存の中に、もう「戻した時刻」が残っている", async (b, u) => {
  const p = await boot(b, u); await restore(p, [r2a]); await closeDlg(p); const re = (await one(p)).re; yes(re > 0, "戻した時刻（試験の前提）"); await p.evaluate((s) => { G.strict = true; G.failPut = 99; file(s); }, r2b); await cloudOn(p); await sync(p, 2); const s = await one(p); eq([col(s), s.re], [[168, 114, 112], re], "まとめた直後の記録"); clean(p); });
for (const re of [0, 1]) test(`【11-R1】本体も原本も確かめ終わったあとで、前の版のアプリが原本だけを iCloud から片づけた${re ? "（・再起動のあと）" : ""} → 手元の原本から送り直し、空の端末にも155が届く。片づけられ続けても、送信は増え続けない`, async (b, u) => {
  const p = await u1(b, u, 1, { re }), rm = () => p.evaluate((v) => { let k = 0; for (const n in G.files) if (n.endsWith(".json") && JSON.stringify(JSON.parse(G.files[n]).hr["ble:A"]) === v) { delete G.files[n]; k++; } return k; }, V155); eq(await rm(), 1, "片づけた原本（試験の前提）"); await rest(p); await run(p, 3500); await sync(p, 4); await safe1(p, 1, "片づけられたあと"); await quiet(p);
  const q = await boot(b, u); await q.evaluate((f) => { G.files = f; G.strict = true; }, (await G(p)).files); await cloudOn(q); await rest(q); await safe1(q, 1, "空の端末"); const n0 = (await G(p)).puts.length; for (let i = 0; i < 40; i++) { await rm(); await sync(p, 1); await run(p, 3000); } const n = (await G(p)).puts.length - n0; yes(n <= 10, "片づけられ続けた2分あまりの送信 " + n); for (let i = 0; i < 12; i++) { await p.clock.runFor(60000); await sync(p, 1); } await safe1(p, 1, "片づけが止まったあと"); clean(p); });
test("【11-R1】前後を決められない削除と、そのあとに作られた新しい版が、いっしょに届く（新しい版には155がない）→ 丸ごと入れかえる前に控えを残し、155を元に戻せる", async (b, u) => {
  const p = await u1(b, u, 1); await p.evaluate(([del, s]) => { G.files[del] = ""; file(s); }, [`${ID}__${NOW + 600000}.del`, { ...r2b, updatedAt: NOW + 700000, memo: "あとから書いた文" }]); await sync(p, 6); await run(p, 3500); await sync(p, 3); let s = await one(p); eq([col(s), s.memo], [[168, 114, 112], "あとから書いた文"], "新しい版");
  const has = async () => (await hs(p)).includes(V155), list = async () => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); return p.evaluate(() => document.querySelector("#rvBody").textContent); }; yes(await has() || /控え/.test(await list()), "155 が、iCloud にも控えにもない"); if (await has()) return;
  await reload(p, { strict: true }); await list(); await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 300); await p.evaluate(() => document.querySelector("#restoreDlg").open && document.querySelector("#restoreDlg").close()); await rest(p); await run(p, 3500); await sync(p, 3); s = await one(p); yes(await has(), "控えから戻したのに、155 の版が iCloud にない " + J(await hs(p))); eq(s.memo, "あとから書いた文", "新しい文"); yes(!/控え/.test(await list()), "戻したあとも控えの知らせが残る"); clean(p); });
for (const late of [0, 1]) test(`【11-R1】控えが残っている記録が、ほかの端末で戻され、また前後を決められない削除が届く${late ? "（起動してすぐで、前の控えをまだ読めていない）" : ""} → はじめの控えの155とメモが、新しい控えで上書きされて消えない`, async (b, u) => {
  const p = await boot(b, u); await restore(p, [{ ...r2a, memo: "はじめの文" }]); await closeDlg(p); await p.evaluate((s) => file(s), r2b); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); const put = (o) => p.evaluate((o) => { for (const s of o.s || []) file(s); for (const d of o.d || []) G.files[d] = ""; }, o), del = (t) => `${ID}__${NOW + t}.del`, list = async () => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); return p.evaluate(() => document.querySelector("#rvBody").textContent); };
  await put({ d: [del(600000)], s: [{ ...r2b, updatedAt: NOW + 700000, memo: "べつの文" }] }); await sync(p, 6); await run(p, 3500); await sync(p, 2); yes(/控え/.test(await list()), "1回目の控え（試験の前提）"); await put({ s: [{ ...r2b, updatedAt: NOW + 800000, re: NOW + 790000, memo: "べつの文" }] }); await sync(p, 6); await run(p, 3500); if (late) { await reload(p, { strict: true, noSide: 1 }); await sync(p, 3); } await put({ d: [del(900000)] }); await sync(p, 6); await reload(p, { strict: true }); eq((await db(p)).length, 0, "2回目の削除（試験の前提）"); yes(/控え/.test(await list()), "2回目の控え");
  await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 300); await closeDlg(p); await rest(p); await run(p, 3500); await sync(p, 3); yes((await hs(p)).includes(V155), "155 がなくなった " + J(await hs(p))); const s = await one(p); eq(col(s), [168, 114, 112], "手元"); yes(hasText(J(s), "はじめの文") && hasText(J(s), "べつの文"), "文 " + J([s.memo, s.memoOld])); yes(!/控え/.test(await list()), "控えの知らせ"); await quiet(p); clean(p); });
for (const n of [1, 3]) test(`【11-R1】同じ記録が一覧にあるときに控えから戻す・保存に${n}回失敗 → 控えは消えず、再起動のあとも残っていて、もう一度押すと155が戻る`, async (b, u) => {
  const p = await u1(b, u, 1); await p.evaluate(([del, s]) => { G.files[del] = ""; file(s); }, [`${ID}__${NOW + 600000}.del`, { ...r2b, updatedAt: NOW + 700000 }]); await sync(p, 6); await run(p, 3500); await sync(p, 3); const list = async () => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); return p.evaluate(() => document.querySelector("#rvBody").textContent); }, press = async () => { await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 300); await p.evaluate(() => document.querySelector("#restoreDlg").open && document.querySelector("#restoreDlg").close()); };
  for (let i = 0; i < n; i++) { yes(/控え/.test(await list()), `${i}回失敗したあとの控えの知らせ`); await p.evaluate(() => { fail.put = 1; }); await press(); await p.evaluate(() => { fail.put = 0; }); } yes(/控え/.test(await list()), "失敗したのに、控えがない"); await reload(p, { strict: true }); yes(/控え/.test(await list()), "再起動のあとの控え"); await press(); yes(await someHas(p, [155, 114]), "155がない"); await reload(p, { strict: true }); await rest(p); await run(p, 3500); await sync(p, 3); yes((await hs(p)).includes(V155), "155 の版が iCloud にない " + J(await hs(p))); eq(col(await one(p)), [168, 114, 112], "手元"); yes(!/控え/.test(await list()), "戻したあとも控えの知らせが残る"); await quiet(p); clean(p); });
test("【11-R1】対照：戻していないふつうの記録が、別の端末で消された → これまでどおり消え、控えの知らせは出ない", async (b, u) => {
  const p = await boot(b, u, { db: [full], files: [full] }); await cloudOn(p); await rest(p, 3); await delFile(p, NOW + 20000); await sync(p, 3); eq((await db(p)).length, 0, "件数"); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); yes(/まだ記録がありません/.test(await p.evaluate(() => document.querySelector("#rvBody").textContent)) && !/控え/.test(await p.evaluate(() => document.querySelector("#rvBody").textContent)), "画面"); clean(p); });

// ---- R2：iPhone 側の控え（心拍の行・切断の時刻・写し）が全部なくなった ----
// A は 8.10 秒に168 → 8.30 秒に切断（知らせは来ない）→ 9.10 秒の行が168を使い回す → 9.12 秒に停止。アプリごと閉じ、iPhone 側の控えは全部なくなる
async function u2(b, u, o = {}) { const p = await v2(b, u, o); await ends(p, false); await p.evaluate(() => { G.recs = {}; }); await reload(p, o.load || {}); return p; }
const is2 = (s, a, b9) => { eq([col(s)[8], col(s)[9], col(s, "B")[8], col(s, "B")[9]], [167, a, 128, b9], "A・B の8・9秒"); eq([col(s).slice(0, 8), col(s, "B").slice(0, 8)], [up(8, 160), up(8, 120)], "0〜7秒"); };
for (const [n, o] of [["記録の中と待機一覧の両方にある", {}], ["記録の中だけにある", { ls: 1 }], ["待機一覧だけにある", { put: 1 }]]) test(`【11-R2】停止した情報が${n}・iPhone 側の控えは全部ない → 続いていたと確かめられない9秒は空欄、「一部の心拍なし」。値は控えに残り、再起動しても同じ`, async (b, u) => {
  const p = await u2(b, u, o); await wait(p, 18000); let s = await one(p); is2(s, null, null); eq([!!s.lost, !!s.pullTo, !!s.pull], [true, false, false], "印"); eq((s.guess || []).map((h) => [h.k, h.off, h.v]), [["ble:A", 9, 168], ["ble:B", 9, 128]], "控えておいた値"); eq((await G(p)).done.length, 1, "片づけの回数");
  await reload(p); await wait(p, 6000); eq(J(await one(p)), J(s), "再起動のあと"); await open(p); yes(/一部の心拍なし/.test(await p.evaluate(() => document.body.innerText)), "画面の知らせ"); await cloudOn(p); await rest(p, 3); s = await one(p); is2(s, null, null); eq((await lives(p, s.id)).map((q) => [col(q)[9], col(q, "B")[9], !!q.lost]), [[null, null, true]], "iCloud"); clean(p); });
test("【11-R2】同じ秒に本当に測った値（A は8.6秒の168、B は9.05秒の129）は、控えが全部なくても消さない", async (b, u) => {
  const p = await u2(b, u, { last: 8600, cut: 8700, b9: 129 }); await wait(p, 18000); const s = await one(p); is2(s, 168, 129); clean(p); });
for (const n of [1, 3, 10]) test(`【11-R2】確定の保存に${n}回失敗（・途中で再起動）→ 保存できるまで、待機情報を片づけない。最後は空欄と控え`, async (b, u) => {
  const p = await u2(b, u, { load: { failDb: n } }), t = async () => { const s = await one(p); return !!s.pullTo || !s.lost; }; if (await t()) eq((await G(p)).done.length, 0, "保存できていないのに片づけた"); await p.evaluate(() => { fail.put = 2; }); await wait(p, 6000); await reload(p, { failDb: 1 }); await wait(p, n > 3 ? 240000 : 60000); const s = await one(p); is2(s, null, null); eq([!!s.lost, !!s.pullTo, (s.guess || []).length], [true, false, 2], "印と控え"); clean(p); });
test("【11-R2】対照：画面だけを読み直した（iPhone 側のアプリは動いたまま）なら、A の切断は分かり、切れていない B の128は残る", async (b, u) => {
  const p = await v2(b, u); await p.evaluate(() => { G.recs = {}; }); await reload(p); await wait(p, 18000); const s = await one(p); is2(s, null, 128); eq(!!s.lost, true, "印"); clean(p); });
for (const n of [0, 3]) test(`【11-R2】空欄で確定したあとに、接続の知らせが遅れて届く${n ? `（直す保存に${n}回失敗）` : ""} → 切れていない B の128は控えから戻り、A は空欄のまま。再起動しても同じ`, async (b, u) => {
  const p = await v2(b, u); await p.evaluate(() => { G.recs = {}; }); await reload(p, { cuts: false }); await wait(p, 18000); is2(await one(p), null, null); await p.evaluate((n) => { fail.put = n; }, n); await tell(p); await p.clock.runFor(500); await tell(p); await wait(p, 42000); let s = await one(p); is2(s, null, 128); eq(!!s.lost, true, "印"); await reload(p); await wait(p, 6000); s = await one(p); is2(s, null, 128); await cloudOn(p); await rest(p, 3); eq((await lives(p, s.id)).map((q) => [col(q)[9], col(q, "B")[9]]), [[null, 128]], "iCloud"); await quiet(p); clean(p); });
test("【11-R2】対照：停止した証拠がどこにもない（記録中の強制終了）→ 途中保存のまま残し、値を消さない", async (b, u) => {
  const p = await v2(b, u, { ls: 1, put: 1e6 }); await ends(p, false); await p.evaluate(() => { G.recs = {}; }); await reload(p); await wait(p, 18000); const s = await one(p); is2(s, 168, 128); eq([!!s.stopped, !!s.live], [false, false], "印"); clean(p); });
test("【11-R2】空欄にした値と同じ168・128が、前の版のアプリから届いても、確かめられた値としては戻らず、届いた元の版は iCloud に残る。確定した155が届けば入る", async (b, u) => {
  const p = await u2(b, u); await wait(p, 18000); const { guess, kept, mix, cut, lost, stopped, ...x } = await one(p), old = { ...x, hr: { "ble:A": [...col(x).slice(0, 9), 168], "ble:B": [...col(x, "B").slice(0, 9), 128] }, updatedAt: x.updatedAt + 2000 }; await cloudOn(p); await p.evaluate((s) => file(s), old); await rest(p); const s = await one(p); eq(col(s)[9], null, "A の9秒"); yes((await lives(p, x.id)).some((q) => col(q)[9] === 168), "届いた元の版が残っていない"); await quiet(p);
  await p.evaluate((s) => file(s), { ...old, hr: { ...old.hr, "ble:A": [...col(x).slice(0, 9), 155] }, stopped: p.t0 + 9120, updatedAt: s.updatedAt + 9000 }); await rest(p); const e = await one(p); eq([col(e)[9], col(e, "B")[9], !!e.lost], [155, 128, false], "確定した155"); await run(p, 3500); await quiet(p); clean(p); });

// ---- R3：再接続のあとに実際に測った心拍を、切断の前の使い回しと取り違えない ----
// 同じ練習の2つの版。X：心拍の行はあるが、切断の時刻がない（A の9秒＝8.80秒に実測した v。B の9秒は決められない）。Y：心拍の行はないが、切断の時刻がある（A の9秒は空欄、B の128は確か）
async function u3(b, u, v, o = {}) {
  const real = v ? [[8800, v]] : [], X = await v2(b, u, { real }); await ends(X, false); await reload(X, { cutsLost: true }); await wait(X, 12000); const Y = await v2(b, u, { real }); await ends(Y, true); await Y.evaluate(() => { G.recs = {}; }); await reload(Y); await wait(Y, 12000);
  const x = await one(X), y = await one(Y); eq([x.id, x.stopped], [y.id, y.stopped], "同じ練習（試験の前提）"); eq([col(x)[9], col(x, "B")[9], !!x.lost, col(y)[9], col(y, "B")[9], !!y.lost], [v || null, null, true, null, 128, true], "2つの版（試験の前提）"); return [X, Y, x, y];
}
const got3 = (l) => l.map((s) => [col(s)[9], col(s, "B")[9]]);
for (const v of [168, 155]) for (const first of ["X", "Y"]) for (const re of [0, 1]) test(`【11-R3】再接続のあとに${v}を測った版Xと、行がなくなった版Y（${first}のほうが2秒新しい${re ? "・途中で再起動" : ""}）が合わさる → A の${v}も B の128も残る`, async (b, u) => {
  const [X, Y] = await u3(b, u, v), ps = [X, Y]; ps.files = {}; for (const p of ps) await p.evaluate(() => { G.strict = true; }); await (first === "X" ? X : Y).clock.runFor(2000); for (const p of first === "X" ? [Y, X] : [X, Y]) { await p.evaluate((f) => { G.files = f; }, ps.files); await toggle(p); await sync(p, 2); ps.files = await p.evaluate(() => G.files); }
  await swap(ps, 3, 1500); if (re) for (const p of ps) await reload(p, { strict: true, cuts: false }); await swap(ps, 6, 1500); const l = [await one(X), await one(Y)], f = Object.entries(ps.files).filter(([k]) => k.endsWith(".json")).map(([, j]) => JSON.parse(j)); eq(got3(l), [[v, 128], [v, 128]], "2台の A・B の9秒"); yes(f.some((s) => J(got3([s])) === J([[v, 128]])), "iCloud " + J(got3(f))); await steady(ps, "3"); for (const p of ps) clean(p); });
for (const o of perms(["X", "Y", "Z"])) test(`【11-R3】X・Y と、切れる前の168を使い回したままの前の版 Z が ${o.join("→")} の順に空の端末へ届く → 測った168と B の128が残る`, async (b, u) => {
  const [, , x, y] = await u3(b, u, 168), strip = ({ guess, kept, back, ...s }) => s, z = { ...strip(y), mix: undefined, cut: undefined, lost: undefined, stopped: undefined, hr: { "ble:A": [...col(y).slice(0, 9), 168], "ble:B": [...col(y, "B").slice(0, 9), 128] } }, V = { X: strip(x), Y: strip(y), Z: z }; const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (const [i, k] of o.entries()) { await p.evaluate((s) => file(s), { ...V[k], updatedAt: x.updatedAt + 1000 + i * 2000 }); await sync(p, 4); } await rest(p); eq(got3([await one(p)]), [[168, 128]], "手元"); await run(p, 3500); await quiet(p); clean(p); });
for (const o of perms(["Y", "Z", "W"])) test(`【11-R3】測り直しがない：切断が分かっている版 Y と、使い回しの168を持つ前の版 Z・一部なしの版 W が ${o.join("→")} の順に届く → 168は戻らない`, async (b, u) => {
  const [, , x, y] = await u3(b, u, 0), strip = ({ guess, kept, back, ...s }) => s, z = { ...strip(y), mix: undefined, cut: undefined, lost: undefined, stopped: undefined, hr: { "ble:A": [...col(y).slice(0, 9), 168], "ble:B": [...col(y, "B").slice(0, 9), 128] } }, V = { Y: strip(y), Z: z, W: { ...z, lost: true } }; const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); for (const [i, k] of o.entries()) { await p.evaluate((s) => file(s), { ...V[k], updatedAt: x.updatedAt + 1000 + i * 2000 }); await sync(p, 4); } await rest(p); eq(got3([await one(p)]), [[null, 128]], "手元"); await run(p, 3500); await quiet(p); clean(p); });
// c6b8e93 までのアプリが作った「一部なし」の版どうし（マスごとの確かさがない）：どちらが正しいかは、もう分からない。空欄にしても、元の版を2つとも残す
const o3 = (A, B, k, v, t) => rec({ A, B }, { lost: true, end: ID + 2000, updatedAt: ID + t, cut: { ["ble:" + k]: [[1, v]] } }), P3 = o3([167, 168], [128, null], "B", 128, 66000), Q3 = o3([167, null], [128, 128], "A", 168, 68000);
for (const [n, mine, his] of [["Aの168を持つ版が手元", P3, Q3], ["Bの128を持つ版が手元", Q3, P3], ["手元になし", null, null]]) for (const re of [0, 1]) test(`【11-R3】前の形の「一部なし」どうし（${n}${re ? "・再起動" : ""}）→ 決められないマスは空欄でも、168のある版も128のある版も、回収できる形で残る`, async (b, u) => {
  const p = await boot(b, u, mine ? { db: [mine], files: [his] } : { files: [P3, Q3] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); if (re) await reload(p, { strict: true }); await rest(p); const all = [...(await lives(p)), ...(await db(p)).flatMap((s) => [s, ...(s.kept || [])])]; yes(all.some((s) => col(s)[1] === 168) && all.some((s) => col(s, "B")[1] === 128), "残っている版 " + J(all.map((s) => [col(s), col(s, "B")]))); const f = await lives(p); yes(f.some((s) => col(s)[1] === 168) && f.some((s) => col(s, "B")[1] === 128), "iCloud の版 " + J(f.map((s) => [col(s), col(s, "B")]))); await run(p, 3500); await quiet(p); clean(p); });

// ---- R4：メモを100回以上直しても、消した文は戻らない ----
const edits4 = async (p, n) => { for (let i = 1; i <= n; i++) { await type(p, "直した文" + i); await p.evaluate(() => document.querySelector("#memoText").blur()); await p.clock.runFor(30); for (let k = 0; k < 40; k++) { if (await p.evaluate((w) => document.querySelector("#memoSaved").textContent.includes("保存しました") && !window.zz, i)) break; await p.waitForTimeout(3); } } };
for (const n of [99, 100, 101, 250]) test(`【11-R4】文を${n}回直して空にしたあと、前の版のアプリで写真だけを足した古い版が届く → 空のまま、写真は1枚。古い文は戻らず、保存データもふくらまない`, async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("old", 63000)] }); await open(p); await edits4(p, n); await write7(p, ""); const s0 = await one(p); eq(s0.memo || "", "", "空にした文（試験の前提）"); yes(J(s0).length - J(full).length < 12000, `足した項目の大きさ ${J(s0).length - J(full).length}`); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 3); await p.evaluate((s) => file(s), { ...oldMemo("old", 0, { photos: [PNG] }), updatedAt: s0.updatedAt + 5000 }); await sync(p, 7); await rest(p, 3);
  const s = await one(p); eq([h63(s), s.memo || "", nPh(s)], ["63行", "", 1], "手元"); eq((await lives(p)).map((x) => [h63(x), x.memo || "", nPh(x)]), [["63行", "", 1]], "iCloud"); await reload(p, { strict: true }); await sync(p, 4); eq((await one(p)).memo || "", "", "再起動のあと"); const q = await boot(b, u, { db: [{ ...oldMemo("old", 0, { photos: [PNG] }), updatedAt: s0.updatedAt + 5000 }], files: await lives(p) }); await cloudOn(q); await rest(q, 4); eq((await one(q)).memo || "", "", "写真を足した端末がアプリを新しくしたあと"); await run(p, 3500); await quiet(p); clean(p); clean(q); });
for (const [n, mk, want] of [["別の端末（新しい版）で、消したあとに書いた新しい文", (t) => ({ ...newMemo("新しい文", t, ["old"]) }), "新しい文"], ["別の端末（新しい版）で、消したあとに、もう一度書いた同じ文", (t) => newMemo("old", t, [""]), "old"], ["前の版のアプリで書いた、見たことのない文", (t) => oldMemo("前の版で書いた文", t), "前の版で書いた文"]]) test(`【11-R4】対照：文を120回直して消したあとに届いた、${n} → 本文になる`, async (b, u) => {
  const p = await boot(b, u, { db: [oldMemo("old", 63000)] }); await open(p); await edits4(p, 120); await write7(p, ""); const t = (await one(p)).updatedAt - ID + 5000; await cloudOn(p); await sync(p, 3); await p.evaluate((s) => file(s), mk(t)); await rest(p, 4); const s = await one(p); eq([h63(s), s.memo], ["63行", want], "手元"); await run(p, 3500); await quiet(p); clean(p); });

// ---- R5：要求が重なっても、返事の来なかった要求を必ずやり直す ----
const c5 = { ...rec({ A: [100, 101, 102] }), id: ID + 7200e3, start: ID + 7200e3, end: ID + 7202e3, updatedAt: ID + 7300e3 }, has5 = async (p) => { const s = (await db(p)).find((x) => x.id === c5.id); return s ? col(s) : null; }, gets5 = async (p) => (await G(p)).gets.filter((n) => n === fname(c5)).length;
for (const gap of [30000, 100000]) test(`【11-R5】1つめを読んだ${gap / 1000}秒あとに2つめを頼み、その返事だけがなくなる（一覧も届かない）→ 2分あまりで頼み直して読む`, async (b, u) => {
  const p = await boot(b, u, { files: [a10] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p, 2); await wait(p, gap); await p.evaluate((s) => { file(s); G.holdGet = true; list(); }, c5); await run(p, 200); eq(await gets5(p), 1, "はじめの要求（試験の前提）"); await p.evaluate(() => { G.holdGet = false; }); await wait(p, 205000); eq(await has5(p), [100, 101, 102], "読めた心拍"); const n = await gets5(p); yes(n === 2 || n === 3, "要求の回数 " + n); await wait(p, 300000); await sync(p, 5); yes((await gets5(p)) <= 3, "読めたあとも、読み続ける " + (await gets5(p))); clean(p); });   // 頼み直し1回と、間をおいた確かめ直し（印が秒までしか分からないファイル）1回まで
for (const back5 of [1, 0]) test(`【11-R5】返事を待つ間に、端末の時計が1日${back5 ? "戻る" : "進む"} → 同期は止まらず、頼み直して読む。頼みすぎない`, async (b, u) => {
  const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await p.evaluate((s) => { file(s); G.holdGet = true; list(); }, c5); await run(p, 200); eq(await gets5(p), 1, "はじめの要求（試験の前提）"); const t = await p.evaluate(() => Date.now()); await p.clock.setSystemTime(new Date(t + (back5 ? -DAY : DAY))); await p.evaluate(() => { G.holdGet = false; }); await wait(p, 140000); await sync(p, 4); eq(await has5(p), [100, 101, 102], "読めた心拍"); yes((await gets5(p)) <= 3, "要求の回数 " + (await gets5(p))); await rest(p, 3); await quiet(p); clean(p); });
test("【11-R5】返事を待っている間に、画面が10分止まっていた（画面の中の時計は進まず、端末の時計だけが進む）→ 戻ったら2分待たずに、すぐ頼み直して読む", async (b, u) => {
  const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await p.evaluate((s) => { file(s); G.holdGet = true; list(); }, c5); await run(p, 200); eq(await gets5(p), 1, "はじめの要求（試験の前提）"); await p.clock.setSystemTime(new Date(await p.evaluate(() => Date.now()) + 600000)); await p.evaluate(() => { G.holdGet = false; }); await sync(p, 3); eq(await has5(p), [100, 101, 102], "読めた心拍"); yes((await gets5(p)) <= 3, "要求の回数 " + (await gets5(p))); clean(p); });
test("【11-R5】3つの要求が、0秒・40秒・80秒にずれて出て、全部の返事がなくなる → それぞれ2分あまりで頼み直し、全部そろう。そのあとは読み続けない", async (b, u) => {
  const p = await boot(b, u), l = [0, 1, 2].map((i) => ({ ...c5, id: c5.id + i * 1e6, start: c5.id + i * 1e6, end: c5.id + i * 1e6 + 2000, updatedAt: c5.updatedAt + i * 1e6 })); await p.evaluate(() => { G.strict = true; G.holdGet = true; }); await cloudOn(p); for (const s of l) { await p.evaluate((s) => { file(s); list(); }, s); await wait(p, 40000); } eq((await G(p)).gets.length, 3, "はじめの要求（試験の前提）"); await p.evaluate(() => { G.holdGet = false; }); await wait(p, 130000); eq((await db(p)).map((s) => col(s)), l.map(() => [100, 101, 102]), "読めた心拍"); const n = (await G(p)).gets.length; yes(n <= 9, "要求の回数 " + n); await wait(p, 60000); await wait(p, 300000); const m = (await G(p)).gets.length; yes(m <= 9, `そろったあとも読み続ける ${n}→${m}`); clean(p); });
for (const min of [1, 30]) test(`【11-R5】返事がなくなり、頼み直すための一覧の返事も${min}分間届かない → 届くようになったら、手を触れなくても読む。頼みすぎない`, async (b, u) => {
  const p = await boot(b, u); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await p.evaluate((s) => { file(s); G.holdGet = true; list(); }, c5); await run(p, 200); eq(await gets5(p), 1, "はじめの要求（試験の前提）"); await p.evaluate(() => { G.holdList = true; G.holdGet = false; G.starts = 0; const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => { if (m.cmd === "cloudStart") G.starts++; f(m); }; }); await wait(p, 120000); for (let i = 0; i < min * 2; i++) { await p.clock.runFor(30000); await p.waitForTimeout(3); } eq(await has5(p), null, "まだ届かない（試験の前提）"); const n = await p.evaluate(() => G.starts); yes(n <= 8 + min / 5, "一覧を頼んだ回数 " + n);
  await p.evaluate(() => { G.holdList = false; }); for (let i = 0; i < 22 && !(await has5(p)); i++) { await p.clock.runFor(30000); await p.waitForTimeout(5); } eq(await has5(p), [100, 101, 102], "読めた心拍"); yes((await gets5(p)) <= 3, "要求の回数 " + (await gets5(p))); await rest(p, 3); await quiet(p); clean(p); });
test("【11-R5】読んでいる間に中身が変わり、前の中身への返事だけが届いて、新しい中身への返事がなくなる → 2分待たずに、数秒で頼み直して読む", async (b, u) => {
  const p = await boot(b, u), n5 = { ...c5, hr: { "ble:A": [100, 101, 139] } }; await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await p.evaluate(([s, n]) => { G.mod = { [n]: "1798106400000001-20" }; file(s); G.holdGet = true; list(); }, [c5, fname(c5)]); await run(p, 200); await p.evaluate(([s, n]) => { G.mod = { [n]: "1798106400000999-20" }; file(s); list(); }, [n5, fname(c5)]); await run(p, 200); eq(await gets5(p), 2, "はじめの2つの要求（試験の前提）");
  await p.evaluate(([n, j]) => { const q = G.reqs.find((m) => m.name === n); G.holdGet = false; window.__nativeHR({ type: "cloudItem", name: n, json: j, req: q.req }); }, [fname(c5), J(c5)]); await wait(p, 10000); eq(await has5(p), [100, 101, 139], "10秒あとの心拍"); yes((await gets5(p)) <= 4, "要求の回数 " + (await gets5(p))); await rest(p, 3); await quiet(p); clean(p); });
test("【11-R5】対照：何も困っていないときは、一覧も中身も、頼み続けない（記録3件・開いたまま10分で、一覧は1回まで・中身は0回）", async (b, u) => {
  const l = [a10, c5, { ...full, id: ID + 2e6, start: ID + 2e6, end: full.end + 2e6, stopped: full.stopped + 2e6, updatedAt: full.updatedAt + 2e6 }], p = await boot(b, u, { db: l, files: l }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); await wait(p, 30000); await rest(p, 2); await p.evaluate(() => { G.starts = 0; const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => { if (m.cmd === "cloudStart") G.starts++; f(m); }; }); const k = (await G(p)).gets.length; for (let i = 0; i < 10; i++) { await p.clock.runFor(60000); await p.waitForTimeout(4); } const n = await p.evaluate(() => G.starts); yes(n <= 1, "一覧を頼んだ回数 " + n); eq((await G(p)).gets.length, k, "中身を頼んだ回数"); await quiet(p); clean(p); });
test("【11-R5】返事がずっと来ない → 頼み続けるが、間をあけて、1時間に20回より多くは頼まない。来るようになったら、手を触れなくても読む", async (b, u) => {
  const p = await boot(b, u); await p.evaluate(() => { G.strict = true; G.holdGet = true; }); await cloudOn(p); await p.evaluate((s) => { file(s); list(); }, c5); for (let i = 0; i < 60; i++) { await p.clock.runFor(60000); await p.waitForTimeout(5); } const n = await gets5(p); yes(n >= 4 && n <= 20, "1時間に頼んだ回数 " + n); await p.evaluate(() => { G.holdGet = false; }); for (let i = 0; i < 12; i++) { await p.clock.runFor(60000); await p.waitForTimeout(8); } eq(await has5(p), [100, 101, 102], "読めた心拍"); clean(p); });
test("【11-R5】対照：下書きなどを置く別の保存先が、返事をしないまま止まっている → 同期は止まらない（届いた記録が入り、直したメモも送る）", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await cloudOn(p); await sync(p, 2); await reload(p, { strict: true, noSide: 2 }); await p.evaluate((s) => { file(s); list(); }, c5); await wait(p, 30000); await rest(p, 3); eq(await has5(p), [100, 101, 102], "届いた記録"); await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 100); await p.evaluate(() => [...document.querySelectorAll(".sess")].pop().click()); await run(p, 60); await write7(p, "直した"); await rest(p, 4);
  eq((await lives(p, ID)).map((s) => s.memo), ["直した"], "iCloud に送ったメモ"); await quiet(p); clean(p); });

// ---- R6：こわれたファイルが、正常な中身に戻ったら取り込む ----
const bad6 = async (b, u, o = {}) => { const p = await boot(b, u, o); await p.evaluate(([n, x]) => { G.strict = true; G.files[n] = x; G.mod = { [n]: "1798106400000001-20" }; }, [fname(b10), BAD]); await cloudOn(p); await sync(p, 3); return p; }, fix6 = (p, mod) => p.evaluate(([n, j, m]) => { G.files[n] = j; G.mod[n] = m; }, [fname(b10), J(b10), mod]);
const is6b = async (p) => { const s = await one(p); eq([col(s), s.memo], [col(b10), b10.memo], "手元"); };
for (const [n, away, mod] of [["一覧からいったん消えて、別の変更情報で戻る", 1, "1798106400000999-400"], ["一覧からいったん消えて、同じ変更情報で戻る", 1, "1798106400000001-20"], ["一覧に出たまま、変更情報が変わる", 0, "1798106400000999-400"]]) for (const re of [0, 1]) test(`【11-R6】こわれたファイルが、${n}${re ? "（間に再起動）" : ""} → 自動で読み直し、心拍とメモが入る`, async (b, u) => {
  const p = await bad6(b, u); eq((await db(p)).length, 0, "はじめは読めない（試験の前提）"); if (away) { await p.evaluate((n) => { delete G.files[n]; }, fname(b10)); await sync(p, 3); } if (re) await reload(p, { strict: true, mod: await p.evaluate(() => G.mod) }); await fix6(p, mod); await sync(p, 8); await is6b(p); await rest(p, 3); await quiet(p); clean(p); });
test("【11-R6】名前も変更情報も同じまま、中身だけが正常に戻る → 一覧の知らせだけで、間をあけて読み直し、10分あまりのうちに入る。こわれたままの間も、読みすぎない", async (b, u) => {
  const p = await bad6(b, u); for (let i = 0; i < 20; i++) { await sync(p, 1); await p.clock.runFor(30000); await p.waitForTimeout(5); } const n = (await G(p)).gets.length; yes(n <= 9, "こわれている10分の間に読んだ回数 " + n); await fix6(p, "1798106400000001-20"); for (let i = 0; i < 25; i++) { await sync(p, 1); await p.clock.runFor(30000); await p.waitForTimeout(5); } await is6b(p); clean(p); });
test("【11-R6】通信の失敗（読めなかった）は、こわれたファイルとして扱わず、電波が戻ったらすぐ読む。こわれたファイルがあっても、ほかの記録の同期は止まらない", async (b, u) => {
  const p = await bad6(b, u); await p.evaluate((s) => { file(s); G.failGet = true; }, c5); await sync(p, 3); eq(await has5(p), null, "電波がない間（試験の前提）"); await p.evaluate(() => { G.failGet = false; }); await sync(p, 2); await run(p, 300); eq(await has5(p), [100, 101, 102], "ほかの記録"); await open(p); await write7(p, "ここで書いた文"); await sync(p, 3); eq((await lives(p, c5.id)).length ? (await files(p, c5.id)).map(([, j]) => JSON.parse(j).memo) : 0, ["ここで書いた文"], "ほかの記録を直して送る"); await fix6(p, "1798106400000999-400"); await sync(p, 4); eq((await db(p)).map((s) => col(s)), [[171, 168, 155, 130], [100, 101, 102]], "両方の記録"); clean(p); });
test("【11-R6】手元の記録と同じ名前のファイルがこわれ、別の名前で送り直したあとで、こわれていたほうが正常な新しい中身に戻る → 130とメモを取り込み、1つにまとまる", async (b, u) => {
  const p = await boot(b, u, { db: [a10] }), n = fname(a10); await p.evaluate(([n, x]) => { G.strict = true; G.files[n] = x; G.mod = { [n]: "1798106400000001-20" }; }, [n, BAD]); await cloudOn(p); await rest(p, 4); yes((await G(p)).puts.length === 1, "別の名前で1回送る（試験の前提）"); await p.evaluate((n) => { delete G.files[n]; }, n); await sync(p, 3); await p.evaluate(([n, j]) => { G.files[n] = j; G.mod[n] = "1798106400000999-400"; }, [n, J({ ...b10, updatedAt: a10.updatedAt })]); await rest(p); await is10(p); await quiet(p); clean(p); });

// ---- R7：送り直したファイルも、いつもこわれる ----
// spoil：書いたものが、いつもこわれて残る。rot：書けているのに、読むときだけこわれる
for (const k of ["spoil", "rot"]) for (const re of [0, 1]) test(`【11-R7】送り直したファイルが${k === "spoil" ? "いつもこわれて残る" : "読むときだけいつもこわれる"}${re ? "・何度も再起動" : ""} → 3時間たってもファイルは4つまで・送るのは間をあけて8回まで。手元の記録はそのまま、画面で「そろえられていない」と分かり、直ったら同期が進む`, async (b, u) => {
  const p = await boot(b, u, { db: [a10] }), n = fname(a10); await p.evaluate(([n, x, k]) => { G.strict = true; G.files[n] = x; G.mod = {}; G[k] = true; }, [n, BAD, k]); await cloudOn(p); for (let i = 0; i < 90; i++) { await sync(p, 1); await p.clock.runFor(8000); await p.clock.fastForward(110000); await p.clock.runFor(2000); await p.waitForTimeout(4); if (re && i % 15 === 14) await reload(p, { strict: true, mod: {}, [k]: true }); }
  let g = await G(p); yes(Object.keys(g.files).length <= 4 && g.puts.length <= 8, `ファイル ${Object.keys(g.files).length}・送信 ${g.puts.length}`); yes(g.gets.length <= (re ? 260 : 130), "読んだ回数 " + g.gets.length); eq(col(await one(p)), [171, 168, 155], "手元の記録"); yes(!g.removed.includes(n) && g.removed.every((x) => g.puts.some((q) => q === x || q?.name === x || `${q?.id}__${q?.t}.json` === x)), "この端末が送っていないファイルを消した " + J(g.removed)); await p.evaluate(() => document.querySelector('#tabs [data-v=settings]')?.click()); const t = await p.evaluate(() => document.querySelector("#cloudState").textContent); yes(/そろえられていません/.test(t) && /この端末に残っています/.test(t), "表示 " + t);
  await p.evaluate((k) => { G[k] = false; }, k); for (let i = 0; i < 33; i++) { await sync(p, 1); await p.clock.runFor(120000); await p.waitForTimeout(4); } await rest(p, 4); g = await G(p); const ok = Object.entries(g.files).filter(([m, j]) => m.endsWith(".json") && j !== BAD).map(([, j]) => col(JSON.parse(j))); yes(ok.length >= 1 && ok.every((h) => J(h) === J([171, 168, 155])), "直ったあとの iCloud " + J(ok)); yes(!/そろえられていません/.test(await p.evaluate(() => document.querySelector("#cloudState").textContent)), "直ったあとの表示"); await quiet(p); clean(p); });
test("【11-R7】こわれ続けている間に、手元でメモを直す・ほかの記録を足す → ほかの記録はふつうに同期し、直したメモも、直ったら送られる", async (b, u) => {
  const p = await boot(b, u, { db: [a10] }), n = fname(a10); await p.evaluate(([n, x]) => { G.strict = true; G.files[n] = x; G.mod = {}; G.spoil = true; }, [n, BAD]); await cloudOn(p); for (let i = 0; i < 20; i++) { await sync(p, 1); await p.clock.runFor(8000); await p.clock.fastForward(50000); await p.clock.runFor(2000); await p.waitForTimeout(4); } const k = (await G(p)).puts.length; await open(p); await write7(p, "直したメモ"); for (let i = 0; i < 20; i++) { await sync(p, 1); await p.clock.runFor(8000); await p.clock.fastForward(50000); await p.clock.runFor(2000); await p.waitForTimeout(4); } yes((await G(p)).puts.length <= k + 2, `メモを直したあとの送信 ${k}→${(await G(p)).puts.length}`); yes(Object.keys((await G(p)).files).length <= 5, "ファイルの数");   // 直した分の1回と、間をおいた試し1回まで
  await p.evaluate((s) => { file(s); }, c5); await sync(p, 3); eq(await has5(p), [100, 101, 102], "ほかの記録"); await p.evaluate(() => { G.spoil = false; }); for (let i = 0; i < 33; i++) { await sync(p, 1); await p.clock.runFor(8000); await p.clock.fastForward(110000); await p.clock.runFor(2000); await p.waitForTimeout(4); } await rest(p, 3); const ok = (await files(p)).filter(([m, j]) => m.endsWith(".json") && j !== BAD).map(([, j]) => JSON.parse(j)); yes(ok.some((s) => s.memo === "直したメモ" && J(col(s)) === J([171, 168, 155])), "直したメモが iCloud にない " + ok.length); clean(p); });
test("【11-R7】対照：こわれたファイルが1つだけなら、別の名前で1回送り直して、ふつうにそろう", async (b, u) => {
  const p = await boot(b, u, { db: [a10] }); await p.evaluate(([n, x]) => { G.strict = true; G.files[n] = x; G.mod = {}; }, [fname(a10), BAD]); await cloudOn(p); await rest(p, 4); const g = await G(p); eq([g.puts.length, okFiles(g).length], [1, 1], "送信と読めるファイル"); yes(!/そろえられていません/.test(await p.evaluate(() => document.querySelector("#cloudState").textContent)), "表示"); await quiet(p); clean(p); });

// ---- R8：本体のほかに原本があるときも、中身の変更を見落とさない ----
// 手元は70秒版。iCloud に70秒版と66秒版（どちらも4行目は空）→ 食い違うので、本体のほかに原本が残る。そのあと66秒のファイルだけが、同じ名前・同じ長さ・同じ変更の印のまま [155,114,125,139] に変わる
const m8 = rec({ A: [168, 114, 112, null] }, { updatedAt: ID + 70000, end: ID + 3000 }), k8 = (h) => rec({ A: h }, { updatedAt: ID + 66000, end: ID + 3000, memo: h[3] ? "" : " " }), a8 = k8([155, 94, 125, null]), b8 = k8([155, 114, 125, 139]);
async function u8(b, u, mod = SEC) { const p = await boot(b, u, { db: [m8], files: [m8, a8] }); await p.evaluate(([l, m]) => { G.strict = true; G.mod = Object.fromEntries(l.map((n) => [n, m])); }, [[fname(m8), fname(a8)], mod]); await cloudOn(p); await rest(p, 3); yes((await lives(p)).length >= 2, "原本が残っている（試験の前提）"); return p; }
const swap8 = (p) => p.evaluate(([n, j]) => { if (G.files[n] === undefined) throw new Error("66秒のファイルがない"); G.files[n] = j; }, [fname(b8), J(b8)]), v8 = async (p) => col(await one(p))[3];
test("【11-R8】原本が、確かめた直後に、同じ変更の印のまま変わる → 30秒あとの一覧で読み直して、139が入る", async (b, u) => { const p = await u8(b, u); await swap8(p); await wait(p, 30000); await rest(p); eq(await v8(p), 139, "4行目"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R8】2回確かめ終わったあとに原本が変わる → 記録を開いたときに読み直して、139が入る", async (b, u) => { const p = await u8(b, u); for (let i = 0; i < 8; i++) { await sync(p, 1); await wait(p, 10000); } await swap8(p); await p.clock.fastForward(660000); await run(p, 100); await open(p); await run(p, 500); await rest(p); eq(await v8(p), 139, "4行目"); clean(p); });
test("【11-R8】2回確かめ終わったあとに原本が変わり、開いたまま1日たつ → 1日に1回の確認で、139が入る", async (b, u) => { const p = await u8(b, u); for (let i = 0; i < 8; i++) { await sync(p, 1); await wait(p, 10000); } await swap8(p); await p.clock.fastForward(DAY + 60000); await run(p, 100); await rest(p); eq(await v8(p), 139, "4行目"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R8】再起動のあとも、原本の変更を1日のうちに見つける", async (b, u) => { const p = await u8(b, u); for (let i = 0; i < 8; i++) { await sync(p, 1); await wait(p, 10000); } await swap8(p); const mod = await p.evaluate(() => G.mod); await p.clock.fastForward(DAY + 60000); await reload(p, { strict: true, mod }); await rest(p); eq(await v8(p), 139, "4行目"); clean(p); });
test("【11-R8】原本を片づける直前に中身が変わっていた（変更の印は同じ）→ 片づける前に読み直し、139をなくさない", async (b, u) => {
  const p = await u8(b, u); for (let i = 0; i < 8; i++) { await sync(p, 1); await wait(p, 10000); } await swap8(p); await p.evaluate((s) => { file(s); G.mod[`${s.id}__${s.updatedAt}.json`] = "1798106400123456-400"; }, rec({ A: [155, 114, 125, 111] }, { ...done, end: ID + 62200, updatedAt: (await one(p)).updatedAt + 5000 })); await rest(p); const all = (await lives(p)).map((s) => col(s)[3]); yes(all.includes(139) || (await v8(p)) === 139, "139 がどこにもない " + J(all)); clean(p); });
test("【11-R8】手元にすべて入っている古いファイルが、送信の失敗で片づけを待っている間に、同じ変更の印のまま139の入った中身に変わる → 片づける直前に読み直し、139が残る", async (b, u) => {
  const c8 = { ...k8([168, 114, 112, null]), memo: "" }, d8 = { ...k8([168, 114, 112, 139]), memo: " " }; eq([fname(c8), J(c8).length], [fname(d8), J(d8).length], "同じ名前・同じ長さ（試験の前提）"); const p = await boot(b, u, { db: [m8], files: [c8] }); await p.evaluate(([n, m]) => { G.strict = true; G.mod = { [n]: m }; G.failPut = 1e6; }, [fname(c8), FINE]); await cloudOn(p); await sync(p, 4); await wait(p, 12000); await sync(p, 2); yes((await files(p)).some(([n]) => n === fname(c8)), "片づけを待っている（試験の前提）");
  await p.evaluate(([n, j]) => { G.files[n] = j; G.failPut = 0; }, [fname(d8), J(d8)]); await wait(p, 40000); await rest(p, 4); eq(await v8(p), 139, "4行目"); yes((await hs(p)).includes(J([168, 114, 112, 139])), "iCloud " + J(await hs(p))); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R8】原本（66秒版）を読んだが、まだ確かめ終わらないうちに、68秒の削除を知っている端末がそれを片づける → 本体のすぐ手前に1回だけ送り直し、どちらの端末とも落ち着く", async (b, u) => {
  const p = await boot(b, u, { db: [r2b], files: [r2b, r2a] }), q = await boot(b, u, { db: [r2b] }), ps = [p, q]; for (const x of ps) await x.evaluate(() => { G.strict = true; }); await q.evaluate((d) => { G.files[d] = ""; }, `${ID}__${ID + 68000}.del`); await toggle(q); await sync(q, 2); await p.evaluate((n) => { G.upNo = [n]; }, fname(r2a)); await cloudOn(p); await sync(p, 2); const s0 = await one(p); yes((s0.kept || []).some((k) => J(col(k)) === V155), "まだ確かめ終わっていない（試験の前提）"); await p.evaluate((n) => { delete G.files[n]; G.upNo = []; }, fname(r2a)); ps.files = { ...(await G(p)).files };
  await swap(ps, 8, 1500); await swap(ps, 3, 20000); const n = async () => (await G(p)).puts.length + (await G(q)).puts.length, k = await n(), h = Object.entries(ps.files).filter(([x]) => x.endsWith(".json")).map(([, j]) => J(col(JSON.parse(j)))); yes(h.includes(V155) && h.includes(V168) && h.length === 2, "iCloud の版 " + J(h)); const e = await one(p); eq([e.kept, col(e)], [undefined, [168, 114, 112]], "確かめ終わっている"); yes(k <= 4, "送信の回数 " + k); await swap(ps, 4, 60000); eq(await n(), k, "落ち着いたあとの送信"); for (const x of ps) clean(x); });
test("【11-R8】確かめ終わった原本（66秒版）を、68秒の削除を知っている端末が片づけ、こちらは再起動する → 本体のすぐ手前に1回だけ送り直し、どちらの端末とも落ち着く", async (b, u) => {
  const p = await boot(b, u, { db: [r2b], files: [r2b, r2a] }), q = await boot(b, u, { db: [r2b] }), ps = [p, q]; for (const x of ps) await x.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p); eq((await one(p)).kept, undefined, "確かめ終わっている（試験の前提）"); const f = { ...(await G(p)).files }; await q.evaluate((f) => { G.files = f; }, { ...f, [`${ID}__${ID + 68000}.del`]: "" }); await toggle(q); await sync(q, 3); ps.files = { ...(await G(q)).files }; yes(!ps.files[fname(r2a)], "片づけられた（試験の前提）"); await p.evaluate((f) => { G.files = f; }, ps.files); await reload(p, { strict: true }); const k = (await G(p)).puts.length;
  await swap(ps, 6, 1500); await swap(ps, 3, 20000); const g = await G(p), v = Object.entries(ps.files).filter(([n]) => n.endsWith(".json")).map(([n, j]) => [J(col(JSON.parse(j))), Number(n.split("__")[1].split(".")[0])]); eq(v.map((x) => x[0]).sort(), [V155, V168], "iCloud の版"); eq(g.puts.length - k, 1, "送り直した回数"); const at = (h) => v.find((x) => x[0] === h)[1]; yes(at(V168) - at(V155) > 0 && at(V168) - at(V155) < 1000, "原本の位置 " + (at(V168) - at(V155))); await swap(ps, 3, 60000); eq((await G(p)).puts.length - k, 1, "落ち着いたあと"); for (const x of ps) clean(x); });
test("【11-R8】対照：確定した本体（70秒版）より新しい、確定していない原本（75秒版）がある → 本体を原本より新しくそろえる。その間（72秒）の削除を知っている端末と同期しても、本体も原本も片づけられず、送り合いにならない", async (b, u) => {
  const s8 = { ...m8, stopped: ID + 3000 }, o8 = rec({ A: [155, 114, 112, null] }, { updatedAt: ID + 75000, end: ID + 3000 }), p = await boot(b, u, { db: [s8], files: [s8, o8] }), q = await boot(b, u), ps = [p, q]; await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await rest(p, 4); const t = (await files(p)).map(([n, j]) => [Number(n.split("__")[1].split(".")[0]), col(JSON.parse(j))[0]]).sort((x, y) => y[0] - x[0]); eq(t.map((x) => x[1]), [168, 155], "新しい順のファイル");
  await q.evaluate(([f, d]) => { G.files = { [d]: "" }; G.strict = true; }, [0, `${ID}__${ID + 72000}.del`]); await toggle(q); await sync(q, 3); ps.files = { ...(await G(p)).files }; await swap(ps, 8, 1500); const k = (await G(p)).puts.length + (await G(q)).puts.length, v = Object.entries(ps.files).filter(([n]) => n.endsWith(".json")).map(([, j]) => col(JSON.parse(j))[0]).sort(); eq(v, [155, 168], "iCloud の版"); eq([col(await one(p))[0], col(await one(q))[0]], [168, 168], "2台の手元"); await swap(ps, 4, 20000); eq((await G(p)).puts.length + (await G(q)).puts.length, k, "そろったあとの送信"); for (const x of ps) clean(x); });
test("【11-R8】対照：原本のある記録が20件あっても、落ち着いたあとの一覧では読み直さず、起動のたびに全部を読まない", async (b, u) => {
  const l = Array.from({ length: 20 }, (_, i) => [m8, a8].map((s) => ({ ...s, id: ID + i * 1e6, start: ID + i * 1e6, end: s.end + i * 1e6, updatedAt: s.updatedAt + i * 1e6 }))), p = await boot(b, u, { db: l.map((x) => x[0]), files: l.flat() }); await p.evaluate((f) => { G.strict = true; G.mod = new Proxy({}, { get: () => f }); }, FINE); await cloudOn(p); for (let i = 0; i < 12; i++) { await sync(p, 1); await wait(p, 5000); } await rest(p); const k = (await G(p)).gets.length; for (let i = 0; i < 12; i++) { await sync(p, 1); await wait(p, 5000); } eq((await G(p)).gets.length - k, 0, "落ち着いたあとに読んだ回数"); clean(p); });

// ---- R9：取り込みを待っている間に届いた、別の端末の心拍 ----
// 停止のあと、iPhone 側の返事を待っている間に、別の端末の版（選手C [130,131,132] とメモ）が届き、そのあと iCloud から消える
async function u9(b, u, o = {}) {
  const p = await v2(b, u, { real: [[8800, 155]], ...o }); await p.evaluate(() => { localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await reload(p, { hold: true, strict: true }); await run(p, 300); const s = (await db(p))[0]; yes(s.pullTo, "取り込み待ち（試験の前提）");
  const { pullTo, pull, ...x } = s, c = { ...x, hr: { ...x.hr, "ble:A": [...x.hr["ble:A"].slice(0, 9), null], "ble:C": [130, 131, 132, ...Array(7).fill(null)] }, people: { ...x.people, "ble:C": { name: "ひなた", maxHr: 190, chara: "" } }, memo: "別の端末の文", updatedAt: s.updatedAt + 3000, ...o.other }; p.c = c; await p.evaluate((s) => file(s), c); await sync(p, o.n ?? 3); return p;
}
const fin9 = async (p, more = {}) => { await reload(p, { hold: false, strict: true, ...more }); await wait(p, 15000); }, is9 = (s) => { eq(col(s, "C"), [130, 131, 132, ...Array(7).fill(null)], "選手C"); eq([col(s)[9], col(s, "B")[9], s.memo], [155, 128, "別の端末の文"], "A・B の9秒とメモ"); yes(!s.pullTo && !s.pull, "確定していない"); };
for (const re of [0, 1, 2]) test(`【11-R9】待っている間に届いた版が iCloud から消え、${re ? `${re}回再起動してから` : "そのまま"}確定する → 選手Cの [130,131,132] とメモが残り、iCloud にも入る`, async (b, u) => {
  const p = await u9(b, u); await p.evaluate((n) => { delete G.files[n]; }, fname(p.c)); await sync(p, 2); for (let i = 1; i < re; i++) { await reload(p, { hold: true, strict: true }); await run(p, 500); } if (re) await fin9(p); else { await p.evaluate(() => { G.hold = false; window.answer(); }); await wait(p, 15000); } is9(await one(p)); await rest(p, 4); is9((await lives(p, p.c.id))[0] || { hr: {} }); await run(p, 3500); await quiet(p); clean(p); });
for (const n of [1, 3, 10]) test(`【11-R9】届いた版を端末に保存するときに${n}回失敗 → 保存できるまでやり直し、確定しても選手Cが残る`, async (b, u) => {
  const p = await u9(b, u, { n: 0 }); await p.evaluate((n) => { fail.put = n; }, n); await sync(p, 3); await wait(p, n > 3 ? 200000 : 60000); await sync(p, 3); await p.evaluate((m) => { delete G.files[m]; }, fname(p.c)); await sync(p, 2); await fin9(p); is9(await one(p)); clean(p); });
test("【11-R9】届いた版の保存・確定・送信の、どの段で急に終わっても、選手Cの心拍が、手元か iCloud のどこかにある", async (b, u) => {
  for (let k = 1; k <= 10; k++) { const p = await u9(b, u, { n: 0 }); await p.evaluate((k) => { window.crash = k; }, k); await sync(p, 3); const held = (await db(p))[0].pull?.extra?.length; if (held) await p.evaluate((n) => { delete G.files[n]; }, fname(p.c)); await p.evaluate(() => { G.hold = false; if (!window.dead) window.answer(); }); await wait(p, 8000); const dead = await p.evaluate(() => !!window.dead); await p.evaluate(() => { window.dead = false; }); await fin9(p, { crash: 0 }); await rest(p, 3); is9(await one(p)); await p.context().close(); if (!dead) break; } });
test("【11-R9】同じ版が何度届いても、心拍は重複せず、端末の中の仮の保存も増えない。確定したら片づく", async (b, u) => {
  const p = await u9(b, u); await sync(p, 8); const size = J((await db(p))[0]).length; for (let i = 0; i < 3; i++) { await reload(p, { hold: true, strict: true }); await sync(p, 4); } yes(Math.abs(J((await db(p))[0]).length - size) < 200, "仮の保存が増えた"); await fin9(p); const s = await one(p); is9(s); eq(col(s).length, 10, "行の数"); eq([s.kept, s.pull], [undefined, undefined], "片づけ"); await rest(p, 4); eq((await lives(p, s.id)).length, 1, "ファイルの数"); await quiet(p); clean(p); });
test("【11-R9】待っている間に届いた版を、そのあと別の端末が消した → 消した版の心拍は、確定しても戻らない", async (b, u) => {
  const p = await u9(b, u); await p.evaluate(([id, t]) => { G.files = { [`${id}__${t}.del`]: "" }; }, [p.c.id, p.c.updatedAt + 1000]); await sync(p, 3); await fin9(p); await rest(p, 4); const l = await db(p); yes(!l.some((s) => col(s, "C")?.some((v) => v != null)), "消した版の選手Cが戻った"); eq((await lives(p, p.c.id)).length, l.length, "iCloud"); clean(p); });
for (const [n, o] of [["メモを直したあとに、それより前の削除が遅れて届く", {}], ["メモを書いている途中に、削除が届く", { mid: 1 }]]) for (const re of [0, 1]) test(`【11-R9】選手Cの版が届いた記録で、${n}${re ? "・再起動" : ""} → 直したほうが残り、届いていた選手Cの心拍もいっしょに残る`, async (b, u) => {
  const p = await u9(b, u), del = async () => { await p.evaluate(([id, t]) => { G.files = { [`${id}__${t}.del`]: "" }; }, [p.c.id, p.c.updatedAt + 1000]); await sync(p, 3); }; await run(p, 6000); await open(p); await type(p, "あとから書いた文"); if (o.mid) await del(); await blur(p); await run(p, 1500); if (!o.mid) await del(); if (re) { await reload(p, { hold: true, strict: true }); await sync(p, 2); } await fin9(p); await rest(p, 4);
  const s = await one(p); eq([col(s, "C")?.slice(0, 3), col(s)[9], s.memo], [[130, 131, 132], 155, "あとから書いた文"], "手元"); yes((await lives(p, s.id)).some((q) => J(col(q, "C")?.slice(0, 3)) === "[130,131,132]"), "iCloud"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R9】待っている間に届いた版（選手Cあり）が消され、そのあとに戻された版（選手Cなし）も届く → 消した版の選手Cは戻らず、この端末の実測はそのまま", async (b, u) => {
  const p = await u9(b, u), { "ble:C": _, ...hr } = p.c.hr, v2 = { ...p.c, hr, memo: "戻したあとの文", updatedAt: p.c.updatedAt + 5000 }; await p.evaluate(([d, s]) => { G.files = { [d]: "" }; file(s); }, [`${p.c.id}__${p.c.updatedAt + 1000}.del`, v2]); await sync(p, 3); await fin9(p); await rest(p, 4); const s = await one(p); eq([(col(s, "C") || []).some((v) => v != null), col(s)[9], col(s, "B")[9], s.memo], [false, 155, 128, "戻したあとの文"], "手元"); await run(p, 3500); await quiet(p); clean(p); });
for (const re of [0, 1]) test(`【11-R9】停止した証拠のない途中保存の記録を確かめている間に、選手Cの版が届いて iCloud から消える${re ? "・再起動" : ""} → 途中保存のまま残すときも、選手Cの心拍とメモが入る`, async (b, u) => {
  const p = await v2(b, u, { ls: 1, put: 1e6 }); await ends(p, false); await p.evaluate(() => { G.recs = {}; localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }); await reload(p, { hold: true, strict: true }); await run(p, 300); const s = (await db(p))[0]; yes(s.live, "途中保存（試験の前提）"); const { live, pull, pullTo, ...x } = s, c = { ...x, hr: { ...x.hr, "ble:C": [130, 131, 132, ...Array(x.t.length - 3).fill(null)] }, people: { ...x.people, "ble:C": { name: "ひなた", maxHr: 190, chara: "" } }, memo: "別の端末の文", updatedAt: s.updatedAt + 3000 };
  await p.evaluate((s) => file(s), c); await sync(p, 3); await p.evaluate((n) => { delete G.files[n]; }, fname(c)); await sync(p, 1); if (re) await reload(p, { hold: true, strict: true }); await p.evaluate(() => { G.hold = false; window.answer?.(); }); await wait(p, 25000); await rest(p, 4); const e = await one(p); eq([col(e, "C")?.slice(0, 3), e.memo, !!e.live, col(e).slice(0, 9)], [[130, 131, 132], "別の端末の文", false, col(s).slice(0, 9)], "手元"); yes((await lives(p, s.id)).some((q) => J(col(q, "C")?.slice(0, 3)) === "[130,131,132]"), "iCloud"); await run(p, 3500); await quiet(p); clean(p); });
test("【11-R9】待っている間に届いた版も、バックアップに入る → iCloud からファイルが消えて、この端末が使えなくなっても、別の端末に戻すと選手Cの心拍とメモが戻る", async (b, u) => {
  const p = await u9(b, u); await p.evaluate((n) => { delete G.files[n]; }, fname(p.c)); await sync(p, 2); await p.evaluate(() => { const h = webkit.messageHandlers.hr, f = h.postMessage; h.postMessage = (m) => { if (m.cmd === "share") window.shared = m.text; f(m); }; document.querySelector('#tabs [data-v=review]').click(); }); await run(p, 100); await p.evaluate(() => document.querySelector("#bkOut").click()); await run(p, 100); const l = JSON.parse(await p.evaluate(() => shared)).sessions; await p.context().close();
  const q = await boot(b, u); await restore(q, l); await closeDlg(q); await q.evaluate(() => { G.strict = true; }); await cloudOn(q); await rest(q); const s = await one(q); eq([col(s, "C")?.slice(0, 3), col(s).slice(0, 9), s.memo], [[130, 131, 132], col(p.c).slice(0, 9), "別の端末の文"], "戻した記録"); await run(q, 3500); await quiet(q); clean(q); });
test("【11-R9】待っている間に、この端末で記録を消した → 届いていた版も戻らない", async (b, u) => {
  const p = await u9(b, u); await open(p); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 300); await fin9(p); await rest(p, 4); eq([(await db(p)).length, (await lives(p, p.c.id)).length], [0, 0], "件数"); clean(p); });
test("【11-R9】食い違う心拍（A の0秒が161）の版が待っている間に届いて、iCloud から消える → 確定した心拍は変わらず、届いた元の版も、原本として残る", async (b, u) => {
  const p = await u9(b, u); const c = { ...p.c, hr: { ...p.c.hr, "ble:A": [150, ...col(p.c).slice(1)] }, updatedAt: p.c.updatedAt + 2000, memo: "" }; await p.evaluate((s) => file(s), c); await sync(p, 3); await p.evaluate((id) => { for (const n in G.files) if (n.startsWith(id)) delete G.files[n]; }, c.id); await fin9(p); await rest(p); const s = await one(p); eq([col(s)[0], col(s, "C").slice(0, 3)], [160, [130, 131, 132]], "手元"); yes((await lives(p, s.id)).some((q) => col(q)[0] === 150), "届いた元の版が残っていない"); await run(p, 3500); await quiet(p); clean(p); });

for (const [w, mine] of [["手元にない記録", 0], ["手元にある記録の新しい版（選手C・文・写真つき）", 1]]) for (const n of [1, 3, 10]) test(`【11-R9】${w}が届いたが、保存に${n}回失敗し、その間に iCloud のファイルが消える → 保存できるようになったら、届いた中身がそのまま入り、iCloud にも戻る`, async (b, u) => {
  const far = { ...full, hr: { ...full.hr, "ble:C": [130, 131, 132, ...Array(60).fill(null)] }, people: { ...full.people, "ble:C": { name: "ひなた", maxHr: 190, chara: "" } }, memo: "別の端末の文", photos: [PNG], updatedAt: full.updatedAt + 90000 }, p = await boot(b, u, { db: mine ? [{ ...full }] : [] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 3); await p.evaluate(([s, n]) => { G.files = {}; file(s); fail.put = n; list(); }, [far, n]); await run(p, 200); yes(await p.evaluate(() => G.gets.length > 0), "読んだ（試験の前提）"); await p.evaluate(() => { G.files = {}; });
  for (let i = 0; i < (n > 3 ? 60 : 8); i++) { await sync(p, 1); await p.clock.runFor(10000); await p.waitForTimeout(3); } await rest(p, 3); const s = await one(p); eq([h63(s), col(s, "C")?.slice(0, 3), s.memo, nPh(s)], ["63行", [130, 131, 132], "別の端末の文", 1], "手元"); yes((await lives(p)).some((q) => J(col(q, "C")?.slice(0, 3)) === "[130,131,132]" && q.memo === "別の端末の文"), "iCloud"); await run(p, 3500); await quiet(p); clean(p); });

// ---- R10：メモを書いている間に届いた、別の端末の文と写真 ----
// 63行の記録を開いて local を書いている間に、別の端末の文 remote と写真1枚の版が届く
const far10 = (o = {}) => newMemo("remote", 90000, [""], { photos: [PNG], ...o });
async function u10(b, u, mine = { ...full }) { const p = await boot(b, u, { db: [mine] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 3); await open(p); await type(p, "local"); return p; }
const is10b = (s, memo, olds, n) => { eq([h63(s), s.memo || "", nPh(s)], ["63行", memo, n], "63行・本文・写真"); for (const t of olds) yes((s.memoOld || []).some((x) => x[1] === t), `控えに「${t}」がない ${J(s.memoOld)}`); };
for (const gone10 of [1, 0]) for (const re of [0, 1]) test(`【11-R10】書いている間に別の文と写真が届き、${gone10 ? "書き終わる前に iCloud から消える" : "iCloud に残っている"}${re ? "・書いている途中で再起動" : ""} → ${re ? "" : "本文は手元の文、"}別の文は控えに、写真も残る`, async (b, u) => {
  const p = await u10(b, u); await p.evaluate((s) => file(s), far10()); await sync(p, 4); eq(await p.evaluate(() => document.querySelector("#memoText").value), "local", "書いている文を上書きした"); if (gone10) await p.evaluate((n) => { delete G.files[n]; }, fname(far10())); await sync(p, 1);
  if (re) { await reload(p, { strict: true }); await rest(p, 3); const s = await one(p), all = [s.memo, ...(s.memoOld || []).map((x) => x[1])]; yes(all.includes("remote") && nPh(s) === 1, `再起動のあと、届いた文か写真がない ${J(all)} ${nPh(s)}`); clean(p); return; }
  await blur(p); await run(p, 1500); await rest(p, 4); const s = await one(p); is10b(s, "local", ["remote"], 1); eq(await screen5(p), ["local", 1], "画面"); is10b((await lives(p))[0], "local", ["remote"], 1); await run(p, 3500); await quiet(p); clean(p); });
for (const n of [1, 3, 10]) test(`【11-R10】届いた文と写真を保存するときに${n}回失敗し、書き終わりの保存にも失敗 → 直ったら、両方の文と写真がそろう`, async (b, u) => {
  const p = await u10(b, u); await p.evaluate(([s, n]) => { file(s); fail.put = n; }, [far10(), n]); await sync(p, 3); await blur(p); await wait(p, 130000); await p.evaluate(() => { fail = {}; }); await wait(p, 15000); await rest(p, 4); is10b(await one(p), "local", ["remote"], 1); clean(p); });
test("【11-R10】書いている間に、別の端末が写真を消し、文も消した版が届いて iCloud から消える → 消した写真は戻らず、手元で書いた文が本文になる", async (b, u) => {
  const t = NOW - 60000, h = tagText(PNG).toString(36), mine = newMemo("はじめ", t - ID, [], { photos: [PNG], phLog: { [h]: t } }), p = await u10(b, u, mine), d = newMemo("", t - ID + 20000, ["はじめ"], { phLog: { [h]: -(t + 20000) } }); await p.evaluate((s) => file(s), d); await sync(p, 3); await p.evaluate((n) => { delete G.files[n]; }, fname(d)); await sync(p, 1); await blur(p); await run(p, 1500); await rest(p, 4); const s = await one(p); eq([h63(s), s.memo, nPh(s)], ["63行", "local", 0], "手元"); yes(!(s.memoOld || []).some((x) => x[1] === "はじめ"), "消した文が控えに戻った"); eq(await screen5(p), ["local", 0], "画面"); clean(p); });
test("【11-R10】文を書き始めたが何も変えずに離れた → 届いていた新しい文と写真が、すぐ画面と記録に出る", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await cloudOn(p); await sync(p, 3); await open(p); await p.evaluate(() => document.querySelector("#memoText").focus()); await p.evaluate((s) => file(s), far10()); await sync(p, 3); await p.evaluate((n) => { delete G.files[n]; }, fname(far10())); await blur(p); await run(p, 600); eq(await screen5(p), ["remote", 1], "画面"); await rest(p, 3); is10b(await one(p), "remote", [], 1); clean(p); });
test("【11-R10】書いている間に、別の端末で記録が消された → 書き終わるまで消さず、書いた文と心拍は残る（これまでどおり）", async (b, u) => {
  const p = await u10(b, u); await delFile(p, NOW + 60000); await sync(p, 3); eq((await db(p)).length, 1, "書いている途中で消えた"); await blur(p); await run(p, 1500); await rest(p, 4); const s = await one(p); eq([h63(s), s.memo], ["63行", "local"], "書き終わったあと"); clean(p); });
test("【11-R10】書いた文の下書きが、別の保存先にしか書けなかった。開き直したあと、それを読み終える前に、別の端末の削除が届く → 記録も、書いた文も残り、iCloud にも戻る", async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 3); await lsFail(p, LSK("memoDrafts")); await open(p); await p.evaluate(() => { fail.get = 1e6; }); await type(p, "local"); await blur(p); await run(p, 1500); eq(await p.evaluate((k) => localStorage.getItem(k), LSK("memoDrafts")), null, "localStorage の下書き（試験の前提）"); await delFile(p, NOW + 60000);
  await p.evaluate(() => keep({ strict: true, noSide: 3, failRead: 2 })); await p.reload(); await sync(p, 3); await wait(p, 15000); await rest(p, 4); const s = await one(p); eq([h63(s), s.memo], ["63行", "local"], "手元"); eq((await lives(p)).map((q) => [h63(q), q.memo]), [["63行", "local"]], "iCloud"); await quiet(p); clean(p); });
for (const pic of [0, 1]) test(`【11-R10】書いた文${pic ? "と写真" : ""}を保存できないまま閉じ、開き直した直後（下書きを記録に戻す前）に、別の端末の削除が届く → 記録も、書いた文${pic ? "・写真" : ""}も残り、iCloud にも戻る`, async (b, u) => {
  const p = await boot(b, u, { db: [{ ...full }] }); await p.evaluate(() => { G.strict = true; }); await cloudOn(p); await sync(p, 3); await open(p); await p.evaluate(() => { fail.get = 1e6; }); await type(p, "local"); if (pic) await addPic(p, 1); await blur(p); await run(p, 1500); await delFile(p, NOW + 60000);
  await reload(p, { strict: true, holdList: 1, failRead: 2 }); await run(p, 200); yes((await one(p)).memo !== "local", "下書きは、まだ記録に戻っていない（試験の前提）"); await p.evaluate(() => { G.holdList = 0; }); await sync(p, 3); await wait(p, 12000); await rest(p, 4); const s = await one(p); eq([h63(s), s.memo, nPh(s)], ["63行", "local", pic], "手元"); eq((await lives(p)).map((q) => [h63(q), q.memo, nPh(q)]), [["63行", "local", pic]], "iCloud"); await quiet(p); clean(p); });
test("【11-R10】取り込み待ちの記録にメモを書いている間に、別の端末の文・写真・選手Cが届いて iCloud から消え、再起動 → 全部が残る", async (b, u) => {
  const p = await u9(b, u, { n: 0, other: { memo: "remote", photos: [PNG] } }); await open(p); await type(p, "local"); await sync(p, 3); await p.evaluate((n) => { delete G.files[n]; }, fname(p.c)); await blur(p); await run(p, 1500); await fin9(p); await rest(p, 3); const s = await one(p); eq([col(s, "C").slice(0, 3), s.memo, nPh(s)], [[130, 131, 132], "local", 1], "手元"); yes((s.memoOld || []).some((x) => x[1] === "remote"), "届いた文が控えにない"); clean(p); });

// ======== 第11回レビュー：組み合わせ ========
// ---- 乱数13・14：本当に起きたこと（測った・使い回し・つなぎ直したあとの実測・欠測）を先に決めて、合わせた結果と比べる／文を100回以上書きかえたあと（tests/merge-models.js）----
for (const [from, to] of [[1, 1500], [1501, 3000], [3001, 4500]]) test(`【乱数13】2〜4台・切断の前後の同じ心拍数・一部の心拍なし・前の版の記録（${from}〜${to}組め）→ 測った心拍は本体に残り、使い回しは残らず、決められない値は控えに残って、そろう`, async (b, u) => {
  const p = await (await b.newContext()).newPage(); await p.addInitScript(fake); await p.goto(u + "?model"); const r = await p.evaluate((x) => truthModel(x), [from, to]); eq(r.stat, {}, r.out.join("／")); await p.context().close(); });
for (const [mode, ok] of [["long", []], ["long,skew", []], ["long,mix", ["書きかえた文が戻った", "いちばん新しい文が本文でない"]], ["long,mix,skew", ["書きかえた文が戻った", "いちばん新しい文が本文でない"]]]) test(`【乱数14】文を60〜260回書きかえたあとの150通りの順番（${[mode.includes("mix") ? "前の版の端末が1台" : "2〜3台とも新しい版", mode.includes("skew") ? "時計のずれあり" : "時計のずれなし"].join("・")}）→ 新しい版で書きかえた・消した文は1つも戻らず、使わなかった文と写真も残る。保存データもふくらまない`, async (b, u) => {   // 前の版の端末だけで書きかえた文は、知る方法がないので、本文の選び方だけは決められないことがある（乱数10と同じ）。新しい版で書きかえた・消した文が戻るのは、どの場合も不合格
  const p = await (await b.newContext()).newPage(); await p.addInitScript(fake); await p.goto(u + "?model"); const r = await p.evaluate((mode) => noteModel([1, 150, mode]), mode); for (const k of ok) delete r.stat[k]; eq(r.stat, {}, r.out.filter((x) => Object.keys(r.stat).some((k) => x.includes(k))).join("／")); await p.context().close(); });

// ---- 時計の大きなずれと、復元・削除 ----
const trashOf = (p) => p.evaluate(() => new Promise((ok) => { const q = indexedDB.open("hrTeamMonitorState"); q.onsuccess = () => { try { const g = q.result.transaction("notes").objectStore("notes").getAllKeys(); g.onsuccess = () => { q.result.close(); ok(g.result.filter((k) => String(k).startsWith("trash:"))); }; } catch { q.result.close(); ok([]); } }; q.onerror = () => ok([]); }));
test("【11-R1】使わなかった原本が60件ある記録のバックアップを戻す → 1件も欠けずに戻り、iCloud にも全部そろう", async (b, u) => {
  const p = await boot(b, u), o = up(60, 100).map((v, i) => rec({ A: [v, 114, 112] }, { end: ID + 62000, updatedAt: ID + 10000 + i * 10 })); await p.evaluate(() => { G.strict = true; }); await restore(p, [{ ...r2b, kept: o }]); await closeDlg(p); eq(((await one(p)).kept || []).length, 60, "戻した直後の原本"); await cloudOn(p); for (let i = 0; i < 20 && ((await one(p)).back || (await lives(p)).length !== 61); i++) await rest(p, 2);
  const h = (await lives(p)).map((s) => col(s)[0]).sort(); eq(h, [...up(60, 100), 168].sort(), "iCloud の版"); const s = await one(p); eq([col(s), s.kept, s.back], [[168, 114, 112], undefined, undefined], "手元"); const k = (await G(p)).puts.length; await rest(p, 4); eq((await G(p)).puts.length, k, "そろったあとの送信"); clean(p); });
for (const [name, d] of [["1日遅れている", -DAY], ["1日進んでいる", DAY]]) for (const two of [0, 1]) test(`【11-組合せ】戻した端末の時計が${name}${two ? "・原本あり" : ""} → 前の削除が遅れて届いても、記録は残るか、控えから戻せる。ほかの端末で見て消したら、全部の端末から消える`, async (b, u) => {
  const p = await boot(b, u), q = await boot(b, u), ps = [p, q]; const t = await p.evaluate(() => Date.now()); await p.clock.setSystemTime(new Date(t + d)); await restore(p, [r2a]); await closeDlg(p); ps.files = two ? { [fname(r2b)]: J(r2b) } : {}; for (const x of ps) { await x.evaluate((f) => { G.files = f; G.strict = true; }, ps.files); await toggle(x); } await swap(ps, 8, 1500);
  ps.files[`${ID}__${ID + 75000}.del`] = ""; await swap(ps, 8, 1500); const l = await db(p), k = await trashOf(p); yes(l.length === 1 || k.length === 1, "記録も控えもない"); if (!l.length) { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 200); await p.evaluate(() => document.querySelector("#trashBack").click()); await run(p, 400); await closeDlg(p); await swap(ps, 8, 1500); }
  const h = Object.entries(ps.files).filter(([n]) => n.endsWith(".json")).map(([, j]) => J(col(JSON.parse(j)))); yes(h.includes(V155) && (!two || h.includes(V168)), "iCloud の版 " + J(h)); for (const x of ps) eq(col(await one(x)), two ? [168, 114, 112] : [155, 114], "手元"); await steady(ps, name);
  await open(q); await q.evaluate(() => document.querySelector("#rvDel").click()); await run(q, 300); ps.files = await q.evaluate(() => G.files); await swap(ps, 6, 1500); for (const x of ps) { eq((await db(x)).length, 0, "見て消したあとの件数"); eq(await trashOf(x), [], "見て消したのに、控えが残る"); } eq(Object.keys(ps.files).filter((n) => n.endsWith(".json")), [], "iCloud の記録"); for (const x of ps) await reload(x, { strict: true }); await swap(ps, 4, 1500); for (const x of ps) { eq((await db(x)).length, 0, "開き直したあと"); clean(x); } });

// 前の削除を知っている端末 p（155を戻した）と、その削除を知らず、168の版を持ったままの端末 q。q が送る本体・原本を、p が「消す前の版」として片づけ、q がまた送る、をくり返さないこと
for (const first of [0, 1]) for (const two of [0, 1]) test(`【11-組合せ】前の削除を知っている端末と、知らない端末（${first ? "知らないほうが先に同期" : "知っているほうが先に同期"}${two ? "・知らないほうに原本もある" : ""}）→ 送る・片づけるをくり返さず、本体は168、155は原本に残って、そろう`, async (b, u) => {
  const p = await boot(b, u), q = await boot(b, u, { db: [two ? { ...r2b, kept: [rec({ A: [161, 114, 112] }, { end: ID + 62000, updatedAt: ID + 64000 })] } : r2b] }), ps = first ? [q, p] : [p, q]; await p.evaluate(() => { G.strict = true; }); await q.evaluate(() => { G.strict = true; });
  await restore(p, [r2a]); await closeDlg(p); await delFile(p, ID + 75000); await cloudOn(p); await rest(p); ps.files = Object.fromEntries(Object.entries((await G(p)).files).filter(([n]) => n.endsWith(".json"))); await q.evaluate((f) => { G.files = f; }, ps.files); await toggle(q);
  await swap(ps, 12, 4000); const sent = async () => (await G(p)).puts.length + (await G(q)).puts.length, k = await sent(); for (let i = 0; i < 4; i++) { for (const x of ps) await wait(x, 60000); await swap(ps, 2, 4000); } eq(await sent(), k, "そろったあとの送信"); yes(k <= 10, "送った回数 " + k);
  const h = Object.entries(ps.files).filter(([n]) => n.endsWith(".json")).map(([, j]) => J(col(JSON.parse(j)))).sort(); eq(h, [V155, ...(two ? [J([161, 114, 112])] : []), V168].sort(), "iCloud の版"); for (const x of ps) { const s = await one(x); eq([col(s), s.kept, s.back], [[168, 114, 112], undefined, undefined], "手元"); clean(x); } });

// 長い間つながらない：40件の記録を持つ3台が、30日間、別々に記録を足す・文を直す・写真を足す・消す・消した記録を戻す（1日目・10日目・20日目）。30日目に、ちがう順番でつながる
for (const turn of [0, 1, 2]) test(`【11-組合せ】40件の記録を持つ3台が30日間つながらないまま、別々に足す・直す・消す・戻す（つながる順番${turn + 1}）→ 全部の端末と iCloud がそろい、心拍も文も写真も欠けず、消した記録は戻らず、送信も読み取りも止まる`, async (b, u) => {
  const mk = (i) => { const id = ID - (i + 1) * 3 * 3600e3; return { ...rec({ A: up(12, 80 + i), B: up(12, 120 + i) }, { memo: "", photos: [] }), id, start: id, end: id + 11000, stopped: id + 11000, updatedAt: id + 20000 }; }, base = up(40, 0).map(mk), add = up(15, 40).map(mk), ps = [];
  for (let i = 0; i < 3; i++) { const p = await boot(b, u, { db: base, files: base }); await p.evaluate(() => { G.strict = true; }); await toggle(p); await rest(p, 8); eq((await G(p)).puts.length, 0, "はじめの送信"); ps.push(p); }
  const was = await ps[0].evaluate(() => ({ ...G.files })), go = async (p, i) => { await p.evaluate(() => document.querySelector('#tabs [data-v=review]').click()); await run(p, 60); const n = (await db(p)).reverse().findIndex((s) => s.id === mk(i).id); await p.evaluate((n) => document.querySelector(`.sess[data-i="${n}"]`).click(), n); await run(p, 60); }, del = async (p, i) => { await go(p, i); await p.evaluate(() => document.querySelector("#rvDel").click()); await run(p, 80); }, more = async (p, l) => { await restore(p, l); await closeDlg(p); };
  const day = [1, 10, 20], [P, Q, R] = ps; const pass = async (p, d) => { for (; d > 0; d -= 5) await p.clock.fastForward(Math.min(d, 5) * DAY); await run(p, 300); };
  for (let i = 0; i < 3; i++) { await pass(ps[i], day[i]); await more(ps[i], add.slice(i * 5, i * 5 + 5)); }
  for (const i of [0, 1, 2, 3, 4]) { await go(P, i); await write7(P, `P${i}`); } for (const i of [10, 11]) await del(P, i);
  for (const i of [3, 4, 5, 6, 7]) { await go(Q, i); await write7(Q, `Q${i}`); } await go(Q, 5); await addPic(Q, 1); for (const i of [11, 12, 13]) await del(Q, i);
  await go(R, 12); await write7(R, "R12"); await del(R, 13); await more(R, [mk(13)]); await go(R, 20); await write7(R, "R20");
  for (let i = 0; i < 3; i++) await pass(ps[i], 30 - day[i]); const fs = { ...was }; for (const p of ps) { const cur = await p.evaluate(() => G.files); for (const f in cur) if (was[f] !== cur[f]) fs[f] = cur[f]; for (const f in was) if (!(f in cur)) delete fs[f]; }
  const qs = Object.assign([...ps.slice(turn), ...ps.slice(0, turn)], { files: fs }); await reload(qs[0], { strict: true }); await swap(qs, 14, 2500);
  const live = [...base, ...add].filter((s) => ![10, 11].some((i) => mk(i).id === s.id)).map((s) => s.id).sort(), text = { 0: "P0", 1: "P1", 2: "P2", 3: "Q3", 4: "Q4", 5: "Q5", 6: "Q6", 7: "Q7", 12: "R12", 20: "R20" };
  for (const p of ps) { const l = await db(p); eq(l.map((s) => s.id).sort(), live, "手元の記録"); for (let i = 0; i < 55; i++) { const s = l.find((x) => x.id === mk(i).id); if (!s) continue; eq([col(s), col(s, "B"), s.memo || "", nPh(s), (s.kept || []).length], [up(12, 80 + i), up(12, 120 + i), text[i] || "", i === 5 ? 1 : 0, 0], `${i}番の記録`); if (i === 3 || i === 4) yes((s.memoOld || []).some((x) => x[1] === `P${i}`), `${i}番：使わなかった文が控えにない`); } clean(p); }
  const j = Object.entries(qs.files).filter(([n]) => n.endsWith(".json")); eq(j.map(([n]) => Number(n.split("__")[0])).sort(), live, "iCloud の記録"); for (const [, x] of j) { const s = JSON.parse(x), i = Math.round((ID - s.id) / 3 / 3600e3) - 1; eq([col(s), col(s, "B")], [up(12, 80 + i), up(12, 120 + i)], `iCloud の${i}番`); }
  const n = async () => { const r = []; for (const p of ps) { const g = await G(p), c = {}; for (const x of g.gets) c[x] = (c[x] || 0) + 1; r.push([g.puts.length, g.gets.length, Math.max(...Object.values(c))]); } return r; }, k = await n(); for (const [s, , top] of k) yes(s <= 20 && top <= 5, `送信の回数・読み取りの回数・1つのファイルを読んだ回数 ${J(k)}`); await swap(qs, 6, 2500); eq(await n(), k, "そろったあとの送信と読み取り"); });

// 2〜4台で、復元・わざと消す・遅れて届く前の削除・メモ・端末の時計の飛び（±1日）・こわれたファイル・返事の消失と遅れ・保存と送信の失敗・再起動を、乱数で混ぜる。
// ・戻したあと、（戻した記録を見て）わざと消していなければ、その端末に、記録か控えが必ずある　・最後は全部の端末がそろい、復元した155の心拍は本体か原本にある　・最後の操作（消す・戻す・メモ）のとおりになる
for (const seed of [141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 206, 208]) test(`【乱数15】2〜4台・復元と、遅れて届く前の削除・わざと消す・時計の飛び（±1日）・こわれたファイル・返事の消失・保存と送信の失敗・再起動（${seed}）→ 戻した記録は、見て消さないかぎり、本体も原本も消えず、全部の端末がそろう`, async (b, u) => {
  const rnd = sim(seed), n = 2 + rnd(3), ps = [], log = [`${n}台`], mods = {}, guard = Array(n).fill(0), hurt = new Map(), got = []; let fs = {}, text = 0, clock = 1;
  for (let i = 0; i < n; i++) { const p = await boot(b, u, { db: [[r2a, r2b, r2a, r2b][i]] }); if (i) await p.clock.runFor([0, 5000, 120000, 40000][i]); await p.evaluate(() => { G.strict = true; G.mod = {}; }); await toggle(p); ps.push(p); }
  const share = async (i, k = 1) => { const p = ps[i], cur = await p.evaluate(() => G.files), was = got[i] || {}; for (const f in cur) if (was[f] !== cur[f]) fs[f] = cur[f]; for (const f in was) if (!(f in cur)) delete fs[f];
    for (const f in fs) if (!mods[f] || mods[f][0] !== fs[f]) mods[f] = [fs[f], `${1798106400000000 + ++clock * 137}-1`]; await p.evaluate(([f, m]) => { G.files = f; for (const k in m) G.mod[k] = m[k]; }, [fs, Object.fromEntries(Object.entries(mods).map(([k, v]) => [k, v[1]]))]); await sync(p, k); fs = await p.evaluate(() => G.files); got[i] = { ...fs }; };
  const all = async (k = 6) => { for (let j = 0; j < k; j++) { for (let i = 0; i < n; i++) await share(i, 2); for (const p of ps) await wait(p, 4000); } }, has = async (p) => (await db(p)).find((s) => s.id === ID);
  const del = async (i) => { const was = await has(ps[i]); await open(ps[i]); await ps[i].evaluate(() => document.querySelector("#rvDel").click()); await run(ps[i], 200); guard[i] = 0; for (let j = 0; j < n; j++) if (was.re && was.re >= guard[j]) guard[j] = 0; }, back = async (i) => { await restore(ps[i], [r2a]); await closeDlg(ps[i]); const s = await has(ps[i]); guard[i] = s ? s.re || 1 : 0; }, memo = async (p, v) => { await open(p); await write7(p, v); };
  const check = async () => { for (let i = 0; i < n; i++) if (guard[i] && !(await has(ps[i]))) yes((await trashOf(ps[i])).length, `戻した記録も控えもない ${"ABCD"[i]}（${log.join(" ")}）`); };
  for (let k = 0; k < 16; k++) {
    const i = rnd(n), p = ps[i], act = rnd(12), was = await has(p); log.push("ABCD"[i] + act); await p.clock.runFor(500 + rnd(4000));
    if (act === 0 && was) await memo(p, `文${++text}`);
    if (act === 1 && was) await del(i);
    if (act === 2 && !was) await back(i);
    if (act === 3) await reload(p, { strict: true, mod: await p.evaluate(() => G.mod), failDb: rnd(3) });
    if (act === 4) { await p.evaluate((c) => { fail.put = c; }, 1 + rnd(3)); await share(i); await p.evaluate(() => { fail = {}; }); }
    if (act === 5) { await p.evaluate((c) => { G.failPut = c; }, 1 + rnd(3)); await share(i, 2); await p.evaluate(() => { G.failPut = 0; }); }
    if (act === 6 || act === 7) await share(i, 1 + rnd(2));
    if (act === 8) { await p.evaluate(([l, w]) => { G.upNo = l; G.wild = w; }, [Object.keys(fs).filter(() => rnd(2)), rnd(2) ? 3000 + rnd(9999) : 0]); await share(i, 2); }
    if (act === 9) { fs[`${ID}__${ID + 68000 + rnd(8000)}.del`] = ""; await share(i, 2); }   // 戻すより前の削除が、遅れて届く
    if (act === 10) { const t = await p.evaluate(() => Date.now()); await p.clock.setSystemTime(new Date(t + (rnd(2) ? DAY : -DAY))); await share(i); }
    if (act === 11) { const f = Object.keys(fs).filter((x) => x.endsWith(".json") && !hurt.has(x)); if (f.length) { const q = f[rnd(f.length)]; hurt.set(q, fs[q]); fs[q] = BAD; } await share(i, 2); }
    await check();
  }
  const w = () => log.join(" "); for (const [f, j] of hurt) if (fs[f] === BAD) fs[f] = j;   // こわれていたファイルが、正常に戻る
  for (const p of ps) await p.evaluate(() => { fail = {}; G.failPut = 0; G.upNo = []; G.wild = 0; }); await all(1); for (const p of ps) await wait(p, 130000); await all(6); await check(); let l = []; for (const p of ps) l.push(await has(p)); eq(new Set(l.map((s) => !!s)).size, 1, "端末どうしがそろわない " + w());
  const same = async (what) => { l = []; for (const q of ps) l.push(await has(q)); for (const s of l) eq([col(s), s.memo || "", s.back, (s.kept || []).length], [col(l[0]), l[0].memo || "", undefined, 0], `端末どうし ${what}（${w()}）`); const h = Object.entries(fs).filter(([k, j]) => k.endsWith(".json") && j !== BAD).map(([, j]) => J(col(JSON.parse(j)))); if (l.some((s) => s.re)) yes(h.includes(V155), `復元した155がない ${h}（${w()}）`); };
  if (l[0]) await same("混ぜたあと"); for (const act of l[0] ? ["memo", "del", "back", "late"] : ["back", "late", "memo", "del"]) { const i = rnd(n); log.push(act + "ABCD"[i]); for (const q of ps) { await q.clock.fastForward(2 * DAY); await run(q, 200); }
    if (act === "memo") await memo(ps[i], "最後の文"); if (act === "del") await del(i); if (act === "back") await back(i); if (act === "late") fs[`${ID}__${ID + 77000}.del`] = ""; await all(6); await check(); l = []; for (const q of ps) l.push(await has(q)); eq(l.map((s) => !!s), l.map(() => act !== "del"), `${act} のあと、記録があるか（${w()}）`); if (act !== "del") await same(act); if (act === "memo") eq(l[0].memo, "最後の文", "文 " + w()); }
  ps.files = fs; await steady(ps, w()); for (const p of ps) clean(p); yes(Object.keys(fs).length <= 6, `ファイルの数 ${Object.keys(fs).length}（${w()}）`);
});

// 記録のはじめから終わりまで：切断の前後の同じ心拍数・iPhone 側の控えの残り方（全部読める・切断の時刻だけない・全部ない）・確定を待つ間に届いて消える前の版の記録（使い回しのまま。選手Zは、その版にだけある）・
// 保存の失敗（1〜10回）・再起動・2台目・バックアップ。正しい答えは、測った心拍と切れた時刻だけから計算する（画面のプログラムは使わない）：
// ・行に入ってよいのは、その秒に測った心拍か、測ってから切れていない直前の心拍（5秒以内）だけ　・読めた実測は必ず入る　・知らせが届いていた間の、切れていない心拍は、控えが全部なくても残る
for (const seed of [161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172]) test(`【乱数16】2〜4人・切断の前後の同じ心拍数・iPhone 側の控えの残り方3通り・確定を待つ間に届いて消える前の版・保存の失敗・再起動・2台目（${seed}）→ 測った心拍は残り、使い回しは1つもなく、選手Zと届いた元の値もどこかに残って、端末・iCloud・バックアップがそろう`, async (b, u) => {
  const rnd = sim(seed), ids = ["A", "B", "C", "D"].slice(0, 2 + rnd(3)), kind = ["全部読める", "切断の時刻だけない", "全部ない"][seed % 3], secs = 7 + rnd(5), stop = secs * 1000 + 115 + rnd(300), hold = stop - 200 - rnd(1500), before = rnd(2), gone = rnd(3), n = [0, 1, 3, 10][rnd(4)], ev = [], beats = {}, cuts = {};
  for (const id of ids) { beats[id] = []; cuts[id] = []; let link = 0, down = 0, v = 120 + rnd(40); const beat = (t) => { if (t >= stop - 5) return; if (rnd(3)) v = 100 + rnd(90); ev.push([t, "hr", id, v]); beats[id].push([t, v]); };   // 3回に1回は、前と同じ心拍数
    for (let i = 0; i <= secs; i++) { if (!(down && rnd(3))) { down = 0; beat(i * 1000 + 20 + rnd(60)); } const c = i * 1000 + 110 + rnd(780); if (i > 1 && c < stop - 60 && rnd(i >= secs - 2 ? 2 : 5) === 0) { ev.push([c, "cut", id]); cuts[id].push([link++, c]); down = 1; if (rnd(2)) beat(c + 20 + rnd(300)); } } beats[id].sort((p, q) => p[0] - q[0]); }
  ev.sort((p, q) => p[0] - q[0]); const p = await boot(b, u); await p.evaluate((l) => l.forEach((i) => add(i)), ids); await p.clock.runFor(1100); await p.clock.runFor(await p.evaluate(() => 1000 - (Date.now() - tickAt) % 1000 + 900));
  await p.evaluate(() => { window.t0 = Date.now(); document.querySelector("#recBtn").click(); }); const at = async (ms) => { const k = await p.evaluate(() => Date.now() - t0); if (ms > k) await p.clock.runFor(ms - k); };
  let held = false; for (const [ms, k, id, v] of ev) { await at(ms); if (!held && ms >= hold) { held = true; await p.evaluate(() => { G.cuts = false; }); } if (k === "cut") await p.evaluate((i) => cutJoin(i), id); else await p.evaluate(([i, v, q]) => hr(i, v, q), [id, v, held]); }
  await at(secs * 1000 + 105); await p.waitForTimeout(60); await at(stop); await p.evaluate(() => { G.cuts = false; G.hold = true; document.querySelector("#recBtn").click(); }); await p.waitForTimeout(60); const t0 = await p.evaluate(() => t0);
  await ends(p, kind === "全部読める"); await p.evaluate((k) => { if (k === "全部ない") G.recs = {}; localStorage.setItem("hrTeamMonitor.cloud.v1", "on"); }, kind); await reload(p, { hold: true, strict: true, cutsLost: kind === "切断の時刻だけない" });
  const sec = (t) => Math.round(t / 1000), s0 = (await db(p))[0]; yes(s0.pullTo, "確定を待っている（試験の前提）"); const raw = (id) => col(s0, id), Z = up(secs + 1, 0).map((i) => (i % 3 ? 130 + i : null));
  const old = { id: s0.id, start: s0.start, end: s0.end, t: up(secs + 1, 0), hr: Object.fromEntries([...ids.map((id) => ["ble:" + id, raw(id)]), ["ble:Z", Z]]), people: { ...s0.people, "ble:Z": { name: "ひなた", maxHr: 190, chara: "" } }, memo: "別の端末の文", updatedAt: s0.updatedAt + 3000, ...(rnd(2) ? { lost: true } : {}) }, log = `${ids.length}人 ${secs}秒 ${kind} 保存の失敗${n} 消える時機${gone} 先に確定${before} 前の版の一部なし${!!old.lost}`;
  const fin = async () => { await reload(p, { hold: false, strict: true, cutsLost: kind === "切断の時刻だけない", failDb: n }); await wait(p, n > 3 ? 320000 : 40000); }; if (before) await fin(); await p.evaluate((n) => { fail.put = n; }, before ? 0 : rnd(3)); await p.evaluate((s) => file(s), old); await sync(p, 3); await wait(p, 12000); if (gone) { await p.evaluate((f) => { delete G.files[f]; }, fname(old)); await sync(p, 1); } if (gone === 2) await reload(p, { hold: true, strict: true }); if (!before) await fin();
  await p.evaluate(() => { fail = {}; G.hold = false; }); await wait(p, 15000); await rest(p); const s = await one(p), bt = `（${log}・心拍 ${J(beats)}・切断 ${J(cuts)}・知らせが止まった時刻 ${hold}・停止 ${stop}）`; yes(!s.pullTo && !s.pull && !s.live && !s.kept && !s.back, `片づけ忘れ ${J([!!s.pullTo, !!s.pull, !!s.live, (s.kept || []).length, s.back])} ` + log); eq([s.t, col(s, "Z"), s.memo], [old.t, Z, "別の端末の文"], "行・選手Z・メモ " + log);
  const files16 = await lives(p, s.id); for (const id of ids) for (let i = 0; i <= secs; i++) {
    const T = i * 1000 + 100, d = beats[id].filter(([t]) => t <= T).pop(), e = beats[id].filter(([t]) => t <= T && t < hold).pop(), live = (d) => d && T - d[0] <= 5000 && !cuts[id].some(([, c]) => c >= d[0] && c < T), line = live(e) ? e[1] : null, real = beats[id].filter(([t]) => sec(t) === i).map((q) => q[1]), got = col(s, id)[i], sure = cuts[id].some(([, c]) => d && c >= d[0] && c < T && c < hold);
    yes(got === null || got === line || (live(d) && got === d[1]) || real.includes(got), `${id} の${i}秒：測っていない心拍 ${got} ${bt}`); const known = line !== null && (beats[id].some(([t]) => t >= T && t < hold && !cuts[id].some(([, c]) => c >= e[0] && c < t)) || cuts[id].some(([, c]) => c >= T && c < hold)); if (known) yes(got !== null, `${id} の${i}秒：続いていた心拍 ${line} が消えた ${bt}`); if (kind !== "全部ない" && real.length && !sure) yes(got !== null, `${id} の${i}秒：測った心拍 ${J(real)} が消えた ${bt}`);
    const r = raw(id)[i]; if (r !== null && got === null && (real.includes(r) || line === r)) yes(files16.some((x) => x.hr["ble:" + id]?.[x.t.indexOf(i)] === r) || (s.guess || []).some((h) => h.k === "ble:" + id && h.off === i) || (s.cut?.["ble:" + id] || []).some((c) => c[0] === i && c[1] === r), `${id} の${i}秒：空欄にした ${r} の控えがない ${bt}`);
  }
  const q = await boot(b, u), ps = [p, q]; ps.files = (await G(p)).files; await q.evaluate((f) => { G.files = f; G.strict = true; }, ps.files); await toggle(q); await swap(ps, 8, 1500); const all = J([...ids, "Z"].map((i) => col(s, i)));
  const l = []; for (const x of ps) l.push(await one(x)); for (const x of l) eq(J([...ids, "Z"].map((i) => col(x, i))), all, "2台目 " + log); await steady(ps, log); const r = await boot(b, u); await restore(r, [l[1]]); const rs = await one(r); eq(J([...ids, "Z"].map((i) => col(rs, i))), all, "バックアップ " + log); for (const x of [p, q, r]) clean(x);
});

(async () => {
  if (process.argv[2] === "--names") { await new Promise((r) => process.stdout.write(T.map(([n]) => n).join("\n") + "\n", r)); process.exit(0); }   // 試験の名前だけを出す（run.js が、どの組にも入っていない試験がないかを確かめる）
  const html = fs.readFileSync(PAGE, "utf8"), key = 'const NATIVE = location.protocol === "hrapp:" &&'; if (!html.includes(key)) throw new Error("アプリ判定の行が見つからない");
  const app = html.replace(key, "const NATIVE ="), model = app.replace(/\n\} catch \(e\) \{\s*\n(?=[^\n]*showErr)/, (m) => "\n" + Object.entries(require("./merge-models.js")).map(([k, f]) => `window.${k} = ${f};`).join("\n") + m), srv = http.createServer((q, r) => { if (q.url.split("?")[0] !== "/") { r.statusCode = 404; return r.end(); } r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url.includes("?web") ? html : q.url.includes("?model") ? model : app); }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.on("listening", r)); const base = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch(), only = process.argv[2], q = T.filter(([n]) => !only || n.includes(only)), n = q.length;
  const work = async () => { while (q.length) { const [name, fn] = q.shift(); try { await fn(b, base); console.log("OK  " + name); } catch (e) { bad++; console.log("NG  " + name + "\n      " + String(e.message).slice(0, 400)); } } };
  await Promise.all(Array.from({ length: Number(process.env.WORKERS) || 5 }, work)); await b.close(); srv.close();
  console.log(bad ? `${bad} / ${n} FAILED` : `ALL PASSED（${n}）`); process.exit(bad ? 1 : 0);
})();
