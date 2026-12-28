const { chromium } = require('playwright');
const path = require('path');
const files = new Map();           // 擬似 iCloud: name -> string
const pages = [];
const RE = /^([0-9]{1,16})__([0-9]{1,16})\.(json|del)$/;
const index = () => [...files.keys()].filter(n => RE.test(n)).map(n => { const m = RE.exec(n); return { id: m[1], t: m[2], del: m[3] === 'del', name: n }; });
const emit = (p, ev) => p.evaluate(ev => window.__nativeHR && window.__nativeHR(ev), ev).catch(() => {});
const started = new Set();
const broadcast = () => { for (const p of pages) if (started.has(p)) emit(p, { type: 'cloud', state: 'ready', items: index() }); };
let bt; const later = () => { clearTimeout(bt); bt = setTimeout(broadcast, 150); };
let fails = 0; const check = (n, ok, x = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + n + (x ? '  ' + x : '')); if (!ok) fails++; };
const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function device(b, label) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log(label, 'ERR', e.message));
  await p.exposeFunction('__fakeNative', async (msg) => {
    switch (msg.cmd) {
      case 'getSamples': emit(p, { type: 'samples', since: msg.since, seq: msg.seq, known: true, samples: [] }); break;
      case 'cloudStart': started.add(p); emit(p, { type: 'cloud', state: 'ready', items: index() }); break;
      case 'cloudStop': started.delete(p); break;
      case 'cloudGet': if (files.has(msg.name)) emit(p, { type: 'cloudItem', name: msg.name, json: files.get(msg.name) }); else emit(p, { type: 'cloudItemFailed', name: msg.name }); break;
      case 'cloudPut': files.set(`${msg.id}__${msg.t}.json`, msg.json); later(); break;
      case 'cloudDel': files.set(`${msg.id}__${msg.t}.del`, ''); later(); break;
      case 'cloudRemove': files.delete(msg.name); later(); break;
    }
  });
  await p.addInitScript(() => { localStorage.setItem('hrPro','1'); window.webkit = { messageHandlers: { hr: { postMessage: (m) => window.__fakeNative(m) } } }; });
  await p.goto(process.env.PAGE_URL||'http://127.0.0.1:8766/www/index.html'); await p.waitForTimeout(400);
  pages.push(p);
  return p;
}
const sessions = (p) => p.evaluate(() => new Promise(res => { const r = indexedDB.open('hrTeamMonitor', 1); r.onsuccess = () => { const q = r.result.transaction('sessions').objectStore('sessions').getAll(); q.onsuccess = () => res(q.result); }; }));
const putRaw = (p, s) => p.evaluate(async s => { await new Promise((res, rej) => { const r = indexedDB.open('hrTeamMonitor', 1); r.onupgradeneeded = () => r.result.createObjectStore('sessions', { keyPath: 'id' }); r.onsuccess = () => { const tx = r.result.transaction('sessions', 'readwrite'); tx.objectStore('sessions').put(s); tx.oncomplete = res; tx.onerror = rej; }; }); }, s);
const turnOn = async (p) => { await p.click('#tabMon'); await p.click('#setBtn'); await p.click('#cloudBtn'); await p.waitForTimeout(300); const st = await p.textContent('#cloudState'); await p.click('#setClose'); return st; };
(async () => {
  const b = await chromium.launch();
  const A = await device(b, 'A'), B = await device(b, 'B');
  check('switch visible in app', await A.evaluate(() => !document.getElementById('cloudBox').hidden));
  // A: 古い記録（updatedAt なし）＋デモで記録
  await putRaw(A, { id: 1700000000000, start: 1700000000000, end: 1700000060000, t: [0, 1, 2], hr: { 'ble:x': [100, 101, 102] }, people: { 'ble:x': { name: '佐藤', maxHr: 190, chara: 'girl' } }, memo: '古い記録' });
  await A.click('#welDemo'); await A.waitForTimeout(1500);
  await A.click('#recBtn'); await A.waitForTimeout(4500); await A.click('#recBtn'); await A.waitForTimeout(500);
  check('A: no upload while sync off', files.size === 0);
  const stA = await turnOn(A); await wait(600);
  check('A: state ready text', /オン：同じ Apple ID/.test(stA), stA);
  check('A: 2 sessions uploaded', index().filter(x => !x.del).length === 2, JSON.stringify(index().map(x => x.name)));
  // B: オンにすると受け取る
  await putRaw(B, { id: 1710000000000, start: 1710000000000, end: 1710000000000, t: [], hr: {}, people: {}, memoOnly: true, memo: 'Bのメモ' });
  await turnOn(B); await wait(1200);
  let sb = await sessions(B), sa = await sessions(A);
  check('B: got A sessions + kept own', sb.length === 3, sb.map(s => s.id).join(','));
  check('A: got B memo', sa.length === 3, sa.map(s => s.id).join(','));
  // B でメモを直す → A に届く
  await B.click('#historyBtn'); await B.waitForTimeout(300);
  await B.locator('#rvBody .sess', { hasText: '古い記録' }).click(); await B.waitForTimeout(300);
  await B.fill('#memoText', '古い記録（Bで追記）'); await B.click('#historyBtn'); await wait(1200);
  sa = await sessions(A);
  check('A: memo edit synced', sa.find(s => s.id === 1700000000000).memo === '古い記録（Bで追記）');
  check('one file per session', index().filter(x => x.id === '1700000000000').length === 1, JSON.stringify(index().filter(x => x.id === '1700000000000').map(x => x.name)));
  // A で記録を消す → B からも消える
  await A.click('#historyBtn'); await A.waitForTimeout(300);
  A.once('dialog', d => d.accept());
  await A.locator('#rvBody .sess', { hasText: 'Bのメモ' }).click(); await A.waitForTimeout(300);
  await A.click('#rvDel'); await wait(1200);
  sb = await sessions(B);
  check('B: deletion synced', !sb.some(s => s.id === 1710000000000) && sb.length === 2, sb.map(s => s.id).join(','));
  check('B list refreshed', (await B.$$eval('#rvBody .sess', x => x.length)) === 2);
  // A がオフのまま消した記録は、次にオンにしたときに伝わる
  await A.click('#tabMon'); await A.click('#setBtn'); await A.click('#cloudBtn'); await A.click('#setClose');
  await A.click('#historyBtn'); await A.waitForTimeout(300);
  A.once('dialog', d => d.accept());
  await A.locator('#rvBody .sess', { hasText: 'Bで追記' }).click(); await A.waitForTimeout(300);
  await A.click('#rvDel'); await wait(500);
  check('offline delete not sent yet', index().some(x => x.id === '1700000000000' && !x.del));
  await turnOn(A); await wait(1200);
  sb = await sessions(B);
  check('offline delete delivered later', !sb.some(s => s.id === 1700000000000), sb.map(s => s.id).join(','));
  sa = await sessions(A);
  check('A: deleted one did not come back', !sa.some(s => s.id === 1700000000000));
  // 壊れた・あやしいファイル
  files.set('1800000000000__1800000000001.json', '{"id":1800000000000,"start":1,"t":"<img src=x onerror=window.__pwned=1>"}');
  files.set('1900000000000__1900000000001.json', JSON.stringify({ id: 1234, start: 1900000000000, t: [], hr: {} }));
  files.set('../evil__1.json', '{}');
  broadcast(); await wait(1000);
  sb = await sessions(B);
  check('bad files ignored', !sb.some(s => s.id === 1800000000000 || s.id === 1234 || s.id === 1900000000000), sb.map(s => s.id).join(','));
  check('no script ran', (await B.evaluate(() => window.__pwned || 0)) === 0);
  console.log('cloud files:', index().map(x => x.name).join(' '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exitCode = fails ? 1 : 0;
  await b.close();
})();
