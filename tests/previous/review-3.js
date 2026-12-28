const { chromium } = require('playwright'); let bad=0; const out=[]; const ok=(c,m,x='')=>{console.log((c?'OK  ':'NG  ')+m,x);if(!c)bad++;};
const init=()=>{ if(location.protocol!=='http:')return; const si=window.setInterval; window.setInterval=(f,ms,...a)=>si(f.name==='tick'?()=>{window.tickAt=Date.now();f()}:f,ms,...a); localStorage.setItem('hrPro','1'); window.vis='visible'; Object.defineProperty(document,'visibilityState',{get:()=>window.vis});
 // Swift 側の模擬：接続番号・聞いた番号・ためた心拍・返事の遅れ
 const W=window.sw={dev:{},seq:0,samples:[],rec:false,delay:5,mute:false,muteIds:[],log:[],legacy:false};
 const send=(e,d=0)=>{ if(window.vis!=='visible'||W.off)return; if(W.mute&&d)return; const j=JSON.parse(JSON.stringify(e)); setTimeout(()=>window.__nativeHR(j),d); };
 const state=(id,d)=>{ if(d&&W.muteIds.includes(id))return; const x=W.dev[id]; send({type:'state',id,name:id,state:x.on?'connected':'connecting',link:x.link,...(W.legacy?{}:{seq:W.seq})},d); };
 W.add=id=>{W.dev[id]={link:0,on:true};state(id)}; W.cut=id=>{const x=W.dev[id];x.on=false;x.link++;send({type:'state',id,name:id,state:'reconnecting',link:x.link,seq:W.seq})}; W.join=id=>{W.dev[id].on=true;state(id)};
 W.hr=(id,v,at)=>{const x=W.dev[id],t=at===undefined?Date.now():window.t0+at;if(W.rec)W.samples.push(W.legacy?[t,id,v]:[t,id,v,x.link]);W.log.push([id,v,t-window.t0,x.link]);send({type:'hr',id,bpm:v,contact:true,rr:[350],link:x.link,...(W.legacy?{}:{seq:W.seq,t})},W.hrDelay||0)};
 window.webkit={messageHandlers:{hr:{postMessage:function F(m,late){ if(W.busy&&!late&&/^(sync|getSamples)$/.test(m.cmd)){W.asked=(W.asked||0)+1;setTimeout(()=>F(m,1),Math.max(0,W.busy-(Date.now()-window.t0)));return} if(m.cmd==='sync'){W.syncs=(W.syncs||0)+1;W.seq=m.seq??W.seq;send({type:'bt',state:'poweredOn'},W.delay);for(const id in W.dev)state(id,W.delay)}
  if(m.cmd==='getSamples')send({type:'samples',since:m.since,seq:m.seq,samples:W.samples.filter(s=>s[0]>=m.since)},W.sDelay??W.delay);
  if(m.cmd==='recStart'){W.rec=true;W.samples=[]} if(m.cmd==='recStop')W.rec=false; }}}};
 window.go=v=>{window.vis=v;document.dispatchEvent(new Event('visibilitychange'));if(v==='visible')window.__appResumed()};
 window.view=id=>{const t=[...document.querySelectorAll('.tile')].find(t=>t.querySelector('.name').textContent===id);return{n:t.querySelector('.bpm').textContent.replace('bpm',''),c:t.querySelector('.conn').textContent,z:[...t.classList].filter(x=>/^zone[1-5]/.test(x)).join(),rr:/RR /.test(t.textContent)}};
};
(async()=>{ const b=await chromium.launch(); const errs=[];
 // ev: [[ms, 関数の文字列]...]  時刻は記録開始から。毎秒の記録は 0,1,2… 秒ちょうど
 const run=async(name,ids,ev,end,exp,o={})=>{ const c=await b.newContext({viewport:{width:390,height:844}});const p=await c.newPage();p.on('pageerror',e=>errs.push(name+e.message));p.on('dialog',d=>d.accept());
  await p.clock.install({time:new Date('2026-12-24T10:00:00Z')});await p.addInitScript(init);await p.goto((process.env.PAGE_URL||'http://localhost:8766/www/index.html'));await p.clock.pauseAt(new Date('2026-12-24T10:00:10Z'));await p.clock.runFor(1100);
  // 毎秒の処理の位相を調べてそろえる
  await p.evaluate(()=>{window.pushes=0});
  await p.evaluate(a=>{for(const i of a.ids)sw.add(i);Object.assign(sw,a.o)},{ids,o});
  let now=0;const phase=await p.evaluate(async()=>null);
  // 記録を試しに始めて1行目の時刻から位相を出す
  const step=async ms=>{await p.clock.runFor(ms)};
  const wait=await p.evaluate(()=>{const d=(Date.now()-window.tickAt)%1000;return 1000-d});await step(wait+997);  // 次の毎秒の処理の3ミリ秒前に記録を始める
  await p.evaluate(()=>{window.t0=Date.now();document.querySelector('#recBtn').click();});
  for(const [ms,f] of ev.filter(e=>e[0]<=0))await p.evaluate(f);
  const log=[];for(const [ms,f] of ev.filter(e=>e[0]>0)){if(f.startsWith('FF ')){await p.clock.fastForward(ms-now);now=ms;await p.evaluate(f.slice(3));continue}await step(ms-now);now=ms;const r=await p.evaluate(f);if(r!==undefined&&r!==null&&typeof r==='object')log.push(ms+':'+JSON.stringify(r))}
  await step(end-now);await p.evaluate(()=>{window.stopped=true;document.querySelector('#recBtn').click()});await step(o.tail||3500);await p.clock.resume();await p.waitForTimeout(150);
  const rec=await p.evaluate(()=>new Promise(r=>{const q=indexedDB.open('hrTeamMonitor',1);q.onsuccess=()=>{const g=q.result.transaction('sessions').objectStore('sessions').getAll();g.onsuccess=()=>{const s=g.result.pop();r(s&&{t:s.t,hr:Object.fromEntries(Object.entries(s.hr).map(([k,v])=>[k.slice(4),v])),n:g.result.length,extra:'stopAt'in s})}}}));
  const recv=(await p.evaluate(()=>sw.log)).map(([i,v,t,l])=>`${i}${v}@${(t/1000).toFixed(2)}#${l}`).join(' ');const syncs=await p.evaluate(()=>sw.syncs);
  const got=JSON.stringify([rec?.t,rec?.hr]);const pass=rec&&(typeof exp==='function'?exp(rec,log):got===JSON.stringify(exp));
  ok(pass&&!rec.extra,name,`\n      受信 ${recv}\n      保存 ${got}${log.length?'\n      画面 '+log.join(' '):''}\n      問い合わせ ${syncs}回${pass?'':'  期待 '+JSON.stringify(typeof exp==='function'?'(条件)':exp)}`);await c.close(); };
 const H=(i,v)=>`sw.hr('${i}',${v})`,cutjoin=`sw.cut('A');sw.join('A')`,V=`view('A')`;
 const b1=(d)=>[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[600,cutjoin],[1500,"go('visible')"],[1900,H('B',130)],[2900,H('B',131)],[3900,H('B',132)],[4900,H('B',133)],[5050,V],[5900,H('A',103)+';'+H('B',134)]];
 const b1e=[[0,2,3,4,5,6],{A:[171,null,null,null,null,103],B:[126,130,131,132,133,134]}];
 const noOld=(r)=>r.hr.A.lastIndexOf(171)===0&&new Set(r.t).size===r.t.length&&r.t.every((x,i)=>!i||x>r.t[i-1]);
 const T=[
  // B-1
  ['B-1 すぐに返答',['A','B'],b1(),6200,b1e,{}],
  ['B-1 返答が5.1秒に届く（3.6秒遅れ・心拍の通知も遅れる）',['A','B'],b1(),6200,(r,l)=>noOld(r)&&JSON.stringify([r.t,r.hr])===JSON.stringify([[0,2,3,4,5,6],{A:[171,null,null,null,null,103],B:[126,130,131,132,133,134]}])&&/"--".*信号待ち.*"z":"".*false/.test(l[0]),{delay:3600,hrDelay:0,late:1}],
  ['B-1 Aの状態だけ返答なし',['A','B'],b1(),6200,(r,l)=>noOld(r)&&JSON.stringify([r.t,r.hr])===JSON.stringify(b1e)&&/信号待ち/.test(l[0]),{muteIds:['A']}],
  ['B-1 返答なし（新しい心拍は届く）',['A','B'],b1(),6200,(r,l)=>noOld(r)&&JSON.stringify([r.t,r.hr])===JSON.stringify(b1e)&&/信号待ち/.test(l[0]),{mute:true}],
  ['B-1 返答も心拍も一切なし：記録は進み、空欄',['A','B'],[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[600,cutjoin],[1500,"go('visible')"],[7000,V],[11000,V]],12200,(r)=>noOld(r)&&r.t.length===12&&r.hr.A.slice(1).every(x=>x===null)&&r.hr.B.slice(1).every(x=>x===null),{mute:true}],
  ['B-1 1回目の返答が失われ、聞き直しで届く',['A','B'],[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[600,cutjoin],[900,H('B',129)],[1450,"sw.mute=true"],[1500,"go('visible')"],[2500,"sw.mute=false"],[5900,H('A',103)+';'+H('B',134)]],6200,(r)=>noOld(r)&&r.hr.B[1]===129&&r.t[1]===1&&r.hr.A.at(-1)===103,{}],
  ['B-1 停止した時点で返答がまだ：届いてから保存',['A','B'],[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[900,H('B',129)],[1900,H('B',130)],[2100,cutjoin],[2500,"go('visible')"]],4200,(r)=>noOld(r)&&JSON.stringify(r.hr.B)===JSON.stringify([126,129,130,null,null]),{delay:2500,tail:4000}],
  ['B-1 遅れた返答の前にもう一度離れる：前の返答で保留を解かない',['A'],[[0,H('A',171)],[100,"go('hidden')"],[1500,"go('visible')"],[1600,"go('hidden')"],[1700,cutjoin],[2300,"sw.delay=5000;go('visible')"],[2600,V],[3500,V],[5900,H('A',103)]],6200,(r,l)=>noOld(r)&&l.every(x=>/信号待ち/.test(x))&&r.hr.A.at(-1)===103,{delay:1300}],
  ['B-1 iPhone 側の処理が5.1秒まで止まる（指示書の手順）',['A','B'],[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[600,cutjoin],[1500,"sw.busy=5100;go('visible')"],...[[1900,130],[2900,131],[3900,132],[4900,133]].map(([m,v])=>[m,`sw.hrDelay=5110-${m};`+H('B',v)]),[5050,V],[5900,'sw.hrDelay=0;'+H('A',103)+';'+H('B',134)]],6200,(r,l)=>JSON.stringify([r.t,r.hr])===JSON.stringify(b1e)&&/信号待ち/.test(l[0])&&/"rr":false/.test(l[0]),{}],
  ['B-1 切断前に測った通知が、つなぎ直したあとに遅れて届く',['A'],[[0,H('A',171)],[900,"sw.hrDelay=1500;"+H('A',165)],[1200,cutjoin],[2500,V],[3900,'sw.hrDelay=0;'+H('A',103)]],4200,(r,l)=>JSON.stringify([r.t,r.hr])==='[[0,1,2,3,4],{"A":[171,171,null,null,103]}]'&&/信号待ち/.test(l[0]),{}],
  ['B-1 2回離れる・離れる前の通知が戻ったあとに届いても保留のまま',['A'],[[0,H('A',171)],[100,"go('hidden')"],[600,"go('visible')"],[1900,"sw.hrDelay=1300;"+H('A',160)],[2100,"go('hidden')"],[2200,cutjoin],[2900,"sw.mute=true;go('visible')"],[3300,V],[4100,V],[4900,'sw.hrDelay=0;'+H('A',103)]],5200,(r,l)=>r.hr.A.slice(0,3).join()==='171,171,171'&&l.every(x=>/信号待ち/.test(x))&&r.t.slice(-3).join()==='3,4,5'&&r.hr.A.slice(-3).join()===',,103',{}],
  ...[['続いている','','[[0,2,3,4],{"A":[171,150,150,103]}]'],['変わった',cutjoin+';','[[0,2,3,4],{"A":[171,150,null,103]}]']].map(([n,c,e])=>[`戻った直後（返事の前）に毎秒の処理が重なる・接続は${n}`,['A'],[[0,H('A',171)],[100,"go('hidden')"],[2200,H('A',150)],[2300,c+'0'],[3000,"sw.delay=20;go('visible')"],[3900,H('A',103)]],4200,(r)=>JSON.stringify([r.t,r.hr])===e,{}]),
  ['状態は先に届き、裏の記録だけ遅れる間に毎秒の処理が入る（0.02秒と0.4秒）',['A'],[[0,H('A',171)],[100,"go('hidden')"],[2200,H('A',150)],[2990,"sw.delay=5;sw.sDelay=400;go('visible')"],[3900,H('A',103)]],4200,[[0,2,3,4],{A:[171,150,150,103]}],{}],
  ['裏の記録だけ返答なし・状態は届く：戻る前の値は使わず、新しい心拍から再開',['A'],[[0,H('A',171)],[100,"go('hidden')"],[2200,H('A',150)],[2990,"sw.sDelay=1e7;go('visible')"],[4500,H('A',103)],[5500,H('A',104)]],6200,[[0,3,4,5,6],{A:[171,null,null,103,104]}],{}],
  ['戻った直後に重なり、裏で受けた新しい接続の132がある',['A'],[[0,H('A',171)],[100,"go('hidden')"],[1000,cutjoin],[2200,H('A',132)],[3000,"sw.delay=20;go('visible')"],[3900,H('A',103)]],4200,[[0,2,3,4],{A:[171,132,132,103]}],{}],
  // B-2
  ...[2490,2500,2800].map(ms=>[`B-2 復帰の知らせより毎秒の処理が先・新しい接続の132を${(ms/1000).toFixed(2)}秒`,['A'],[[0,H('A',171)],[100,'sw.off=true;'+cutjoin+`;sw.hr('A',132,${ms});sw.off=false`],[3003,"FF go('visible')"],[3300,V],[3900,H('A',103)]],4600,(r,l)=>{const m=Object.fromEntries(r.t.map((t,i)=>[t,r.hr.A[i]]));return noOld(r)&&m[3]===132&&(ms>=2500||m[2]===132)&&r.hr.A.at(-1)===103&&/132/.test(l[0])},{}]),
  ...[2490,2500,2800].flatMap(ms=>[
   [`B-2 新しい接続の132を${(ms/1000).toFixed(2)}秒に受信`,['A'],[[0,H('A',171)],[100,"go('hidden')"],[1000,cutjoin],[ms,H('A',132)],[2990,"go('visible')"],[3900,H('A',103)]],4200,ms<2500?[[0,2,3,4],{A:[171,132,132,103]}]:[[0,3,4],{A:[171,132,103]}],{}],
   [`B-2 切断なし 132を${(ms/1000).toFixed(2)}秒に受信`,['A'],[[0,H('A',171)],[100,"go('hidden')"],[ms,H('A',132)],[2990,"go('visible')"],[3900,H('A',103)]],4200,ms<2500?[[0,2,3,4],{A:[171,132,132,103]}]:[[0,3,4],{A:[171,132,103]}],{}],
   [`B-2 初回受信が裏の${(ms/1000).toFixed(2)}秒`,['A'],[[100,"go('hidden')"],[ms,H('A',132)],[2990,"go('visible')"],[3900,H('A',103)]],4200,ms<2500?[[0,2,3,4],{A:[null,132,132,103]}]:[[0,3,4],{A:[null,132,103]}],{}],
   [`B-2 2台同時 Aだけ切断・${(ms/1000).toFixed(2)}秒`,['A','B'],[[0,H('A',171)+';'+H('B',126)],[100,"go('hidden')"],[1000,cutjoin],[ms,H('A',132)+';'+H('B',128)],[2990,"go('visible')"],[3900,H('A',103)+';'+H('B',129)]],4200,ms<2500?[[0,2,3,4],{A:[171,132,132,103],B:[126,128,128,129]}]:[[0,3,4],{A:[171,132,103],B:[126,128,129]}],{}]]),
  ['B-2 古い接続の165(1.0秒)は、その秒だけ・3秒は欠測',['A'],[[0,H('A',171)],[100,"go('hidden')"],[1000,H('A',165)],[1500,cutjoin],[2990,"go('visible')"],[3900,H('A',103)]],4200,[[0,1,3,4],{A:[171,165,null,103]}],{}],
  ['B-2 新しい受信なし：3秒は欠測',['A'],[[0,H('A',171)],[100,"go('hidden')"],[1000,cutjoin],[2990,"go('visible')"],[3900,H('A',103)]],4200,[[0,3,4],{A:[171,null,103]}],{}],
  ['通常の復帰（切断なし・裏で毎秒受信）',['A'],[[0,H('A',171)],[100,"go('hidden')"],[900,H('A',150)],[1900,H('A',151)],[2900,H('A',152)],[2990,"go('visible')"],[3050,V],[3900,H('A',153)]],4200,(r,l)=>JSON.stringify([r.t,r.hr])==='[[0,1,2,3,4],{"A":[171,150,151,152,153]}]'&&/152.*測定中/.test(l[0]),{}],
  ['通常の復帰（離れてすぐ戻る・計測を消さない）',['A'],[[0,H('A',171)],[300,"go('hidden')"],[600,"go('visible')"],[700,V],[1900,H('A',150)]],2200,(r,l)=>JSON.stringify([r.t,r.hr])==='[[0,1,2],{"A":[171,171,150]}]'&&/171.*測定中/.test(l[0]),{}],
  ['番号や時刻のない古い形の知らせでも、復帰できる',['A'],[[0,H('A',171)],[100,"go('hidden')"],[1000,cutjoin],[2990,"go('visible')"],[3900,H('A',103)]],4200,[[0,3,4],{A:[171,null,103]}],{legacy:true}],
 ];
 // 心拍の通知も同じ列で遅れる場合：返事と同じだけ遅らせる
 const only=process.argv[2]; let q=T.filter(t=>!only||t[0].includes(only)); const work=async()=>{while(q.length){const t=q.shift();if(t[5]?.late){t[2]=[...t[2]];t[2].splice(4,0,[1600,"sw.hrDelay=5100-(Date.now()-t0);sw.hrD=1"]);t[2]=t[2].map(([m,f])=>/sw.hr\(/.test(f)&&m>1600?[m,`sw.hrDelay=Math.max(0,5110-(Date.now()-t0));${f}`]:[m,f])} await run(...t).catch(e=>ok(false,t[0],e.message.slice(0,300)))}};
 await Promise.all([1,2,3,4,5].map(work)); ok(!errs.length,'JSエラーなし',errs.join()); await b.close(); console.log(bad?bad+' FAILED':'ALL PASSED'); process.exit(bad?1:0)})();
