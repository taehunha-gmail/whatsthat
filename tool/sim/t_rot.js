// v3.17 회전 시험 — 가로에서 손으로 맞춘 뒤 세로로 돌리기. 나침반 오차: 가로 +10°, 세로 −14.5°(24.5° 차이, 11-24 밤과 비슷). 돌리는 동안 1.2초는 화면 각도만 먼저 바뀐다
const {chromium}=require('playwright');
const URL=process.env.URL||'http://127.0.0.1:8765/index.html', TAG=process.env.TAG||'new';
(async()=>{
 const b=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']});
 const ctx=await b.newContext({viewport:{width:693,height:320},permissions:['geolocation','camera'],geolocation:{latitude:37.552257,longitude:127.032197,accuracy:8},hasTouch:true,isMobile:true});
 const p=await ctx.newPage(); const errs=[]; p.on('pageerror',e=>errs.push('ERR '+e.message));
 await p.addInitScript(()=>{ localStorage.removeItem('aiUrl'); localStorage.removeItem('hdgOff'); for(const a of [0,90,180,270]) localStorage.removeItem('hdgOff'+a); });
 await p.goto(URL);
 await p.evaluate(()=>{ window.SCR=90; window.scrAngle=()=>window.SCR; window.kakaoName=()=>'';
  const D2R=Math.PI/180, cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const euler=(H,pt,roll,scr,go)=>{ const h=(H+go)*D2R, f=[Math.sin(h)*Math.cos(pt*D2R),Math.cos(h)*Math.cos(pt*D2R),Math.sin(pt*D2R)];
    let sr=[Math.cos(h),-Math.sin(h),0], su=cross(f.map(x=>-x),sr); const c=Math.cos(scr*D2R), s=Math.sin(scr*D2R), xd=sr.map((x,i)=>x*c+su[i]*s), yd=sr.map((x,i)=>-x*s+su[i]*c), zd=f.map(x=>-x);
    const R33=zd[2],R31=xd[2],R32=yd[2],R12=yd[0],R22=yd[1]; let al,be,ga;
    if(R33>0){ al=Math.atan2(-R12,R22); be=Math.asin(R32); ga=Math.atan2(-R31,R33); } else { al=Math.atan2(R12,-R22); be=-Math.asin(R32); be+=(be>=0)?-Math.PI:Math.PI; ga=Math.atan2(R31,-R33); }
    return {alpha:((al/D2R)+360)%360, beta:be/D2R, gamma:ga/D2R}; };
  window.T={H:131.4,PHYS:90,CMP:90,eL:10,eP:-14.5}; let i=0;   // PHYS = 기기 실제 자세, CMP = iOS 나침반이 쓰는 기준(잠깐 따로 논다)
  setInterval(()=>{ i++; const P=window.T, H=P.H+0.2*Math.sin(i/17), e=new Event('deviceorientation'), err=P.CMP===90?P.eL:P.eP;
    Object.assign(e,euler(H,5,0,P.PHYS,77),{absolute:false,webkitCompassHeading:((H+err-P.CMP+8.8)%360+360)%360,webkitCompassAccuracy:10}); dispatchEvent(e); },16); });
 await p.fill('#floor','11'); await p.click('#go');
 await p.waitForFunction(()=>S.M&&S.alphaOff!=null,null,{timeout:30000}).catch(()=>{});
 await p.waitForTimeout(2500);
 const H=async tag=>{ const s=await p.evaluate(()=>({h:+headingOf(camBasis().v).toFixed(1),off:+S.userOff.toFixed(1),hold:S.hold}));
   console.log(`  ${tag.padEnd(34)} 화면 방향 ${s.h}° (참 131.4, 차이 ${(((s.h-131.4)%360+540)%360-180).toFixed(1)}°) · 보정값 ${s.off} · 붙들기 ${s.hold}`); };
 console.log(`== ${TAG}`);
 await H('켠 직후(가로, 나침반 +10°)');
 await p.evaluate(()=>{ const B=camBasis(); S.userOff+=wrap(131.4-headingOf(B.v)); calibrated(); });   // 손으로 끌어 맞춘 것과 같다
 await p.waitForTimeout(3000); await H('가로에서 손으로 맞춘 뒤');
 await p.evaluate(()=>{ window.SCR=0; window.T.PHYS=0; }); await p.waitForTimeout(1200);
 await p.evaluate(()=>{ window.T.CMP=0; }); await p.waitForTimeout(4000); await H('세로로 돌리고 4초');
 await p.waitForTimeout(20000); await H('세로로 20초 더');
 await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange'))); await p.waitForTimeout(2500); await H('다른 앱 갔다 옴(세로)');
 await p.evaluate(()=>{ window.SCR=90; window.T.PHYS=90; }); await p.waitForTimeout(1200); await p.evaluate(()=>{ window.T.CMP=90; }); await p.waitForTimeout(4000); await H('다시 가로로(붙들기 없음)');
 console.log('  adj', JSON.stringify(await p.evaluate(()=>S.adj||[])));
 if(errs.length) console.log(errs.slice(0,5).join('\n')); await b.close();
})();
