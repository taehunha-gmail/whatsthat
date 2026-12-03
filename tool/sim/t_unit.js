// v3.18 계산 단위 시험 — aiFix(방향 맞춤)·visLearn(✓ 자리 배우기)에 정해 둔 가짜 AI 답을 넣는다
const {chromium}=require('playwright');
(async()=>{
 const b=await chromium.launch(); const p=await b.newPage({viewport:{width:693,height:320}});
 const errs=[]; p.on('pageerror',e=>errs.push('ERR '+e.message));
 await p.goto(process.env.URL||'http://127.0.0.1:8765/index.html');
 // ── aiFix: [d(°), 무게(사방 후보 높이), 확신도, 거리 m]
 const fix=[
  ['원형: 179·−179·178', true, false, [[179,1],[-179,1],[178,1]], {}],
  ['11-23: 롯데150(×3.4)·아크로148(×1.9) vs 아파트 −166·−163', true, true, [[150,4,0.85],[148,2,0.95],[-166,1,0.9],[-163,1,0.88]], {}],
  ['같은 무게 2 대 2', true, true, [[150,1],[148,1],[-166,1],[-163,1]], {}],
  ['🔍 화면 쪽 하나 +5°', false, false, [[5,0]], {}],
  ['🔍 사방 하나 +100°', true, false, [[100,1]], {}],
  ['자동 화면 쪽 2.1·2.5·(87은 45° 넘어 뺌)', false, true, [[2.1,0],[2.5,0],[87,0]], {}],
  ['자동 화면 쪽 17.9·34.4·19.7·−26.8', false, true, [[17.9,0],[34.4,0],[19.7,0],[-26.8,0]], {}],
  ['자동 사방 하나뿐 +150', true, true, [[150,4]], {}],
  ['v3.18 가까운(0.1 km) 둘만 −14·−15', false, true, [[-14,0,0.9,100],[-15,0,0.9,90]], {}],
  ['v3.18 가까운 둘 + 먼 둘(0°)', false, true, [[-14,0,0.9,100],[-15,0,0.9,90],[0.2,0,0.9,1200],[-0.3,0,0.9,1900]], {}],
  ['v3.18 보임 확인: 먼 둘만 −13·−14(셋 필요)', false, true, [[-13,0,0.9,1900],[-14,0,0.9,1300]], {tag:'vis',minIn:3,bigMinIn:3,minMove:1.5,maxMove:45}],
  ['v3.18 보임 확인: 먼 셋 −30·−31·−29', false, true, [[-30,0,0.9,1900],[-31,0,0.9,1300],[-29,0,0.9,7600]], {tag:'vis',minIn:3,bigMinIn:3,minMove:1.5,maxMove:45}],
 ];
 console.log('── aiFix');
 for(const [name,ring,auto,ds,o] of fix){
  const r=await p.evaluate(([ring,auto,ds,o])=>{
    S.ep=1; S.userOff=0; S.alphaOff=0; S.cmpOff=0; S.lastFix=null; S.adj=[]; S.dragT=0;
    const W=693,H=320,f=523.5,k=1,h=100,cx=W/2, xOf=a=>cx+f*Math.tan(a*Math.PI/180), cands=[], labels=[];
    ds.forEach(([d,w,conf,dist],i)=>{ const ai=-20+i*8, key='c'+i;
      if(ring&&w) cands.push({key,name:key,az:((h+ai-d)%360+360)%360,w,dist:dist??1000,out:true});
      else cands.push({key,name:key,x:xOf(ai-d),y:100,dist:dist??1000});
      labels.push({key,name:key,x:xOf(ai),y:100,conf:conf??0.9}); });
    const q={ep:1,off0:0,aOff0:0,k,W,H,f,h,ring,res:{labels,how:'test'},cands,byKey:new Map(cands.map(c=>[c.key,c])),byName:new Map(cands.map(c=>[c.name,c]))};
    const msg=aiFix(q,auto,o); return {msg,fix:S.lastFix==null?null:+S.lastFix.toFixed(1),why:S.fixWhy};
  },[ring,auto,ds,o]);
  console.log('  '+name.padEnd(46), JSON.stringify(r));
 }
 // ── visLearn: 12-03 집 장면(방향 109.3°, 화면 693×320). 후보의 지도 자리 x 와 AI 가 짚은 자리 x
 const W=693, cx=346.5, f=523.5, A=x=>Math.atan((x-cx)/f)*180/Math.PI;
 const C=[['트리마제',697,1880],['대림아파트',238,100],['한화 갤러리아 포레스트 타워',532,1170],['아크로 서울포레스트',568,1340],['롯데월드타워',497,7630]];
 const vl=[
  ['12-03 그대로: 트리마제→갤러리아 자리, 대림→왼쪽 앞 건물', {'트리마제':533,'대림아파트':80}],
  ['방향 맞음 + 트리마제만 엉뚱', {'한화 갤러리아 포레스트 타워':533,'아크로 서울포레스트':569,'롯데월드타워':498,'트리마제':533}],
  ['방향 10° 틀림(AI 는 맞게 짚음)', Object.fromEntries(C.filter(c=>c[1]<690).map(([n,x])=>[n,cx+f*Math.tan(Math.atan((x-cx)/f)+10*Math.PI/180)]))],
 ];
 console.log('── visLearn (✓ 자리 배우기)');
 for(const [name,ans] of vl){
  const r=await p.evaluate(([C,ans])=>{
    VIS.m.clear(); S.ep=1; S.userOff=0; S.alphaOff=0;
    const cands=C.map(([n,x,dist])=>({key:n,name:n,x,y:150,dist,vr:0,vre:0}));
    const labels=Object.entries(ans).map(([n,x])=>({key:n,name:n,x,y:144,conf:0.9}));
    const q={ep:1,off0:0,aOff0:0,k:1,W:693,H:320,f:523.5,h:109.3,res:{labels,view:'open',how:'test'},cands,byKey:new Map(cands.map(c=>[c.key,c])),byName:new Map(cands.map(c=>[c.name,c]))};
    const v=visLearn(q); return {v,seen:[...VIS.m].filter(([k,e])=>e.s==='seen').map(([k,e])=>k+' '+e.d.toFixed(1)+'°'),hidden:[...VIS.m].filter(([k,e])=>e.s==='hidden').map(([k])=>k)};
  },[C,ans]);
  console.log('  '+name.padEnd(46), JSON.stringify(r));
 }
 if(errs.length) console.log(errs.join('\n')); await b.close();
})();
