// «눈에 보이는 건물만» 시험(v3.14~) — 가짜 AI 가 정해진 규칙으로 보임/안 보임을 답하고, 보이는 건물은 건물마다 ±2°·±1° 어긋난 자리로 답한다
const {chromium}=require('playwright');
const hsh=s=>[...s].reduce((a,c)=>a+c.charCodeAt(0),0), visible=s=>hsh(s)%3!==0, rB=s=>hsh(s)%2?2:-2, reB=s=>hsh(s)%4<2?1:-1;
(async()=>{
 const b=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
 async function run(name,{mode='ok',bias=0,auto='0',vis='1',act,secs=24}){
  const ctx=await b.newContext({viewport:{width:693,height:320},permissions:['geolocation','camera'],geolocation:{latitude:37.5523,longitude:127.03215,accuracy:8},hasTouch:true,isMobile:true});
  const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push('ERR '+e.message)); let reqs=0; const meds=[];
  await p.route('https://fake.worker/**', async r=>{ const h={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, X-App-Token','content-type':'application/json'};
    if(r.request().method()==='OPTIONS') return r.fulfill({status:204,headers:h});
    const q=JSON.parse(r.request().postData()||'{}'); if(!q.image) return r.fulfill({status:200,headers:h,body:'{"labels":[],"drive":false}'});
    reqs++; const st=await p.evaluate(()=>({err:wrap(headingOf(camBasis().v)-window.POSE.H),f:VIEW.f,W:VIEW.W,H:VIEW.H,hT:window.POSE.H,vr:Object.fromEntries([...(S.aiC||[]),...S.dots,...S.labels].map(l=>[l.key,[l.vr||0,l.vre||0]]))})); meds.push(+st.err.toFixed(1));
    if(mode==='room'&&Math.abs(((st.hT-131.4+540)%360)-180)<20) return r.fulfill({status:200,headers:h,body:JSON.stringify({view:'blocked',labels:[],how:'OK'})});
    if(mode==='dark') return r.fulfill({status:200,headers:h,body:JSON.stringify({view:'dark',labels:[],how:'OK'})});
    if(mode==='down') return r.fulfill({status:200,headers:h,body:JSON.stringify({labels:[],error:'Gemini 가 붐빔',how:'503'})});
    if(mode==='blind') return r.fulfill({status:200,headers:h,body:JSON.stringify({labels:[],how:'OK'})});
    const k=q.w/st.W, fi=st.f*k, cx=q.w/2, hy=q.h/2, D2R=Math.PI/180, rx=(x,e)=>cx+fi*Math.tan(Math.atan((x-cx)/fi)+e*D2R), ry=(y,e)=>hy-fi*Math.tan(Math.atan((hy-y)/fi)+e*D2R);
    const v0=c=>st.vr[c.key]||[0,0];
    const labels=q.candidates.filter(c=>c.x!=null&&visible(c.name)).map(c=>({key:c.key,name:c.name,conf:0.9,x:Math.round(rx(c.x,st.err+rB(c.name)-v0(c)[0])),y:Math.round(ry(c.y-6*k,reB(c.name)-v0(c)[1]))}));
    if(process.env.REQ) console.log('   요청', st.err.toFixed(1), JSON.stringify(q.candidates.map(c=>c.name+(c.x==null?'(이름만)':'@'+c.x)+(visible(c.name)?'':'✗'))));
    await r.fulfill({status:200,headers:h,body:JSON.stringify({labels,how:'gemini-3.6-flash OK 1.0초'})}); });
  await p.addInitScript(([auto,vis])=>{ localStorage.aiUrl='https://fake.worker/'; localStorage.aiToken='good'; localStorage.removeItem('hdgOff'); for(const a of [0,90,180,270]) localStorage.removeItem('hdgOff'+a); localStorage.autoCal=auto; localStorage.aiVis=vis; localStorage.simple='0'; },[auto,vis]);
  await p.goto(process.env.URL||'http://127.0.0.1:8765/index.html');
  await p.evaluate(bias=>{ window.scrAngle=()=>90; window.kakaoName=()=>''; const D2R=Math.PI/180;
   const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
   const euler=(H,pt,roll,scr,go)=>{ const h=(H+go)*D2R, f=[Math.sin(h)*Math.cos(pt*D2R),Math.cos(h)*Math.cos(pt*D2R),Math.sin(pt*D2R)];
     let sr=[Math.cos(h),-Math.sin(h),0], su=cross(f.map(x=>-x),sr); const c=Math.cos(scr*D2R), s=Math.sin(scr*D2R), xd=sr.map((x,i)=>x*c+su[i]*s), yd=sr.map((x,i)=>-x*s+su[i]*c), zd=f.map(x=>-x);
     const R33=zd[2],R31=xd[2],R32=yd[2],R12=yd[0],R22=yd[1]; let al,be,ga;
     if(R33>0){ al=Math.atan2(-R12,R22); be=Math.asin(R32); ga=Math.atan2(-R31,R33); } else { al=Math.atan2(R12,-R22); be=-Math.asin(R32); be+=(be>=0)?-Math.PI:Math.PI; ga=Math.atan2(R31,-R33); }
     return {alpha:((al/D2R)+360)%360, beta:be/D2R, gamma:ga/D2R}; };
   window.POSE={H:131.4,bias}; let i=0; setInterval(()=>{ i++; const hh=window.POSE.H+0.2*Math.sin(i/17), e=new Event('deviceorientation');
     Object.assign(e,euler(hh,7+0.2*Math.sin(i/23),0,90,77),{absolute:false,webkitCompassHeading:((hh+window.POSE.bias-90+8.8)%360+360)%360,webkitCompassAccuracy:10}); dispatchEvent(e); },16); },bias);
  await p.fill('#floor','22'); await p.click('#go');
  await p.waitForFunction(()=>S.labels.length>0,null,{timeout:60000}).catch(()=>{}); await p.waitForTimeout(1500);
  global.snapF=null; const snap=()=>p.evaluate(()=>({P:S.labels.filter(l=>l.peak).length,L:S.labels.filter(l=>!l.peak).map(l=>({k:l.key,dim:!!l.dim})),V:[...VIS.m].map(([k,v])=>[k,v.s,v.s==='seen'?+visR(v).toFixed(1):null,v.re==null?null:+v.re.toFixed(1)]),n:VIS.n,msg:S.msg,
    alpha:[...DISP.values()].filter(d=>!d.peak).map(d=>+d.a.toFixed(2)),err:+wrap(headingOf(camBasis().v)-window.POSE.H).toFixed(1)}));
  const s0=await snap(); global.snapF=snap; global.reqsF=()=>reqs;
  if(act) await act(p,ctx); else await p.waitForTimeout(secs*1000);
  await p.waitForTimeout(1200); const s1=await snap();
  const bad=s1.L.filter(l=>!l.dim&&!visible(l.k)).map(l=>l.k), shownHidden=s1.L.filter(l=>s1.V.some(v=>v[0]===l.k&&v[1]==='hidden')).map(l=>l.k);
  const rOk=s1.V.filter(v=>v[1]==='seen').every(v=>Math.abs(v[2]-(rB(v[0])+s1.err))<0.4&&Math.abs(v[3]-reB(v[0]))<0.4);   // 실제 자리 = 지도 + 건물별 어긋남 + 지금 남은 방향 오차
  const mis=s1.V.filter(v=>v[1]==='seen'&&!(Math.abs(v[2]-(rB(v[0])+s1.err))<0.4&&Math.abs(v[3]-reB(v[0]))<0.4)).map(v=>`${v[0]}: 기억 ${v[2]}/${v[3]} 기대 ${(rB(v[0])+s1.err).toFixed(1)}/${reB(v[0])}`); if(mis.length) console.log('   어긋난 기억:', mis.join(' | '));
  console.log(`[${name}] 사진 ${reqs}장(물을 때 방향 오차 ${meds.join(', ')}) · 시작 흐림 ${s0.L.filter(l=>l.dim).length}/${s0.L.length}`);
  console.log(`   끝: 이름표 ${s1.L.length}개 = 진하게(확인) ${s1.L.filter(l=>!l.dim).length} · 흐리게(확인 전) ${s1.L.filter(l=>l.dim).length} · 판정 보임 ${s1.V.filter(v=>v[1]==='seen').length} 안 보임 ${s1.V.filter(v=>v[1]==='hidden').length}`);
  console.log(`   안 보이는데 진하게 뜬 것 ${bad.length?bad.join(','):'없음'} · «안 보임»인데 떠 있는 것 ${shownHidden.length?shownHidden.join(','):'없음'} · 건물별 어긋남 기억 ${rOk?'정확':'틀림'} · 방향 오차 ${s1.err}° · 알림: ${s1.msg}`, errs.join(' '));
  if(process.env.ADJ) console.log('   adj', await p.evaluate(()=>JSON.stringify(S.adj)));
  await ctx.close();
 }
 const show=async(tag)=>{ const x=await global.snapF(); console.log(`   ${tag}: 사진 ${global.reqsF()}장 · 건물 이름표 ${x.L.length}(흐림 ${x.L.filter(l=>l.dim).length}) · 산 ${x.P} · 알림: ${x.msg}`); };
 const c10=()=>run('⑩ 켤 때 방 안(나침반 14°) → 창으로 돌리면 맞춤',{mode:'room',bias:14,auto:'1',act:async p=>{ await p.waitForTimeout(9000); await show('벽');
     console.log('   자동 맞춤 상태', await p.evaluate(()=>JSON.stringify({n:AUTO.n,sent:AUTO.sent,turn:AUTO.turn,done:AUTO.done})));
     await p.evaluate(()=>{ window.POSE.H=171.4; }); await p.waitForTimeout(16000); await show('창');
     console.log('   자동 맞춤 상태', await p.evaluate(()=>JSON.stringify({n:AUTO.n,sent:AUTO.sent,done:AUTO.done,err:+wrap(headingOf(camBasis().v)-window.POSE.H).toFixed(1)}))); }});
 const arg=process.argv[2];
 if(arg==='10'){ await c10(); await b.close(); return; }
 if(arg==='2'){ await run('② 나침반 14° 틀림 · 켤 때 맞춤 뒤 확인',{bias:14,auto:'1',secs:30}); await b.close(); return; }
 if(arg==='new'){
  await run('⑦ 방 벽 → 돌리면 다시 → 돌아오면 바로 치움',{mode:'room',act:async p=>{ await p.waitForTimeout(9000); await show('벽(131°)');
     await p.evaluate(()=>{ window.POSE.H=171.4; }); await p.waitForTimeout(12000); await show('창(171°)');
     await p.evaluate(()=>{ window.POSE.H=131.4; }); await p.waitForTimeout(2500); await show('다시 벽'); }});
  await run('⑧ 너무 어두움',{mode:'dark',secs:12});
  await run('⑨ AI 계속 바쁨 → 흐린 채 기다림',{mode:'down',secs:26});
  await c10(); await b.close(); return; }
 if(arg==='drag'){ // v3.18 끌면 ✓ 이름표도 같이 움직이는지
  await run('⑪ 방향 맞음 · 확인 뒤 손으로 5° 끌기',{act:async p=>{ await p.waitForTimeout(16000);
     const before=await p.evaluate(()=>S.labels.filter(l=>!l.peak&&!l.dim).map(l=>[l.key,Math.round(l.x)]));
     const ctx2=p.context(), cdp=await ctx2.newCDPSession(p); const x0=300, x1=300+46, y=200;   // 46 px ≈ 5°
     await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y}]}); for(let i=1;i<=12;i++){ await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+(x1-x0)*i/12,y}]}); await p.waitForTimeout(25); }
     await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await p.waitForTimeout(800);
     const after=await p.evaluate(()=>S.labels.filter(l=>!l.peak).map(l=>[l.key,Math.round(l.x),!!l.dim]));
     console.log('   끌기 전 ✓ 이름표', JSON.stringify(before)); console.log('   끌기 뒤', JSON.stringify(after)); }});
  await b.close(); return; }
 await run('① 방향 맞음 · AI 확인',{});
 await run('② 나침반 14° 틀림 · 켤 때 맞춤 뒤 확인',{bias:14,auto:'1',secs:30});
 await run('③ AI가 아무것도 못 찾음',{mode:'blind',secs:16});
 await run('④ AI가 계속 바쁨',{mode:'down',secs:20});
 await run('⑤ 60 m 옮기면 다시 확인',{act:async (p,ctx)=>{ await p.waitForTimeout(14000); const a=await p.evaluate(()=>VIS.m.size); await ctx.setGeolocation({latitude:37.5523+0.00054,longitude:127.03215,accuracy:8}); await p.waitForTimeout(1200);
   const b2=await p.evaluate(()=>VIS.m.size+' · 흐림 '+S.labels.filter(l=>!l.peak&&l.dim).length); await p.waitForTimeout(12000); console.log('   옮기기 전 판정',a,'→ 옮긴 직후',b2); }});
 await run('⑥ ⚙︎ 에서 끔',{vis:'0',secs:10});
 await b.close();
})();
