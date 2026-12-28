// 第4回レビューの3件：停止時の消失・終了時刻・短い復帰。Swift 側は「記録ごとにためる」形で模擬する
const { chromium } = require('playwright'); let bad=0;
const init=()=>{ if(location.protocol!=='http:')return; const si=window.setInterval; window.setInterval=(f,ms,...a)=>si(f.name==='tick'?()=>{window.tickAt=Date.now();f()}:f,ms,...a); localStorage.setItem('hrPro','1'); window.vis='visible'; Object.defineProperty(document,'visibilityState',{get:()=>window.vis});
 const OP=IDBObjectStore.prototype,op=OP.put,od=OP.delete; window.dbFail='';window.onDel=null;
 OP.put=function(x){if(dbFail==='throw')throw new DOMException('full','QuotaExceededError');const r=op.call(this,x);if(dbFail==='abort')this.transaction.abort();return r};
 OP.delete=function(x){if(window.onDel==='throw')throw new DOMException('x','UnknownError');const r=od.call(this,x);if(window.onDel){const f=onDel;r.addEventListener('success',()=>f(r.transaction))}return r};
 const saved=JSON.parse(sessionStorage.sw||'null');
 const W=window.sw={dev:{},seq:0,recs:{},cur:null,delay:5,sDelay:undefined,hold:false,q:[],log:[],asks:[],done:[],rep:[],...(saved||{})};
 window.keepSwift=()=>{sessionStorage.sw=JSON.stringify({dev:W.dev,recs:W.recs,t0:window.t0,log:W.log,done:W.done})}; if(saved)window.t0=saved.t0;
 const send=(e,d=0)=>{ if(window.vis!=='visible')return; const j=JSON.parse(JSON.stringify(e)); setTimeout(()=>window.__nativeHR(j),d); };
 const state=(id,d)=>{const x=W.dev[id];send({type:'state',id,name:id,state:x.on?'connected':'connecting',link:x.link,ends:x.ends||[],seq:W.seq},d)};
 W.add=id=>{W.dev[id]={link:0,on:true};state(id)}; W.cut=id=>{const x=W.dev[id];x.on=false;(x.ends=x.ends||[]).push([x.link,Date.now()]);x.link++;state(id)}; W.join=id=>{W.dev[id].on=true;state(id)};
 W.hr=(id,v)=>{const x=W.dev[id],t=Date.now();if(W.cur)W.recs[W.cur].s.push([t,id,v,x.link]);W.log.push([id,v,t-window.t0,x.link]);send({type:'hr',id,bpm:v,contact:true,rr:[350],link:x.link,seq:W.seq,t})};
 const answer=(since,seq,d)=>{const r=W.recs[since];W.rep.push([since-window.t0,seq,Date.now()+(d||0)-window.t0]);send({type:'samples',since,seq,known:!!r,samples:r?r.s:[]},d)};
 W.now=i=>{const since=W.n()[i],r=W.recs[since],a=W.asks.filter(x=>x[0]===since).pop();window.__nativeHR(JSON.parse(JSON.stringify({type:'samples',since,seq:a&&a[1],known:!!r,samples:r?r.s:[]})))};
 W.n=()=>Object.keys(W.recs).map(Number).sort((a,b)=>a-b);
 W.reply=i=>{const since=W.n()[i],a=W.asks.filter(x=>x[0]===since).pop();answer(since,a?a[1]:undefined,0)};  // i 番目の記録の返事を今返す
 window.webkit={messageHandlers:{hr:{postMessage:m=>{
  if(m.cmd==='sync'){W.seq=m.seq??W.seq;send({type:'bt',state:'poweredOn'},W.delay);for(const id in W.dev)state(id,W.delay)}
  if(m.cmd==='getSamples'){W.asks.push([m.since,m.seq,Date.now()]);if(!W.hold)answer(m.since,m.seq,W.sDelay??W.delay)}
  if(m.cmd==='recStart'){W.cur=m.id??Date.now();W.recs[W.cur]={s:[]}}
  if(m.cmd==='recStop'){const k=m.id??W.cur;W.cur=null;if(m.keep===false)delete W.recs[k];else if(m.end)W.recs[k].s=W.recs[k].s.filter(x=>x[0]<=m.end)}
  if(m.cmd==='recDone'){delete W.recs[m.id];W.done.push(m.id-window.t0)}
  if(m.cmd==='cloudPut')(W.puts=W.puts||[]).push(m.json);if(m.cmd==='cloudDel')(W.dels=W.dels||[]).push(m.id);
  if(m.cmd==='share')W.shared=m.text; }}}};
 window.go=(v,dual=true)=>{window.vis=v;document.dispatchEvent(new Event('visibilitychange'));if(v==='visible'&&dual)window.__appResumed()};
 window.rec=()=>document.querySelector('#recBtn').click();
 window.toasts=[];addEventListener('DOMContentLoaded',()=>{const t=document.querySelector('#toast');new MutationObserver(()=>toasts.push([Date.now()-(window.t0||0),t.textContent])).observe(t,{childList:true})});
 window.idb=()=>new Promise(r=>{const q=indexedDB.open('hrTeamMonitor',1);q.onsuccess=()=>{const g=q.result.transaction('sessions').objectStore('sessions').getAll();g.onsuccess=()=>r(g.result.sort((a,b)=>a.start-b.start))}});
};
const short=a=>a.length>14?`[${a.slice(0,4).map(x=>x===null?'null':x)},…,${a.slice(-3).map(x=>x===null?'null':x)}]（${a.length}行）`:JSON.stringify(a);
(async()=>{ const b=await chromium.launch(); const errs=[];
 const run=async(name,ev,end,check,o={})=>{ const c=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});const p=await c.newPage();p.on('pageerror',e=>errs.push(name+e.message));p.on('dialog',d=>d.accept());
  await p.clock.install({time:new Date('2026-12-24T10:00:00Z')});await p.addInitScript(init);const U=process.env.PAGE_URL||'http://localhost:8766/www/index.html';await p.goto(U);await p.clock.pauseAt(new Date('2026-12-24T10:00:10Z'));await p.clock.runFor(1100);
  await p.evaluate(ids=>{for(const i of ids)sw.add(i)},o.ids||['A']);
  await p.clock.runFor(await p.evaluate(()=>1000-(Date.now()-tickAt)%1000)+(o.phase??997));
  await p.evaluate(()=>{window.t0=Date.now();rec()});let now=0;const mid=[];
  for(const [ms,f] of ev.sort((x,y)=>x[0]-y[0])){ if(ms>now){await p.clock.runFor(ms-now);now=ms} if(f==='RELOAD'){await p.evaluate(()=>keepSwift());await p.reload();await p.evaluate(()=>{for(const i in sw.dev)sw.join(i)});continue} if(f==='WAIT'){await p.waitForTimeout(80);continue}
   const r=await p.evaluate(f); if(r!==undefined&&r!==null&&typeof r!=='number')mid.push([ms,r]); }
  await p.clock.runFor(Math.max(0,end-now));await p.clock.resume();await p.waitForTimeout(120);
  const recs=await p.evaluate(()=>idb().then(l=>l.map(s=>({...s,start:s.start-t0,end:s.end-t0,photos:undefined}))));
  const info=await p.evaluate(()=>({toasts,log:sw.log,rep:sw.rep,left:/old/.test(location.pathname)?0:Object.keys(sw.recs).length,cur:sw.cur}));
  await p.evaluate(()=>document.querySelector('#tabs [data-v=review], #tabs [data-v=vReview]')?.click());if(recs.length)await p.waitForFunction(n=>document.querySelectorAll('.sess').length===n,recs.length,{timeout:5000,polling:50}).catch(()=>{});await p.waitForTimeout(100);
  const list=await p.evaluate(()=>[...document.querySelectorAll('.sess .sub')].map(e=>e.textContent).reverse());
  if(o.shot&&process.env.SHOT)await p.screenshot({path:o.shot+'-list.png'});
  const det=[];for(let i=0;i<list.length;i++){await p.evaluate(i=>[...document.querySelectorAll('.sess')].reverse()[i].click(),i);await p.waitForSelector('.dateRow .tm',{timeout:5000}).catch(()=>{});await p.waitForTimeout(60);det.push(await p.evaluate(()=>document.querySelector('.dateRow .tm')?.textContent.replace(/^[^（]*/,'')));if(o.shot&&process.env.SHOT&&!i)await p.screenshot({path:o.shot+'-detail.png'});await p.evaluate(()=>document.querySelector('#rvBack').click());await p.waitForFunction(n=>document.querySelectorAll('.sess').length===n,recs.length,{timeout:5000,polling:50}).catch(()=>{});}
  let pass=false,err='';const R=recs.map(s=>({t:s.t,hr:Object.fromEntries(Object.entries(s.hr).map(([k,v])=>[k.slice(4),v])),dur:s.end-s.start,wait:!!s.pullTo,lost:!!s.lost,raw:s}));
  try{pass=await check(R,{...info,list,det,mid,p})}catch(e){err=e.message.slice(0,200)}
  if(!pass)bad++;
  const L=info.log; console.log((pass?'OK  ':'NG  ')+name+(err?' '+err:'')+`\n      受信 ${L.length>14?L.slice(0,3).concat([['…','',0,'']],L.slice(-3)).map(([i,v,t,l])=>i==='…'?i:`${i}${v}@${(t/1000).toFixed(2)}#${l}`).join(' '):L.map(([i,v,t,l])=>`${i}${v}@${(t/1000).toFixed(2)}#${l}`).join(' ')}\n      停止 ${o.stop||''}  返答 ${info.rep.slice(0,8).map(([s,q,t])=>`記録${s/1000}秒開始→${(t/1000).toFixed(2)}`).join(' ')||'なし'}`);
  R.forEach((r,i)=>console.log(`      保存${i+1} 時刻 ${short(r.t)} ${Object.entries(r.hr).map(([k,v])=>k+' '+short(v)).join(' ')} 時間 ${r.dur}ミリ秒${r.wait?' 取り込み待ち':''}${r.lost?' 一部なし':''} 一覧「${list[i]}」詳細「${det[i]}」`)); if(!R.length)console.log('      保存 なし');
  console.log('      表示 '+info.toasts.map(([t,x])=>`${(t/1000).toFixed(2)}:${x}`).join(' / ')); await c.close(); };
 const H=(i,v)=>`sw.hr('${i}',${v})`, V="go('visible')", HD="go('hidden')", cj="sw.cut('A');sw.join('A')";
 const beats=(to,from=0)=>Array.from({length:to-from+1},(_,k)=>[k+from?(k+from)*1000-100:0,H('A',90+k+from)]);
 const full=r=>r&&r.t.length===63&&r.t.every((x,i)=>x===i)&&r.hr.A.every((v,i)=>v===90+i)&&!r.wait&&!r.lost;
 // 63行の記録：away で離れ、62.1秒に戻り、62.2秒に停止。返事は止めておき、指定の時刻に返す
 const long=(away)=>[...beats(62),[away,HD],[62100,'sw.hold=true;'+V],[62200,'rec()'],[62900,H('A',200)],[63900,H('A',201)]];

 const tab="document.querySelector('#tabs [data-v=review]').click()", open1="document.querySelector('.sess').click()", del="document.querySelector('#rvDel').click()";
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const few=(k)=>k===2?[[0,H('A',90)],[900,H('A',91)]]:k===1?[[0,H('A',90)]]:[];
 const cloudOn=[10,`document.querySelector('#cloudBtn').click();__nativeHR({type:'cloud',state:'ready',items:[]})`];
 const wait2=[...long(1500).filter(e=>e[0]<62900)];                       // 2行の取り込み待ち
 const other=(at,extra='')=>[at,`idb().then(l=>{const s=structuredClone(l[0]);delete s.pullTo;s.memo='別端末のメモ';const u=t0+66000;s.updatedAt=u;${extra};window.other=s;__nativeHR({type:'cloudItem',name:s.id+'__'+u+'.json',json:JSON.stringify(s)});return 0})`];
 const T=[];
 // 1
 for(const k of [2,1,0]) for(const [n,ms,known] of [['停止前62.15秒',62150,1],['停止後62.40秒',62400,1],['停止後62.40秒・控えなし',62400,0]])
  T.push([`【1】62.2秒・受信${k}件・返答は${n}`,[...few(k),[1200,HD],[1300,"sw.cut('A')"],[62100,'sw.hold=true;'+V],...(known?[]:[[62300,'sw.recs[sw.n()[0]]&&delete sw.recs[sw.n()[0]];sw.hold=false;0']]),[62200,'rec()'],...(known?[[ms,'sw.reply(0)'],[62300,'0'],[62500,'sw.hold=false;sw.reply(0)']]:[])],known?67000:70000,
   (r,x)=>r.length===1&&r[0].dur===62200&&!r[0].wait&&eq((r[0].hr.A||[]).filter(v=>v),[[],[90,90],[90,91]][k])&&!x.toasts.some(t=>/短すぎ/.test(t[1]))&&/^1分2秒/.test(x.list[0])&&(!!r[0].lost)===!known&&x.left===0,{stop:'62.20',shot:k===2&&ms===62400&&known?'fix/shots/'+(process.env.TAG||'n')+'-few':0}]);
 T.push(['【1】本当に短い（1.5秒・離れない）：保存しない',[[0,H('A',90)],[900,H('A',91)],[1500,'rec()']],6000,(r,x)=>!r.length&&x.toasts.some(t=>/短すぎ/.test(t[1]))&&x.left===0,{stop:'1.50'}]);
 T.push(['【1】本当に短い（1.5秒・控えなし）：保存しない',[[0,H('A',90)],[1500,'sw.recs={};rec()']],6000,(r,x)=>!r.length&&x.toasts.some(t=>/短すぎ/.test(t[1])),{stop:'1.50'}]);
 T.push(['【1】短くても、待つ間にメモを書いた記録は残す',[[0,H('A',90)],[900,H('A',91)],[1400,'sw.hold=true;0'],[1500,'rec()'],[5000,tab],[5100,'WAIT'],[5200,open1],[5300,'WAIT'],[5400,`{const t=document.querySelector('#memoText');t.focus();t.value='メモ';t.dispatchEvent(new Event('input'));t.blur()}`],[5500,'WAIT'],[6500,'sw.reply(0)']],9000,(r,x)=>r.length===1&&r[0].raw.memo==='メモ'&&!r[0].wait&&x.left===0,{stop:'1.50'}]);
 // 2
 for(const [n,late] of [['停止前62.15秒',0],['停止後62.90秒',1]])
  T.push([`【2】62.55秒の153・62.60秒に停止・返答は${n}`,[...beats(62),[2200,HD],[62100,'sw.hold=true;'+V],...(late?[]:[[62150,'sw.reply(0);sw.hold=false']]),[62550,H('A',153)],[62600,'rec()'],[62700,H('A',222)],[62900,'sw.hold=false;sw.reply(0)']],67000,(r,x)=>r.length===1&&r[0].t.length===64&&r[0].t.every((v,i)=>v===i)&&r[0].hr.A.every((v,i)=>v===90+i)&&r[0].dur===63000&&!r[0].wait&&x.left===0,{stop:'62.60'}]);
 T.push(['【2】離れない・5.55秒の実測・5.60秒に停止',[...beats(5),[5550,H('A',199)],[5600,'rec()'],[5700,H('A',222)]],9000,(r,x)=>eq(r[0].t,[0,1,2,3,4,5,6])&&eq(r[0].hr.A,[90,91,92,93,94,95,199])&&r[0].dur===6000&&x.left===0,{stop:'5.60'}]);
 T.push(['【2】離れない・返答がない：手元の分を残し、あとで確定',[...beats(5),[5100,'sw.hold=true;0'],[5600,'rec()'],[20000,'sw.hold=false;0']],60000,(r,x)=>eq(r[0].t,[0,1,2,3,4,5])&&!r[0].wait&&!r[0].lost&&x.left===0,{stop:'5.60'}]);
 for(const f of ['throw','abort']){
  T.push([`【2】ふつうの停止で保存に失敗（${f}）→ 空いたら自動で保存`,[...beats(6),[6100,`dbFail='${f}';0`],[6400,'rec()'],[6500,'WAIT'],[9000,'({left:Object.keys(sw.recs).length,done:sw.done.length})'],[20000,"dbFail='';0"],[20100,'WAIT']],80000,(r,x)=>r.length===1&&eq(r[0].hr.A,[90,91,92,93,94,95,96])&&!r[0].wait&&r[0].dur===6400&&x.mid.some(m=>m[1].left===1&&m[1].done===0)&&x.toasts.some(t=>/まだ保存できていません/.test(t[1]))&&x.left===0,{stop:'6.40'}]);
  T.push([`【2】停止の保存に失敗（${f}）したままアプリを開き直す → 控えから戻る`,[...beats(14),[14100,`dbFail='${f}';0`],[14400,'rec()'],[14500,'WAIT'],[20000,'RELOAD'],[20001,'0'],[20010,'WAIT']],30000,(r,x)=>r.length===1&&r[0].t.length===15&&r[0].hr.A.every((v,i)=>v===90+i)&&!r[0].wait&&!r[0].lost&&r[0].dur===14400&&x.left===0,{stop:'14.40'}]);
 }
 T.push(['【2】停止の保存に失敗・開き直したら控えもない → 途中までを残し「一部なし」',[...beats(14),[14100,"dbFail='throw';0"],[14400,'rec()'],[14500,'WAIT'],[19000,'sw.recs={};0'],[20000,'RELOAD'],[20001,'0'],[20010,'WAIT']],30000,(r,x)=>r.length===1&&r[0].lost&&!r[0].wait&&r[0].t.length>=9,{stop:'14.40'}]);
 // 3
 const opened=[[63500,'WAIT'],[66000,tab],[66100,'WAIT'],[66300,open1],[66400,'WAIT']];
 T.push(['【3】削除の途中（要求の成功後・完了前）に63行の返答：復活しない',[...wait2,...opened,[66500,'window.k=0;onDel=()=>{k++;sw.now(0)};'+del],[66600,'WAIT'],[67500,'({k})']],70000,(r,x)=>r.length===0&&x.left===0&&x.mid.some(m=>m[1].k>0),{stop:'62.20'}]);
 T.push(['【3】返答の確定保存の直後に削除：復活しない',[...wait2,...opened,[66500,'sw.now(0);'+del],[66600,'WAIT']],70000,(r,x)=>r.length===0&&x.left===0,{stop:'62.20'}]);
 T.push(['【3】削除を押した直後に返答：復活しない',[...wait2,...opened,[66500,del+';sw.now(0)'],[66600,'WAIT']],70000,(r,x)=>r.length===0&&x.left===0,{stop:'62.20'}]);
 T.push(['【3】削除が中断：記録も控えも残り、案内が出て、次の返答で63行',[cloudOn,...wait2,...opened,[66500,'onDel=t=>t.abort();'+del],[66600,'WAIT'],[67000,"onDel=null;({left:Object.keys(sw.recs).length,done:sw.done.length,dels:(sw.dels||[]).length,ids:localStorage['hrTeamMonitor.pulls.v1'].length>5})"],[67500,'sw.hold=false;sw.reply(0)'],[67600,'WAIT']],70000,(r,x)=>r.length===1&&full(r[0])&&x.mid.some(m=>eq(m[1],{left:1,done:0,dels:0,ids:true}))&&x.toasts.some(t=>/削除できませんでした/.test(t[1])),{stop:'62.20'}]);
 T.push(['【3】削除が断られる：記録も控えも残り、案内が出て、次の返答で63行',[cloudOn,...wait2,...opened,[66500,'onDel="throw";'+del],[66600,'WAIT'],[67000,"onDel=null;({left:Object.keys(sw.recs).length,done:sw.done.length,dels:(sw.dels||[]).length,ids:localStorage['hrTeamMonitor.pulls.v1'].length>5})"],[67500,'sw.hold=false;sw.reply(0)'],[67600,'WAIT']],70000,(r,x)=>r.length===1&&full(r[0])&&x.mid.some(m=>eq(m[1],{left:1,done:0,dels:0,ids:true}))&&x.toasts.some(t=>/削除できませんでした/.test(t[1])),{stop:'62.20'}]);
 T.push(['【3】削除の途中に返答・そのあと中断：残って63行になる',[...wait2,...opened,[66500,'onDel=t=>{sw.now(0);t.abort()};'+del],[66600,'WAIT'],[67000,'onDel=null;sw.hold=false;0'],[67100,'sw.reply(0)'],[67200,'WAIT']],80000,(r,x)=>r.length===1&&full(r[0])&&x.left===0,{stop:'62.20'}]);
 T.push(['【3】取り込み済みの記録の削除が失敗：記録が残る・iCloudに伝えない',[cloudOn,...beats(5),[5400,'rec()'],...opened.map(([a,b])=>[a-50000,b]),[16500,'onDel=t=>t.abort();'+del],[16600,'WAIT'],[17000,'onDel=null;({dels:(sw.dels||[]).length})']],20000,(r,x)=>r.length===1&&r[0].t.length===6&&x.mid.some(m=>m[1].dels===0)&&x.toasts.some(t=>/削除できませんでした/.test(t[1])),{stop:'5.40'}]);
 // 4
 T.push(['【4】待つ間に別端末の新しいメモ → 63行の返答：両方残り、両方を送る',[cloudOn,...wait2,[63500,'WAIT'],other(67000),[67100,'WAIT'],[68000,'sw.reply(0)'],[68100,'WAIT']],71000,async(r,x)=>{const l=await x.p.evaluate(()=>(sw.puts||[]).map(s=>JSON.parse(s)));return full(r[0])&&r[0].raw.memo==='別端末のメモ'&&l.length===1&&l[0].memo==='別端末のメモ'&&l[0].t.length===63},{stop:'62.20',shot:'fix/shots/'+(process.env.TAG||'n')+'-memo'}]);
 T.push(['【4】63行の返答 → そのあとで別端末の新しいメモ（2行）：両方残る',[cloudOn,...wait2,[63500,'WAIT'],[64000,"idb().then(l=>{window.two=l[0];return 0})"],[64100,'WAIT'],[64500,'sw.reply(0)'],[64600,'WAIT'],[67000,"{const s=structuredClone(two);delete s.pullTo;s.memo='別端末のメモ';__nativeHR({type:'cloudItem',name:s.id+'__'+(t0+66000)+'.json',json:JSON.stringify(s)})}"],[67100,'WAIT']],71000,(r,x)=>full(r[0])&&r[0].raw.memo==='別端末のメモ',{stop:'62.20'}]);
 T.push(['【4】別端末の写真も残る',[cloudOn,...wait2,[63500,'WAIT'],other(67000,"s.photos=['data:image/png;base64,iVBORw0KGgo=']"),[67100,'WAIT'],[68000,'sw.reply(0)'],[68100,'WAIT']],71000,async(r,x)=>full(r[0])&&await x.p.evaluate(()=>idb().then(l=>(l[0].photos||[]).length))===1,{stop:'62.20'}]);
 const cdel=(at,t)=>[at,`idb().then(l=>{const i=String(l[0].id);__nativeHR({type:'cloud',state:'ready',items:[{id:i,t:String(t0+${t}),del:true,name:i+'__'+(t0+${t})+'.del'}]});return 0})`];
 T.push(['【4】待つ間に別端末で削除 → 63行の返答：復活しない・送り直さない',[cloudOn,...wait2,[63500,'WAIT'],[66900,'window.k=JSON.stringify(sw.recs);0'],cdel(67000,66000),[67100,'WAIT'],[68000,'sw.recs=JSON.parse(k);sw.reply(0);sw.recs={};0'],[68100,'WAIT']],71000,async(r,x)=>r.length===0&&!(await x.p.evaluate(()=>(sw.puts||[]).length)),{stop:'62.20'}]);
 T.push(['【4】別端末の削除の途中に63行の返答：復活しない',[cloudOn,...wait2,[63500,'WAIT'],[66900,'onDel=()=>sw.now(0);0'],cdel(67000,66000),[67100,'WAIT']],71000,async(r,x)=>r.length===0&&x.left===0&&!(await x.p.evaluate(()=>(sw.puts||[]).length)),{stop:'62.20'}]);
 T.push(['【4】別端末の古い削除（停止より前）では消さない',[cloudOn,...wait2,[63500,'WAIT'],cdel(67000,30000),[67100,'WAIT'],[68000,'sw.reply(0)'],[68100,'WAIT']],71000,(r,x)=>full(r[0]),{stop:'62.20'}]);
 T.push(['【4】この端末のメモのほうが新しい：この端末のメモを残す',[cloudOn,...wait2,...opened,[66500,`{const t=document.querySelector('#memoText');t.focus();t.value='手元のメモ';t.dispatchEvent(new Event('input'));t.blur()}`],[66600,'WAIT'],other(67000),[67100,'WAIT'],[68000,'sw.reply(0)'],[68100,'WAIT']],71000,(r,x)=>full(r[0])&&r[0].raw.memo==='手元のメモ',{stop:'62.20'}]);
 // 5
 const T3=[]; const F=(name,m,exp)=>T3.push([name,m,exp]);
 for(const g of [1100,1500,1501]){F(`【5】間隔${(g/1000).toFixed(3)}秒・毎秒の処理が20ミリ秒先・接続が変わった`,{g,cut:1},{A:[171,168,null,103],B:[120,121,121,123]});F(`【5】間隔${(g/1000).toFixed(3)}秒・毎秒の処理が20ミリ秒先・接続は続いている`,{g},{A:[171,168,168,103],B:[120,121,121,123]});}
 F('【5】間隔1.100秒・切れてつなぎ直した先の実測140がその秒にある',{g:1100,cut:1,bg:140},{A:[171,168,140,103],B:[120,121,121,123]});
 const run3=async([name,m,exp])=>{ const c=await b.newContext({viewport:{width:390,height:844}});const p=await c.newPage();p.on('pageerror',e=>errs.push(name+e.message));
  await p.clock.install({time:new Date('2026-12-24T10:00:00Z')});await p.addInitScript(init);await p.goto(process.env.PAGE_URL||'http://localhost:8766/www/index.html');await p.clock.pauseAt(new Date('2026-12-24T10:00:10Z'));await p.clock.runFor(1100);await p.evaluate(()=>{sw.add('A');sw.add('B')});
  await p.clock.runFor(await p.evaluate(()=>1000-(Date.now()-tickAt)%1000)+997);await p.evaluate(()=>{t0=Date.now();rec()});
  const now=()=>p.evaluate(()=>Date.now()-t0), E=async(ms,f)=>{const n=await now();if(ms>n)await p.clock.runFor(ms-n);if(f)await p.evaluate(f)};
  await p.evaluate(H('A',171)+';'+H('B',120));await E(50,HD);await E(200,"vis='visible';document.dispatchEvent(new Event('visibilitychange'));__appResumed(t0+60)");await E(900,H('A',168)+';'+H('B',121));await E(1100);
  const t1=await p.evaluate(()=>tickAt-t0);
  if(m.cut)await p.evaluate("{const v=vis;vis='x';"+cj+";vis=v}");
  await p.evaluate("vis='x'");await E(t1+500);if(m.bg){await p.clock.setSystemTime(await p.evaluate(x=>t0+x,t1+1040));await p.evaluate(H('A',m.bg));await p.clock.setSystemTime(await p.evaluate(x=>t0+x,t1+500))}
  await E(t1+990);await p.clock.setSystemTime(await p.evaluate(x=>t0+x,t1+m.g-10));await p.evaluate("vis='visible'");
  let k=0;while(await p.evaluate(()=>tickAt-t0)===t1&&k++<1100)await p.clock.runFor(1);const t2=await p.evaluate(()=>tickAt-t0);
  await E(t2+20,'__appResumed(t0+1100)');
  await E(t2+930,H('A',103)+';'+H('B',123));await E(t2+1100,'rec()');await p.clock.runFor(6000);await p.clock.resume();await p.waitForTimeout(150);
  const s=(await p.evaluate(()=>idb()))[0];const got=s&&{A:s.hr['ble:A'],B:s.hr['ble:B']};const pass=JSON.stringify(got)===JSON.stringify(exp)&&!s.pullTo;if(!pass)bad++;
  console.log(`${pass?'OK  ':'NG  '}${name}\n      毎秒の処理 ${t1}→${t2}ミリ秒 知らせ ${t2+20}\n      保存 時刻 ${JSON.stringify(s&&s.t)} ${JSON.stringify(got)}${pass?'':' 期待 '+JSON.stringify(exp)}`);await c.close(); };
 const only=process.argv[2]; const q=[...T.filter(t=>!t[4]?.noTick2).map(t=>[t[0],()=>run(...t)]),...T3.map(t=>[t[0],()=>run3(t)])].filter(t=>!only||t[0].includes(only));
 const work=async()=>{while(q.length){const t=q.shift();await t[1]().catch(e=>{bad++;console.log('NG  '+t[0]+' '+e.message.slice(0,300))})}};
 await Promise.all([1,2,3,4,5].map(work)); if(errs.length)bad++; console.log((errs.length?'NG':'OK')+'  JSエラーなし '+errs.join()); await b.close(); console.log(bad?bad+' FAILED':'ALL PASSED'); process.exit(bad?1:0)})();
