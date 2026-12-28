// 第4回レビューの3件：停止時の消失・終了時刻・短い復帰。Swift 側は「記録ごとにためる」形で模擬する
const { chromium } = require('playwright'); let bad=0;
const init=()=>{ if(location.protocol!=='http:')return; const si=window.setInterval; window.setInterval=(f,ms,...a)=>si(f.name==='tick'?()=>{window.tickAt=Date.now();f()}:f,ms,...a); localStorage.setItem('hrPro','1'); window.vis='visible'; Object.defineProperty(document,'visibilityState',{get:()=>window.vis});
 const saved=JSON.parse(sessionStorage.sw||'null');
 const W=window.sw={dev:{},seq:0,recs:{},cur:null,delay:5,sDelay:undefined,hold:false,q:[],log:[],asks:[],done:[],rep:[],...(saved||{})};
 window.keepSwift=()=>{sessionStorage.sw=JSON.stringify({dev:W.dev,recs:W.recs,t0:window.t0,log:W.log,done:W.done})}; if(saved)window.t0=saved.t0;
 const send=(e,d=0)=>{ if(window.vis!=='visible')return; const j=JSON.parse(JSON.stringify(e)); setTimeout(()=>window.__nativeHR(j),d); };
 const state=(id,d)=>{const x=W.dev[id];send({type:'state',id,name:id,state:x.on?'connected':'connecting',link:x.link,seq:W.seq},d)};
 W.add=id=>{W.dev[id]={link:0,on:true};state(id)}; W.cut=id=>{const x=W.dev[id];x.on=false;x.link++;state(id)}; W.join=id=>{W.dev[id].on=true;state(id)};
 W.hr=(id,v)=>{const x=W.dev[id],t=Date.now();if(W.cur)W.recs[W.cur].s.push([t,id,v,x.link]);W.log.push([id,v,t-window.t0,x.link]);send({type:'hr',id,bpm:v,contact:true,rr:[350],link:x.link,seq:W.seq,t})};
 const answer=(since,seq,d)=>{const r=W.recs[since];W.rep.push([since-window.t0,seq,Date.now()+(d||0)-window.t0]);send({type:'samples',since,seq,known:!!r,samples:r?r.s:[]},d)};
 W.n=()=>Object.keys(W.recs).map(Number).sort((a,b)=>a-b);
 W.reply=i=>{const since=W.n()[i],a=W.asks.filter(x=>x[0]===since).pop();answer(since,a?a[1]:undefined,0)};  // i 番目の記録の返事を今返す
 window.webkit={messageHandlers:{hr:{postMessage:m=>{
  if(m.cmd==='sync'){W.seq=m.seq??W.seq;send({type:'bt',state:'poweredOn'},W.delay);for(const id in W.dev)state(id,W.delay)}
  if(m.cmd==='getSamples'){W.asks.push([m.since,m.seq,Date.now()]);if(!W.hold)answer(m.since,m.seq,W.sDelay??W.delay)}
  if(m.cmd==='recStart'){W.cur=m.id??Date.now();W.recs[W.cur]={s:[]}}
  if(m.cmd==='recStop'){const k=m.id??W.cur;W.cur=null;if(m.keep===false)delete W.recs[k];else if(m.end)W.recs[k].s=W.recs[k].s.filter(x=>x[0]<=m.end)}
  if(m.cmd==='recDone'){delete W.recs[m.id];W.done.push(m.id-window.t0)}
  if(m.cmd==='cloudPut')(W.puts=W.puts||[]).push(m.id);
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
  for(const [ms,f] of ev.sort((x,y)=>x[0]-y[0])){ if(ms>now){await p.clock.runFor(ms-now);now=ms} if(f==='RELOAD'){await p.evaluate(()=>keepSwift());await p.reload();await p.evaluate(()=>{for(const i in sw.dev)sw.join(i)});continue} if(f.startsWith('FF ')){continue}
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
 const T=[
  ...[['2.99',2200],['3.01',2200],['3.01',1500],['2.99',3200],['3.01',3200]].map(([s,aw],i)=>[`【1】停止から${s}秒後に返答（離れる前に${aw===2200?3:aw===1500?2:4}行）`,[...long(aw),[62200+s*1000,'sw.reply(0)']],67000,(r,x)=>r.length===1&&full(r[0])&&r[0].dur===62200&&/^1分2秒/.test(x.list[0])&&!/⚠/.test(x.list[0])&&/1分2秒/.test(x.det[0])&&!x.toasts.some(t=>/短すぎ/.test(t[1]))&&x.left===0&&(s==='2.99'||x.toasts.some(t=>t[0]>=65200&&t[0]<=65215&&/取り込んでいます/.test(t[1]))),{stop:'62.20',shot:i===1?'fix/shots/late-done':0}]),
  ['【1】返答がない：消さずに「取り込み待ち」で残る',[...long(1500)],75000,(r,x)=>r.length===1&&r[0].wait&&r[0].t.length===2&&r[0].dur===62200&&/取り込み待ち/.test(x.list[0])&&/取り込み待ち/.test(x.det[0])&&x.left===1&&!x.toasts.some(t=>/短すぎ|保存しました/.test(t[1])),{stop:'62.20',shot:'fix/shots/waiting'}],
  ['【1】返答がないままアプリを開き直す：続きから取り込む',[...long(1500),[70000,'RELOAD'],[70001,'0']],74000,(r,x)=>r.length===1&&full(r[0])&&x.left===0&&r[0].dur===62200,{stop:'62.20'}],
  ['【1】iPhone 側に残っていなかった：持っている分を残し、印を付ける',[...long(1500),[66000,'sw.recs={};0'],[66001,'sw.hold=false;0']],80000,(r,x)=>r.length===1&&r[0].lost&&!r[0].wait&&r[0].t.length===2&&/一部の心拍なし/.test(x.list[0]),{stop:'62.20'}],
  ['【1】新しい記録の返答が先（停止0.5秒後に次を開始・離れて戻る）',[...long(1500).filter(e=>e[0]<62900),[62700,'rec()'],[62750,HD],[62780,V],[62790,'sw.reply(1)'],[62800,'sw.reply(0)'],[62900,H('A',190)],[63900,H('A',191)],[64900,H('A',192)],[65800,'sw.hold=false;rec()']],69500,(r,x)=>r.length===2&&full(r[0])&&r[0].dur===62200&&r[1].hr.A.every(v=>v===null||v>=190||v===152)&&r[1].hr.A.filter(v=>v>=190).length===3&&!r[1].wait&&x.left===0,{stop:'62.20'}],
  ['【1】新しい記録の返答が先・前の返答は停止から3.6秒後',[...long(2200).filter(e=>e[0]<62900),[62700,'rec()'],[62750,HD],[62780,V],[62790,'sw.reply(1)'],[62900,H('A',190)],[63900,H('A',191)],[64900,H('A',192)],[65800,'sw.reply(0)'],[66200,'sw.hold=false;rec()']],70500,(r,x)=>r.length===2&&full(r[0])&&r[0].dur===62200&&r[1].hr.A.filter(v=>v>=190).length>=3&&x.left===0&&!r[1].hr.A.slice(1).some(v=>v&&v<190),{stop:'62.20'}],
  ['【1】同じ返答が2回届く：1回だけ入る',[...long(2200),[64000,'sw.k=JSON.stringify(sw.recs);sw.reply(0);0'],[64500,'sw.recs=JSON.parse(sw.k);sw.reply(0);sw.recs={};0']],67000,(r)=>r.length===1&&full(r[0]),{stop:'62.20'}],
  ['【1】停止前に聞いた分の返答では完了にしない（最後の心拍を落とさない）',[...beats(61),[1500,HD],[61920,'sw.hold=true;'+V],[61930,'sw.old=[sw.asks.at(-1),JSON.parse(JSON.stringify(sw.recs[sw.cur].s))];0'],[62100,'sw.recs[sw.cur].s.push([Date.now(),"A",152,0]);0'],[62200,'rec()'],[62400,'window.__nativeHR({type:"samples",since:sw.old[0][0],seq:sw.old[0][1],known:true,samples:sw.old[1]})'],[64000,'sw.reply(0)']],67000,(r)=>r.length===1&&full(r[0]),{stop:'62.20'}],
  ['【1】取り込み待ちの間にメモを書く：メモも心拍も残る',[...long(1500),[66000,`document.querySelector('#tabs [data-v=review], #tabs [data-v=vReview]').click()`],[66300,`document.querySelector('.sess').click()`],[66500,`{const t=document.querySelector('#memoText');t.focus();t.value='メモ';t.dispatchEvent(new Event('input'))}`],[66600,'sw.reply(0)'],[67500,'document.activeElement.blur()']],69000,(r)=>r.length===1&&full(r[0])&&r[0].raw.memo==='メモ',{stop:'62.20'}],
  ['【1】取り込み待ちの記録を消す：遅い返答で復活しない',[...long(1500),[66000,`document.querySelector('#tabs [data-v=review], #tabs [data-v=vReview]').click()`],[66300,`document.querySelector('.sess').click()`],[66500,`sw.k=JSON.stringify(sw.recs);document.querySelector('#rvDel').click()`],[67000,'sw.recs=JSON.parse(sw.k);sw.reply(0);sw.recs={};0']],69000,(r,x)=>r.length===0,{stop:'62.20'}],
  ['【1】本当に短い記録（1.5秒・返答あり）は、これまでどおり保存しない',[[0,H('A',90)],[300,HD],[1400,V],[1500,'rec()']],6000,(r,x)=>r.length===0&&x.toasts.some(t=>/短すぎ/.test(t[1]))&&x.left===0,{stop:'1.50'}],
  ['【1】連続して開始・停止（3本とも返答が遅い）',[...beats(8),[1200,HD],[8100,'sw.hold=true;'+V],[8200,'rec()'],[8300,'rec()'],[8900,H('A',150)],[9900,H('A',151)],[10900,H('A',152)],[11100,HD],[11900,H('A',153)],[12900,H('A',154)],[13000,V],[13100,'rec()'],[13200,'rec()'],[13900,H('A',170)],[14900,H('A',171)],[15900,H('A',172)],[16300,'sw.reply(1)'],[17000,'sw.reply(0)'],[17500,'sw.hold=false;rec()']],21000,(r,x)=>r.length===3&&JSON.stringify(r[0].hr.A)==='[90,91,92,93,94,95,96,97,98]'&&r[0].dur===8200&&r[1].hr.A.slice(-5).join()==='150,151,152,153,154'&&r[1].dur===4800+(Math.max(0,r[1].t.at(-1)*1000-4800))&&r[2].hr.A.join()==='170,171,172,172'&&x.left===0,{stop:'8.20 / 13.10 / 17.50'}],
  ['【1】2台：Aだけ裏で切断・返答は3.01秒後',[...beats(62).filter(e=>e[0]<30000),...Array.from({length:63},(_,k)=>[k?k*1000-90:0,H('B',60+k)]),[2200,HD],[30000,"sw.cut('A')"],[40000,"sw.join('A')"],...beats(62,41),[62100,'sw.hold=true;'+V],[62200,'rec()'],[65210,'sw.reply(0)']],67000,(r)=>r.length===1&&r[0].t.length===63&&r[0].hr.B.every((v,i)=>v===60+i)&&r[0].hr.A.every((v,i)=>i<31||i>40?v===90+i:v===null),{ids:['A','B'],stop:'62.20'}],
  ['【1】取り込みが終わる瞬間に一覧を読んでいた：古い控えで上書きしない',[...long(1500),[66000,'idb().then(l=>{window.snap=l;0})'],[66300,`window.ga=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=()=>({result:structuredClone(snap)});sw.reply(0)`],[67000,`document.querySelector('#tabs [data-v=review]').click()`],[67500,'IDBObjectStore.prototype.getAll=ga;sw.hold=false;0']],140000,(r,x)=>r.length===1&&full(r[0])&&/^1分2秒 ・ 1人$/.test(x.list[0]),{stop:'62.20'}],
  ['【1】iCloud：取り込み待ちの間は送らず、そろってから1回送る',[[10,`document.querySelector('#cloudBtn').click();__nativeHR({type:'cloud',state:'ready',items:[]})`],...long(1500),[66000,`__nativeHR({type:'cloud',state:'ready',items:[]})`],[67000,'({puts:(sw.puts||[]).length})'],[67100,'sw.reply(0)']],70000,async(r,x)=>{const n=await x.p.evaluate(()=>sw.puts);return full(r[0])&&x.mid.some(m=>m[1].puts===0)&&n&&n.length===1},{stop:'62.20'}],
  // 【2】
  ['【2】返答が停止前に届く（62.15秒）',[...beats(62),[2200,HD],[62100,'sw.hold=true;'+V],[62150,'sw.reply(0)'],[62200,'rec();sw.hold=false']],67000,(r,x)=>full(r[0])&&r[0].dur===62200&&/^1分2秒/.test(x.list[0])&&/1分2秒/.test(x.det[0]),{stop:'62.20',shot:'fix/shots/duration'}],
  ['【2】返答が停止後に届く（62.4秒）',[...beats(62),[2200,HD],[62100,'sw.hold=true;'+V],[62200,'rec()'],[62400,'sw.reply(0)']],67000,(r,x)=>full(r[0])&&r[0].dur===62200&&/^1分2秒/.test(x.list[0])&&/1分2秒/.test(x.det[0]),{stop:'62.20'}],
  ['【2】62.60秒に停止・62.55秒の心拍は63秒の行：終了時刻は最後の行にそろう',[...beats(62),[62550,H('A',153)],[2200,HD],[62100,'sw.hold=true;'+V],[62600,'rec()'],[65000,'sw.reply(0)']],68000,(r,x)=>r[0].t.at(-1)===63&&r[0].hr.A.at(-1)===153&&r[0].dur===63000&&/^1分3秒/.test(x.list[0]),{stop:'62.60'}],
  ['【2】ふつうの停止（離れない・5.4秒）',[...beats(5),[5400,'rec()']],7000,(r,x)=>r[0].dur===5400&&r[0].t.length===6&&/^5秒/.test(x.list[0]),{stop:'5.40'}],
  ['【2】バックアップ → 全部消す → 戻す：時間も心拍も同じ・直しの案内なし',[...beats(62),[62550,H('A',153)],[2200,HD],[62100,'sw.hold=true;'+V],[62600,'rec()'],[65000,'sw.reply(0)']],68000,async(r,x)=>{const p=x.p;await p.evaluate(()=>document.querySelector('#bkOut').click());await p.waitForTimeout(150);const txt=await p.evaluate(()=>sw.shared);await p.evaluate(()=>document.querySelector('.sess').click());await p.evaluate(()=>document.querySelector('#rvDel').click());await p.waitForTimeout(150);const gone=(await p.evaluate(()=>idb())).length;await p.setInputFiles('#bkInput',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(txt)});await p.waitForTimeout(300);const q=(await p.evaluate(()=>idb()))[0];const note=await p.evaluate(()=>document.querySelector('#rsBody').textContent);console.log('      復元後 '+(q.end-q.start)+'ミリ秒 '+q.t.length+'行 「'+note+'」');return gone===0&&q.end-q.start===63000&&JSON.stringify(q.t)===JSON.stringify(r[0].t)&&JSON.stringify(q.hr)===JSON.stringify(r[0].raw.hr)&&!/終了時刻/.test(note)},{stop:'62.60'}],
  ['【2】取り込み待ちのまま書き出したバックアップを戻す：「一部の心拍なし」と分かる',[...long(1500)],70000,async(r,x)=>{const p=x.p;await p.evaluate(()=>document.querySelector('#bkOut').click());await p.waitForTimeout(150);const txt=await p.evaluate(()=>sw.shared);await p.evaluate(()=>document.querySelector('.sess').click());await p.evaluate(()=>document.querySelector('#rvDel').click());await p.waitForTimeout(150);await p.setInputFiles('#bkInput',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(txt)});await p.waitForTimeout(300);const q=(await p.evaluate(()=>idb()))[0];return q.lost===true&&!('pullTo' in q)&&q.end-q.start===62200},{stop:'62.20'}],
  // 【3】1回目は正常に復帰。2回目は「離れた」の知らせなし・iPhone 側の知らせだけ
  ...[['指示書の手順・時刻なしの知らせ','__appResumed()',2990],['裏へ回った時刻つき（実際のアプリ）','__appResumed(t0+1500)',2990]].map(([n,f,at])=>['【3】'+n,[[0,H('A',171)],[50,HD],[200,V],[900,H('A',168)],[1500,'window.vis="x"'],[1700,cj],[at,'window.vis="visible";sw.delay=120;'+f],[3940,H('A',103)],[4200,'rec()']],8000,(r)=>JSON.stringify([r[0].t.filter(t=>t!==2),r[0].hr.A.filter((v,i)=>r[0].t[i]!==2)])==='[[0,1,3,4],[171,168,null,103]]',{noTick2:1,stop:'4.20'}]),
 ];
 // 【3】毎秒の処理を止め（アプリが止められていた）、時計だけ進めてから知らせを届ける。since：前の毎秒の処理から知らせまで
 const T3=[]; const F=(name,m,exp)=>T3.push([name,m,exp]); const X=[171,168,null,103],K=[171,168,168,103];
 F('【3】知らせだけの復帰（時刻なし）・接続が変わった（指示書の手順）',{since:1987,cut:1},X);
 F('【3】知らせだけの復帰（裏へ回った時刻つき）・接続が変わった',{since:1987,cut:1,away:1},X);
 for(const g of [2500,2501]){F(`【3】間隔${(g/1000).toFixed(3)}秒・接続が変わった`,{since:g,cut:1},X);F(`【3】間隔${(g/1000).toFixed(3)}秒・接続は続いている：168を消さない`,{since:g},K);}
 F('【3】1.5秒後の短い復帰・時刻つき・接続が変わった',{since:1100,cut:1,away:1},X);
 F('【3】知らせだけの復帰・接続は続いている：168を消さない',{since:1987},K);
 F('【3】ふつうの復帰（両方の知らせ）・接続が変わった',{since:1987,cut:1,hide:1},X);
 F('【3】ふつうの復帰（両方の知らせ）・接続は続いている：168を消さない',{since:1987,hide:1},K);
 F('【3】重複した知らせ（4回）・接続は続いている：168を消さない',{since:1987,hide:1,dup:1,away:1},K);
 F('【3】知らせが何も届かない（2.0秒とんだ）・接続が変わった',{since:1987,cut:1,silent:1},X);
 F('【3】復帰のあとに受けた新しい接続の131を使う',{since:1987,cut:1,hr:131},[171,168,131,103]);
 F('【3】返答がない・同じ接続の新しい心拍131が届く：131から使う',{since:1987,hr:131,mute:1},[171,168,131,103]);
 F('【3】裏へ回っていない（通知センターなど）・時刻は前のまま：そのまま続ける',{since:987,away:-1,mute:1},K);
 const run3=async([name,m,exp])=>{ const c=await b.newContext({viewport:{width:390,height:844}});const p=await c.newPage();p.on('pageerror',e=>errs.push(name+e.message));
  await p.clock.install({time:new Date('2026-12-24T10:00:00Z')});await p.addInitScript(init);await p.goto(process.env.PAGE_URL||'http://localhost:8766/www/index.html');await p.clock.pauseAt(new Date('2026-12-24T10:00:10Z'));await p.clock.runFor(1100);await p.evaluate(()=>sw.add('A'));
  await p.clock.runFor(await p.evaluate(()=>1000-(Date.now()-tickAt)%1000)+997);await p.evaluate(()=>{t0=Date.now();rec()});
  const now=()=>p.evaluate(()=>Date.now()-t0), E=async(ms,f)=>{const n=await now();if(ms>n)await p.clock.runFor(ms-n);if(f)await p.evaluate(f)};
  await p.evaluate(H('A',171));await E(50,HD);await E(200,"vis='visible';document.dispatchEvent(new Event('visibilitychange'));__appResumed("+(m.away?'t0+60':'')+")");await E(900,H('A',168));await E(1100);
  const t1=await p.evaluate(()=>tickAt-t0);
  if(m.hide)await p.evaluate(HD);if(m.cut)await p.evaluate("{const v=vis;vis='x';"+cj+";vis=v}");
  await E(t1+987);await p.clock.setSystemTime(await p.evaluate(x=>t0+x,t1+m.since));await p.evaluate("sw.delay=120;sw.hold="+!!m.mute+(m.mute?";sw.delay=1e8":""));
  const at=await now(); if(!m.silent)await p.evaluate(m.hide?V:m.away===1?'__appResumed(t0+1050)':m.away===-1?'__appResumed(t0+60)':'__appResumed()');if(m.dup)await p.evaluate("__appResumed(t0+1050);__appResumed(t0+1050);__appResumed(t0+1050)");
  if(m.hr){await p.clock.runFor(5);await p.evaluate(H('A',m.hr))}
  let g=0;while(await p.evaluate(()=>tickAt-t0)===t1&&g++<1100)await p.clock.runFor(1);const t2=await p.evaluate(()=>tickAt-t0);
  await E(t2+930,H('A',103));await E(t2+1100,'rec()');await p.clock.runFor(4000);await p.evaluate(()=>{sw.hold=false;sw.delay=5});await p.clock.runFor(31000);await p.clock.resume();await p.waitForTimeout(150);
  const s=(await p.evaluate(()=>idb()))[0];const got=s&&s.hr['ble:A'];const pass=JSON.stringify(got)===JSON.stringify(exp)&&!s.pullTo;if(!pass)bad++;
  const inf=await p.evaluate(()=>({l:sw.log,r:sw.rep}));
  console.log(`${pass?'OK  ':'NG  '}${name}\n      受信 ${inf.l.map(([i,v,t,l])=>`${i}${v}@${(t/1000).toFixed(3)}#${l}`).join(' ')}  復帰 ${(at/1000).toFixed(3)}（前の毎秒の処理から${((at-t1)/1000).toFixed(3)}秒） 次の毎秒の処理 ${(t2/1000).toFixed(3)} 停止 ${((t2+1100)/1000).toFixed(2)} 返答 ${inf.r.map(x=>(x[2]/1000).toFixed(2)).filter((x,i,a)=>a.indexOf(x)===i).join(' ')}\n      保存 時刻 ${JSON.stringify(s&&s.t)} A ${JSON.stringify(got)}${pass?'':' 期待 '+JSON.stringify(exp)} 時間 ${s&&s.end-s.start}ミリ秒`);await c.close(); };
 const only=process.argv[2]; const q=[...T.filter(t=>!t[4]?.noTick2).map(t=>[t[0],()=>run(...t)]),...T3.map(t=>[t[0],()=>run3(t)])].filter(t=>!only||t[0].includes(only));
 const work=async()=>{while(q.length){const t=q.shift();await t[1]().catch(e=>{bad++;console.log('NG  '+t[0]+' '+e.message.slice(0,300))})}};
 await Promise.all([1,2,3,4,5].map(work)); if(errs.length)bad++; console.log((errs.length?'NG':'OK')+'  JSエラーなし '+errs.join()); await b.close(); console.log(bad?bad+' FAILED':'ALL PASSED'); process.exit(bad?1:0)})();
