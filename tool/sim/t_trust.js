// v3.19 믿음 표시등 시험 — 켤 때(노랑) → AI 확인(초록) → 나침반 불안정 → 다른 앱 갔다 옴(빨강) → 방향이 8° 틀어진 걸 AI가 봄(빨강+알림) → 손으로 맞춤(초록) → 10분 지남(노랑)
const {chromium}=require('playwright'); const fs=require('fs');
const URL=process.env.URL||'http://127.0.0.1:8765/index.html', OUT=process.env.OUT||'';
(async()=>{
 const b=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
 const ctx=await b.newContext({viewport:{width:693,height:320},deviceScaleFactor:2,permissions:['geolocation','camera'],geolocation:{latitude:37.5523,longitude:127.03215,accuracy:8},hasTouch:true,isMobile:true});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push('ERR '+e.message));
 global.FAKE={maxN:99,farOnly:false};
 await p.route('https://fake.worker/**', async r=>{ const h={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Content-Type, X-App-Token','content-type':'application/json'};
   if(r.request().method()==='OPTIONS') return r.fulfill({status:204,headers:h});
   const q=JSON.parse(r.request().postData()||'{}'); if(!q.image) return r.fulfill({status:200,headers:h,body:'{"labels":[],"drive":false}'});
   const st=await p.evaluate(()=>({err:wrap(headingOf(camBasis().v)-window.POSE.H),f:VIEW.f,W:VIEW.W,vr:Object.fromEntries([...(S.aiC||[]),...S.dots,...S.labels].map(l=>[l.key,l.vr||0]))}));
   const k=q.w/st.W, fi=st.f*k, cx=q.w/2, rx=(x,e)=>cx+fi*Math.tan(Math.atan((x-cx)/fi)+e*Math.PI/180);
   let C=q.candidates.filter(c=>c.x!=null); if(FAKE.farOnly) C=C.filter(c=>(c.dist||0)>=300);
   const labels=C.slice(0,FAKE.maxN).map(c=>({key:c.key,name:c.name,conf:0.9,x:Math.round(rx(c.x,st.err-(st.vr[c.key]||0))),y:Math.round(c.y-6*k)}));
   await r.fulfill({status:200,headers:h,body:JSON.stringify({labels,view:'open',how:'gemini-3.6-flash OK 1.0초'})}); });
 await p.addInitScript(()=>{ localStorage.aiUrl='https://fake.worker/'; localStorage.aiToken='good'; localStorage.autoCal='1'; localStorage.aiVis='1'; localStorage.simple='0'; localStorage.trustHint='1';
   localStorage.removeItem('hdgOff'); for(const a of [0,90,180,270]) localStorage.removeItem('hdgOff'+a); });
 await p.goto(URL);
 await p.evaluate(()=>{ window.scrAngle=()=>90; window.kakaoName=()=>''; const D2R=Math.PI/180;
   const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
   const euler=(H,pt,roll,scr,go)=>{ const h=(H+go)*D2R, f=[Math.sin(h)*Math.cos(pt*D2R),Math.cos(h)*Math.cos(pt*D2R),Math.sin(pt*D2R)];
     let sr=[Math.cos(h),-Math.sin(h),0], su=cross(f.map(x=>-x),sr); const c=Math.cos(scr*D2R), s=Math.sin(scr*D2R), xd=sr.map((x,i)=>x*c+su[i]*s), yd=sr.map((x,i)=>-x*s+su[i]*c), zd=f.map(x=>-x);
     const R33=zd[2],R31=xd[2],R32=yd[2],R12=yd[0],R22=yd[1]; let al,be,ga;
     if(R33>0){ al=Math.atan2(-R12,R22); be=Math.asin(R32); ga=Math.atan2(-R31,R33); } else { al=Math.atan2(R12,-R22); be=-Math.asin(R32); be+=(be>=0)?-Math.PI:Math.PI; ga=Math.atan2(R31,-R33); }
     return {alpha:((al/D2R)+360)%360, beta:be/D2R, gamma:ga/D2R}; };
   window.POSE={H:131.4,bias:6,acc:10}; let i=0; setInterval(()=>{ i++; const P=window.POSE, hh=P.H+0.2*Math.sin(i/17), e=new Event('deviceorientation');
     Object.assign(e,euler(hh,7,0,90,77),{absolute:false,webkitCompassHeading:((hh+P.bias-90+8.8)%360+360)%360,webkitCompassAccuracy:P.acc}); dispatchEvent(e); },16); });
 await p.fill('#floor','22'); await p.click('#go');
 const st=async tag=>{ const s=await p.evaluate(()=>({t:trustState(),cls:$('calib').className,by:S.conf&&S.conf.by,err:+wrap(headingOf(camBasis().v)-window.POSE.H).toFixed(1),msg:S.msg,dot:(S.stat.match(/[🟢🟡🔴]/u)||[''])[0]}));
   console.log(`  ${tag.padEnd(30)} 표시등 ${s.t}(${s.cls}${s.by?', '+s.by:''}) 상태줄 ${s.dot} · 방향 오차 ${s.err}° · ${s.msg}`); return s; };
 const shotBar=async name=>{ if(!OUT) return; fs.mkdirSync(OUT,{recursive:true}); await p.screenshot({path:OUT+'/'+name+'.png'}); };
 await p.waitForFunction(()=>S.M&&S.labels.length>0,null,{timeout:60000}).catch(()=>{}); await p.waitForTimeout(300);
 await st('① 켠 직후(나침반 6° 틀림)'); await shotBar('trust_y');
 await p.waitForFunction(()=>AUTO.done&&!S.aiBusy,null,{timeout:60000}).catch(()=>{}); await p.waitForTimeout(800);
 await st('② 켤 때 AI 맞춤 뒤'); await shotBar('trust_g');
 await p.evaluate(()=>{ localStorage.autoCal='0'; window.POSE.acc=89; }); await p.waitForTimeout(1500);
 await st('③ 나침반 불안정(±89)');
 await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(2500);
 await st('④ 다른 앱 갔다 옴(±89)'); await shotBar('trust_r');
 await p.evaluate(()=>{ window.POSE.acc=10; }); await p.waitForTimeout(1500);
 await st('⑤ 나침반 정상(확인 전)');
 // 손으로 맞춤(참 방향으로) → 초록
 await p.evaluate(()=>{ const B=camBasis(); S.userOff+=wrap(131.4-headingOf(B.v)); calibrated(); }); await p.waitForTimeout(800);
 await st('⑥ 손으로 맞춤');
 // 방향이 8° 틀어지고(자이로가 흐른 셈), 새 자리에서 AI가 먼 건물 둘만 보고 «같이 8° 어긋남»
 await p.evaluate(()=>{ S.userOff+=8; VIS.m.clear(); S.dragT=0; VIS.last=0; VIS.wait=0; }); global.FAKE={maxN:2,farOnly:true};
 await p.waitForFunction(()=>!!S.warn,null,{timeout:40000}).catch(()=>{}); await p.waitForTimeout(700);
 await st('⑦ AI가 먼 건물 둘이 8° 어긋남을 봄'); await shotBar('trust_r2');
 await p.evaluate(()=>{ const B=camBasis(); S.userOff+=wrap(131.4-headingOf(B.v)); calibrated(); }); await p.waitForTimeout(800);
 await st('⑧ 손으로 다시 맞춤');
 await p.evaluate(()=>{ S.conf.t-=11*60000; }); await p.waitForTimeout(800);
 await st('⑨ 10분 지남(다시 확인 없음)');
 console.log('  사진 기록 trust:', JSON.stringify(await p.evaluate(()=>shotMeta().trust)));
 console.log('  adj:', JSON.stringify(await p.evaluate(()=>(S.adj||[]).filter(a=>a.k==='trust').map(a=>a.s))));
 if(errs.length) console.log(errs.slice(0,5).join('\n')); await b.close();
})();
