// 第4回レビューの3件：停止時の消失・終了時刻・短い復帰。Swift 側は「記録ごとにためる」形で模擬する
const { chromium } = require('playwright'); let bad=0;
const init=()=>{ if(location.protocol!=='http:')return; const si=window.setInterval; window.setInterval=(f,ms,...a)=>si(f.name==='tick'?()=>{window.tickAt=Date.now();f()}:f,ms,...a); localStorage.setItem('hrPro','1'); window.vis='visible'; Object.defineProperty(document,'visibilityState',{get:()=>window.vis});
 const OP=IDBObjectStore.prototype,op=OP.put,od=OP.delete; window.dbFail='';window.onDel=null;
 OP.put=function(x){if(dbFail==='throw')throw new DOMException('full','QuotaExceededError');const r=op.call(this,x);if(dbFail==='abort')this.transaction.abort();return r};
 OP.delete=function(x){if(window.onDel==='throw')throw new DOMException('x','UnknownError');const r=od.call(this,x);if(window.onDel){const f=onDel;r.addEventListener('success',()=>f(r.transaction))}return r};
 const saved=JSON.parse(sessionStorage.sw||'null');
 const W=window.sw={dev:{},seq:0,recs:{},cur:null,delay:5,sDelay:undefined,hold:!!sessionStorage.hold,q:[],log:[],asks:[],done:[],rep:[],...(saved||{})};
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

 const js=x=>JSON.stringify(x), memo=(v,blur=1)=>`{const t=document.querySelector('#memoText');t.focus();t.value='${v}';t.dispatchEvent(new Event('input'));${blur?'t.blur()':''}}`;
 const puts=x=>x.p.evaluate(()=>(sw.puts||[]).map(s=>JSON.parse(s)));
 // A-1
 for(const [n,stop] of [['9.95秒',9950],['10.001秒',10001]]) for(const m of ['throw','abort'])
  T.push([`【1】9.90秒に153・${n}に停止・保存失敗（${m}）・再起動 → 153が戻る`,[...Array.from({length:10},(_,k)=>[k?k*1000-100:0,H('B',90+k)]),[9900,H('A',153)],[stop-5,`dbFail='${m}';sw.hold=true;0`],[stop,'rec()'],[stop+30,'WAIT'],[11000,'({done:sw.done.length})'],[12000,'RELOAD'],[12001,'0'],[12010,'WAIT']],20000,
   (r,x)=>r.length===1&&r[0].hr.A&&r[0].hr.A[r[0].t.indexOf(10)]===153&&!r[0].wait&&!r[0].lost&&x.left===0&&x.mid.some(q=>q[1].done===0),{ids:['A','B'],phase:300,stop:String(stop/1000)}]);
 T.push(['【1】確定保存のあと・片づける前に閉じられた → 控えだけ片づける（二重にしない）',[...beats(5),[5400,'rec()'],[5500,'WAIT'],[6000,"idb().then(l=>{localStorage['hrTeamMonitor.pulls.v1']=JSON.stringify([{id:l[0].id,start:l[0].start,to:t0+5400}]);sw.asks=[];return 0})"],[6010,'WAIT'],[7000,'RELOAD'],[7001,'0'],[7010,'WAIT'],[7100,'({asks:sw.asks.length})']],20000,(r,x)=>r.length===1&&!r[0].lost&&r[0].t.length===6&&x.mid.some(q=>q[1].asks===0),{stop:'5.40'}]);
 // A-3
 const full63=`{const f=structuredClone(l[0]);delete f.pullTo;f.t=Array.from({length:63},(_,i)=>i);f.hr={'ble:A':f.t.map(i=>90+i)};f.end=t0+62200;f.updatedAt=t0+66000;f.memo='古いメモ';window.F=f}`;
 // 擬似 iCloud：一覧・取得・書き込み・削除。up=false の間は「送っている途中」
 const cloudFake=[5,`window.fs=new Map();window.up=true;window.gets=[];window.rms=[];window.holdGet=false;
   window.list=()=>__nativeHR({type:'cloud',state:'ready',items:[...fs.keys()].map(n=>{const m=/^(\\d+)__(\\d+)\\.(json|del)$/.exec(n);return{id:m[1],t:m[2],del:m[3]==='del',name:n,up}})});
   {const o=webkit.messageHandlers.hr.postMessage;webkit.messageHandlers.hr.postMessage=m=>{o(m);if(m.cmd==='cloudGet'){gets.push(m.name);if(!holdGet)setTimeout(()=>__nativeHR(fs.has(m.name)&&!window.failGet?{type:'cloudItem',name:m.name,json:fs.get(m.name)}:{type:'cloudItemFailed',name:m.name}),3)}
    if(m.cmd==='cloudPut'){fs.set(m.id+'__'+m.t+'.json',m.json);if(window.auto)setTimeout(list,20)}if(m.cmd==='cloudDel')fs.set(m.id+'__'+m.t+'.del','');if(m.cmd==='cloudRemove'){rms.push([m.name,[...fs].some(([n,j])=>n!==m.name&&j&&JSON.parse(j).t.length===63)]);fs.delete(m.name)}}}0`];
 const two=[...wait2,[63000,'0']];
 const fin=[[64000,'sw.recs[sw.n()[0]].s=sw.recs[sw.n()[0]].s.filter(x=>x[2]<92);sw.hold=false;sw.reply(0)'],[64050,'WAIT']];   // 控えにも2行しかない
 const seed=(ex='')=>[70500,`idb().then(l=>{${full63};window.P=structuredClone(l[0]);P.memo='新しいメモ';P.updatedAt=t0+70000;window.save=(s)=>new Promise(r=>{const q=indexedDB.open('hrTeamMonitor',1);q.onsuccess=()=>{const t=q.result.transaction('sessions','readwrite');t.objectStore('sessions').put(s);t.oncomplete=()=>r(0)}});fs.clear();fs.set(F.id+'__'+F.updatedAt+'.json',JSON.stringify(F));fs.set(P.id+'__'+P.updatedAt+'.json',JSON.stringify(P));${ex};return save(P)})`];
 const A3=(name,ex,after,chk)=>T.push([`【3】${name}`,[cloudFake,cloudOn,...two,...fin,seed(ex),[70550,'WAIT'],[70600,'list()'],[70700,'WAIT'],...after],90000,chk,{stop:'62.20'}]);
 const both=r=>r.length===1&&r[0].t.length===63&&r[0].hr.A.every((v,i)=>v===90+i)&&r[0].raw.memo==='新しいメモ';
 const st=x=>x.p.evaluate(()=>({n:[...fs].map(([n,j])=>[j?JSON.parse(j).t.length:-1,j&&JSON.parse(j).memo]),rms,gets:gets.length}));
 A3('手元2行＋新しいメモ／クラウドに古い63行と新しい2行 → 両方残り、まとめた版ができてから片づける','',[[71000,'window.auto=true;list()'],[71100,'WAIT'],[72000,'list()'],[72100,'WAIT'],[73000,'list()'],[73100,'WAIT']],async(r,x)=>{const c=await st(x);console.log('      '+js(c));return both(r)&&c.n.length===1&&c.n[0][0]===63&&c.n[0][1]==='新しいメモ'&&c.rms.every(q=>q[1])});
 A3('まとめた版を送っている途中（未完了）は古い版を消さない','up=false',[[71000,'list()'],[71100,'WAIT'],[72000,'list()'],[72100,'WAIT']],async(r,x)=>{const c=await st(x);return both(r)&&c.rms.length===0&&c.n.length===3});
 A3('古い版の取得に失敗している間は消さない → 取れたら両方残る','failGet=true',[[71000,'list()'],[71100,'WAIT'],[72000,'({rms:rms.length,n:fs.size})'],[73000,'failGet=false;list()'],[73100,'WAIT'],[74000,'list()'],[74100,'WAIT'],[75000,'list()'],[75100,'WAIT']],async(r,x)=>both(r)&&x.mid.some(q=>q[1].rms===0&&q[1].n===2)&&(await st(x)).n.length===1);
 A3('まとめた版の保存に失敗したら消さない → 空いたら両方残る',"dbFail='throw'",[],0);T.pop();
 A3('手元に記録がない端末：2つの版を受け取って両方残る','save=()=>new Promise(r=>{const q=indexedDB.open("hrTeamMonitor",1);q.onsuccess=()=>{const t=q.result.transaction("sessions","readwrite");t.objectStore("sessions").clear();t.oncomplete=()=>r(0)}})',[[71000,'list()'],[71100,'WAIT'],[72000,'list()'],[72100,'WAIT'],[73000,'list()'],[73100,'WAIT']],async(r,x)=>both(r)&&(await st(x)).n.length===1);
 A3('削除の印のほうが新しいときは、古い63行も戻さない',"fs.set(F.id+'__'+(t0+70200)+'.del','')",[[71000,'list()'],[71100,'WAIT'],[72000,'list()'],[72100,'WAIT']],async(r,x)=>{const c=await st(x);return r.length===0&&c.n.length===1&&c.n[0][0]===-1});
 A3('まとめる途中でアプリを閉じても、次に開いて両方残る','holdGet=true',[[71000,'0']],async(r,x)=>{const c=await st(x);return c.rms.length===0&&c.n.length===2&&r[0].raw.memo==='新しいメモ'});
 // A-4
 const lostNote=[...wait2.filter(e=>e[0]<62200),[62150,"dbFail='throw';sw.hold=true;indexedDB.deleteDatabase;0"],[62200,'rec()'],[62250,'WAIT'],[63000,"new Promise(r=>{const q=indexedDB.open('hrTeamMonitor',1);q.onsuccess=()=>{const t=q.result.transaction('sessions','readwrite');t.objectStore('sessions').clear();t.oncomplete=()=>r(0)}})"],[63005,'sessionStorage.hold=1;0'],[63010,'WAIT'],[64000,'RELOAD'],[64001,'dbFail="";sw.hold=true;0'],[64010,'WAIT']];
 const A4=(name,evs,chk,o={})=>T.push([`【4】${name}`,[...lostNote,...evs],80000,chk,{stop:'62.20',noList:1,...o}]);
 const answer0=[70000,'sw.recs={};const a=sw.asks[sw.asks.length-1];__nativeHR({type:"samples",since:a[0],seq:a[1],known:false,samples:[]});0'];
 const opn=[[66000,tab],[66100,'WAIT'],[66300,open1],[66400,'WAIT']];
 A4('復元待ちに書いたメモ → 控えなしの返事：メモが残る',[...opn,[66500,memo('復元メモ')],[66600,'WAIT'],answer0,[70100,'WAIT']],(r,x)=>r.length===1&&r[0].raw.memo==='復元メモ'&&r[0].lost&&!r[0].wait&&r[0].dur===62200);
 A4('まだ保存していない（700ミリ秒以内の）メモも残る',[...opn,[69800,memo('打ちかけ',0)],answer0,[70100,'WAIT'],[71000,'WAIT']],(r,x)=>r.length===1&&r[0].raw.memo==='打ちかけ');
 A4('何も書いていなければ、空の記録は残さない',[answer0,[70100,'WAIT']],(r,x)=>r.length===0);
 // A-5
 const del67=(t)=>`{const i=String(ID);fs.clear();fs.set(i+'__'+(t0+${t})+'.del','');list()}`;
 const A5=[cloudFake,cloudOn,...two,[63500,'WAIT'],[63600,'idb().then(l=>{window.ID=l[0].id;'+full63+';F.t=[0,1];F.hr={"ble:A":[90,91]};return 0})'],[63700,'WAIT'],[66500,"holdGet=true;fs.set(ID+'__'+F.updatedAt+'.json',JSON.stringify(F));list()"],[66600,'WAIT'],[67100,del67(67000)],[67200,'WAIT']];
 const late="__nativeHR({type:'cloudItem',name:F.id+'__'+F.updatedAt+'.json',json:JSON.stringify(F)})";
 T.push(['【5】取得中の66秒版 → 67秒の削除 → 66秒版が届く：戻らない・送らない',[...A5,[68000,late],[68100,'WAIT']],75000,async(r,x)=>r.length===0&&(await x.p.evaluate(()=>gets.length))===1&&!(await puts(x)).length,{stop:'62.20'}]);
 T.push(['【5】同じ時刻（67秒）の版も戻さない',[...A5,[68000,"F.updatedAt=t0+67000;"+late],[68100,'WAIT']],75000,(r,x)=>r.length===0,{stop:'62.20'}]);
 T.push(['【5】削除のあと開き直してから66秒版が届いても戻らない',[...A5,[67500,"sessionStorage.F=JSON.stringify(F);0"],[67900,'RELOAD'],[68000,"window.F=JSON.parse(sessionStorage.F);"+late],[68100,'WAIT']],75000,(r,x)=>r.length===0,{stop:'62.20'}]);
 T.push(['【5】削除より後（70秒）に直した版は受け取る',[...A5,[70500,"F.updatedAt=t0+70000;F.memo='直した';fs.set(F.id+'__'+F.updatedAt+'.json',JSON.stringify(F));list()"],[70550,late],[70600,'WAIT']],75000,(r,x)=>r.length===1&&r[0].raw.memo==='直した',{stop:'62.20'}]);
 T.push(['【5】この端末で消した記録も、取り寄せ中だった版で戻らない',[cloudFake,cloudOn,...two,[63500,'WAIT'],[63600,'idb().then(l=>{window.ID=l[0].id;'+full63+';return 0})'],[63700,'WAIT'],[65000,"holdGet=true;fs.set(ID+'__'+F.updatedAt+'.json',JSON.stringify(F));list()"],[65100,'WAIT'],[66000,tab],[66100,'WAIT'],[66300,open1],[66400,'WAIT'],[67000,del],[67100,'WAIT'],[67500,'list()'],[67600,'WAIT'],[68000,late],[68100,'WAIT']],75000,(r,x)=>r.length===0,{stop:'62.20'}]);
 // A-6
 const o66=(at,ex='')=>[at,`idb().then(l=>{const s=structuredClone(l[0]);delete s.pullTo;s.memo='相手のメモ';s.updatedAt=t0+66000;${ex};__nativeHR({type:'cloudItem',name:s.id+'__'+s.updatedAt+'.json',json:JSON.stringify(s)});return 0})`];
 const look=[90,'0'];
 const A6=(name,evs,want,o={})=>T.push([`【6】${name}`,[cloudOn,...two,[63500,'WAIT'],[64000,tab],[64100,'WAIT'],[64300,open1],[64400,'WAIT'],[64500,"document.querySelector('#memoText').focus()"],...evs,[69900,'WAIT'],[70000,"({ta:document.querySelector('#memoText')?.value})"]],75000,
  async(r,x)=>{const l=await puts(x),q=l[l.length-1];const m=x.mid.find(q=>q[1].ta!==undefined);return full(r[0])&&r[0].raw.memo===want&&q&&q.memo===want&&q.t.length===63&&m&&m[1].ta===want&&(!o.x||await o.x(l,r))},{stop:'62.20'}]);
 const blur="document.querySelector('#memoText').blur()";
 A6('相手のメモを受信 → 手入力 → 100ミリ秒後に63行：手入力が残り、画面・保存・送信が同じ',[o66(67000),[67050,'WAIT'],[67500,memo('手入力',0)],[67600,'sw.reply(0)'],[67650,'WAIT'],[68000,blur]],'手入力',{x:l=>l.every(q=>q.memo==='手入力')});
 A6('手入力 → 相手のメモを受信 → 63行',[[67000,memo('手入力',0)],o66(67100),[67150,'WAIT'],[67200,'sw.reply(0)'],[67250,'WAIT'],[68000,blur]],'手入力');
 A6('相手の時計が進んでいても（90秒版）、書いている手入力が残る',[o66(67000,'s.updatedAt=t0+90000'),[67050,'WAIT'],[67500,memo('手入力',0)],[67600,'sw.reply(0)'],[67650,'WAIT'],[68000,blur]],'手入力');
 A6('書いていなければ、相手のメモが画面・保存・送信に入る',[o66(67000),[67050,'WAIT'],[67600,'sw.reply(0)'],[67650,'WAIT'],[68000,blur]],'相手のメモ');
 A6('手入力が残っても、相手が足した写真は消えない',[o66(67000,"s.photos=['data:image/png;base64,iVBORw0KGgo=']"),[67050,'WAIT'],[67500,memo('手入力',0)],[67600,'sw.reply(0)'],[67650,'WAIT'],[68000,blur]],'手入力',{x:l=>l[l.length-1].photos.length===1});
 T.push(['【6】取り込み済みの記録：書いている間に届いた心拍の追加を、メモの保存で消さない',[cloudOn,...two,...fin,[65000,tab],[65100,'WAIT'],[65300,open1],[65400,'WAIT'],[67000,memo('手入力',0)],[67100,'idb().then(l=>{'+full63+";__nativeHR({type:'cloudItem',name:F.id+'__'+(t0+50000)+'.json',json:JSON.stringify(F)});return 0})"],[67150,'WAIT'],[68500,'WAIT']],75000,async(r,x)=>{const l=await puts(x);return r[0].t.length===63&&r[0].raw.memo==='手入力'&&l[l.length-1].t.length===63&&l[l.length-1].memo==='手入力'},{stop:'62.20'}]);
 T.push(['【6】書いている間に別端末で削除 → 手入力した記録は残る',[cloudFake,cloudOn,...two,...fin,[65000,tab],[65100,'WAIT'],[65300,open1],[65400,'WAIT'],[67000,memo('手入力',0)],[67100,"idb().then(l=>{fs.set(l[0].id+'__'+(t0+67050)+'.del','');list();return 0})"],[67150,'WAIT'],[68500,'WAIT']],75000,(r,x)=>r.length===1&&r[0].raw.memo==='手入力',{stop:'62.20'}]);
 // A-2
 const T3=[];
 for(const order of ['先','後','なし']) for(const real of [1,0]) T3.push([`【2】復帰の知らせは停止の${order}・再接続後の実測${real?'155あり':'なし'}`,{order,real}]);
 T3.push(['【2】接続が続いていれば168のまま',{order:'後',keep:1}],['【2】保存に失敗して再起動しても155が入る',{order:'後',real:1,fail:1}],['【2】返事の前に再起動しても155が入る',{order:'後',real:1,kill:1}],['【2】返事の前に再起動（空欄のまま保存されたあと）しても155が入る',{order:'後',real:1,kill:1,nul:1}],['【2】先に心拍の知らせで切断が分かった直後に停止',{order:'後',real:1,hr:1}]);
 const run3=async([name,m])=>{ const c=await b.newContext({viewport:{width:390,height:844}});const p=await c.newPage();p.on('pageerror',e=>errs.push(name+e.message));
  await p.clock.install({time:new Date('2026-12-24T10:00:00Z')});await p.addInitScript(init);await p.goto(process.env.PAGE_URL||'http://localhost:8766/www/index.html');await p.clock.pauseAt(new Date('2026-12-24T10:00:10Z'));await p.clock.runFor(1100);await p.evaluate(()=>{sw.add('A');sw.add('B')});
  await p.clock.runFor(await p.evaluate(()=>1000-(Date.now()-tickAt)%1000)+997);await p.evaluate(()=>{t0=Date.now();rec()});
  const now=()=>p.evaluate(()=>Date.now()-t0), E=async(ms,f)=>{const n=await now();if(ms>n)await p.clock.runFor(ms-n);if(f)await p.evaluate(f)};
  await p.evaluate(H('A',171)+';'+H('B',120));await E(50,HD);await E(200,"vis='visible';document.dispatchEvent(new Event('visibilitychange'));__appResumed(t0+60)");await E(900,H('A',168)+';'+H('B',121));await E(1100);
  const t1=await p.evaluate(()=>tickAt-t0);
  await p.evaluate("vis='x'");await E(t1+300);if(!m.keep)await p.evaluate(cj);await E(t1+800);if(m.real)await p.evaluate(H('A',155));await p.evaluate(H('B',122));
  await E(t1+990);await p.clock.setSystemTime(await p.evaluate(x=>t0+x,t1+1090));await p.evaluate("vis='visible'");
  let k=0;while(await p.evaluate(()=>tickAt-t0)===t1&&k++<1100)await p.clock.runFor(1);const t2=await p.evaluate(()=>tickAt-t0);
  if(m.order==='先')await E(t2+5,'__appResumed(t0+1100)');
  if(m.hr)await E(t2+10,"__nativeHR({type:'hr',id:'A',bpm:155,contact:true,rr:[],link:1,seq:sw.seq,t:t0+1800})");
  if(m.fail)await E(t2+15,"dbFail='throw'");if(m.kill)await E(t2+15,'sw.hold=true');
  await E(t2+20,'rec()');if(m.order==='後')await E(t2+40,'__appResumed(t0+1100)');
  if(m.nul){await p.waitForTimeout(100);await p.evaluate(()=>new Promise(r=>{const q=indexedDB.open('hrTeamMonitor',1);q.onsuccess=()=>{const t=q.result.transaction('sessions','readwrite'),o=t.objectStore('sessions'),g=o.getAll();g.onsuccess=()=>{const s=g.result[0];s.hr['ble:A'][2]=null;o.put(s)};t.oncomplete=()=>r()}}))}
  if(m.fail||m.kill){await p.clock.runFor(500);await p.waitForTimeout(100);await p.evaluate(()=>keepSwift());await p.reload();await p.evaluate(()=>{for(const i in sw.dev)sw.join(i)})}
  await p.clock.runFor(6000);await p.clock.resume();await p.waitForTimeout(200);
  const s=(await p.evaluate(()=>idb()))[0];const got=s&&{A:s.hr['ble:A'],B:s.hr['ble:B']},exp={A:[171,168,m.keep?168:m.real?155:null],B:[120,121,122]};
  const left=await p.evaluate(()=>Object.keys(sw.recs).length);
  const okB=m.keep?JSON.stringify(got?.B.slice(0,2))==='[120,121]':1; if(got&&exp.B)got.B=got.B.slice(0,3);
  const pass=JSON.stringify(got&&got.A)===JSON.stringify(exp.A)&&okB&&got.B[2]>0&&!s.pullTo&&left===0;if(!pass)bad++;
  console.log(`${pass?'OK  ':'NG  '}${name}\n      毎秒の処理 ${t1}→${t2}ミリ秒 停止 ${t2+20}\n      保存 時刻 ${JSON.stringify(s&&s.t)} ${JSON.stringify(got)} 控え${left}${pass?'':' 期待 '+JSON.stringify(exp)}`);await c.close(); };
 const only=process.argv[2]; const q=[...T.filter(t=>!t[4]?.noTick2).map(t=>[t[0],()=>run(...t)]),...T3.map(t=>[t[0],()=>run3(t)])].filter(t=>!only||t[0].includes(only));
 const work=async()=>{while(q.length){const t=q.shift();await t[1]().catch(e=>{bad++;console.log('NG  '+t[0]+' '+e.message.slice(0,300))})}};
 await Promise.all([1,2,3,4,5].map(work)); if(errs.length)bad++; console.log((errs.length?'NG':'OK')+'  JSエラーなし '+errs.join()); await b.close(); console.log(bad?bad+' FAILED':'ALL PASSED'); process.exit(bad?1:0)})();
