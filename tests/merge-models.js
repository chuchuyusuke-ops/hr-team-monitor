// 合わせ方だけの模型。画面の中で動かし、本物の関数（applyEdit・photoEdit・mergeRec など）を使って、何千通りもの順番を短い時間で試す。使い方：records.test.js の【乱数10】【乱数11】。
// 返すもの：{ stat：食い違いの種類 → 件数, out：はじめの数件のくわしい中身 }

// ---- メモの文と写真 ----
// ・はじめの記録は、前の版だけで書いたもの（文の時刻がない）。端末ごとに、どこまで届いているかがちがう
// ・起きること：文を書く・消す、写真を足す・消す、書いて元に戻すだけ、古い画面のまま書く、端末どうしの同期（どの順番でも、何度でも）
// ・mode に入れるもの：skew（端末の時計が30秒までずれる）、mix（1台は配布済みの前の版：新しいほうだけを残し、知らない項目を捨てる。受け取っただけの記録は送り直さないので、iCloud には元のファイルが残る）
// 正解：ほかの文に（知ったうえで）書きかえられていない文のうち、いちばんあとに書かれたもの。使わなかった文は控え（memoOld）に残る。写真は、足されて、消されていないもの全部
// 前の版の端末が混ざっていても、新しい版で書きかえた・消した文は、（新しい版で書き直さないかぎり）本文に戻らない
function noteModel([from, to, mode]) {
  const base = 1798106400000, ID = base - 3600e3, realNow = Date.now, out = [], stat = {}, name = (i) => "ABC"[i];
  const hearts = () => ({ t: [0, 1], hr: { "ble:A": [90, 91] }, people: { "ble:A": { name: "さくら", maxHr: 190, chara: "" } }, stopped: ID + 1000 });
  for (let seed = from; seed <= to; seed++) {
    let x = (seed * 7919) % 2147483647 || 1, T = base, no = 0, at = 0; const rnd = (n) => (x = (x * 48271) % 2147483647) % n; for (let i = 0; i < 6; i++) rnd(2);
    const log = [], ev = [], nd = 2 + rnd(2), skew = Array.from({ length: nd }, () => (mode.includes("skew") ? rnd(60000) - 30000 : 0)), clock = (i) => { Date.now = () => T + skew[i]; };
    const chain = [];   // 前の版で順に書いた文
    for (let k = 0; k < 1 + rnd(3); k++) { const text = k || rnd(2) ? "昔" + k : "", t = ID + 66000 + k * 1000; ev.push({ id: k, text, t, past: new Set(ev.map((e) => e.id)) }); chain.push({ id: ID, start: ID, end: ID + 1000, ...hearts(), memo: text, photos: [], updatedAt: t }); }
    // K：知っている文、P・Q：足した・消したと知っている写真、U：新しい版で書きかえた・消した文 → その時刻
    const D = Array.from({ length: nd }, (_, i) => { const k = rnd(chain.length); return { s: { ...chain[k] }, K: new Set(ev.slice(0, k + 1).map((e) => e.id)), P: new Set(), Q: new Set(), U: new Map(), old: mode.includes("mix") && i === 0 }; });
    const sync = (i, j) => {   // 端末 i が、端末 j の版を受け取る（cloudReceive と同じ合わせ方）
      const a = D[i], b = D[j]; clock(i); log.push(name(j) + "→" + name(i));
      const file = b.file || JSON.stringify(strip(b.s)), s = sanitizeSession(JSON.parse(file), []); s.updatedAt = verOf(b.s); delete s.kept;
      if (a.old) {   // 前の版：新しいほうへ丸ごと置きかえ、知らない項目は捨てる
        if (verOf(b.s) <= verOf(a.s)) return;
        a.s = { id: s.id, start: s.start, end: s.end, t: s.t, hr: s.hr, people: s.people, updatedAt: s.updatedAt, ...(s.lost ? { lost: true } : {}), ...(s.memo ? { memo: s.memo } : {}), ...(s.photos?.length ? { photos: s.photos } : {}) };
        a.file = file; a.K = new Set(b.K); a.P = new Set(b.P); a.Q = new Set(b.Q); return;
      }
      const cur = a.s, p = plain(cur), res = mergeRec(p, s), g = sig(res.m), same = g === sig(p), got = g === sig(s), was = noteOf(cur), now = noteOf(res.m);
      const n = !same ? carry({ ...res.m }, cur) : now > was ? setNote(typeof holdMemo === "function" ? holdMemo({ ...cur }, was) : { ...cur }, now) : setNote({ ...cur }, was);
      n.updatedAt = got && s.updatedAt >= verOf(cur) ? s.updatedAt : same ? verOf(cur) : nextVer(n); a.s = n;
      for (const k of ["K", "P", "Q"]) for (const e of b[k]) a[k].add(e);
      if (!b.old) for (const [k, t] of b.U) a.U.set(k, Math.max(t, a.U.get(k) || 0));
    };
    const screen = (i) => ({ s: { ...D[i].s, photos: [...(D[i].s.photos || [])] }, K: new Set(D[i].K) });   // その端末で開いた画面
    const save = (i, v) => { const cur = D[i].s, m = edits.get(ID), n = { ...cur }; at = Math.max(Date.now(), noteOf(n) + 1, noteOf(v.s) + 1); applyEdit(n, v.s, m); n.updatedAt = Math.max(verOf(n), verOf(v.s)); n.updatedAt = nextVer(n, true); edits.delete(ID); D[i].s = n; };
    const write = (i, v, text) => {
      const d = D[i], before = v.s.memo || ""; T += 1000; clock(i);
      if (d.old) { if (before === text) return; at = Math.max(Date.now(), verOf(d.s) + 1); d.s = { ...d.s, memo: text, updatedAt: at }; d.file = null; }
      else { markEdit(v.s, { memo: true }); v.s.memo = text; save(i, v); if (before === text) return; d.U.set(before, at); }
      ev.push({ id: ev.length, text, t: at, past: new Set(v.K), old: d.old }); d.K.add(ev.length - 1);
    };
    const photo = (i, v, change) => { T += 1000; clock(i); if (D[i].old) { const s = v.s; change(s.photos); D[i].file = null; D[i].s = { ...D[i].s, photos: s.photos, updatedAt: Math.max(Date.now(), verOf(D[i].s) + 1) }; } else { markEdit(v.s, { photos: true }); photoEdit(v.s, change); save(i, v); } };
    // long：はじめに、新しい版の端末で、文を60〜260回書きかえる（書きかえた文の印が、100個の上限をこえる）。前の版の端末は、その途中の文を1つ受け取って、写真を足す
    if (mode.includes("long")) {
      const i = nd - 1, count = [60, 99, 100, 101, 150, 260][rnd(6)], mid = rnd(count); log.push(`${name(i)}が${count}回書きかえ`);
      for (let k = 0; k < count; k++) { write(i, screen(i), "長" + k); if (k === mid && D[0].old) sync(0, i); }
      if (rnd(2)) write(i, screen(i), "");   // 最後に消す
      if (D[0].old && rnd(2)) { const img = "data:image/png;base64," + btoa("p" + ++no + "-photo-" + no); D[0].P.add(img); photo(0, screen(0), (p) => p.push(img)); log.push("A写真+"); }
    }
    for (let k = 0; k < 3 + rnd(8); k++) {
      const i = rnd(nd), j = (i + 1 + rnd(nd - 1)) % nd, d = D[i], act = rnd(9), v = screen(i), text = () => (rnd(4) ? "文" + ++no : ""); T += 500 + rnd(3000); clock(i);
      if (act < 3) { const t = text(); log.push(`${name(i)}文「${t}」`); write(i, v, t); }
      else if (act === 3) { const img = "data:image/png;base64," + btoa("p" + ++no + "-photo-" + no); log.push(`${name(i)}写真+${no}`); d.P.add(img); photo(i, v, (p) => p.push(img)); }
      else if (act === 4 && !d.old && v.s.photos.length) { const q = rnd(v.s.photos.length); log.push(name(i) + "写真-"); d.Q.add(v.s.photos[q]); photo(i, v, (p) => p.splice(q, 1)); }
      else if (act === 5 && !d.old) { sync(i, j); const t = text(); log.push(`${name(i)}前の画面で文「${t}」`); write(i, v, t); }
      else if (act === 6 && !d.old) { log.push(name(i) + "書いて元に戻す"); write(i, v, v.s.memo || ""); }
      else sync(i, j);
    }
    const said = log.join(" "); for (let r = 0; r < 6; r++) for (let i = 0; i < nd; i++) for (let j = 0; j < nd; j++) if (i !== j) sync(i, j);
    const N = D.filter((d) => !d.old), all = (k) => new Set(N.flatMap((d) => [...d[k]])), K = all("K"), known = ev.filter((e) => K.has(e.id)), heads = known.filter((e) => !known.some((f) => f.past.has(e.id)));
    const want = heads.reduce((p, q) => (q.t > p.t ? q : p)), best = heads.filter((e) => e.t === want.t).map((e) => e.text), got = N[0].s.memo || "", kept = [got, ...(N[0].s.memoOld || []).map((q) => q[1])], why = [];
    if (new Set(N.map((d) => sig(plain(d.s)))).size > 1) why.push("端末どうしがそろわない");
    if (!heads.some((e) => e.text === got)) why.push("書きかえた文が戻った"); else if (!best.includes(got)) why.push("いちばん新しい文が本文でない");
    const u = Math.max(0, ...N.map((d) => d.U.get(got) || 0)); if (u && !known.some((e) => e.text === got && !e.old && e.t > u)) why.push("新しい版で書きかえた文が戻った");
    if (heads.some((h) => h.text && !kept.includes(h.text))) why.push("使わなかった文がなくなった");
    const Q = all("Q"), ph = [...all("P")].filter((p) => !Q.has(p)).sort(); if (JSON.stringify([...(N[0].s.photos || [])].sort()) !== JSON.stringify(ph)) why.push("写真がちがう");
    if (mode.includes("long") && N.some((d) => JSON.stringify(strip(d.s)).length > 20000)) why.push("書きかえの記録がふくらんだ");
    for (const w of why) stat[w] = (stat[w] || 0) + 1;
    if (why.length && out.length < 5) out.push(`${seed}：${why.join("・")} 本文「${got}」 正解「${want.text}」 ${D.map((d, i) => name(i) + (d.old ? "（前の版）" : "")).join("")} 時計 ${skew} ${said}`);
  }
  Date.now = realNow; return { stat, out };
}

