// 心拍記録の正確性とデータ消失の試験（第7回レビュー N1〜N4 と、その周り）。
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
  const G = window.G = { dev: {}, recs: {}, cur: null, seq: 0, hold: false, asks: [], done: [], cuts: true, files: {}, up: true, failGet: false, holdGet: false, gets: [], puts: [], removed: [], ...JSON.parse(sessionStorage.G || "{}") };
  window.keep = () => { sessionStorage.G = JSON.stringify({ dev: G.dev, recs: G.recs, files: G.files, done: G.done, removed: G.removed, puts: G.puts }); };
  // 保存先の故障：fail = { get / put / getAll / delete: 残り回数 }。どれも本物のトランザクションを中断する
  window.fail = {}; const O = IDBObjectStore.prototype;
  for (const k of ["get", "put", "getAll", "delete"]) { const real = O[k]; O[k] = function (...a) { if (fail[k] > 0) { fail[k]--; const r = real.apply(this, a); this.transaction.abort(); return r; } return real.apply(this, a); }; }
  const LS = Storage.prototype, set = LS.setItem; LS.setItem = function (k, v) { if (window.lsFail && k === window.lsFail) throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); };
  const send = (e, d = 5) => { const j = JSON.parse(JSON.stringify(e)); setTimeout(() => window.__nativeHR(j), d); };
  window.state = (id) => { const x = G.dev[id]; if (G.cuts) send({ type: "state", id, name: id, state: x.on ? "connected" : "connecting", link: x.link, ends: x.ends || [], seq: G.seq }, 0); };
  window.add = (id) => { G.dev[id] = { link: 0, on: true }; state(id); };
  window.cutJoin = (id) => { const x = G.dev[id]; (x.ends = x.ends || []).push([x.link, Date.now()]); x.link++; x.on = false; state(id); x.on = true; state(id); };
  window.hr = (id, bpm, quiet) => { const x = G.dev[id], t = Date.now(); if (G.cur) G.recs[G.cur].push([t, id, bpm, x.link]); if (!quiet) send({ type: "hr", id, bpm, contact: true, rr: [], link: x.link, seq: G.seq, t }, 0); };
  window.answer = () => { const a = G.asks[G.asks.length - 1], r = G.recs[a[0]]; window.__nativeHR(JSON.parse(JSON.stringify({ type: "samples", since: a[0], seq: a[1], known: !!r, samples: r || [] }))); };
  window.list = () => window.__nativeHR({ type: "cloud", state: "ready", items: Object.keys(G.files).map((n) => { const m = /^(\d+)__(\d+)\.(json|del)$/.exec(n); return { id: m[1], t: m[2], del: m[3] === "del", name: n, up: G.up }; }) });
  window.file = (s) => { G.files[`${s.id}__${s.updatedAt}.json`] = JSON.stringify(s); };
  window.webkit = { messageHandlers: { hr: { postMessage: (m) => {
    if (m.cmd === "sync") { G.seq = m.seq; send({ type: "bt", state: "poweredOn" }); if (G.cuts) for (const id in G.dev) state(id); }
    if (m.cmd === "getSamples") { G.asks.push([m.since, m.seq]); if (!G.hold) setTimeout(answer, 5); }
    if (m.cmd === "recStart") { G.cur = m.id; G.recs[m.id] = []; }
    if (m.cmd === "recStop") { G.cur = null; G.recs[m.id] = G.recs[m.id].filter((x) => x[0] <= m.end); }
    if (m.cmd === "recDone") { delete G.recs[m.id]; G.done.push(m.id); }
    if (m.cmd === "cloudStart") setTimeout(list, 5);
    if (m.cmd === "cloudGet") { G.gets.push(m.name); if (!G.holdGet) setTimeout(() => window.__nativeHR(G.files[m.name] && !G.failGet ? { type: "cloudItem", name: m.name, json: G.files[m.name] } : { type: "cloudItemFailed", name: m.name }), 5); }
    if (m.cmd === "cloudPut") { const n = `${m.id}__${m.t}.json`; G.files[n] = m.json; G.puts.push(n); }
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
  await p.clock.install({ time: new Date(NOW) }); await p.addInitScript(fake);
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
const reload = async (p) => { await p.evaluate(() => keep()); await p.reload(); await run(p, 300); };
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
  await reload(p); if (o.read) { await p.evaluate(() => { fail.put = 1; }); }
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

(async () => {
  const html = fs.readFileSync(PAGE, "utf8"), key = 'const NATIVE = location.protocol === "hrapp:" &&'; if (!html.includes(key)) throw new Error("アプリ判定の行が見つからない");
  const app = html.replace(key, "const NATIVE ="), srv = http.createServer((q, r) => { if (q.url.split("?")[0] !== "/") { r.statusCode = 404; return r.end(); } r.setHeader("content-type", "text/html; charset=utf-8"); r.end(q.url.includes("?web") ? html : app); }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.on("listening", r)); const base = `http://127.0.0.1:${srv.address().port}/`, b = await chromium.launch(), only = process.argv[2], q = T.filter(([n]) => !only || n.includes(only)), n = q.length;
  const work = async () => { while (q.length) { const [name, fn] = q.shift(); try { await fn(b, base); console.log("OK  " + name); } catch (e) { bad++; console.log("NG  " + name + "\n      " + String(e.message).slice(0, 400)); } } };
  await Promise.all(Array.from({ length: Number(process.env.WORKERS) || 5 }, work)); await b.close(); srv.close();
  console.log(bad ? `${bad} / ${n} FAILED` : `ALL PASSED（${n}）`); process.exit(bad ? 1 : 0);
})();
