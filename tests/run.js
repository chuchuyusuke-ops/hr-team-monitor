// 心拍記録の試験をまとめて行う：node tests/run.js（playwright と Chromium が必要）。ウォッチの判断は ios/LogicTests
const http = require("http"), fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const html = fs.readFileSync(process.env.PAGE || path.join(__dirname, "../index.html"), "utf8"), key = 'const NATIVE = location.protocol === "hrapp:" &&';
if (!html.includes(key)) throw new Error("アプリ判定の行が見つからない");
const app = html.replace(key, "const NATIVE =");
const J = [["records.test.js", ["【N1】", "【N2】", "【N3】", "【N4】", "【乱数】", "【互換】", "【R1】", "【R2】", "【R3】", "【R4】", "【R5】", "【R6】", "【R7】", "【R8】", "【乱数3】", "【乱数4】", "【①】", "【②】", "【③", "【④】", "【⑤", "【⑥】", "【⑦】", "【⑧】", "【⑨】", "【⑩】", "【⑪】", "【長時間】", "【乱数5】", "【乱数6】", "【指摘1】", "【指摘2】", "【指摘3】", "【指摘4】", "【指摘5】", "【指摘6】", "【指摘7】", "【組合せ】", "【乱数7】", "【乱数8】", "【乱数9】", "【乱数10】", "【乱数11】", "【乱数12】", "【乱数13】", "【乱数14】", "【乱数15】", "【乱数16】", "【乱数17】", "【乱数18】", "【乱数19】", "【11-組合せ】", "【11-R1】", "【11-R2】", "【11-R3】", "【11-R4】", "【11-R5】", "【11-R6】", "【11-R7】", "【11-R8】", "【11-R9】", "【11-R10】"]], ["previous/review-3.js", [""]], ["previous/review-4.js", ["【1】", "【2】", "【3】"]], ["previous/review-5.js", ["【1】", "【2】", "【3】", "【4】", "【5】"]],
  ["previous/review-6.js", ["【1】", "【2】", "【3】", "【4】", "【5】", "【6】"]], ["previous/two-devices.js", [""]]];
// 組の一覧から漏れて、流れない試験がないか
const names = require("child_process").execFileSync(process.execPath, [path.join(__dirname, "records.test.js"), "--names"], { encoding: "utf8" }).trim().split("\n"), missed = names.filter((n) => J[0][1].filter((g) => n.includes(g)).length !== 1);
if (missed.length) { console.log(`どの組にも入っていない（または、2つの組に入っている）試験：\n${missed.join("\n")}`); process.exit(1); }
const srv = http.createServer((q, r) => { if (!q.url.startsWith("/index.html")) { r.statusCode = 404; return r.end(); } r.setHeader("content-type", "text/html; charset=utf-8"); r.end(app); }).listen(0, "127.0.0.1", async () => {
  const env = { ...process.env, PAGE_URL: `http://127.0.0.1:${srv.address().port}/index.html` }, q = J.flatMap(([f, l]) => l.map((a) => [f, a])); let bad = 0;
  const one = (f, a) => new Promise((ok) => { let t = ""; const c = spawn(process.execPath, [path.join(__dirname, f), ...(a ? [a] : [])], { env }); for (const s of [c.stdout, c.stderr]) s.on("data", (d) => { t += d; }); c.on("close", (code) => ok([code, t])); });
  await Promise.all(Array.from({ length: Number(process.env.JOBS) || 2 }, async () => { while (q.length) { const [f, a] = q.shift(), [code, t] = await one(f, a); if (code) bad++; console.log(`${code ? "NG " : "OK "} ${f} ${a} 合格 ${(t.match(/^(OK|PASS) /gm) || []).length}`); if (code) console.log(t.split("\n").filter((l, i, x) => /^(NG|FAIL)/.test(l) || /^(NG|FAIL)/.test(x[i - 1] || "") || /Error/.test(l)).join("\n").slice(0, 6000)); } }));
  srv.close(); console.log(bad ? `${bad} FAILED` : "ALL PASSED"); process.exit(bad ? 1 : 0);
});