// ---- 心拍（とメモ）----
// 3つの版 a・b・c（確定・前の版・一部の心拍なし、マスごとに確かさがちがうもの、使い回しと分かった値の印（cut）があるもの）を、いろいろな順番で合わせる。確かめること：
// ・だれも測っていない値ができない　・使い回しと分かった値が、確定した値でないのに残らない　・確定した値より、未確定の値を選ばない
// ・使わなかった値は「元データを残す」と知らせる（lossA・lossB。黙って消えない）
// ・どの順番で合わせても、合わせ合えば同じ中身になり、元の版をもう一度合わせても変わらない
function heartModel([from, to]) {
  const MARK = typeof noteCut === "function", dead = (o, k, off, v) => MARK && isCut(o, k, off, v);   // 使い回しの印を知らない版（直す前）でも、ほかの項目は調べられるように
  const out = [], stat = {}; let x = 1; const rnd = (n) => (x = (x * 48271) % 2147483647) % n, WORDS = ["", "あ", "い", "う"], PIC = ["AAAA", "BBBB"].map((p) => "data:image/png;base64," + p);
  const note = () => {
    const s = { memo: WORDS[rnd(4)], photos: PIC.slice(0, rnd(3)), updatedAt: 100 + rnd(12) };
    if (rnd(3)) { s.memoAt = 90 + rnd(20); s.memoTag = textTag(s.memo); if (rnd(2)) s.memoEst = true; }
    if (rnd(2)) { const up = WORDS.filter((t) => t !== s.memo && rnd(2)).map((t) => [textTag(t), 90 + rnd(20)]); if (up.length) s.memoUp = MARK ? upList(new Map(up)) : up.map((u) => u[0]); }
    if (rnd(3) === 0) s.memoOld = [WORDS[rnd(4)]].filter((t) => t !== s.memo).map((t) => (rnd(2) ? [90 + rnd(20), t] : [90 + rnd(20), t, 1]));
    if (rnd(2)) { s.noteAt = Math.max(s.memoAt || 0, 95 + rnd(20)); s.noteTag = tagOf(s); }
    if (rnd(3) === 0) s.phLog = Object.fromEntries(phIds(s.photos).map((k) => [k, 50 + rnd(50)]).concat(rnd(2) ? [["zz", -(50 + rnd(50))]] : []));
    return s;
  };
  const one = () => {
    const t = [0, 1, 2, 3].filter(() => rnd(5)), r = rnd(3), col = () => t.map(() => [null, 150, 160, 170][rnd(4)]), s = { id: 1, start: 1000, end: 9000, t, hr: { a: col() }, people: { a: { name: "さくら" } }, ...note() }, pick = () => (s.hr.b && rnd(2) ? "b" : "a");
    if (rnd(2)) { s.hr.b = col(); s.people.b = { name: "ひなた" }; } if (r === 2) s.stopped = 9000; if (r === 0) s.lost = true;
    if (rnd(2) && MARK) for (let c = 1 + rnd(2); c > 0; c--) noteCut(s, pick(), rnd(4), [150, 160, 170][rnd(3)]);
    for (const k in s.cut || {}) for (const [off, v] of s.cut[k]) { const i = t.indexOf(off); if (i >= 0 && s.hr[k]?.[i] === v && sureOf(s, k, baseOf(s))[i] < 2 * CELL) setCells(s, [[k, i, null, CUT]]); }   // 使い回しと分かった値は、確定したマスのほかは空欄（アプリが作る形）
    if (rnd(3) === 0 && t.length) { const k = pick(), i = rnd(t.length), q = [0, CELL + 1 + rnd(5), 2 * CELL + 1 + rnd(5), 3][rnd(4)], v = s.hr[k][i]; if (v === null || q >= 2 * CELL || !dead(s, k, t[i], v)) setCells(s, [[k, i, v, q]]); }
    return s;
  };
  const m = (a, b) => mergeRec(a, b).m, cell = (o, k, off) => { const j = o.hr[k] ? o.t.indexOf(off) : -1, q = j < 0 ? -1 : sureOf(o, k, baseOf(o))[j]; return { v: q < 0 ? null : o.hr[k][j] ?? null, q }; };
  for (let seed = from; seed <= to; seed++) {
    x = (seed * 7919) % 2147483647 || 1; for (let i = 0; i < 6; i++) rnd(2);
    const a = one(), b = one(), c = one(), ab = m(a, b), why = new Set();
    if (sig(m(b, a)) !== sig(ab)) why.add("2つの順番で変わる"); if ([a, b, ab].some((o) => sig(m(ab, o)) !== sig(ab))) why.add("もう一度合わせると変わる");
    const R = [m(ab, c), m(a, m(b, c)), m(m(a, c), b), m(m(c, b), a)]; for (let r = 0; r < 3; r++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i !== j) R[i] = m(R[i], R[j]);
    if (new Set(R.map(sig)).size > 1) why.add("合わせ合ってもそろわない"); if ([a, b, c].some((o) => sig(m(R[0], o)) !== sig(R[0]))) why.add("元の版をもう一度合わせると変わる");
    for (const [p, q] of [[a, b], [b, c], [a, c], [ab, c]]) { const z = mergeRec(p, q); for (const [o, other, loss] of [[p, q, z.lossA], [q, p, z.lossB]]) for (const k in o.hr) for (const off of o.t) {
      const { v, q: sure } = cell(o, k, off); if (v === null || cell(z.m, k, off).v === v || loss || (sure < 2 * CELL && dead(z.m, k, off, v))) continue;
      if (!(sure < CELL && cell(other, k, off).q >= 2 * CELL)) why.add("使わなかった値が、黙って消えた"); } }
    for (const f of [m(ab, c), R[0]]) for (const k in f.hr) for (const off of f.t) {
      const v = cell(f, k, off).v, src = [a, b, c].map((o) => cell(o, k, off)), firm = src.filter((s) => s.q >= 2 * CELL); if (v === null) continue;
      if (!src.some((s) => s.v === v)) why.add("だれも測っていない値ができた"); if ([a, b, c].some((o) => dead(o, k, off, v)) && !firm.some((s) => s.v === v)) why.add("使い回しと分かった値が残った"); if (firm.length && !firm.some((s) => s.v === v)) why.add("確定した値より、未確定の値を選んだ"); }
    for (const w of why) stat[w] = (stat[w] || 0) + 1; if (why.size && out.length < 3) out.push(`${seed}：${[...why].join("・")} ${JSON.stringify([a, b, c])}`);
  }
  return { stat, out };
}
// ---- 心拍の真実 ----
// はじめに「本当に起きたこと」を1マスずつ決め、そこから、それぞれのアプリが持つはずの版を作る。2〜5つの版を、2〜4台で、いろいろな順番に受け取り合い（使わなかった版は元データとして残す）、本当のことと比べる。
// マスの種類：M 測った／S 切れる前の値の使い回し（その秒には測っていない）／X 切れる前の値を使い回した行だが、つなぎ直したあと、同じ秒に実際に測った（半分は、たまたま同じ心拍数）／K 直前の値（ずっと接続していた）／N 測っていない
// 版の種類：full 新しい版・iPhone 側の控えと全部照合した／rows 新しい版・心拍の行は読めたが、切断の時刻が読めない（一部の心拍なし）／none 新しい版・iPhone 側の控えが全部ない（一部の心拍なし）／old 前の版（使い回しのまま）／oldLost 前の版の「一部の心拍なし」
function truthModel([from, to]) {
  const ID = 1798102800000, out = [], stat = {}; let x = 1; const rnd = (n) => (x = (x * 48271) % 2147483647) % n;
  for (let seed = from; seed <= to; seed++) {
    x = (seed * 7919) % 2147483647 || 1; for (let i = 0; i < 6; i++) rnd(2);
    const T = [0, 1, 2, 3], keys = ["a", "b"], truth = {}; for (const k of keys) truth[k] = T.map((i) => { const c = "MMMSXXKN"[rnd(8)], v = 100 + i * 10 + (k === "b" ? 5 : 0), w = 150 + rnd(3); return { c, v: c === "N" ? null : v, real: c === "M" ? v : c === "X" ? (rnd(2) ? v : w) : null }; });
    const make = (kind) => {
      const s = { id: ID, start: ID, end: ID + 4000, t: [...T], hr: {}, people: {}, memo: "", photos: [], updatedAt: ID + 6000 + rnd(3000) }, cells = [], cuts = [];
      for (const k of keys) { s.people[k] = { name: k }; s.hr[k] = truth[k].map(({ c, v, real }, i) => {
        if (kind === "old" || kind === "oldLost") return v;
        if (c === "M") return real; if (c === "N") { cells.push([k, i, null, kind === "none" ? 0 : 2]); return null; }
        if (kind === "full") return c === "X" ? real : c === "K" ? v : null;
        if (kind === "rows" && c === "X") return real;
        cuts.push([k, i, v]); cells.push([k, i, null, 0]); return null; }); }
      if (kind === "full") s.stopped = ID + 4000; else if (kind !== "old") s.lost = true;
      for (const [k, i, v] of cuts) noteCut(s, k, i, v);
      if (kind === "rows" || kind === "none") { const q = 2 * CELL + hrCount(s), zero = new Map(cells.map(([k, i, , r]) => [k + i, r])); setCells(s, keys.flatMap((k) => T.map((i) => [k, i, s.hr[k][i], zero.has(k + i) ? (zero.get(k + i) ? q : 0) : q]))); }
      return sanitizeSession(JSON.parse(JSON.stringify(s)), []);
    };
    const kinds = ["full", "rows", "none", "old", "oldLost"], pool = Array.from({ length: 2 + rnd(4) }, () => kinds[rnd(5)]), V = pool.map((k) => ({ ...make(k), updatedAt: ID + 6000 + rnd(3000) })), nd = 2 + rnd(3), log = [], why = new Set();
    const take = (d, s) => { if (!d.s) { d.s = s; return; } const p = plain(d.s), r = mergeRec(p, s), add = (o) => { if (!d.keep.some((q) => heartKey(q) === heartKey(o))) d.keep.push(o); }; if (r.lossA) add(p); if (r.lossB) add(s); d.s = { ...r.m, updatedAt: Math.max(verOf(p), verOf(s)) }; };
    const D = Array.from({ length: nd }, () => ({ s: null, keep: [] })), order = V.flatMap((_, i) => D.map((_, j) => [i, j])); for (let i = order.length - 1; i > 0; i--) { const j = rnd(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    for (const [i, j] of order) { take(D[j], V[i]); log.push("ABCD"[j] + i); if (rnd(3) === 0) { const q = rnd(nd); if (q !== j && D[q].s) { take(D[j], plain(D[q].s)); log.push("ABCD"[q] + "→" + "ABCD"[j]); } } }
    for (let r = 0; r < 4; r++) for (const d of D) for (const e of D) if (d !== e) { take(d, plain(e.s)); for (const k of e.keep) take(d, k); }
    if (new Set(D.map((d) => heartKey(plain(d.s)))).size > 1) why.add("端末どうしがそろわない");
    for (const d of D) {
      const body = d.s, mine = sig(plain(body)), keep = d.keep.filter((k) => covers(plain(body), k, mine) !== "yes"), at = (o, k, i) => { const j = o.t.indexOf(i); return j < 0 ? null : o.hr[k]?.[j] ?? null; };
      for (const k of keys) for (const i of T) {
        const { c, v, real } = truth[k][i], got = at(body, k, i), all = [got, ...keep.map((o) => at(o, k, i))], has = (...l) => pool.some((q) => l.includes(q)), said = (o) => (o.cut?.[k] || []).some((q) => q[0] === i && q[1] === v);
        if (got !== null && got !== v && got !== real) why.add("だれも測っていない値ができた");
        if (c === "M" && got !== real) why.add("測った値が、本体から消えた");
        if (c === "X" && has("full", "rows") && got !== real) why.add("つなぎ直したあとに測った値が、本体から消えた");
        if (c === "S" && has("full", "rows", "none") && got !== null) why.add("切れる前の値が、本体に残った");
        if (c === "K" && has("full") && got !== v) why.add("接続が続いていた心拍が、本体から消えた");
        if (c !== "S" && v !== null && has("old", "full") && !all.includes(v) && !all.includes(real)) why.add("正しいか決められない値が、どこにも残っていない");
        if (c !== "N" && got === null && !has("full", "rows") && !all.includes(v) && !said(body)) why.add("値の控えが、どこにもない");
      }
    }
    for (const w of why) stat[w] = (stat[w] || 0) + 1;
    if (why.size && out.length < 3) out.push(`${seed}：${[...why].join("・")} ${pool.join(" ")} ${JSON.stringify(truth)} ${log.join(" ")} 本体 ${JSON.stringify(D[0].s.hr)}`);
  }
  return { stat, out };
}
module.exports = { noteModel, heartModel, truthModel };
