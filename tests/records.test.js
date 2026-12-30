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
  window.fail = {}; const O = IDBObjectStore.prototype;
  for (const k of ["get", "put", "getAll", "delete"]) { const real = O[k]; O[k] = function (...a) { if (fail[k] > 0) { fail[k]--; const r = real.apply(this, a); this.transaction.abort(); return r; } return real.apply(this, a); }; }
  const LS = Storage.prototype, set = LS.setItem; LS.setItem = function (k, v) { if (window.lsFail && k === window.lsFail) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); };
  const send = (e, d = 5) => { const j = JSON.parse(JSON.stringify(e)); setTimeout(() => window.__nativeHR(j), d); };
  window.state = (id) => { const x = G.dev[id]; if (G.cuts) send({ type: "state", id, name: id, state: x.on ? "connected" : "connecting", link: x.link, ends: x.ends || [], seq: G.seq }, 0); };
  window.add = (id) => { G.dev[id] = { link: 0, on: true }; state(id); };
  window.cutJoin = (id) => { const x = G.dev[id]; (x.ends = x.ends || []).push([x.link, Date.now()]); x.link++; x.on = false; state(id); x.on = true; state(id); };
  window.hr = (id, bpm, quiet) => { const x = G.dev[id], t = Date.now(); if (G.cur) G.recs[G.cur].push([t, id, bpm, x.link]); if (!quiet) send({ type: "hr", id, bpm, contact: true, rr: [], link: x.link, seq: G.seq, t }, 0); };
  window.answer = () => { const a = G.asks[G.asks.length - 1], r = G.recs[a[0]]; window.__nativeHR(JSON.parse(JSON.stringify({ type: "samples", since: a[0], seq: a[1], known: !!r, samples: r || [], ...(G.log ? { cuts: G.log } : {}) }))); };
  window.list = () => window.__nativeHR({ type: "cloud", state: "ready", items: Object.keys(G.files).map((n) => { const m = /^(\d+)__(\d+)\.(json|del)$/.exec(n); return { id: m[1], t: m[2], del: m[3] === "del", name: n, up: G.up }; }) });
  window.file = (s) => { G.files[`${s.id}__${s.updatedAt}.json`] = JSON.stringify(s); };
  window.webkit = { messageHandlers: { hr: { postMessage: (m) => {
    if (m.cmd === "sync") { G.seq = m.seq; send({ type: "bt", state: "poweredOn" }); if (G.cuts) for (const id in G.dev) state(id); }
    if (m.cmd === "getSamples") { G.asks.push([m.since, m.seq]); if (!G.hold) setTimeout(answer, 5); }
    if (m.cmd === "recStart") { G.cur = m.id; G.recs[m.id] = []; }
    if (m.cmd === "recStop") { G.cur = null; G.recs[m.id] = G.recs[m.id].filter((x) => x[0] <= m.end); }
    if (m.cmd === "recDone") { delete G.recs[m.id]; G.done.push(m.id); }
    if (m.cmd === "cloudStart") setTimeout(list, 5);
    if (m.cmd === "cloudGet") { G.gets.push(m.name); if (!G.holdGet) setTimeout(() => window.__nativeHR(G.files[m.name] && !G.failGet && !G.badGet.includes(m.name) ? { type: "cloudItem", name: m.name, json: G.files[m.name] } : { type: "cloudItemFailed", name: m.name }), 5); }
    if (m.cmd === "cloudPut") { const n = `${m.id}__${m.t}.json`, no = G.failPut > 0, other = G.strict && G.files[n] !== undefined && G.files[n] !== m.json; G.tries = [...(G.tries || []), n]; if (no) G.failPut--; if (no || other) setTimeout(() => window.__nativeHR({ type: "cloudWriteFailed", name: n, exists: other }), 5); else { G.files[n] = m.json; G.puts.push(n); } }
    if (m.cmd === "cloudDel") G.files[`${m.id}__${m.t}.del`] = "";
    if (m.cmd === "cloudRemove") { delete G.files[m.name]; G.removed.push(m.name); }
  } } } };
  window.idb = (put) => new Promise((ok) => { const q = indexedDB.open("hrTeamMonitor", 1); q.onupgradeneeded = () => q.result.createObjectStore("sessions", { keyPath: "id" });
    q.onsuccess = () => { const f = window.fail; window.fail = {}; const t = q.result.transaction("sessions", "readwrite"), o = t.objectStore("sessions"); for (const s of put || []) o.put(s); const g = o.getAll(); window.fail = f; t.oncomplete = () => { q.result.close(); ok(g.result.sort((a, b) => a.start - b.start)); }; }; });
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

(async () => {
  const html = fs.readFileSync(PAGE, "utf8"), key = 'const NATIVE = location.protocol === "hrapp:" &&'; if (!html.includes(key)) throw new Error("アプリ判定の行が見つからない");
  const app = html.replace(key, "const NATIVE ="), srv = http.createServer((q, r) => { if (q.url.split("?")[0] !== "/") { r.statusCode = 404; return r.end(); } r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url.includes("?web") ? html : app); }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.on("listening", r)); const base = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch(), only = process.argv[2], q = T.filter(([n]) => !only || n.includes(only)), n = q.length;
  const work = async () => { while (q.length) { const [name, fn] = q.shift(); try { await fn(b, base); console.log("OK  " + name); } catch (e) { bad++; console.log("NG  " + name + "\n      " + String(e.message).slice(0, 400)); } } };
  await Promise.all(Array.from({ length: Number(process.env.WORKERS) || 5 }, work)); await b.close(); srv.close();
  console.log(bad ? `${bad} / ${n} FAILED` : `ALL PASSED（${n}）`); process.exit(bad ? 1 : 0);
})();
