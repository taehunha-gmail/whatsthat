'use strict';
/* 저게뭐야? v4.0 — 실시간 카메라에 보이는 건물·산 이름표
   v4.0(2026-12-24) 화면을 새로 만들었다: 시작 그림, 이름표, 나침반 눈금, 건물 카드, 두 손가락 확대, 카메라 없이 둘러보기(tour.js·scene.js).
   방향·나침반·AI 판단은 v3.19 그대로다. 이 파일에서 바뀐 곳에는 v4.0 이라고 적어 두었다.
   데이터: OpenStreetMap(수도권은 정적 타일 data/, 밖은 Overpass) · 국토교통부 GIS건물통합정보(서울 층수·높이, v3.8) · AWS terrain tiles · 카카오 지도 SDK(건물명) */
const VER='4.0';
const KAKAO_JS='a4bfdb25e1f0c9bf07c07032b4457773';
const DECL=-8.8;               // 서울 자편각(°, 서쪽) — iOS 나침반은 자북 기준
const $=id=>document.getElementById(id);
const S={lat:null,lon:null,acc:null,ground:0,eye:0,floor:1,blds:[],peaks:[],areas:[],
  M:null,alphaOff:null,cmpOff:null,cmpAcc:null,hold:false,userOff:+(localStorage.getItem('hdgOff'+scrAngle())??localStorage.hdgOff??0),
  fov:+(localStorage.fov2||67),maxLabels:+(localStorage.maxLabels2||0),showPeaks:localStorage.peaks!=='0',zoom:1,loading:false,loadedAt:null,labels:[],dots:[],shown:new Set(),pop:null,simple:localStorage.simple!=='0',names:new Map()};

/* ---------- 기하 ---------- */
const R=6371000, D2R=Math.PI/180;
function bd(lat0,lon0,lat,lon){const y=(lat-lat0)*111320,x=(lon-lon0)*111320*Math.cos(lat0*D2R);return [((Math.atan2(x,y)/D2R)+360)%360,Math.hypot(x,y)];}
function elev(dh,d){return Math.atan2(dh-d*d*(1-0.13)/(2*R),d)/D2R;}
const wrap=x=>((x%360)+540)%360-180;   // 각도 차이를 −180~180°로
function eulerM(al,be,ga){ // deviceorientation(α·β·γ) → 기기 오른쪽·위·카메라 앞 벡터 9칸(세계: x동 y북 z위, 방위 기준은 아직 임의)
  const A=al*D2R,B=be*D2R,G=ga*D2R,cA=Math.cos(A),sA=Math.sin(A),cB=Math.cos(B),sB=Math.sin(B),cG=Math.cos(G),sG=Math.sin(G);
  return [cA*cG-sA*sB*sG, sA*cG+cA*sB*sG, -cB*sG,  -sA*cB, cA*cB, sB,  -(cA*sG+sA*sB*cG), -(sA*sG-cA*sB*cG), -cB*cG];
}
function ortho(M){ // 평활로 살짝 틀어진 세 축을 다시 직각·길이 1로
  const n=i=>{const l=Math.hypot(M[i],M[i+1],M[i+2])||1; M[i]/=l; M[i+1]/=l; M[i+2]/=l;};
  n(6); const d=M[0]*M[6]+M[1]*M[7]+M[2]*M[8]; M[0]-=d*M[6]; M[1]-=d*M[7]; M[2]-=d*M[8]; n(0);
  M[3]=M[1]*M[8]-M[2]*M[7]; M[4]=M[2]*M[6]-M[0]*M[8]; M[5]=M[0]*M[7]-M[1]*M[6];   // 위 = 오른쪽 × 앞
}
function camBasis(){ // 기기 자세(S.M) → 카메라 앞·화면 오른쪽·화면 위 벡터(세계: x동 y북 z위)
  if(!S.M){ if(!S.manual) return null; const h=((S.userOff%360)+360)%360*D2R; // 센서 없음: 수평으로 든 폰, 방향 = 보정값
    return {v:[Math.sin(h),Math.cos(h),0], r:[Math.cos(h),-Math.sin(h),0], u:[0,0,1]}; }
  const t=((S.alphaOff||0)-S.userOff)*D2R, c0=Math.cos(t), s0=Math.sin(t), M=S.M;   // 방위 맞춤: 수직축으로 돌린다(시계 방향 보정 = 반시계 회전 감소)
  const z=i=>[M[i]*c0-M[i+1]*s0, M[i]*s0+M[i+1]*c0, M[i+2]], r=z(0), u=z(3), v=z(6);
  const th=scrAngle()*D2R; if(!th) return {r,u,v};   // 가로로 들면 화면 오른쪽·위가 기기 축과 90° 돈다
  const c=Math.cos(th),s=Math.sin(th);
  return {r:r.map((x,i)=>x*c-u[i]*s), u:r.map((x,i)=>x*s+u[i]*c), v};
}
function scrAngle(){const a=(screen.orientation&&typeof screen.orientation.angle==='number')?screen.orientation.angle:(+window.orientation||0);return ((a%360)+360)%360;}
function headingOf(v){return ((Math.atan2(v[0],v[1])/D2R)+360)%360;}
function rawHeading(){ return headingOf([S.M[6],S.M[7]]); }   // 방위 맞춤(alphaOff) 전의 카메라 방향
let VIEW={W:0,H:0,f:0};
function updateView(){
  const W=innerWidth,H=innerHeight,vid=$('cam');
  const vw=vid.videoWidth||3,vh=vid.videoHeight||4;
  const s=Math.max(W/vw,H/vh);              // object-fit:cover
  // S.fov = 카메라 긴 변 화각(아이폰 기본 광각 ≈ 67°). 세로로 들면 화면 가로 = 짧은 변
  const asp=Math.max(vw,vh)/Math.min(vw,vh); const half=vw<vh?Math.tan(S.fov/2*D2R)/asp:Math.tan(S.fov/2*D2R);
  VIEW={W,H,f:(vw*s/2)/half,vs:s,vw,vh};
  const c=$('overlay'); const dpr=devicePixelRatio||1; c.width=Math.round(W*dpr); c.height=Math.round(H*dpr); c.getContext('2d').setTransform(dpr,0,0,dpr,0,0);
  for(const el of [vid,c]){ el.style.width=W+'px'; el.style.height=H+'px'; }   // v4.0 사파리의 100vh 는 주소창 뒤까지 센 높이라 영상이 계산보다 커지고 이름표가 위아래로 어긋났다 → 보이는 크기로 못 박는다
  zoomUI();
}
function project(B,az,el){
  const t=[Math.cos(el*D2R)*Math.sin(az*D2R),Math.cos(el*D2R)*Math.cos(az*D2R),Math.sin(el*D2R)];
  const z=t[0]*B.v[0]+t[1]*B.v[1]+t[2]*B.v[2]; if(z<=0.02) return null;
  const x=t[0]*B.r[0]+t[1]*B.r[1]+t[2]*B.r[2], y=t[0]*B.u[0]+t[1]*B.u[1]+t[2]*B.u[2];
  return [VIEW.W/2+VIEW.f*x/z, VIEW.H/2-VIEW.f*y/z];
}

/* ---------- 지형(DEM) ---------- */
const DEMZ=13, demTiles=new Map();
function demTile(x,y){
  const k=x+'/'+y; if(demTiles.has(k)) return demTiles.get(k);
  const p=new Promise((ok)=>{const im=new Image(); im.crossOrigin='anonymous';
    im.onload=()=>{const c=document.createElement('canvas');c.width=c.height=256;const g=c.getContext('2d');g.drawImage(im,0,0);ok(g.getImageData(0,0,256,256).data);};
    im.onerror=()=>ok(null); im.src=`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${DEMZ}/${x}/${y}.png`;});
  demTiles.set(k,p); return p;
}
async function ele(lat,lon){
  const n=2**DEMZ, fx=(lon+180)/360*n, fy=(1-Math.asinh(Math.tan(lat*D2R))/Math.PI)/2*n;
  const x=Math.floor(fx),y=Math.floor(fy), d=await demTile(x,y); if(!d) return null;
  const px=Math.min(255,Math.floor((fx-x)*256)),py=Math.min(255,Math.floor((fy-y)*256)),i=(py*256+px)*4;
  return d[i]*256+d[i+1]+d[i+2]/256-32768;
}
// v3.6 지형 — 30 m 격자(SRTM) 는 평지 도심에서 칸마다 ±5~10 m 출렁인다(성수중 12 m·바로 옆 성수고 21 m).
// 9×9 칸(약 130 m) 중앙값으로 고르고, 관측점과의 차이 5 m 까지는 잡음으로 보고 뺀다 — 응봉산 같은 진짜 언덕은 남는다
const demData=new Map();   // 받은 지형 칸(동기 조회용)
function eleSync(lat,lon){
  const n=2**DEMZ, fx=(lon+180)/360*n, fy=(1-Math.asinh(Math.tan(lat*D2R))/Math.PI)/2*n;
  const x=Math.floor(fx),y=Math.floor(fy), d=demData.get(x+'/'+y); if(!d) return null;
  const i=(Math.min(255,Math.floor((fy-y)*256))*256+Math.min(255,Math.floor((fx-x)*256)))*4;
  return d[i]*256+d[i+1]+d[i+2]/256-32768;
}
async function demLoad(lat0,lat1,lon0,lon1){ // 범위 안 지형 칸을 미리 받아 둔다
  const n=2**DEMZ, tx=lon=>Math.floor((lon+180)/360*n), ty=lat=>Math.floor((1-Math.asinh(Math.tan(lat*D2R))/Math.PI)/2*n), q=[];
  for(let x=tx(lon0);x<=tx(lon1);x++) for(let y=ty(lat1);y<=ty(lat0);y++) q.push(demTile(x,y).then(d=>{if(d) demData.set(x+'/'+y,d);}));
  await Promise.all(q);
}
function eleS(lat,lon){
  const st=15.2/111320, sn=15.2/(111320*Math.cos(lat*D2R)), v=[];
  for(let i=-4;i<=4;i++) for(let j=-4;j<=4;j++){ const e=eleSync(lat+i*st,lon+j*sn); if(e!=null) v.push(e); }
  if(!v.length) return null; v.sort((a,b)=>a-b); return v[v.length>>1];
}
const DEM_NOISE=5;
function relGround(g){ const dg=g-S.ground; return S.ground+Math.sign(dg)*Math.max(0,Math.abs(dg)-DEM_NOISE); }

/* ---------- 주변 데이터 ---------- */
const OVERPASS=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
let opIdx=0;
async function overpass(q,label){
  for(let t=0;t<9;t++){
    const url=OVERPASS[(opIdx+t)%OVERPASS.length]; const ac=new AbortController(); const to=setTimeout(()=>ac.abort(),90000);
    try{const r=await fetch(url,{method:'POST',body:'data='+encodeURIComponent(q),headers:{'Content-Type':'application/x-www-form-urlencoded'},signal:ac.signal});
      clearTimeout(to); if(r.ok){const j=await r.json(); if(j.elements){opIdx=(opIdx+t)%OVERPASS.length; return j.elements;}}}catch(e){clearTimeout(to);}
    status(`${label} — 지도 서버 붐빔, 다른 서버로 재시도 ${t+1}/9`); await new Promise(z=>setTimeout(z,1500+1500*t));
  }
  throw new Error('지도 서버 응답 없음');
}
/* 정적 타일 — 수도권(37.30~37.80°N·126.65~127.35°E)은 공개 Overpass 없이 이 사이트의 data/ 에서 받는다
   (2026-11-02: 공개 서버 3곳이 모두 «at capacity»·무응답이라 이름표 0개) */
const TILE='./data/'; let META=null;
async function getJSON(u){const r=await fetch(u); if(!r.ok) throw new Error(r.status); return r.json();}
async function tileEls(lat,lon){
  S.fromTile=false;
  try{META=META||await getJSON(TILE+'meta.json');}catch(e){return null;}
  const [a0,a1,o0,o1]=META.bbox; if(lat<a0+0.015||lat>a1-0.015||lon<o0+0.02||lon>o1-0.02) return null;
  status('건물 데이터 받는 중…');
  const R=1500, dla=R/111320, dlo=R/(111320*Math.cos(lat*D2R)), keys=[];
  for(let a=Math.floor((lat-dla)*100);a<=Math.floor((lat+dla)*100);a++) for(let o=Math.floor((lon-dlo)*100);o<=Math.floor((lon+dlo)*100);o++) keys.push([a,o]);
  const els=[], kid=g=>g[0].lat.toFixed(4)+','+g[0].lon.toFixed(4);
  const tg=(n,lv,h,apt)=>{const t={building:apt?'apartments':'yes'}; if(n)t.name=n; if(lv)t['building:levels']=String(lv); if(h)t.height=String(h); return t;};
  const [cs,tall,pk]=await Promise.all([Promise.all(keys.map(([a,o])=>getJSON(`${TILE}t/${a}_${o}.json`).then(c=>[a,o,c]).catch(()=>null))),
    (async()=>{const T=[],dl=9000/111320,dn=9000/(111320*Math.cos(lat*D2R)),q=[];
      for(let a=Math.floor((lat-dl)*10);a<=Math.floor((lat+dl)*10);a++) for(let o=Math.floor((lon-dn)*10);o<=Math.floor((lon+dn)*10);o++) q.push(getJSON(`${TILE}tall/${a}_${o}.json`).then(v=>T.push(...v)).catch(()=>0));
      await Promise.all(q); return T;})(), getJSON(TILE+'peaks.json').catch(()=>[])]);
  for(const x of cs){ if(!x) continue; const [a,o,c]=x;
    const geo=f=>{const g=[];for(let i=0;i<f.length;i+=2)g.push({lat:a/100+f[i]/1e5,lon:o/100+f[i+1]/1e5});return g;};
    for(const [n,lv,h,apt,f] of c.b){const g=geo(f), d=bd(lat,lon,g[0].lat,g[0].lon)[1]; if(d>600&&!(n&&d<1500)) continue; els.push({type:'way',id:kid(g),tags:tg(n,lv,h,apt),geometry:g});}
    for(const [n,f] of c.r){const g=geo(f); els.push({type:'way',id:'r'+kid(g),tags:{landuse:'residential',name:n},geometry:g});}
  }
  for(const [n,lv,h,apt,p] of tall){ const dd=bd(lat,lon,p[0][0],p[0][1])[1]; if(dd>9000||dd<600||(n&&dd<1500)) continue;   // v3.8 가까운 건 t/ 타일에 이미 있다(겹침 방지)
  const g=p.map(([la,lo])=>({lat:la,lon:lo})); els.push({type:'way',id:kid(g),tags:tg(n,lv,h,apt),geometry:g});}
  for(const [n,la,lo,e] of pk){ if(bd(lat,lon,la,lo)[1]<20000) els.push({type:'node',id:n+la,lat:la,lon:lo,tags:{natural:'peak',name:n,ele:String(e)}}); }
  S.fromTile=true; return els;
}
/* 폰 안 저장소(IndexedDB) — 동네 데이터 재사용 */
function idb(){return new Promise((ok,no)=>{const r=indexedDB.open('whatsthat',1);r.onupgradeneeded=()=>r.result.createObjectStore('area');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}
async function cacheGet(k){try{const db=await idb();return await new Promise(ok=>{const q=db.transaction('area').objectStore('area').get(k);q.onsuccess=()=>ok(q.result);q.onerror=()=>ok(null);});}catch(e){return null;}}
async function cachePut(k,v){try{const db=await idb();db.transaction('area','readwrite').objectStore('area').put(v,k);}catch(e){}}
function ht(t,def){for(const k of ['height','building:height']){const v=parseFloat(t[k]);if(v>0)return v;} const l=parseFloat(t['building:levels']); return l>0?l*3:def;}
async function loadArea(){
  if(S.loading) return; S.loading=true;
  const {lat,lon}=S; const key=`v2:${lat.toFixed(3)},${lon.toFixed(3)}`;   // 약 100 m 칸
  try{
    let els=await tileEls(lat,lon);
    if(els) status(`우리 서버 건물 데이터 (${els.length}개)`);
    else els=await cacheGet(key);
    if(els){ if(!S.fromTile) status('저장된 동네 데이터 사용'); }
    else{
      const qs=[
        // 도심(광화문 등)은 1 km 전부·9 km 높이 있는 전부가 2~14 MB·40 초 넘게 걸려 늘 끊겼다 → 가까운 건 600 m, 먼 건 60 m·20층 이상만
        ['가까운 건물 1/3',`[out:json][timeout:80];way["building"](around:600,${lat},${lon});out geom tags;`],
        ['먼 고층 2/3',`[out:json][timeout:80];(way["building"]["name"](around:1500,${lat},${lon});way["building"]["height"~"^([6-9][0-9]|[1-9][0-9][0-9])([.][0-9]+)?( m)?$"](around:9000,${lat},${lon});way["building"]["building:levels"~"^([2-9][0-9]|1[0-9][0-9])$"](around:9000,${lat},${lon}););out geom tags;`],
        ['단지·산 3/3',`[out:json][timeout:80];(way["landuse"="residential"]["name"](around:1500,${lat},${lon});node["natural"="peak"]["name"](around:20000,${lat},${lon}););out geom tags;`]];
      els=[];
      for(const [lb,q] of qs){ status(lb+' 받는 중…'); els=els.concat(await overpass(q,lb)); }
      cachePut(key,els);
    }
    { const dl=10000/111320, dn=10000/(111320*Math.cos(lat*D2R)); await demLoad(lat-dl,lat+dl,lon-dn,lon+dn); }
    S.ground=eleS(lat,lon)??0; S.eye=S.ground+(S.floor-1)*2.8+1.5;
    const blds=[],areas=[],peaks=[]; const seen=new Set();
    for(const e of els){
      if(seen.has(e.type+e.id)) continue; seen.add(e.type+e.id);
      const t=e.tags||{};
      if(t.natural==='peak'){const top=parseFloat(t.ele); if(top>0){const [a,d]=bd(lat,lon,e.lat,e.lon);peaks.push({name:t.name,az:a,d,top});} continue;}
      const g=e.geometry; if(!g||g.length<3) continue;
      if(t.landuse==='residential'){areas.push({name:t.name,poly:g.map(p=>[p.lat,p.lon])}); continue;}
      const cl=g.reduce((s,p)=>s+p.lat,0)/g.length, cn=g.reduce((s,p)=>s+p.lon,0)/g.length;
      const [a,d]=bd(lat,lon,cl,cn);
      // v3.6 골목에서는 바로 옆 벽이 시야를 다 가린다 — 가까운 건물도 가림에 넣는다(이름표는 40 m 밖만).
      // 내가 그 건물 안이면(실내·GPS 오차) 빼고, 2층 이상 실내면 25 m 안 건물도 뺀다
      const poly=g.map(p=>[p.lat,p.lon]); if(inside(lat,lon,poly)) continue; if(S.floor>1&&d<25) continue;
      const h=ht(t,t.building==='apartments'?45:10);
      const pts=(d<150?dense(g,3):g).map(p=>bd(lat,lon,p.lat,p.lon));
      blds.push({id:e.id,t,c:[cl,cn],az:a,d,h,pts,ar:d<60?180:pts.reduce((m,p)=>Math.max(m,Math.abs(wrap(p[0]-a))),0)});   // v4.0 ar = 벌어진 각도의 반(°) — 화면 밖 건물을 계산 앞에서 거른다
    }
    status(`지형 높이 계산 중… (${blds.length}동)`);
    for(const b of blds){const g=eleS(b.c[0],b.c[1]); b.ground=g==null?S.ground:relGround(g);}
    blds.sort((a,b)=>b.d-a.d); blds.forEach((b,i)=>b.key=i+1);
    S.blds=blds; S.areas=areas; S.peaks=peaks; S.loadedAt=[lat,lon];
    status(`눈높이 해발 ${Math.round(S.eye)} m`);
  }catch(e){status('지도 서버가 계속 붐벼요 — 잠시 뒤 ⚙︎ → 다시 불러오기');}
  S.loading=false;
}
function dense(g,step){ // 가까운 건물은 변을 3 m 마다 쪼갠다 — 옆으로 지나가는 벽이 화면 가장자리까지 이어지게
  const o=[]; for(let i=0;i<g.length;i++){const p=g[i],q=g[(i+1)%g.length]; const L=Math.hypot((q.lat-p.lat)*111320,(q.lon-p.lon)*88300), n=Math.max(1,Math.ceil(L/step));
    for(let k=0;k<n;k++) o.push({lat:p.lat+(q.lat-p.lat)*k/n,lon:p.lon+(q.lon-p.lon)*k/n});} return o; }
function inside(lat,lon,poly){let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const[yi,xi]=poly[i],[yj,xj]=poly[j];if((yi>lat)!==(yj>lat)&&lon<(xj-xi)*(lat-yi)/(yj-yi+1e-12)+xi)c=!c;}return c;}
const BAD=/^([A-Z]동?|[A-Z]-?\d{3}동?|[\d;,~\s-]+동?|제?\d+동|.*\d+동|[가-힣]?\d+[동호]?|.*[?？\uFFFD]{2,}.*|[^0-9A-Za-z가-힣一-龥]+|\(?[가나다라마바사아자차카타파하][동호]?\)?|(에이|비|씨|디|이|에프)동|(다세대|다가구|연립|단독|공동)?\s?주택(\s*\(.*\))?(\s*.{1,3}동)?|다가구용?\s?단독주택|근린생활시설.*|상가(동|아파트)?|건물|창고동?|아파트|오피스텔|업무시설|주건축물.*|[본별신구동서남북]관동?)$/;   // v4.0 «C동»·«E101»·«102;101»·깨진 글자, 그리고 대장에 적힌 «.»·«가동»·«다세대주택»·«본관»도 건물 이름이 아니다(카카오·단지 이름을 찾아 쓴다)
/* v4.0 단지 이름만 남긴다 — «서울숲한신더휴 101동»·«아크로서울포레스트 B»·«리첸시아용산A» → 단지 이름.
   예전 규칙은 끝 글자 하나를 무조건 잘라 «D TOWER»가 «D TOWE», «삼성SDS»가 «삼성SD», «타워8»이 «타워»로 나왔다. */
const KEEPNAME=/^(루시아도산208|어반322)$/;
function groupOf(n){ if(KEEPNAME.test(n)) return n;
  const m=n.match(/^(.*\S)\s*\((?:\d+|[A-Z])동\)$/)||n.match(/^(.*\S)\s(?:에이|비|씨|디|이|에프)동$/)||n.match(/^(.*?)\s*(?:\d+|[A-Z])동$/)||n.match(/^(.*\S)\s+[A-Z](?:\d{3})?$/)||n.match(/^(.*[가-힣])[A-F]$/)||n.match(/^(.*[가-힣])\s*[1-3](?:0[1-9]|[12]\d)$/);
  const g=m?m[1].trim():''; return g.length>1?g:n; }
const km=d=>d<950?`${Math.max(10,Math.round(d/10)*10)} m`:`${(d/1000).toFixed(1)} km`;   // v4.0 «0.3 km» 대신 «300 m»

/* ---------- 카카오 건물명 ---------- */
let geocoder=null; const kq=[]; let kBusy=false;
let kAsk=Infinity;   // v4.0 카카오를 부른 때
function initKakao(){ kAsk=performance.now();
  const s=document.createElement('script'); s.src=`https://dapi.kakao.com/v2/maps/sdk.js?appkey=${KAKAO_JS}&libraries=services&autoload=false`;
  s.onload=()=>kakao.maps.load(()=>{geocoder=new kakao.maps.services.Geocoder();}); document.head.appendChild(s);
}
function kakaoName(b){
  if(S.names.has(b.id)) return S.names.get(b.id);
  S.names.set(b.id,undefined); kq.push(b); pumpK(); return undefined;
}
function pumpK(){
  if(kBusy||!geocoder||!kq.length) return; kBusy=true; const b=kq.shift();
  geocoder.coord2Address(b.c[1],b.c[0],(res,st)=>{
    let n=''; if(st===kakao.maps.services.Status.OK&&res[0]) n=((res[0].road_address||{}).building_name||'').trim();
    S.names.set(b.id,n); kBusy=false; setTimeout(pumpK,120);
  });
}
/* 지도에 적힌 이름이 틀렸거나 옛 이름·대장 이름인 곳. 라이티움은 갤러리아 포레 지하 전시장인데 45층 건물 이름으로 올라 있다.
   v4.0 지금 부르는 이름으로 더 맞췄다(2026-12 확인: 동부금융센터→DB금융센터, 전경련회관→FKI타워, 하나금융투자→하나증권) */
const NAMEFIX={'더서울라이티움':'갤러리아 포레','한화 갤러리아 포레스트 타워':'갤러리아 포레','동부금융센터':'DB금융센터','전경련회관':'FKI타워','에프케이아이타워':'FKI타워','하나금융투자빌딩':'하나증권빌딩',
  'ASEM 및 한국종합무역센타단지':'한국종합무역센터','롯데호텔 및 백화점':'롯데호텔 서울','롯데호텔서울':'롯데호텔 서울','미래에셋 센터원(Mirae Asset CENTER1)':'미래에셋 센터원','미래에셋센터원빌딩':'미래에셋 센터원','FERRUM TOWER':'페럼타워','NH금융타워(타워2)':'NH금융타워',
  '서울 국제금융 센터':'서울국제금융센터(IFC)','One IFC':'서울국제금융센터(IFC)','Two IFC':'서울국제금융센터(IFC)','Three IFC':'서울국제금융센터(IFC)','SKT 타워':'SK T타워','SK T-타워':'SK T타워','Hyundai 41 Tower':'현대41타워','테크노마트':'강변테크노마트','MEA Seoul':'여의도메리어트파크센터','Conrad Seoul':'콘래드 서울','Pienpolus':'피엔폴루스',
  '구의동 589-10  구의아크로리버':'구의아크로리버','하월곡동 46-73 판매시설 (코웨이주식회사)':'코업스타클래스','코업스타클래스 주상복합':'코업스타클래스'};
// 이름만으로는 어디인지 모르는 곳 — 그 자리(약 150 m 안)에서만 바꾼다
const SPOTFIX=[[/^(이스트|웨스트|사우스)윙$/,37.5182,127.0590,'삼성동 아이파크'],[/^(이스트|웨스트)타워$/,37.5034,127.0411,'센터필드'],[/^하나증권빌딩$/,37.5220,126.9228,'TP타워'],[/^ASEM/,37.5133,127.0594,'아셈타워'],[/^롯데백화점$/,37.5644,126.9819,'롯데호텔 서울']];
const fixName=(n,la,lo)=>{ if(!n||!/[0-9A-Za-z가-힣一-龥]/.test(n)) return ''; for(const [re,a,o,v] of SPOTFIX) if(re.test(n)&&Math.abs(la-a)<.0015&&Math.abs(lo-o)<.0018) return v; return NAMEFIX[n]||n; };
function labelOf(b){
  let n=fixName((b.t.name||'').trim(),b.c[0],b.c[1]);
  if(n&&!BAD.test(n)) return n;
  let k=kakaoName(b);
  if(k){ if(/\d+동$/.test(k)&&n&&/^\d+동?$/.test(n)) k=k.replace(/\s*\d+동$/,''); const dong=n&&/^\d+동?$/.test(n)?(n.endsWith('동')?n:n+'동'):''; return (k+(dong&&!k.includes(dong)?' '+dong:'')).trim(); }
  if(k===undefined&&(geocoder||performance.now()-kAsk<6000)) return null;   // 아직 묻는 중 · v4.0 6초가 지나도 카카오를 못 불러오면 단지 이름이라도 쓴다
  for(const a of S.areas) if(inside(b.c[0],b.c[1],a.poly)) return a.name+(n?' '+n:'');
  const g=groupOf(n); if(g!==n&&/[가-힣]{2}/.test(g)&&!BAD.test(g)) return n;   // v4.0 «홍실아파트5동»처럼 지도에 단지 이름이 있으면 쓴다(카카오·단지 자료에 없으면 이름이 비던 곳)
  return null;
}

/* ---------- 가림 계산(작은 캔버스에 화가 알고리즘) ---------- */
const occ=document.createElement('canvas'); const og=occ.getContext('2d',{willReadFrequently:true});
function hull(P){P.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);const lo=[],up=[];
  for(const p of P){while(lo.length>=2&&cr(lo[lo.length-2],lo[lo.length-1],p)<=0)lo.pop();lo.push(p);}
  for(let i=P.length-1;i>=0;i--){const p=P[i];while(up.length>=2&&cr(up[up.length-2],up[up.length-1],p)<=0)up.pop();up.push(p);}
  return lo.slice(0,-1).concat(up.slice(0,-1));}
function compute(){
  const B=camBasis(); if(!B||!S.blds.length) return;
  // v4.0 두 손가락으로 키웠으면(Z) 보이는 만큼만 더 촘촘히 계산한다 — 멀어서 안 나오던 건물도 이름이 나온다.
  //  이름표 자리(x·y)는 늘 «키우기 전» 화면 기준이다. 그래서 방향 맞춤과 AI 는 키운 줄 모르고 예전 그대로 돈다
  const Z=S.zoom||1, X0=VIEW.W/2*(1-1/Z), Y0=VIEW.H/2*(1-1/Z);
  const s0=200/VIEW.W, sc=s0*Z, w=200, h=Math.round(VIEW.H*s0); occ.width=w; occ.height=h; og.clearRect(0,0,w,h);
  // v4.0 화면 밖 건물 거르기 — 화면 귀퉁이까지의 각도로 재므로 결과는 같고 계산만 준다
  const hd=headingOf(B.v), ta=Math.hypot(VIEW.W,VIEW.H)/2/VIEW.f/Z, sa=ta/Math.hypot(1,ta), cp=Math.hypot(B.v[0],B.v[1]), lim=sa<cp*0.98?Math.asin(sa/cp)/D2R+2:360;
  const shapes=new Map();
  for(const b of S.blds){ if(b.ar!=null&&Math.abs(wrap(b.az-hd))>lim+b.ar) continue;
    const P=[]; for(const [a,d] of b.pts){ for(const z of [b.ground,b.ground+b.h]){ const p=project(B,a,elev(z-S.eye,Math.max(d,1))); if(p) P.push([(p[0]-X0)*sc,(p[1]-Y0)*sc]); } }
    if(P.length<3) continue; const H_=hull(P); if(H_.length<3) continue;
    let minx=1e9,maxx=-1e9,miny=1e9,maxy=-1e9; for(const[x,y]of H_){minx=Math.min(minx,x);maxx=Math.max(maxx,x);miny=Math.min(miny,y);maxy=Math.max(maxy,y);}
    if(maxx<0||minx>w||maxy<0||miny>h) continue;
    og.fillStyle=`rgb(${b.key&255},${(b.key>>8)&255},${(b.key>>16)&255})`; og.beginPath(); H_.forEach(([x,y],i)=>i?og.lineTo(x,y):og.moveTo(x,y)); og.closePath(); og.fill();
    b.bb=[minx-1,maxx+1,miny-1,maxy+1]; shapes.set(b.key,b);
  }
  const data=og.getImageData(0,0,w,h).data; const cnt=new Map(), sx=new Map(), top=new Map();
  for(let y=0;y<h;y+=1)for(let x=0;x<w;x+=1){const i=(y*w+x)*4; if(data[i+3]<250) continue; const k=data[i]|(data[i+1]<<8)|(data[i+2]<<16); const b=shapes.get(k); if(!b) continue;
    if(x<b.bb[0]||x>b.bb[1]||y<b.bb[2]||y>b.bb[3]) continue;   // v3.6 경계 섞임 색 = 엉뚱한 건물 번호 → 제 윤곽 밖이면 버린다
    cnt.set(k,(cnt.get(k)||0)+1); (sx.get(k)||sx.set(k,[]).get(k)).push(x); if(!top.has(k)||y<top.get(k)) top.set(k,y);}
  const vis=[...cnt.entries()].filter(([k,n])=>n>=3).sort((a,b)=>b[1]-a[1]);   // 새로 뜨려면 6칸, 떠 있던 것은 3칸까지 봐준다(아래) — 멀고 가는 탑(롯데타워)이 손떨림에 깜빡이지 않게(v3.10)
  // v3.5 간단 모드 — 같은 단지는 한 이름표, 기본 5개(고층·가운데 우선)·나머지는 점(톡 누르면 이름)
  const cand=new Map(), visHide=visOn(), visDim=visHide;   // v3.14 눈에 보이는 건물만(AI 확인) · v3.15 AI가 안 될 때도 확인 전은 흐리게(예전엔 진하게 돌아가 방 벽에도 진한 이름표가 떴다)
  for(const [k,n] of vis){
    const b=shapes.get(k); if(b.d<40) continue;
    const name=labelOf(b); if(!name) continue;
    const grp=groupOf(name);   // «서울숲한신더휴 101동»·«아크로서울포레스트 B» → 단지 이름
    if(n<6&&!S.shown.has(grp)) continue;
    const vv=visHide?VIS.m.get(grp):null; if(vv&&vv.s==='hidden') continue;   // AI가 «안 보임»이라 한 건물은 이 자리에서는 빼 둔다
    const c=cand.get(grp); if(c){ if(c.at.every(q=>Math.abs(q[0]-b.c[0])>2e-4||Math.abs(q[1]-b.c[1])>2.5e-4)){ c.n++; c.at.push(b.c); }   // v4.0 두 자료에 겹쳐 든 같은 건물은 한 동으로 센다
      c.area=Math.max(c.area,n); c.h=Math.max(c.h,b.h); continue; }
    const xs=sx.get(k).sort((a,b)=>a-b); const x=xs[xs.length>>1]/sc+X0, y=top.get(k)/sc+Y0+6/Z;
    const lv=parseInt(b.t['building:levels']);
    cand.set(grp,{grp,name,x,y,area:n,n:1,h:b.h,d:b.d,lv,vv,b,at:[b.c]});
  }
  const cx=VIEW.W/2;
  const C=[...cand.values()].map(c=>{
    const ok=c.vv&&c.vv.s==='seen';
    c.vr=0; c.vre=0;   // 지도 자리에서 옮긴 각도(°) — AI에 다시 물을 때 «지도 원래 자리» 기준으로 재려고 기억한다
    if(ok){ const f=VIEW.f, hy=VIEW.H/2, r=visR(c.vv); c.vr=r; c.vre=c.vv.re; c.x=cx+f*Math.tan(Math.max(-1.5,Math.min(1.5,Math.atan((c.x-cx)/f)+r*D2R))); c.y=hy-f*Math.tan(Math.atan((hy-c.y)/f)+c.vv.re*D2R); }   // AI가 본 자리로(지도와 어긋난 만큼 — 방향 오차·GPS 오차·높이 자료 오차)
    const center=1+1.5*Math.max(0,1-Math.abs(c.x-cx)/cx*Z);
    c.score=Math.log2(1+c.area)*(1+c.h/40)*(c.d<300?0.3:1)*center*(S.shown.has(c.grp)?1.3:1)*(ok?1.5:1);   // 1.3 = 깜빡임 방지 · 1.5 = AI가 확인한 건물 먼저
    c.name=c.grp;   // v3.7.2 동 번호는 빼고 단지 이름만(«101동»은 눈으로 보면 된다)
    const more=c.n>1?` · ${c.n}개 동`:(c.lv?` · ${c.lv}층`:(c.h>=60?` · ${Math.round(c.h)} m`:''));
    c.sub=`${(c.d/1000).toFixed(1)} km`+more+(ok?' ✓':'');   // AI 에 보내는 글(예전 그대로)
    c.cap=km(c.d)+more; c.ok=!!ok;                            // v4.0 화면에 적는 글 · 확인된 것은 ✓ 대신 표시로
    c.dim=visDim&&!c.vv;   // 아직 AI가 보지 않은 건물은 흐리게
    return c;}).sort((a,b)=>b.score-a.score);
  // v3.10 한 덩어리로 보이는 것은 이름표 하나 — 화면에서 28 px 안에 붙어 있고 거리도 비슷하면(±25%) 센 쪽만 남기고 나머지는 점으로.
  //  (갤러리아 포레 한 단지에 «한화 갤러리아 포레스트 타워»·«더서울라이티움» 이름표가 겹쳐 쌓였다.) 이미 떠 있던 것은 16 px 까지 봐준다(깜빡임 방지)
  const DUP=[]; { const keep=[], pass=(sh,lim)=>{ for(const c of C){ if(S.shown.has(c.grp)!==sh) continue;
        if(keep.some(k=>Math.abs(k.x-c.x)<lim/Z&&Math.abs(k.d-c.d)<0.25*Math.max(k.d,c.d))) DUP.push(c); else keep.push(c); } };
    pass(true,16); pass(false,28);                 // 떠 있던 것이 먼저 자리를 지키고, 새로 뜨려는 것은 28 px 떨어져야 한다
    C.length=0; C.push(...keep.sort((a,b)=>b.score-a.score)); }
  const cap=labelCap(), dimCap=S.simple?2:3, popOn=S.pop&&S.pop.until>Date.now();   // v3.17 화면 크기에 맞춘 개수 · 확인 전(흐린) 이름표는 3개까지(나머지는 점)
  const lab=c=>({x:c.x,y:c.y,name:c.name,sub:c.sub,cap:c.cap,ok:c.ok,peak:false,key:c.grp,dim:c.dim,vr:c.vr,vre:c.vre,dist:c.d,b:c.b,h:c.h,n:c.n});   // v4.0 카드에 쓸 건물(b)도 같이 든다
  // v3.7 끈끈한 선택 — 한 번 뜬 이름표는 보이는 동안 자리를 지킨다.
  //  · 잠깐 안 보여도 0.8초는 마지막 자리에 둔다  · 다 찼을 때 교체는 «2초 넘게 떠 있던 것 중 가장 약한 것»보다 2배 강할 때만
  const now=Date.now(); S.stick=S.stick||new Map();
  const byKey=new Map(C.map(c=>[c.grp,c])), chosen=[], grace=[];
  for(const [k,st] of S.stick){ const c=byKey.get(k);
    if(c){ st.seen=now; st.lab=lab(c); chosen.push(c); }
    else if(now-st.seen<800) grace.push(st.lab); else S.stick.delete(k); }
  chosen.sort((a,b)=>b.score-a.score); chosen.splice(Math.max(0,cap-grace.length));
  { let k=0; for(let i=0;i<chosen.length;i++) if(chosen[i].dim&&++k>dimCap){ S.stick.delete(chosen[i].grp); chosen.splice(i--,1); } }
  for(const c of C){ if(chosen.includes(c)) continue;
    if(c.dim&&chosen.filter(x=>x.dim).length>=dimCap&&!(popOn&&S.pop.key===c.grp)) continue;
    if(chosen.length+grace.length<cap||(popOn&&S.pop.key===c.grp)){ chosen.push(c); continue; }
    let wi=-1,ws=1e9; chosen.forEach((x,i)=>{const st=S.stick.get(x.grp); if(st&&now-st.t0>2000&&x.score<ws){ws=x.score;wi=i;}});
    if(wi>=0&&c.score>2*ws){ S.stick.delete(chosen[wi].grp); chosen[wi]=c; } }
  for(const c of chosen) if(!S.stick.has(c.grp)) S.stick.set(c.grp,{t0:now,seen:now,lab:lab(c)});   // v3.10 lab 을 비워 두면 바로 다음 계산에서 빠질 때 null 이 이름표 목록에 섞여 계산이 멈췄다
  const L=chosen.map(lab).concat(grace.filter(Boolean)), dots=[];
  for(const c of DUP){ if(popOn&&S.pop.key===c.grp&&!L.some(l=>l.key===c.grp)) L.push({...lab(c),dim:false}); }   // 겹쳐서 점이 된 것도 톡 하면 이름이 뜬다
  for(const c of C.concat(DUP)){ if(dots.length>=12) break; if(!L.some(l=>l.key===c.grp)) dots.push(lab(c)); }   // 점도 다음 12개까지만
  if(S.showPeaks&&!S.night){ const P=[], seen=new Set();   // v3.17 밤에는 산이 안 보인다 → 산 이름표를 뺀다(11-24 밤: 안 보이는 산 5~6개가 화면을 덮었다)
    for(const p of S.peaks){
      const q=project(B,p.az,elev(p.top-S.eye,p.d)); if(!q) continue; const [x,y]=q; if(x<X0||x>VIEW.W-X0||y<Y0||y>VIEW.H-Y0) continue;
      const ox=Math.floor((x-X0)*sc),oy=Math.floor((y-Y0)*sc),i=(oy*w+ox)*4, pk='⛰'+p.name; S.pkT=S.pkT||new Map();
      if(data[i+3]>0){ if(!(now-(S.pkT.get(pk)||0)<1500)) continue; } else S.pkT.set(pk,now);   // v3.10 건물 모서리에 걸린 봉우리가 깜빡이지 않게 — 가려져도 1.5초는 둔다
      P.push({x,y,name:p.name,sub:`${(p.d/1000).toFixed(1)} km · 해발 ${Math.round(p.top)} m`,cap:`${km(p.d)} · 해발 ${Math.round(p.top)} m`,peak:true,key:'⛰'+p.name,top:p.top,pk:p});
    }
    P.sort((a,b)=>b.top-a.top); const PU0=P.filter(p=>!seen.has(p.name)&&seen.add(p.name)), PU=[];   // 같은 이름 봉우리는 높은 쪽만
    const sh=p=>S.shown.has(p.key)?1:0;
    for(const p of [...PU0].sort((a,b)=>sh(b)-sh(a))){ const lim=(sh(p)?20:34)/Z, j=PU.findIndex(q=>Math.abs(q.x-p.x)<lim&&Math.abs(q.y-p.y)<lim);   // v3.10 같은 산의 두 이름(청계산·망경대)은 하나만 — «…산»을 먼저. 떠 있던 것이 자리를 지킨다(깜빡임 방지)
      if(j<0) PU.push(p); else if(/산$/.test(p.name)&&!/산$/.test(PU[j].name)) PU[j]=p; }
    PU.sort((a,b)=>b.top-a.top);
    const pcap=S.simple||VIEW.W<VIEW.H?2:3; PU.forEach((p,i)=>{ if(i<pcap||popOn&&S.pop.key===p.key) L.push(p); });   // 높은 산 3개(간단·세로 화면은 2개) — 예전엔 «전부»면 보이는 산 모두
  }
  if(visBlockedNow(B)){ L.length=0; dots.length=0; if(!S.blkMsg){ S.blkMsg=1; status('🧱 바깥이 안 보이는 방향이에요 — 창밖을 비춰 보세요'); } } else S.blkMsg=0;   // v3.15 AI가 «실내·벽»이라 한 방향은 이름표를 치운다
  S.labels=L; S.dots=dots.slice(0,S.simple?12:8); S.shown=new Set([...L.map(l=>l.key),...S.dots.map(d=>d.key)]);   // v3.17 «전부»에서도 이름표에 못 든 건물은 점으로(톡 하면 이름) · 점도 «떠 있던 것»으로 쳐 작게 보여도 후보에 남긴다
  S.aiC=C.concat(DUP).slice(0,24).map(c=>({key:c.grp,name:c.name,x:c.x,y:c.y,sub:c.sub,vr:c.vr,vre:c.vre,dist:c.d}));   // v3.17 AI 에 건넬 후보는 화면 표시 수와 따로(최대 20) — 이름표를 줄였더니 자동 맞춤 후보도 줄어 못 맞춘 일(모의 시험)
  if(!S.hinted&&L.some(l=>!l.peak)){ S.hinted=1; if(!S.hold&&!autoOn()) status('이름표가 건물과 어긋나 있으면 화면을 좌우로 끌어 맞추세요'); }   // v3.10 처음 한 번 알려 준다(자동 맞춤이 켜져 있으면 그쪽이 알린다)
  // v3.6 골목: 바로 옆 벽이 화면 대부분이면 «가려 있음»을 알린다(이름표 0개가 고장으로 보이지 않게)
  let near=0; for(const [k,n] of cnt) if(shapes.get(k).d<40) near+=n;
  const blocked=!L.some(l=>!l.peak)&&near>0.35*w*h, hint='가까운 건물에 가려 있어요 — 트인 쪽을 비춰 보세요';
  if(blocked&&S.msg!==hint) status(hint); else if(!blocked&&S.msg===hint) status(`눈높이 해발 ${Math.round(S.eye)} m`);
}
// v3.17 이름표 수는 화면 크기에 맞춘다 — 693×320 가로 8개, 320×650 세로 5개(예전엔 «전부» 14개에 산까지 18개가 겹쳤다). ⚙︎ 에서 정하면 그 수
const scrCap=()=>Math.max(4,Math.floor((VIEW.W||innerWidth)/90)+Math.floor((VIEW.H||innerHeight)/250));
const labelCap=()=>{ const n=S.maxLabels||scrCap(); return S.simple?Math.min(5,Math.max(3,n-1)):Math.max(1,n); };
// v3.17 밤인지 — 카메라 화면 밝기(작게 줄인 그림의 가운데값; 11-24 밤 사진 0.14~0.16, 11-17 밤 실내 0.22, 낮 0.47~0.63)
const lumC=document.createElement('canvas'); lumC.width=24; lumC.height=14; const lumG=lumC.getContext('2d',{willReadFrequently:true});
function lumaTick(){ const v=$('cam'); if(!v.videoWidth||document.hidden) return;
  try{ lumG.drawImage(v,0,0,24,14); const d=lumG.getImageData(0,0,24,14).data, L=[]; for(let i=0;i<d.length;i+=4) L.push((0.299*d[i]+0.587*d[i+1]+0.114*d[i+2])/255);
    L.sort((a,b)=>a-b); S.luma=L[L.length>>1]; if(!S.night&&S.luma<0.24) S.night=true; else if(S.night&&S.luma>0.32) S.night=false; }catch(e){} }
function drawDots(g,D=S.dots){
  for(const l of D){ g.fillStyle='rgba(23,20,54,.5)'; g.beginPath(); g.arc(l.x,l.y,5.6,0,7); g.fill();
    g.fillStyle=l.peak?'#ffd36b':'#fff3e2'; g.beginPath(); g.arc(l.x,l.y,3,0,7); g.fill(); }
}

/* ---------- 그리기 ---------- */
const FONT='-apple-system,"Apple SD Gothic Neo","Pretendard","Malgun Gothic",sans-serif';
// v3.10 자리 잡기 — 상자를 점 바로 위 가운데뿐 아니라 왼쪽·오른쪽으로도 비켜 놓는다(선은 늘 점에서 곧게 위로).
//  예전에는 가운데만 써서 건물 서넛이 모이면 이름표가 탑처럼 쌓이고, 선이 남의 글씨를 가로지르고, 화면 가장자리에서 잘렸다(11-15 사진)
function drawLabels(g,L,scale=1,avoid=[]){
  g.textBaseline='top'; S.lift=S.lift||new Map();
  const W=VIEW.W, H=VIEW.H, boxes=avoid.map(r=>[r[0],r[1],r[2],r[3],-1]), dots=[], lines=[], P=[];   // boxes = 이미 놓인 상자·단추(절대 안 겹침) · dots = 남의 점 · lines = 남의 선(되도록 안 겹침)
  L.forEach((l,i)=>dots.push([l.x-6*scale,l.y-6*scale,l.x+6*scale,l.y+6*scale,i]));
  const over=(Q,x0,y0,x1,y1,me,m=2)=>Q.some(q=>q[4]!==me&&!(x1+m<q[0]||x0-m>q[2]||y1+m<q[1]||y0-m>q[3]));   // m = 띄울 틈(px). 음수면 그만큼 겹쳐도 봐준다
  const ups=[],downs=[], upMax=Math.max(80,0.45*H), dnMax=Math.max(44,0.22*H); for(let v=26;v<upMax;v+=18) ups.push(v); for(let v=26;v<dnMax;v+=18) downs.push(-v);   // v3.17 선이 화면 반을 넘게 늘어지지 않게 — 자리가 없으면 안 띄운다(11-24 세로 사진: 맨 아래 상자에서 하늘까지 선이 그어졌다)
  L.forEach((l,i)=>{
    const cmp=!!l.dim, f1=(cmp?13:15)*scale,f2=11*scale, sub=l.cap||l.sub||''; g.font=`700 ${f1}px ${FONT}`; const w1=g.measureText(l.name).width+(l.peak&&!cmp?16*scale:0); g.font=`500 ${f2}px ${FONT}`; const w2=cmp?0:g.measureText(sub).width+(l.ok?16*scale:0);   // v3.17 확인 전(흐린) 이름표는 이름 한 줄만 작게 · v4.0 산 그림·확인 표시 자리
    const bw=Math.max(w1,w2)+(cmp?16:20)*scale, bh=cmp?f1+11*scale:f1+f2+16*scale, s=Math.max(0,bw/2-14*scale);   // s = 옆으로 비킬 때 상자가 움직이는 거리(선이 상자 끝에서 14 px 안쪽에 닿는다)
    let nl=1e9,nr=1e9; for(const o of L){ if(o===l||Math.abs(o.y-l.y)>140*scale) continue; const d=o.x-l.x; if(d>=0) nr=Math.min(nr,d); else nl=Math.min(nl,-d); }
    const near=bw*0.7, sides=nr<near&&nl>=near?[-1,0,1]:nl<near&&nr>=near?[1,0,-1]:[0,-1,1];   // 옆 이름표가 붙어 있는 쪽의 반대편으로 먼저 비킨다
    const yOf=lift=>lift>0?l.y-lift*scale-bh:l.y-lift*scale;      // lift>0 = 점 위로, lift<0 = 점 아래로(건물 꼭대기가 화면 위로 나가 위에 자리가 없을 때)
    // 까다롭기 2 = 남의 점·선을 덮지 않고 내 선도 남의 상자를 지나지 않음 · 1 = 남의 점·선은 덮지 않음(내 선은 남의 상자 뒤로 지나도 됨) · 0 = 상자끼리만 안 겹침
    const fit=(lift,sg,lv,m=2)=>{ const by=yOf(lift), e=m<0?0:4; if(by<e||by+bh>H-e) return null;
      const bx=Math.max(2,Math.min(W-bw-2,l.x-bw/2+sg*s)); if(l.x<bx+8*scale||l.x>bx+bw-8*scale) return null;   // 화면 안으로 당기되, 선은 상자 변 안에 닿아야 한다
      if(over(boxes,bx,by,bx+bw,by+bh,i,m)) return null;
      if(lv>=1&&(over(dots,bx,by,bx+bw,by+bh,i)||over(lines,bx,by,bx+bw,by+bh,i))) return null;
      if(lv>=2){ const y0=lift>0?by+bh+3:l.y+9*scale, y1=lift>0?l.y-9*scale:by-3; if(y1>y0&&over(boxes,l.x-1,y0,l.x+1,y1,i)) return null; }
      return [bx,by]; };
    const prev=S.lift.get(l.key); let pos=null, ch=null;
    if(prev){ pos=fit(prev[0],prev[1],0,-6); if(pos) ch=prev; }                         // v3.7 지난번 자리를 먼저 — 이름표가 튀지 않게(6 px 까지 겹쳐도 그대로 둔다)
    for(const [lv,list] of [[2,ups],[1,ups],[2,downs],[0,ups],[0,downs]]){ if(pos) break;  // 위쪽 깔끔한 자리 → 위쪽(선이 남의 상자 뒤로 지나도 됨) → 아래쪽 → 그래도 없으면 점을 덮더라도
      for(const lift of list){ for(const sg of sides){ pos=fit(lift,sg,lv); if(pos){ ch=[lift,sg]; break; } } if(pos) break; } }
    if(!pos&&prev&&!l.peak&&!l.dim){ ch=prev; pos=[Math.max(2,Math.min(W-bw-2,l.x-bw/2+prev[1]*s)),Math.max(4,yOf(prev[0]))]; if(avoid.some(r=>pos[0]<r[2]&&pos[0]+bw>r[0]&&pos[1]<r[3]&&pos[1]+bh>r[1])) return;
      const t=performance.now(); if(!LOST.has(l.key)) LOST.set(l.key,t); if(t-LOST.get(l.key)>900&&over(boxes,pos[0],pos[1],pos[0]+bw,pos[1]+bh,i,-10)) return; }   // 자리가 없어도 떠 있던 것은 바로 숨기지 않는다(튀지 않게) · v4.0 단추·카드 밑에 깔리거나 0.9초가 지나도 남의 이름표와 10 px 넘게 겹치면 쉰다
    else LOST.delete(l.key);
    if(!pos) return; boxes.push([pos[0],pos[1],pos[0]+bw,pos[1]+bh,i]); lines.push([l.x-1,Math.min(l.y,pos[1]),l.x+1,Math.max(l.y,pos[1]+bh),i]); if(scale===1) S.lift.set(l.key,ch);
    P.push({l,sub,bx:pos[0],by:pos[1],bw,bh,f1,f2,cmp});
  });
  g.lineCap=g.lineJoin='round'; if(scale===1&&avoid.length) S.boxes=P;   // v4.0 이름표를 눌렀을 때 어느 상자인지 찾는다
  for(const {l,by,bh} of P){ g.globalAlpha=l.a==null?1:l.a; const y1=by+bh<l.y?by+bh:by, c=l.peak?'#ffd36b':'#fff3e2';      // 선·점을 먼저 다 그리고
    const ln=()=>{ g.beginPath(); g.moveTo(l.x,l.y); g.lineTo(l.x,y1); g.stroke(); };
    g.strokeStyle='rgba(23,20,54,.42)'; g.lineWidth=3.6*scale; ln();                                                         // v4.0 밝은 하늘에서도 보이게 어두운 테를 먼저
    g.strokeStyle=c; g.lineWidth=1.6*scale; if(l.dim) g.setLineDash([1.5*scale,4*scale]); ln(); g.setLineDash([]);           // 확인 전은 점선
    g.fillStyle='rgba(23,20,54,.5)'; g.beginPath(); g.arc(l.x,l.y,6.4*scale,0,7); g.fill();
    g.fillStyle=l.peak?'#ffd36b':l.dim?'#fff3e2':'#ff9466'; g.strokeStyle='#fff'; g.lineWidth=1.5*scale; g.beginPath(); g.arc(l.x,l.y,3.7*scale,0,7); g.fill(); g.stroke(); }
  for(const {l,sub,bx,by,bw,bh,f1,f2,cmp} of P){ g.globalAlpha=l.a==null?1:l.a;   // 상자·글씨는 그 위에 — 남의 선이 글씨를 가로지르지 않는다
    g.fillStyle=cmp?'rgba(23,20,54,.66)':'rgba(23,20,54,.82)'; g.beginPath(); g.roundRect(bx,by,bw,bh,(cmp?8:10)*scale); g.fill();
    g.strokeStyle=l.hot?'#ffd36b':'rgba(255,243,226,.2)'; g.lineWidth=(l.hot?1.8:1)*scale; g.stroke();
    let tx=bx+(cmp?8:10)*scale; const ty=by+(cmp?5.5:7)*scale;
    if(l.peak&&!cmp){ g.fillStyle='#ffd36b'; g.beginPath(); g.moveTo(tx,ty+f1*.86); g.lineTo(tx+6*scale,ty+f1*.1); g.lineTo(tx+12*scale,ty+f1*.86); g.closePath(); g.fill(); tx+=16*scale; }
    g.fillStyle='#fff'; g.font=`700 ${f1}px ${FONT}`; g.fillText(l.name,tx,ty);
    if(!cmp){ const sy=ty+f1+4*scale; g.fillStyle=l.peak?'#ffe2a6':'#dcd4ee'; g.font=`500 ${f2}px ${FONT}`; g.fillText(sub,bx+10*scale,sy);
      if(l.ok){ const cx=bx+10*scale+g.measureText(sub).width+9*scale, cy=sy+f2*.52; g.strokeStyle='#8fe3b8'; g.lineWidth=1.8*scale; g.beginPath(); g.moveTo(cx-3.6*scale,cy); g.lineTo(cx-.8*scale,cy+2.900*scale); g.lineTo(cx+4.2*scale,cy-3.2*scale); g.stroke(); } } }
  g.globalAlpha=1;
}
// v3.7 화면 이름표 = 목표 위치로 부드럽게 따라가고(30%/프레임), 새로 뜨면 서서히 나타나고, 빠지면 서서히 사라진다
const DISP=new Map(), LOST=new Map();   // LOST = 놓을 자리를 잃은 때(v4.0)
const tier=d=>d.a<0.5?3:d.dim?2:d.peak?1:0;   // v3.17 자리 잡는 순서 — 건물(확인·보통) → 산 → 확인 전 → 사라지는 중. 예전엔 산 이름표가 먼저 자리를 잡아 건물 이름표를 덮었다
function frame(){
  try{ frame1(); }catch(e){ if(!S.frameErr){ S.frameErr=1; status('그리기 오류 — '+String(e.message||e).slice(0,60)); } }   // v3.7.5 한 번 틀려도 그리기를 멈추지 않는다
  requestAnimationFrame(frame);
}
function frame1(){
  { const v=$('cam'); if(v.videoWidth&&(v.videoWidth!==VIEW.vw||v.videoHeight!==VIEW.vh||innerWidth!==VIEW.W||innerHeight!==VIEW.H)) updateView(); }   // v3.8.1 가로·세로 영상 크기가 어긋난 채 남지 않게 매 프레임 확인
  const g=$('overlay').getContext('2d'); g.clearRect(0,0,VIEW.W,VIEW.H); drawDots(g,zoomed(S.dots));
  const live=new Set();
  for(const l of S.labels){ live.add(l.key); let d=DISP.get(l.key);
    if(!d){ d={...l,a:0}; DISP.set(l.key,d); }
    d.x+=(l.x-d.x)*0.3; d.y+=(l.y-d.y)*0.3; d.name=l.name; d.sub=l.sub; d.peak=l.peak; d.dim=l.dim; d.cap=l.cap; d.ok=l.ok; d.b=l.b; d.pk=l.pk; d.h=l.h; d.n=l.n; d.dist=l.dist; d.hot=!!S.card&&S.card===l.key;
    const ta=l.dim?0.75:1; d.a=d.a<ta?Math.min(ta,d.a+0.12):Math.max(ta,d.a-0.06); }   // v3.14 확인 전 = 흐리게(0.45)
  for(const [k,d] of DISP) if(!live.has(k)){ d.a-=0.08; if(d.a<=0){ DISP.delete(k); S.lift&&S.lift.delete(k); } }
  const now=performance.now(); if(!S.avoid||now-S.avoidT>400) avoidNow(now);
  drawLabels(g,zoomed([...DISP.values()].sort((a,b)=>tier(a)-tier(b))),1,S.avoid);
  const B=camBasis(); if(B&&S.tape) drawTape(g,headingOf(B.v),S.tape);
}
function avoidNow(now){ S.avoidT=now;   // 위쪽 알림과 단추·카드는 피해서 놓는다(0.4초마다 자리 확인)
  S.avoid=[$('status'),$('card'),$('zoom'),$('tHint'),$('tBack'),$('tBar'),...document.querySelectorAll('#bar button:not([hidden])')].map(el=>el.getBoundingClientRect()).filter(r=>r.width).map(r=>[r.left-4,r.top-4,r.right+4,r.bottom+4]);
  const t=$('tape').getBoundingClientRect(); S.tape=t.width?[t.left,t.top,t.width,t.height]:null; if(S.tape) S.avoid.push([t.left,t.top-20,t.right,t.bottom+2]); }
function zoomed(L){ // v4.0 키운 화면에서의 자리
  const Z=S.zoom||1; if(Z===1) return L; const cx=VIEW.W/2, cy=VIEW.H/2;
  return L.map(o=>({...o,x:cx+(o.x-cx)*Z,y:cy+(o.y-cy)*Z})).filter(o=>o.x>-10&&o.x<VIEW.W+10&&o.y>-10&&o.y<VIEW.H+10);
}

/* ---------- 센서 ---------- */
function status(s){S.msg=s; drawStatus();}
// v3.19 믿음 표시등 — 🧭 단추 테두리와 상태줄의 점. 초록: 최근(10분 안, 센서 그대로) AI가 건물로 방향을 확인했거나 손으로 맞춤 ·
//  노랑: 나침반만(확인 전) · 빨강: 나침반이 스스로 «불안정»이라 하고 확인 전이거나, AI가 «먼 건물들이 같이 어긋나 있다»고 봤는데 아직 못 고침(1분 반).
//  틀릴 때 티가 나게(«연성 파괴») — 11-26 도심처럼 손으로 맞춰도 여전히 틀린 때, 12-03 처럼 AI가 붐빌 때를 화면만 보고 알 수 있게
function trustState(){ const now=Date.now(), c=S.conf, w=S.warn, cok=!!c&&c.ep===S.ep&&now-c.t<600000;
  if(w&&now-w.t<90000&&!(c&&c.t>w.t)) return 'r';
  if(cok) return 'g';
  return cmpBad()?'r':'y'; }
function trustUI(){ const ts=S.M?trustState():'y', b=$('calib');
  if(b&&b.dataset.t!==ts){ b.dataset.t=ts; b.classList.remove('tg','ty','tr'); b.classList.add('t'+ts); }
  if(S.M&&ts!==S.tsPrev){ if(S.tsPrev) logAdj({k:'trust',s:ts}); S.tsPrev=ts;
    if(ts==='r'&&S.warn&&Date.now()-S.warn.t<2000) status(`🔴 AI가 본 먼 건물들이 같이 ${fmtD(S.warn.d)} 어긋나 있어요 — 이름표가 틀릴 수 있어요(화면을 끌어 맞추거나 🔍)`);
    else if(ts!=='r'&&/^🔴 AI가 본/.test(S.msg||'')) status(ts==='g'?'🟢 방향 확인됨':`눈높이 해발 ${Math.round(S.eye)} m`);   // 풀렸으면 경고 문구를 치운다
    else if(ts!=='g'&&S.msg==='🟢 방향 확인됨') status(`눈높이 해발 ${Math.round(S.eye)} m`); }
  if(S.M&&!cmpBad()&&/^🧭 나침반이 불안정해요/.test(S.msg||'')) status(`눈높이 해발 ${Math.round(S.eye)} m`);   // 나침반이 좋아졌으면 «불안정» 문구도
  if(S.M&&!localStorage.trustHint&&(!autoOn()||AUTO.done)&&!S.aiBusy){ localStorage.trustHint='1'; status('위쪽 점이 방향을 얼마나 믿을지 알려 줍니다 — 초록 확인됨 · 노랑 나침반만 · 빨강 조심'); }   // 처음 한 번
  return ts; }
function drawStatus(){
  const gps=S.lat==null?'📍✗':`📍±${Math.round(S.acc)}m`;
  // 🧭 방향 ±나침반 스스로 매긴 오차 (보정값) 🔒붙드는 중 · ↕ 위로 든 각도 — 찰칵 사진만 보고도 원인을 가릴 수 있게(v3.10)
  const ts=trustUI(), cb=camBasis()||{v:[0,1,0]}; const ori=!S.M?'🧭✗':({g:'🟢',y:'🟡',r:'🔴'}[ts])+`🧭${Math.round(headingOf(cb.v))}°`+(S.cmpAcc>0?`±${Math.round(S.cmpAcc)}`+(cmpBad()?'⚠':''):'')+(Math.abs(S.userOff)>=0.5?`(${S.userOff>0?'+':'−'}${Math.abs(Math.round(S.userOff))})`:'')+(S.hold?'🔒':'')+` ↕${Math.round(Math.asin(Math.max(-1,Math.min(1,cb.v[2])))/D2R)}°`;
  const data=S.blds.length?`🏢${S.blds.length}`:(S.loading?'🏢…':'🏢✗');
  const kk=geocoder?'K✓':'K…';
  const diag=`${gps} ${ori} ${data} ${kk} 🏷${S.labels.length}`; S.stat=diag+(S.msg?` · ${S.msg}`:'');
  // v4.0 화면에는 믿음 점과 방향만 두고, 위 기록 한 줄(S.stat)은 찰칵 사진과 자세히 보기에 쓴다
  const el=$('status'), h=S.M||S.manual?headingOf(cb.v):null, mode=S.lat==null?'w':S.loading&&!S.blds.length?'w':h==null?'w':ts;
  const say=S.lat==null?(S.geoErr||/위치 권한/.test(S.msg||'')?'위치 권한이 없습니다':'위치 찾는 중'):S.loading&&!S.blds.length?'건물 지도 받는 중':h==null?'방향 센서 기다리는 중':!S.M?'손으로 맞춘 방향':({g:'방향 확인됨',y:'나침반 방향',r:'방향 조심'}[ts]);
  const txt=say+(h==null?'':` · ${dirName(h)} ${Math.round(h)%360}°`); if(el.dataset.t!==txt+mode){ el.dataset.t=txt+mode; $('chip').dataset.k=mode; $('chipT').textContent=txt; }
  toastUI(); if(!$('diag').hidden) diagUI();
}
setInterval(()=>{ if(!$('hud').hidden) drawStatus(); },500);
const HOLD_TAU=120;   // 방향을 맞춘 뒤 나침반을 다시 따라가는 빠르기(초) — 자이로는 1분에 1~2°쯤 흐르므로 아주 놓지는 않는다
function onOri(e){
  if(e.alpha==null) return;
  const ios=typeof e.webkitCompassHeading==='number';
  if(e.absolute) S.absSeen=true; else if(S.absSeen&&!ios) return;   // 안드로이드: 절대·상대 두 이벤트가 같이 온다 → 절대만 쓴다
  const now=performance.now(), gap=S.oriT?(now-S.oriT)/1000:0; S.oriT=now;
  if(gap>2){ S.M=null; S.alphaOff=S.cmpOff=null; S.hold=false; S.badHold=false; S.goodT=0; S.ep=(S.ep||0)+1; S.backAt=Date.now(); S.awayMs=gap*1000; logAdj({k:'reset',why:'gap'}); offFresh(); }   // 센서가 끊겼다 다시 오면(앱 전환 등) 기준이 바뀌었을 수 있다 → 나침반부터 다시
  // v3.10 센서 평활은 «회전 행렬»에 건다 — 각도(α·β·γ)를 따로 평활하면 폰을 가로로 들고 지평선 위를 볼 때 β가 +180°↔−180°를 넘나들며
  //  그 사이 0.3초쯤 방향이 ±10°, 기울기가 십수 도 튄다(2026-11-15 모의 실험). 행렬은 그런 끊김이 없다. 세기는 예전과 같다(약 0.2초)
  const N=eulerM(e.alpha,e.beta,e.gamma), M=S.M;
  if(!M||N[6]*M[6]+N[7]*M[7]+N[8]*M[8]<0.9||N[0]*M[0]+N[1]*M[1]+N[2]*M[2]<0.9) S.M=N;   // 처음이거나 한 번에 25° 넘게 돌았으면 그대로 받는다
  else { for(let i=0;i<9;i++) M[i]+=0.25*(N[i]-M[i]); ortho(M); }
  if(ios){ // iOS: 나침반으로 방위 기준을 맞춘다(자북→진북)
    // iOS 나침반은 세로 기준 «기기 위쪽» 방향이다 — 가로로 들면 카메라와 90° 어긋나므로 화면 회전각을 더한다(v3.4)
    const want=(e.webkitCompassHeading+scrAngle()+DECL+720)%360, off=-wrap(want-rawHeading());   // 시계 방향 차이 → 반시계 회전 감소
    if(typeof e.webkitCompassAccuracy==='number') S.cmpAcc=e.webkitCompassAccuracy;
    S.cmpOff = S.cmpOff==null?off:S.cmpOff+0.05*wrap(off-S.cmpOff);            // 나침반이 말하는 값(바로 따라감)
    // v3.10 붙들기 — 방향을 한 번 맞춘 뒤(S.hold)에는 자이로(폰이 실제로 돈 만큼)를 믿고, 나침반은 2분에 걸쳐 천천히만 반영한다.
    //  실내·창가에서는 같은 자리·같은 방향인데도 나침반이 +6°·+9°·+20° 로 날마다 달랐다(11-07·08·15 사진)
    // v3.16 폰이 스스로 «나침반 오차 30° 넘음»이라 하면(11-23 아침 ±89°, 실제로 150° 틀림) 맞춘 뒤에는 나침반을 아예 안 따르고 자이로만 믿는다.
    //  나침반이 다시 믿을 만해지면 2초 뒤(값이 자리 잡은 뒤) 화면은 그대로 두고 기준만 옮겨 적는다 — 틀린 나침반에 맞춰 잰 보정값이 좋아진 나침반에 덧붙지 않게.
    //  (좋아지는 첫 순간에 옮겨 적으면 나침반 값이 아직 움직이는 중이라 덜 옮겨지고, 남은 차이 때문에 붙들기가 풀려 90° 넘게 틀어졌다 — 모의 시험)
    // v3.17 화면이 가로↔세로로 돌면 2.5초 동안은 나침반을 안 따른다 — 도는 동안 iOS 나침반 기준(기기 위쪽/카메라)과 화면 각도가 따로 바뀌어 수십 도 튀고,
    //  그게 3초 넘으면 붙들기가 풀려 «가로에서 맞춘 보정값 + 세로 나침반»이 됐다(11-24 밤: 세로로 돌린 뒤 손으로 +23° 다시 맞춤).
    //  끝나면 붙들기 중이면 화면은 그대로 두고 기준만 새 방향 나침반으로 옮겨 적고(rebase), 아니면 그 화면 방향에서 기억해 둔 보정값을 쓴다
    const sa=scrAngle(); if(S.scrPrev!=null&&sa!==S.scrPrev){ S.rotT=now; logAdj({k:'rot',scr:sa}); } S.scrPrev=sa;
    const rot=!!S.rotT&&now-S.rotT<2500, bad=cmpBad();
    if(S.rotT&&!rot){ S.rotT=0; if(S.hold){ if(!bad&&!S.badHold) rebase('rot'); } else if(!S.away){ S.userOff=offGet(); $('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°'; } }
    if(S.hold&&S.alphaOff!=null){ if(bad){ S.badHold=true; S.goodT=0; } else if(S.badHold){ S.goodT=S.goodT||now; if(now-S.goodT>2000){ S.badHold=false; S.goodT=0; rebase('good'); } } }
    const frozen=rot||S.hold&&(bad||S.badHold);   // 나침반을 안 따르는 동안
    if(S.hold&&!frozen&&Math.abs(wrap(S.cmpOff-S.alphaOff))>40){ S.divT=S.divT||now; if(now-S.divT>3000){ S.hold=false; S.divT=0; logAdj({k:'release',v:+wrap(S.cmpOff-S.alphaOff).toFixed(1)}); } } else S.divT=0;   // 나침반과 40° 넘게 3초 벌어지면 자이로 기준이 바뀐 것 → 놓는다
    const g=frozen?0:S.hold?Math.min(0.05,gap/HOLD_TAU):0.05;
    S.alphaOff = S.alphaOff==null?off:S.alphaOff+g*wrap(off-S.alphaOff);
  } else if(e.absolute){ S.alphaOff=0; }
}
// v3.10 방향을 맞춘 직후(끌기·🔍·🧭)에 부른다 — 보정값을 «지금 나침반 기준»으로 다시 적어 저장하고(장소와 함께), 붙들기를 켠다
function logAdj(o){ (S.adj=S.adj||[]).push({t:Math.round(performance.now()/1000),...o}); if(S.adj.length>20) S.adj.shift(); }   // v3.13 누가(자동·AI·끌기·목록·막대) 얼마나 돌렸나 — 찰칵 진단 기록에 들어간다
function calibrated(src){
  if(src!=='auto'&&typeof AUTO!=='undefined'){ AUTO.refine=false; AUTO.done=true; }   // 손으로(끌기·🔍·🧭) 맞추면 자동 맞춤은 거기서 끝 — 손이 이긴다
  if(!src){ S.dragT=Date.now(); S.conf={t:Date.now(),ep:S.ep,by:'hand'}; S.warn=null; }   // v3.17 손으로(끌기·목록·막대) 맞춘 때 — 30초 동안은 보임 확인이 방향을 건드리지 않는다 · v3.19 손으로 맞춤도 «확인»
  if(S.cmpOff!=null&&S.alphaOff!=null){ S.userOff+=wrap(S.cmpOff-S.alphaOff); S.alphaOff=S.cmpOff; }   // 화면은 그대로, 숫자만 옮겨 적는다
  S.userOff=wrap(S.userOff); S.hold=S.cmpOff!=null; S.away=false;
  offSave();
  $('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°';
}
const cmpBad=()=>S.cmpAcc!=null&&!(S.cmpAcc>=0&&S.cmpAcc<30);   // v3.16 iOS 나침반이 스스로 매긴 오차가 30° 넘거나 «모름(−1)»
function rebase(why){ // v3.16 화면 방향은 그대로, 보정값만 «지금 나침반 기준»으로 옮겨 적는다(calibrated 의 앞부분과 같다)
  if(S.cmpOff==null||S.alphaOff==null) return; const d=wrap(S.cmpOff-S.alphaOff); if(Math.abs(d)<0.5) return;
  S.userOff=wrap(S.userOff+d); S.alphaOff=S.cmpOff; offSave();
  $('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°'; logAdj({k:'rebase',why,v:+d.toFixed(1)});
}
// v3.17 보정값은 화면 방향(세로 0 · 가로 90·270)마다 따로 기억한다 — 11-24 밤 같은 자리에서 가로는 −10°, 세로는 +15° 로 나침반 오차가 24° 달랐다
const offGet=()=>{ const v=localStorage.getItem('hdgOff'+scrAngle()); return +(v??localStorage.hdgOff??0); };
function offFresh(){ S.scrPrev=null; S.rotT=0; if(!S.away){ S.userOff=offGet(); $('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°'; } }   // v3.17 센서를 새로 잡을 때(앱 복귀·끊김) — 회전으로 치지 않고 지금 화면 방향의 보정값으로
function offSave(){ const at=(localStorage.hdgAt||'').split(',').map(Number);
  if(S.lat!=null&&!(at.length===2&&isFinite(at[0])&&isFinite(at[1])&&bd(at[0],at[1],S.lat,S.lon)[1]<=300)) for(const a of [0,90,180,270]) localStorage.removeItem('hdgOff'+a);   // 다른 곳에서 잰 화면 방향별 값은 버린다
  localStorage.hdgOff=S.userOff; localStorage.setItem('hdgOff'+scrAngle(),S.userOff); if(S.lat!=null) localStorage.hdgAt=S.lat.toFixed(5)+','+S.lon.toFixed(5); }
document.addEventListener('visibilitychange',()=>{ if(document.hidden){ S.hidAt=Date.now(); return; }
  S.M=null; S.alphaOff=S.cmpOff=null; S.hold=false; S.badHold=false; S.goodT=0; S.oriT=0; S.ep=(S.ep||0)+1; S.backAt=Date.now(); S.awayMs=S.hidAt?Date.now()-S.hidAt:0; logAdj({k:'reset',why:'back'}); offFresh(); });   // 다른 앱에 갔다 오면 자이로 기준이 바뀔 수 있다 · v3.16 1.5초 뒤(새 센서 값으로) 방향 자동 맞춤을 다시 할지 정한다
function placeCheck(){ // v3.10 나침반 오차는 장소마다 다르다 → 보정한 곳에서 300 m 넘게 벗어나 있으면 보정을 쓰지 않고(0), 돌아오면 다시 쓴다
  const at=(localStorage.hdgAt||'').split(',').map(Number); if(at.length!==2||!isFinite(at[0])||!isFinite(at[1])||S.lat==null) return;
  const far=bd(at[0],at[1],S.lat,S.lon)[1]>300; if(far===!!S.away) return;
  S.away=far; S.hold=false; S.conf=null; S.userOff=far?0:offGet(); logAdj({k:far?'away':'back',off:+S.userOff.toFixed(1)}); $('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°';
}
function err(title,msg,o={}){ $('errT').textContent=title; $('errMsg').innerHTML=msg; $('errOpen').hidden=!o.open; $('errGo').hidden=!!o.noRetry; $('errX').hidden=!o.close; $('errLook').hidden=!!o.close; $('err').hidden=false; }   // v4.0 무엇이 안 됐는지·무엇을 하면 되는지를 나누어 적는다
const INAPP=/KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\/|DaumApps|GSA\//i.test(navigator.userAgent);
async function start(){
  S.floor=+$('floor').value||1; $('floor2').value=S.floor; localStorage.floor=S.floor; $('err').hidden=true;
  if(!window.isSecureContext||!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){
    err('이 화면에서는 카메라를 쓸 수 없습니다',(INAPP?'카카오톡·네이버 같은 앱 안의 화면이라 카메라가 막혀 있습니다. ':'')+'<b>사파리나 크롬</b>에서 이 주소를 열어 주세요.<br>'+location.host+location.pathname,{open:/KAKAOTALK/i.test(navigator.userAgent),noRetry:true}); return; }
  // 동작 센서 권한(iOS)은 탭 직후에 바로 요청 — 카메라보다 먼저 띄워야 창이 뜬다
  let oriP=null; try{ if(window.DeviceOrientationEvent&&DeviceOrientationEvent.requestPermission) oriP=DeviceOrientationEvent.requestPermission(); }catch(e){ S.oriErr=e.name||'err'; }
  try{
    const st=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}},audio:false});
    const v=$('cam'); v.srcObject=st; v.setAttribute('playsinline',''); v.muted=true; await v.play().catch(()=>{});
  }catch(e){ const no=e.name==='NotAllowedError'||e.name==='SecurityError', none=e.name==='NotFoundError'||e.name==='OverconstrainedError';
    if(none) err('카메라를 찾지 못했습니다','이 기기에는 쓸 수 있는 카메라가 없습니다. 휴대폰에서 열면 카메라로 볼 수 있습니다.');
    else err(no?'카메라 권한이 꺼져 있습니다':'카메라를 켜지 못했습니다',INAPP?'앱 안의 브라우저에서는 막힐 수 있습니다. <b>사파리나 크롬으로</b> 열어 주세요.':no?'다시 해 보기를 누르고 <b>허용</b>을 골라 주세요. 묻지 않으면 아이폰은 <b>설정 → 앱 → Safari → 카메라</b>에서 허용으로 바꿉니다.':'다른 앱이 카메라를 쓰고 있으면 닫고 다시 해 보세요. <small>'+(e.name||'')+' '+String(e.message||'').slice(0,80).replace(/</g,'&lt;')+'</small>',{open:/KAKAOTALK/i.test(navigator.userAgent)});
    return; }
  try{ if(oriP){ const r=await oriP; S.oriPerm=r; } }catch(e){ S.oriPerm='error'; }
  setTimeout(()=>{ if(!S.M) $('sensor').hidden=false; },1500);
  $('start').hidden=true; $('hud').hidden=false; document.body.classList.add('live'); wake();
  addEventListener('deviceorientationabsolute',onOri,true); addEventListener('deviceorientation',onOri,true);
  $('cam').addEventListener('loadedmetadata',updateView); $('cam').addEventListener('resize',updateView); addEventListener('resize',updateView); updateView();   // v3.8.1 영상 크기가 바뀔 때도(폰을 돌린 뒤 늦게 바뀜)
  navigator.geolocation.watchPosition(p=>{
    S.lat=p.coords.latitude; S.lon=p.coords.longitude; S.acc=p.coords.accuracy;
    placeCheck(); visPlace();
    if(!S.loadedAt||bd(S.loadedAt[0],S.loadedAt[1],S.lat,S.lon)[1]>400) loadArea();
  },e=>{ status(e.code===1?'위치 권한이 필요합니다':S.lat==null?'위치를 아직 못 잡았어요 — 계속 찾고 있어요':'위치 신호가 약해요 — 마지막 자리로 보여 줍니다'); if(e.code===1&&!S.geoErr){ S.geoErr=1; err('위치 권한이 꺼져 있습니다','어디에서 보고 있는지 알아야 이름표를 붙일 수 있습니다. 아이폰은 <b>설정 → 개인정보 보호 및 보안 → 위치 서비스 → Safari 웹 사이트</b>에서 «앱을 사용하는 동안»으로 바꾼 뒤 다시 열어 주세요.',{noRetry:true}); } },{enableHighAccuracy:true,maximumAge:5000});
  initKakao(); setInterval(compute,180); setInterval(autoTick,500); setInterval(visTick,500); setInterval(lumaTick,2000); frame(); if(localStorage.aiUrl) aiPing();   // v3.12 켤 때 암호·드라이브 저장 준비를 조용히 확인
}

/* ---------- 찰칵 ---------- */
async function shot(){
  if(S.shareNext>Date.now()&&S.lastShot){ S.shareNext=0; shareFile(S.lastShot); status('📤 저장 못 한 사진을 공유 창으로 보냅니다'); return; }   // v3.12 드라이브 저장이 실패한 직후의 📸 = 그 사진을 공유 창으로
  const meta=shotMeta(), v=$('cam'),W=VIEW.W,H=VIEW.H,k=Math.min(3,v.videoWidth/W*1.0||2);
  const fl=$('flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');   // v4.0 찍힌 티
  const c=document.createElement('canvas'); c.width=W*k; c.height=H*k; const g=c.getContext('2d');
  const s=Math.max(c.width/v.videoWidth,c.height/v.videoHeight)*(S.zoom||1), dw=v.videoWidth*s, dh=v.videoHeight*s;   // v4.0 키운 만큼 잘라서
  g.drawImage(v,(c.width-dw)/2,(c.height-dh)/2,dw,dh);
  g.save(); g.scale(k,k); drawLabels(g,zoomed([...DISP.values()].filter(d=>d.a>0.05).sort((a,b)=>tier(a)-tier(b)).map(d=>({...d,hot:false})))); caption(g,W,H); g.restore();   // v3.15 화면에 보이는 그대로(흐린 이름표는 흐리게) — 예전엔 확인 전 이름표도 진하게 찍혔다
  const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));
  const f=new File([blob],shotName(),{type:'image/jpeg'});
  if(driveOn()){ S.lastShot=f; saveDrive(blob,f.name,meta); return; }   // v3.12 드라이브 저장이 켜져 있으면 공유 창 없이 바로 올린다
  shareFile(f);
}
function caption(g,W,H){ // v4.0 사진 아래 — 왼쪽에 날짜·방향과 기록 한 줄, 오른쪽에 손글씨 이름
  g.globalAlpha=1; g.textAlign='left'; g.textBaseline='alphabetic'; const gr=g.createLinearGradient(0,H-88,0,H); gr.addColorStop(0,'rgba(23,20,54,0)'); gr.addColorStop(1,'rgba(23,20,54,.72)'); g.fillStyle=gr; g.fillRect(0,H-88,W,88);
  const ww=74, wx=W-12-ww, d=new Date(), p=n=>String(n).padStart(2,'0'), B=camBasis();
  g.save(); g.translate(wx,H-12-ww*.2142); g.scale(ww/490,ww/490); g.strokeStyle='#fff8ea'; g.lineCap=g.lineJoin='round'; g.lineWidth=14; for(const [x,s] of WORD){ g.save(); g.translate(x,0); g.stroke(new Path2D(s)); g.restore(); } g.beginPath(); g.arc(459,92,3,0,7); g.stroke(); g.restore();
  // v3.17 세로 화면에서 «저게뭐야?»와 겹치지 않게 줄을 나눈다 — 사진만 보고도 원인을 가릴 수 있게 판·위치·방향 기록을 작게 남긴다(알림 글은 뺀다)
  g.font=`9px ${FONT}`; const t=('v'+VER+' '+(S.stat||'').split(' · ')[0]).slice(0,150), mw=wx-24, ls=[]; let cur=''; for(const w of t.split(' ')){ const nx=cur?cur+' '+w:w; if(cur&&g.measureText(nx).width>mw){ ls.push(cur); cur=w; } else cur=nx; } if(cur) ls.push(cur);
  const n=Math.min(2,ls.length); g.fillStyle='rgba(255,248,234,.5)'; ls.slice(0,n).forEach((ln,i)=>g.fillText(ln,12,H-12-(n-1-i)*11.5));
  g.font=`600 13px ${FONT}`; g.fillStyle='#fff8ea'; g.fillText(`${d.getFullYear()}.${d.getMonth()+1}.${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`+(B&&(S.M||S.manual)?`  ${dirName(headingOf(B.v))}쪽`:''),12,H-12-n*11.5-5);
}
async function shareFile(f){   // 공유 창 — «이미지 저장»을 누르면 폰 사진첩에 들어간다(웹앱은 사진첩에 직접 못 넣는다: 애플 규칙)
  if(navigator.canShare&&navigator.canShare({files:[f]})){ try{await navigator.share({files:[f]});return;}catch(e){ if(e.name==='AbortError') return; } }   // v3.12.1 공유 창을 닫았으면 끝 — 예전엔 이어서 «다운로드» 창이 또 떴다
  const a=document.createElement('a'); a.href=URL.createObjectURL(f); a.download=f.name; a.click();
}
function shotName(){ const d=new Date(), p=n=>String(n).padStart(2,'0');   // 폰 시각(한국 시각)으로 — 예전엔 UTC 라 아침 7시 사진이 «22시»로 찍혔다
  return `저게뭐야_${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.jpg`; }

/* ---------- v3.12 찰칵 → 내 구글 드라이브 «저게뭐야 사진» 폴더 ----------
   앱 → Worker({shot:true,name,data}) → Apps Script 웹 앱(tool/drive_save.gs, Worker 의 DRIVE_URL) → 드라이브.
   Worker 가 DRIVE_URL 을 갖고 있으면 암호 확인 답에 drive:true 가 오고, 그때만 ⚙︎ 에 «찰칵 사진 드라이브에 저장»이 보인다(기본 켬).
   드라이브로 가는 사진에는 진단용 기록(JPEG 설명 칸 COM: 판·시각·위치·방향·보정값·화각·이름표 자리)을 넣는다 — 공유 창으로 내보내는 사진에는 넣지 않는다 */
const driveOn=()=>!!localStorage.aiUrl&&localStorage.drive==='1'&&localStorage.driveSave!=='0';
function shotMeta(){ const B=camBasis()||{v:[0,1,0],r:[1,0,0]}, as=x=>+(Math.asin(Math.max(-1,Math.min(1,x)))/D2R).toFixed(1);
  return {app:'저게뭐야',v:VER,t:new Date().toISOString(),lat:S.lat==null?null:+S.lat.toFixed(6),lon:S.lon==null?null:+S.lon.toFixed(6),acc:Math.round(S.acc||0),
    floor:S.floor,eye:Math.round(S.eye),hdg:+headingOf(B.v).toFixed(1),pitch:as(B.v[2]),roll:as(B.r[2]),off:+S.userOff.toFixed(2),hold:S.hold,cmpAcc:S.cmpAcc,
    auto:{n:AUTO.n,sent:AUTO.sent,busy:AUTO.busyN,done:AUTO.done,ring:AUTO.ring},trust:{s:S.M?trustState():'y',by:S.conf&&S.conf.by,age:S.conf?Math.round((Date.now()-S.conf.t)/1000):null,warn:S.warn&&S.warn.d},adj:S.adj||[],vis:visSum(),scr:scrAngle(),fov:S.fov,W:VIEW.W,H:VIEW.H,f:+(VIEW.f||0).toFixed(1),vw:VIEW.vw,vh:VIEW.vh,simple:S.simple,msg:S.msg||'',
    labels:S.labels.slice(0,40).map(l=>[l.name,Math.round(l.x),Math.round(l.y)])}; }
function jpegNote(buf,text){ // JPEG 안에 설명(COM) 칸을 끼워 넣는다 — 그림은 그대로, 사진 보기 앱에는 안 보인다
  const b=new Uint8Array(buf), t=new TextEncoder().encode(text); if(t.length>65000||b[0]!==0xFF||b[1]!==0xD8) return new Blob([b],{type:'image/jpeg'});
  let i=2; while(i+4<b.length&&b[i]===0xFF&&b[i+1]>=0xE0&&b[i+1]<=0xEF) i+=2+(b[i+2]<<8|b[i+3]);   // 맨 앞(SOI) 뒤 APPn 칸들은 건너뛰고
  const seg=new Uint8Array(4+t.length); seg[0]=0xFF; seg[1]=0xFE; seg[2]=(t.length+2)>>8; seg[3]=(t.length+2)&255; seg.set(t,4);
  return new Blob([b.subarray(0,i),seg,b.subarray(i)],{type:'image/jpeg'});
}
const b64=blob=>new Promise((ok,no)=>{ const r=new FileReader(); r.onload=()=>ok(String(r.result).replace(/^data:[^,]*,/,'')); r.onerror=()=>no(r.error); r.readAsDataURL(blob); });
async function saveDrive(blob,name,meta){
  status('☁️ 드라이브에 저장 중…'); const ac=new AbortController(), kill=setTimeout(()=>ac.abort(),45000);
  try{ const data=await b64(jpegNote(await blob.arrayBuffer(),JSON.stringify(meta)));
    const r=await fetch(localStorage.aiUrl,{signal:ac.signal,method:'POST',headers:{'Content-Type':'application/json','X-App-Token':localStorage.aiToken||''},body:JSON.stringify({shot:true,name,data})});
    const j=await r.json().catch(()=>({}));
    if(r.status===401) throw new Error('암호가 달라요');
    if(!r.ok||!j.ok) throw new Error(j.error||('오류 '+r.status));
    status('☁️ 드라이브 «저게뭐야 사진» 폴더에 저장했어요'); }
  catch(e){ S.shareNext=Date.now()+30000; status('☁️ 드라이브 저장 실패('+(e.name==='AbortError'?'45초 안에 답이 없음':String(e.message).slice(0,60))+') — 📸를 한 번 더 누르면 공유 창으로 보냅니다'); }
  finally{ clearTimeout(kill); }
}

/* ---------- 보정·설정 ---------- */
function openCalib(){
  $('calibPanel').hidden=false; $('cross').hidden=false; $('setPanel').hidden=true; hideCard(); hideDiag();
  const list=$('calibList'), B0=camBasis(), cur0=B0?headingOf(B0.v):0; list.innerHTML='';
  const best=new Map();   // v4.0 단지마다 하나(가장 높은 동)만, 지금 보는 쪽부터 — 예전엔 같은 단지가 여러 번 나왔다
  for(const b of S.blds){ const n=(b.t.name||'').trim(); if(!n||BAD.test(n)||b.h<60) continue; const g=groupOf(fixName(n,b.c[0],b.c[1])), o=best.get(g); if(!o||b.h>o.h) best.set(g,{g,h:b.h,az:b.az,d:b.d}); }
  const cands=[...best.values()].sort((a,b)=>b.h-a.h).slice(0,24).map(o=>({...o,far:Math.abs(wrap(o.az-cur0))>50})).sort((a,b)=>a.far-b.far||b.h-a.h);
  if(S.lat!=null){ const [az,el]=sunPos(Date.now(),S.lat,S.lon); if(el>1) cands.unshift({g:'해',az,sun:1}); }   // v4.0 아는 건물이 없으면 해로 맞춘다
  for(const b of cands){const bt=document.createElement('button'); bt.type='button'; bt.textContent=b.g; const sm=document.createElement('small'); sm.textContent=b.sun?dirName(b.az):`${dirName(b.az)} ${km(b.d)}`; bt.appendChild(sm); if(b.sun) bt.className='sun'; bt.onclick=()=>{
      const B=camBasis(); if(!B) return; const cur=headingOf(B.v); const d=((b.az-cur+540)%360)-180; S.userOff+=d; calibrated(); logAdj({k:'list',v:+d.toFixed(1),name:b.g}); status(`🧭 «${b.g}»에 맞췄어요`); };
    list.appendChild(bt);}
}
$('go').onclick=start;
const noSensor=()=>{ S.manual=true; $('sensor').hidden=true; status('방향 센서가 없습니다 — 화면을 좌우로 끌어 방향을 맞추세요'); };
$('sensor').onclick=async()=>{ try{ const r=await DeviceOrientationEvent.requestPermission(); S.oriPerm=r; if(r==='granted'){ $('sensor').hidden=true; setTimeout(()=>{ if(!S.M) noSensor(); },3000); return; } }catch(e){ S.oriPerm='error'; }   // v4.0 허용했는데 3초 동안 아무 값도 안 오면 센서가 없는 기기다(예전엔 여기서 멈춰 있었다)
  noSensor(); }; $('shot').onclick=shot; $('calib').onclick=openCalib;
$('calibDone').onclick=()=>{$('calibPanel').hidden=true;$('cross').hidden=true;};
$('hdg').value=S.userOff; $('hdgV').textContent=S.userOff.toFixed(1)+'°'; $('hdg').oninput=e=>{S.userOff=+e.target.value;$('hdgV').textContent=S.userOff+'°';localStorage.hdgOff=S.userOff;}; $('hdg').onchange=()=>{ calibrated(); logAdj({k:'slider',off:+S.userOff.toFixed(1)}); };
$('calibReset').onclick=()=>{ logAdj({k:'reset'}); S.userOff=0; S.hold=false; S.conf=null; localStorage.removeItem('hdgOff'); localStorage.removeItem('hdgAt'); for(const a of [0,90,180,270]) localStorage.removeItem('hdgOff'+a);   // v3.19 화면 방향별 보정값도 지운다(v3.17 에서 빠뜨림)
  $('hdg').value=0; $('hdgV').textContent='0°'; status('🧭 보정을 지웠어요 — 나침반 그대로'); };
$('fov').value=S.fov; $('fovV').textContent=S.fov+'°'; $('fov').oninput=e=>{S.fov=+e.target.value;$('fovV').textContent=S.fov+'°';localStorage.fov2=S.fov;updateView();};
$('settings').onclick=()=>{$('setPanel').hidden=false;$('calibPanel').hidden=true;$('cross').hidden=true; hideCard(); hideDiag(); if(localStorage.aiUrl) $('aiBox').open=true; aiPing();};
$('setDone').onclick=()=>{$('setPanel').hidden=true;};
$('floor2').onchange=e=>{S.floor=+e.target.value||1; S.eye=S.ground+(S.floor-1)*2.8+1.5; localStorage.floor=S.floor;};
$('showPeaks').checked=S.showPeaks; $('showPeaks').onchange=e=>{S.showPeaks=e.target.checked; localStorage.peaks=S.showPeaks?'1':'0'; compute();};   // v4.0 다음에 켤 때도 그대로
$('maxLabels').value=S.maxLabels; const maxV=()=>$('maxV').textContent=S.maxLabels?S.maxLabels:`자동(${scrCap()})`; maxV(); $('maxLabels').oninput=e=>{S.maxLabels=+e.target.value; maxV(); localStorage.maxLabels2=S.maxLabels;};   // v3.17 0 = 자동(화면 크기에 맞춤)
function modeBtn(){ $('mode').querySelector('span').textContent=S.simple?'간단':'전부'; $('mode').setAttribute('aria-label',S.simple?'이름표 간단히 — 누르면 전부':'이름표 전부 — 누르면 간단히'); }
$('mode').onclick=()=>{ S.simple=!S.simple; localStorage.simple=S.simple?'1':'0'; modeBtn(); status(S.simple?'이름표 간단 — 점을 누르면 이름':`이름표 전부(최대 ${labelCap()}개)`); compute(); };
modeBtn();
// 점·이름표 톡 → 그 이름표를 띄우고 카드를 연다(v4.0)
const PANELS='button,input,label,a,summary,.sheet,#card,#status,#diag,#start,#tour,#aiView';
document.addEventListener('click',e=>{
  if($('hud').hidden||Date.now()<(S.noClick||0)||e.target.closest(PANELS)) return;
  const best=tapAt(e.clientX,e.clientY,zoomed(S.dots.concat(S.labels)));
  if(best){ S.pop={key:best.key,until:Date.now()+4000}; cardFor(best); compute(); } else { hideCard(); $('diag').hidden=true; $('chip').setAttribute('aria-expanded','false'); }
});
$('reload').onclick=()=>{S.loadedAt=null; if(S.lat) loadArea(); $('setPanel').hidden=true;};

/* ---------- v3.10 끌어서 맞추기 — 이름표가 옆으로 밀려 있으면 화면을 좌우로 끌어 건물 위에 놓는다(나침반 오차를 눈으로 바로잡기) ---------- */
let drag=null;
const fmtD=d=>(d>=0?'+':'−')+Math.abs(d).toFixed(1)+'°';
function turnLabels(d){ // 방향을 d° 돌린 만큼 화면 속 이름표를 바로 옮긴다 — 다음 계산(0.2초 뒤)을 기다리지 않고 손가락을 따라오게
  const cx=VIEW.W/2, f=VIEW.f, mv=o=>{ o.x=cx+f*Math.tan(Math.max(-1.5,Math.min(1.5,Math.atan((o.x-cx)/f)+d*D2R))); };
  S.labels.forEach(mv); S.dots.forEach(mv); DISP.forEach(mv);
}
const TP=new Map(); let pinch=null; const span=()=>{ const [a,b]=[...TP.values()]; return Math.max(20,Math.hypot(a[0]-b[0],a[1]-b[1])); };   // v4.0 화면에 닿은 손가락들
addEventListener('pointerdown',e=>{
  if($('hud').hidden||!e.target.closest||e.target.closest(PANELS)) return;
  TP.set(e.pointerId,[e.clientX,e.clientY]);
  if(TP.size>=2){ if(drag&&drag.on){ turnLabels(wrap(S.userOff-drag.from)); S.userOff=drag.from; } drag=null; if(TP.size===2) pinch={d:span(),z:S.zoom||1}; S.noClick=Date.now()+500; return; }   // v4.0 두 손가락 = 확대. 그사이 돌아간 방향은 되돌린다(예전엔 두 손가락이 닿으면 방향이 밀렸다)
  if(!e.isPrimary||!camBasis()) return;
  if(e.clientX<16||e.clientX>innerWidth-16) return;   // 화면 가장자리(폰을 쥔 손·뒤로 가기 쓸기)는 뺀다
  drag={x0:e.clientX,y0:e.clientY,x:e.clientX,on:false,from:S.userOff};
});
addEventListener('pointermove',e=>{
  if(TP.has(e.pointerId)) TP.set(e.pointerId,[e.clientX,e.clientY]);
  if(pinch&&TP.size>=2){ setZoom(pinch.z*span()/pinch.d); S.noClick=Date.now()+400; return; }
  if(!drag||!e.isPrimary) return;
  if(!drag.on){ const dx=Math.abs(e.clientX-drag.x0), dy=Math.abs(e.clientY-drag.y0);
    if(dy>30&&dy>dx){ drag=null; return; }          // 위아래로 쓸면 끌기가 아니다
    if(dx<12||dx<1.5*dy) return; drag.on=true; visUnpin(); }                    // 여기까지 온 12 px 도 버리지 않는다(이름표가 손가락에 붙어 온다)
  const cx=VIEW.W/2, a=x=>Math.atan((x-cx)/(VIEW.f*(S.zoom||1)))/D2R, d=a(e.clientX)-a(drag.x); drag.x=e.clientX; if(!d) return;
  S.userOff-=d; turnLabels(d); status(`🧭 끌어서 맞추는 중 ${fmtD(wrap(S.userOff-drag.from))}`);   // 오른쪽으로 끌면 이름표가 오른쪽으로 = 방향값은 줄어든다
});
function dragEnd(e){ if(!drag||!e.isPrimary) return; const d=drag; drag=null; if(!d.on) return;
  S.noClick=Date.now()+400; const t=wrap(S.userOff-d.from); calibrated(); logAdj({k:'drag',v:+t.toFixed(1)}); compute(); status(`🧭 방향을 ${fmtD(t)} 맞췄어요`); }
const lift=e=>{ TP.delete(e.pointerId); if(pinch&&TP.size<2){ pinch=null; S.noClick=Date.now()+400; compute(); } dragEnd(e); };
addEventListener('pointerup',lift); addEventListener('pointercancel',lift);
addEventListener('wheel',e=>{ if($('hud').hidden||e.target.closest(PANELS)) return; setZoom((S.zoom||1)*Math.exp(-e.deltaY*.0016)); compute(); },{passive:true});

/* ---------- v3.7 «찍고 확인»(B) 자리 — AI 판정은 앱 밖(하박사님 개인 중계 주소)이 한다 ----------
   설정 ⚙︎ 의 «AI 확인 주소»를 채우면 🔍 버튼이 나타난다. 비워 두면 아무것도 밖으로 나가지 않는다.
   보내는 것(JSON): {image:'data:image/jpeg;base64,…', w, h, heading, pitch, fov, lat, lon,
                     candidates:[{key,name,x,y,d,h}]}   ← 지도로 뽑은 «화면 안 후보» 최대 20개, x·y는 사진 픽셀
   받는 것(JSON):  {labels:[{key|name, x?, y?, conf?}]} ← 사진에 실제로 보이는 것만. x·y 없으면 후보 위치를 쓴다
   자세한 약속·프롬프트 = AI_HANDOFF.md */
function aiOn(){ $('aiUrl').value=localStorage.aiUrl||''; $('aiToken').value=localStorage.aiToken||''; aiUI(); }
function aiUI(){ const on=!!localStorage.aiUrl, auto=on&&localStorage.autoCal!=='0', vis=on&&localStorage.aiVis!=='0';   // 입력 칸은 건드리지 않는다(쓰는 중에 지워지지 않게)
  $('ai').hidden=!on; $('autoCalRow').hidden=!on; $('autoCal').checked=localStorage.autoCal!=='0'; $('aiVisRow').hidden=!on; $('aiVis').checked=localStorage.aiVis!=='0';
  $('driveRow').hidden=!(on&&localStorage.drive==='1'); $('driveSave').checked=localStorage.driveSave!=='0';
  const when=[auto&&'켤 때·앱에 돌아올 때(방향 맞춤)',vis&&'멈춰서 볼 때(보이는 건물 확인)'].filter(Boolean);   // v3.7.4 · v3.11 · v3.14 보내는 때를 있는 그대로 적는다 · v3.16 돌아올 때 다시 맞춤
  $('privacy').textContent=(!on?'사진은 폰 밖으로 나가지 않습니다.':when.length?when.join('·')+'·🔍를 누를 때 사진을 AI로 보냅니다.':'🔍를 누를 때만 사진을 AI로 보냅니다.')
    +(driveOn()?' 찰칵 사진은 내 구글 드라이브에 저장합니다.':''); }
$('aiVis').onchange=e=>{ localStorage.aiVis=e.target.checked?'1':'0'; aiUI(); compute(); };
$('autoCal').onchange=e=>{ localStorage.autoCal=e.target.checked?'1':'0'; aiUI(); };
$('driveSave').onchange=e=>{ localStorage.driveSave=e.target.checked?'1':'0'; aiUI(); };
$('aiToken').onchange=e=>{ const v=e.target.value.trim(); if(v) localStorage.aiToken=v; else localStorage.removeItem('aiToken'); aiPing(); };
$('aiUrl').onchange=e=>{ const v=e.target.value.trim(); if(v) localStorage.aiUrl=v; else localStorage.removeItem('aiUrl'); aiUI(); aiPing(); };
aiOn();
// v3.10 암호 확인 — 사진 없는 빈 요청을 보낸다(Worker 는 AI 를 부르지 않고 바로 답한다). 🔍를 눌러 보고서야 401 을 알던 문제(11-15)
async function aiPing(){
  const url=localStorage.aiUrl, el=$('aiOk'); if(!url){ el.textContent=''; return; }
  el.textContent='확인 중…'; const ac=new AbortController(), kill=setTimeout(()=>ac.abort(),8000);
  try{ const r=await fetch(url,{signal:ac.signal,method:'POST',headers:{'Content-Type':'application/json','X-App-Token':localStorage.aiToken||''},body:'{}'});
    el.textContent=r.ok?'✅ 연결됨':(r.status===401?'❌ 암호가 달라요':'❌ 오류 '+r.status);
    if(r.ok){ const j=await r.json().catch(()=>({})); localStorage.drive=j.drive?'1':'0'; aiUI(); } }   // v3.12 Worker 에 드라이브 저장이 준비됐는지
  catch(e){ el.textContent='❌ 주소에 닿지 않아요'; }
  clearTimeout(kill);
}
// 사진 한 장 + 후보 목록을 Worker 로 보내고 답을 받는다 — 🔍 버튼과 «켤 때 방향 자동 맞춤»이 같이 쓴다(v3.11)
async function aiAsk(onSec,limit,ring){
  const v=$('cam'), W=VIEW.W, H=VIEW.H, k=Math.min(1024/Math.max(W,H),2);
  const c=document.createElement('canvas'); c.width=Math.round(W*k); c.height=Math.round(H*k); const g=c.getContext('2d');
  const s=Math.max(c.width/v.videoWidth,c.height/v.videoHeight), dw=v.videoWidth*s, dh=v.videoHeight*s;
  g.drawImage(v,(c.width-dw)/2,(c.height-dh)/2,dw,dh);
  const B=camBasis()||{v:[0,1,0]}, snap={off0:S.userOff,aOff0:S.alphaOff,ep:S.ep,f:VIEW.f,h:headingOf(B.v),ring:!!ring};   // 사진 찍는 순간의 보정값·나침반·센서 번호·초점거리
  const seenK=new Set(), cands=[...S.labels.filter(l=>!l.peak),...S.dots,...(S.aiC||[])].filter(l=>!seenK.has(l.key)&&seenK.add(l.key)).slice(0,20).map(l=>({key:l.key,name:l.name,x:Math.round(l.x*k),y:Math.round(l.y*k),sub:l.sub,vr:l.vr||0,vre:l.vre||0,dist:l.dist}));   // vr·vre 는 Worker 로 안 간다(후보 글에 안 넣음)
  for(const l of wideCands(new Set(cands.map(x=>x.key)))) cands.push({key:l.key,name:l.name,x:Math.round(l.x*k),y:Math.round(l.y*k),sub:l.sub,dist:l.dist,out:true});
  // v3.16 사방 찾기 — 나침반이 크게 틀렸을 수 있으면 화면 쪽 후보도 위치 없이 이름만 보내고(틀린 계산 위치에 AI가 끌려가지 않게),
  //  사방의 높은 건물을 더한다. 실제 방위(az)는 앱만 쥐고 있다가 AI가 짚은 자리와 맞춰 본다
  if(ring){ for(const x of cands) x.out=true; const have=new Set(cands.map(x=>x.key)); for(const l of ringCands()) if(!have.has(l.key)) cands.push({key:l.key,name:l.name,sub:l.sub,az:l.az,w:l.w,dist:l.dist,out:true}); }
  const body={image:c.toDataURL('image/jpeg',0.85),w:c.width,h:c.height,heading:Math.round(headingOf(B.v)),
    pitch:Math.round(Math.asin(Math.max(-1,Math.min(1,B.v[2])))/D2R),fov:S.fov,lat:S.lat,lon:S.lon,
    candidates:cands.map(x=>x.out?{key:x.key,name:x.name,sub:x.sub}:x)};   // 화면 밖 후보는 위치 없이 이름만 — «계산상 사진 밖» 숫자를 주면 AI가 찾아보지도 않는다
  const t0=Date.now(), ac=new AbortController(), tick=setInterval(()=>onSec&&onSec(Math.round((Date.now()-t0)/1000)),1000), kill=setTimeout(()=>ac.abort(),limit*1000);
  try{ const r=await fetch(localStorage.aiUrl,{signal:ac.signal,method:'POST',headers:{'Content-Type':'application/json','X-App-Token':localStorage.aiToken||''},body:JSON.stringify(body)}), res=await r.json().catch(()=>({}));
    if(r.status===401) throw new Error('암호가 달라요. ⚙︎에서 «AI 암호»를 다시 넣어 주세요');   // v3.10 숫자(401) 대신 할 일을 알려 준다
    if(!r.ok) throw new Error(r.status+(res.error?' '+res.error:''));                          // v3.7.4 413 등도 이유를 보이게
    return {...snap,res,k,c,W,H,cands,sec:Math.round((Date.now()-t0)/1000),byKey:new Map(cands.map(x=>[x.key,x])),byName:new Map(cands.map(x=>[x.name,x]))}; }
  catch(e){ throw new Error(e.name==='AbortError'?`${limit}초 안에 답이 없음`:e.message); }
  finally{ clearInterval(tick); clearTimeout(kill); }
}
function wideCands(have){ // v3.11 화면 바로 밖(좌우 30°)의 높은 건물 — 나침반이 20° 넘게 틀리면 정작 보이는 건물이 «화면 안 후보»에 없다. AI가 알아볼 표지를 더 건넨다
  const B=camBasis(); if(!B) return []; const W=VIEW.W, hd=headingOf(B.v), half=Math.atan(W/2/VIEW.f)/D2R, out=[];
  for(const b of S.blds){ if(b.h<80||b.d<400) continue; const da=Math.abs(wrap(b.az-hd)); if(da<half-2||da>half+30) continue;
    const top=elev(b.ground+b.h-S.eye,b.d); if(top<0.3) continue;                 // 꼭대기가 지평선 위로 솟아야 눈에 띈다
    const p=project(B,b.az,top); if(!p||(p[0]>=0&&p[0]<=W)) continue;
    const name=labelOf(b); if(!name) continue; const grp=groupOf(name); if(have.has(grp)) continue;
    have.add(grp); const lv=parseInt(b.t['building:levels']); out.push({key:grp,name:grp,x:p[0],y:p[1]+6,dist:b.d,sub:`${(b.d/1000).toFixed(1)} km`+(lv?` · ${lv}층`:''),top}); }
  return out.sort((a,b)=>b.top-a.top).slice(0,6);
}
// v3.16 사방의 높은 건물 — 나침반이 크게(수십~180°) 틀리면 화면 쪽 후보에는 정작 보이는 건물이 없다(11-23 아침: 150° 틀려 등 뒤 빌라 이름이 떴다).
//  높고 멀리서도 솟아 보이는 건물을 30°마다 둘씩(최대 20) 고른다. 이름을 카카오에 물어야 하는 건물은 한 번에 40개까지만
function ringCands(){
  const E=[]; for(const b of S.blds){ if(b.h<60||b.d<300) continue; const top=elev(b.ground+b.h-S.eye,b.d); if(top>=0.5) E.push([b.h+30*Math.min(top,5),b]); }
  E.sort((a,b)=>b[0]-a[0]); const best=new Map(); let ask=0;
  for(const [sc,b] of E){ const n=(b.t.name||'').trim(); if((!n||BAD.test(n))&&!S.names.has(b.id)&&++ask>40) continue;
    const name=labelOf(b); if(!name) continue; const grp=groupOf(name); if(grp.length<2||BAD.test(grp)||best.has(grp)) continue;   // 점수 순이라 처음 것이 그 단지의 대표 · «D동»처럼 동 번호뿐인 이름은 뺀다
    const lv=parseInt(b.t['building:levels']); best.set(grp,{key:grp,name:grp,az:b.az,sc,w:Math.min(4,Math.max(1,b.h/100)),dist:b.d,sub:`${(b.d/1000).toFixed(1)} km`+(lv?` · ${lv}층`:'')}); }
  const per=new Map(), out=[];
  for(const c of best.values()){ const s=Math.floor(c.az/30)%12, n=per.get(s)||0; if(n>=2) continue; per.set(s,n+1); out.push(c); if(out.length>=20) break; }
  return out;
}
async function aiCheck(){
  if(!localStorage.aiUrl) return;
  if(S.aiBusy){ status('🔍 잠깐만요 — 먼저 보낸 사진의 답을 기다리는 중'); return; }
  S.aiBusy=true; status('🔍 AI에게 묻는 중…'); let a;
  try{ a=await aiAsk(s=>status(`🔍 AI에게 묻는 중… ${s}초`),50,cmpBad()||AUTO.ring); }   // 50초 넘으면 포기(Worker 는 15+25초 안에 끝냄) · v3.16 나침반이 불안정하거나 자동 맞춤이 못 찾았으면 사방 후보도
  catch(e){ status('🔍 AI 확인 실패 — '+e.message); return; }
  finally{ S.aiBusy=false; }
  const {res,k,c,W,H,byKey,byName}=a;
  status(`🔍 답 받음 ${a.sec}초`); if(!(res.error&&!(res.labels||[]).length)) visLearn(a);
  if(res&&res.error&&!(res.labels||[]).length){ status('🔍 AI 오류 — '+String(res.error).slice(0,80)); return; }   // v3.7.3 Worker 가 알려 준 원인을 그대로 보여 준다
  const L=(res.labels||[]).map(r=>{ const cd=byKey.get(r.key)||byName.get(r.name)||{}; const x=(r.x??cd.x), y=(r.y??cd.y);
    return x==null?null:{x:x/k,y:y/k,name:r.name||cd.name,sub:(cd.sub||'')+(r.conf!=null?` · ${Math.round(r.conf*100)}%`:''),key:'ai'+(r.key||r.name),peak:false}; }).filter(Boolean);
  // v3.9 자동 보정 — AI가 찍은 실제 위치와 지도로 계산한 위치의 각도 차이만큼 나침반을 돌린다
  const fix=aiFix(a); if(fix) status(fix);
  // 멈춘 사진 위에 이름표 — 톡 하면 닫힘
  const view=document.createElement('canvas'), dpr=devicePixelRatio||1; view.width=W*dpr; view.height=H*dpr; view.id='aiView';
  Object.assign(view.style,{position:'fixed',inset:'0',width:W+'px',height:H+'px',zIndex:50,background:'#000'});
  const vg=view.getContext('2d'); vg.setTransform(dpr,0,0,dpr,0,0); vg.drawImage(c,0,0,W,H); drawLabels(vg,L);
  vg.font='600 13px sans-serif'; vg.fillStyle='rgba(255,255,255,.85)'; vg.fillText(`🔍 AI 확인 ${L.length}개 · 톡 하면 닫기`,12,H-16);
  view.onclick=()=>view.remove(); document.body.appendChild(view); status(`🔍 AI 확인 ${L.length}개`+(res.view==='blocked'?' · 바깥이 안 보여요':res.view==='dark'?' · 너무 어두워요':'')+(fix?` · ${fix}`:'')+(res.how?` · ${res.how.replace(/gemini-/g,'')}`:''));
}
$('ai').onclick=aiCheck;
function aiFix(q,auto,o={}){   // o: v3.17 보임 확인에서 부를 때 — tag 'vis', minIn(모여야 할 건물 수), minMove·maxMove(이만큼만 돌린다)
  const tag=o.tag||(auto?'auto':'ai'), lg=o.tag==='vis'?()=>{}:logAdj;   // 보임 확인은 자주 돌아 «못 맞춤»은 기록하지 않는다
  S.fixWhy=''; if(S.ep!==q.ep||S.userOff!==q.off0) return null;   // v3.11 기다리는 사이 센서가 끊겼거나(자이로 기준이 바뀜) 손으로 맞췄다 → 손으로 맞춘 쪽을 따른다
  const {k,byKey,byName}=q, cx=q.W/2, ang=x=>Math.atan((x-cx)/q.f)/D2R, D=[];   // 사진 찍은 순간의 화면 폭·초점거리로 잰다(그사이 폰을 돌려 세웠어도)
  for(const r of q.res.labels||[]){ const cd=byKey.get(r.key)||byName.get(r.name); if(!cd||r.x==null||(r.conf??1)<(auto?0.7:0.6)) continue;
    if(cd.dist!=null&&cd.dist<120) continue;   // v3.18 120 m 안 건물은 방향을 재는 데 안 쓴다 — GPS 10 m 오차만으로도 5° 넘게, 단지면 어느 동을 짚었느냐에 따라 수십 도(12-03: 0.1 km 아파트가 15° 어긋나 보였다)
    const w=(cd.w||1)*(r.conf??1)*(cd.dist!=null?Math.min(1,cd.dist/300):1);   // 가까울수록 가볍게
    if(cd.az!=null){ D.push({d:wrap(ang(r.x/k)-wrap(cd.az-q.h)),w}); continue; }   // v3.16 사방 후보: 실제 방위와 비교 — 몇 도가 틀렸든 잰다
    if(cd.x==null) continue; const d=ang(r.x/k)-ang(cd.x/k)+(cd.vr||0); if(Math.abs(d)<45) D.push({d,w}); }   // v3.15 지도 원래 자리 기준
  S.fixWhy='none'; if(!D.length){ lg({k:tag,r:'none',ring:q.ring?1:0,how:q.res.how}); return null; }
  // v3.10 → v3.16 4° 안에 모인 무리 가운데 «무게»가 가장 큰 무리의 평균으로 맞춘다. 무게 = AI 확신도 × 높이(사방 후보: 100 m 마다 1, 최대 4 — 롯데월드타워처럼 잘못 볼 일이 없는 건물일수록 무겁다).
  //  원형으로 재서 −179°와 +179°도 한 무리. 작게(20° 안) 돌릴 때는 예전처럼 과반(60%)이 모여야, 크게 돌릴 때는 둘 이상이 모이고 무게가 다른 어느 무리의 1.5배는 돼야 한다
  //  (11-23 시험: 높은 탑 둘이 −150° 로 맞는데, 이름이 비슷한 아파트 둘을 AI가 엉뚱한 데서 짚어 2 대 2가 됐다)
  const near=(A,c)=>A.filter(e=>Math.abs(wrap(e.d-c))<=4+1e-9), sw=A=>A.reduce((s,e)=>s+e.w,0);
  const C=[]; D.forEach((e,i)=>{ C.push(e.d); for(let j=i+1;j<D.length;j++) C.push(wrap(e.d+wrap(D[j].d-e.d)/2)); });   // 기준점 = 각 값 + 두 값의 가운데(12.1°·16.1° 둘이면 14.1° 기준으로 한 무리 — 한쪽 끝 기준이면 4.0° 떨어진 둘이 갈렸다)
  let In=[],Wi=0; for(const c of C){ const n=near(D,c), w=sw(n); if(w>Wi+1e-9){ In=n; Wi=w; } }
  const avg=A=>{ const c=A[0].d; return wrap(c+A.reduce((a,e)=>a+e.w*wrap(e.d-c),0)/sw(A)); };
  let m=avg(In); for(let i=0;i<2;i++){ const n=near(D,m); if(!n.length) break; In=n; Wi=sw(n); m=avg(n); }   // 고른 무리의 가운데로 창(±4°)을 옮겨 다시 모은다 — 가장자리 건물 기준으로 모으면 평균이 한쪽으로 0.5°쯤 쏠렸다(모의 시험)
  const rest=D.filter(e=>!In.includes(e)); let W2=0; for(const e of rest) W2=Math.max(W2,sw(near(rest,e.d)));
  const big=Math.abs(m)>=20, rec={k:tag,d:D.map(e=>+e.d.toFixed(1)),ring:q.ring?1:0,how:q.res.how};
  if((auto||big)&&In.length<Math.max(o.minIn||2,big?(o.bigMinIn||2):0)){ S.fixWhy='few'; lg({...rec,r:'few'}); return auto?null:'🧭 크게 틀린 것 같은데 알아본 건물이 하나뿐이라 안 돌렸어요 — 화면을 끌어 맞추세요'; }   // 건물 하나만 보고는 크게 돌리지 않는다
  if(big?Wi<1.5*W2:(D.length>=2&&In.length<Math.max(2,Math.ceil(D.length*0.6)))){ S.fixWhy='spread'; lg({...rec,r:'spread'}); return '🧭 자동 보정 안 함 — 건물마다 어긋남이 달라요'; }
  if(o.minMove&&Math.abs(m)<o.minMove||o.maxMove&&Math.abs(m)>o.maxMove){ S.fixWhy='skip'; return null; }   // 보임 확인: 작은 흔들림·너무 큰 값은 그대로 둔다
  S.fixWhy='ok'; S.conf={t:Date.now(),ep:S.ep,by:'ai',n:In.length}; S.warn=null;   // v3.19 믿음 표시등: AI가 방향을 확인
  S.userOff+=wrap((S.alphaOff??0)-(q.aOff0??0));   // v3.11 답을 기다리는 동안 나침반이 움직인 만큼은 되돌린다 — 사진을 찍은 순간을 기준으로 맞춘다
  if(big) VIS.m.clear();   // v3.16 크게 틀린 방향에서 배운 «보임»은 엉뚱한 건물을 짚었을 수 있다 → 버리고 다시 확인
  S.lastFix=Math.abs(m)<0.7?0:m; logAdj({...rec,r:'ok',v:+(-S.lastFix).toFixed(1)});
  if(Math.abs(m)<0.7){ calibrated(auto?'auto':'ai'); return auto?'🧭 방향 확인 — 정확해요':`🧭 방향 정확(${fmtD(m)})`; }
  S.userOff-=m; calibrated(auto?'auto':'ai');
  return auto?`🧭 방향을 자동으로 맞췄어요 (${fmtD(-m)} · 건물 ${In.length}개)`:`🧭 자동 보정 ${fmtD(-m)} (건물 ${In.length}개 기준)`;
}

/* ---------- v3.11 켤 때 방향 자동 맞춤 — 🔍를 누르지 않아도 처음에 AI에게 한 번 물어 나침반 오차를 잡는다 ----------
   AI 주소가 있고 ⚙︎ «켤 때 방향 자동 맞춤»이 켜져 있을 때만(시작 화면에 «사진을 보낸다»고 적는다). 화면은 멈추지 않는다.
   · 폰이 1초쯤 가만히 지평선 근처를 보고, 건물 후보가 둘 이상일 때 묻는다.
   · 건물 둘 이상이 같은 만큼 어긋나 있어야만 맞춘다(하나만 보고는 움직이지 않는다).
   · 못 맞추면 다른 쪽을 볼 때 두 번까지 더 해 보고 그만둔다(한 번 켤 때 최대 3장). 손으로 끌어 맞췄으면 하지 않는다.
   · v3.16 사방 찾기: 화면 쪽 후보로 못 맞췄거나, 폰이 «나침반 오차 30° 넘음»이라 하면 사방의 높은 건물 이름을 건네 방향을 처음부터 찾는다
     (11-23 실내 시험: 나침반이 150° 틀려 등 뒤 빌라 이름이 떴는데, 자동 맞춤은 화면 쪽 후보만 봐서 못 고쳤다). */
const AUTO={n:0,sent:0,busyN:0,last:0,hdg:0,wait:0,turn:false,done:false,st:[],t0:0,refine:false,ring:false,warm:0,redo:false,again:0,quiet:false};   // n = 쓸 만한 답(최대 3) · sent = 보낸 사진(최대 6) · turn = 다음엔 다른 쪽(15°)을 볼 때 · refine = 크게 돌린 뒤 «한 번 더 확인»(v3.13) · ring = 사방 찾기(v3.16)
const autoOn=()=>!!localStorage.aiUrl&&localStorage.autoCal!=='0';
const cmpTip=()=>cmpBad()?` (나침반 ±${Math.round(S.cmpAcc)}° — 폰으로 8자를 몇 번 그려 보세요)`:'';
function autoAgain(){ // v3.16 앱에 돌아오면 자이로 기준이 새로 잡혀 «나침반+보정값»으로 돌아간다 — 나침반이 불안정하거나, 크게 보정해 둔 상태거나, 1분 넘게 다른 데 있었으면 한 번 더 맞춘다(1분에 한 번까지)
  if(!autoOn()||!AUTO.done||Date.now()-AUTO.again<60000) return;
  const why=cmpBad()?'bad':Math.abs(S.userOff)>=20?'big':S.awayMs>=60000?'away':''; if(!why) return;
  Object.assign(AUTO,{n:0,sent:0,busyN:0,wait:0,turn:false,done:false,st:[],t0:0,refine:false,ring:false,warm:0,redo:false,quiet:false,again:Date.now()}); logAdj({k:'again',why});
}
function autoTick(){
  if(S.backAt&&Date.now()-S.backAt>1500){ S.backAt=0; autoAgain(); }   // v3.16 돌아온 뒤 새 센서 값이 들어오면
  if(cmpBad()&&!S.hold&&!S.cmpWarned&&S.M&&!$('hud').hidden&&!(autoOn()&&!AUTO.done)){ S.cmpWarned=true; status(`🧭 나침반이 불안정해요(±${Math.round(S.cmpAcc)}°) — 폰으로 8자를 몇 번 그리거나, 화면을 끌어 맞추세요`); }   // v3.16 AI 없이 쓸 때
  // v3.16 나침반을 안 따르는 동안(불안정)은 자이로가 1분에 1~2°씩 흐를 수 있다 → 3분마다 조용히 한 번 더 확인(화면 쪽 후보로)
  if(AUTO.done&&S.hold&&S.badHold&&autoOn()&&!S.aiBusy&&Date.now()-AUTO.last>180000){ Object.assign(AUTO,{n:1,sent:0,busyN:0,wait:0,turn:false,done:false,st:[],t0:0,refine:true,ring:false,warm:0,redo:false,quiet:true}); logAdj({k:'again',why:'drift'}); }
  if(AUTO.done||S.aiBusy||drag||!autoOn()||$('hud').hidden||document.hidden) return;
  if(AUTO.n>=3||AUTO.sent>=6||(S.hold&&!AUTO.refine)){ AUTO.done=true; AUTO.refine=false; return; }   // 이미 맞췄거나(끌기·🔍) 충분히 해 봤다
  const B=camBasis(); if(!B||!S.M||S.cmpOff==null||!$('cam').videoWidth||!S.blds.length){ AUTO.st.length=0; return; }
  const h=headingOf(B.v), p=Math.asin(Math.max(-1,Math.min(1,B.v[2])))/D2R, now=Date.now();
  AUTO.st.push([h,p]); if(AUTO.st.length>3) AUTO.st.shift();
  if(AUTO.st.length<3||AUTO.st.some(s=>Math.abs(wrap(s[0]-h))>2.5||Math.abs(s[1]-p)>2.5)||p<-20||p>35) return;   // 1초쯤 가만히, 땅·하늘만 보고 있지 않을 때
  if(!AUTO.sent&&!AUTO.refine&&(cmpBad()||Math.abs(S.userOff)>=20)) AUTO.ring=true;   // v3.16 폰이 «나침반 불안정»이라 하거나 크게 보정해 둔 상태면 처음부터 사방에서 찾는다
  if(AUTO.ring){ if(visBlockedNow(B)) return; if(!AUTO.warm){ AUTO.warm=now; ringCands(); return; } }   // 사방 후보의 이름(카카오)을 먼저 물어 둔다
  else if(S.labels.filter(l=>!l.peak).length+S.dots.length<2) return;   // 건물 후보가 둘은 있어야 한다(«실내·벽» 방향은 이름표가 치워져 묻지 않는다)
  AUTO.t0=AUTO.t0||now; if((kq.length||kBusy)&&now-Math.max(AUTO.t0,AUTO.warm)<(AUTO.ring?3000:6000)) return;  // 건물 이름(카카오)을 받는 중이면 6초까지 기다린다
  if(AUTO.sent){ const gap=now-AUTO.last; if(gap<AUTO.wait) return; if(AUTO.turn&&Math.abs(wrap(h-AUTO.hdg))<15&&gap<60000) return; }   // 바깥이 안 보였거나 못 알아봤으면 다른 쪽을 볼 때(또는 1분 뒤)
  autoCal(h);
}
async function autoCal(h){
  S.aiBusy=true; AUTO.n++; AUTO.sent++; AUTO.last=Date.now(); AUTO.hdg=h; AUTO.turn=false; AUTO.wait=0;
  const off0=S.userOff, giveUp='🧭 방향 자동 맞춤을 못 했어요 — 화면을 좌우로 끌어 맞추세요'+cmpTip(), ring=AUTO.ring&&!AUTO.refine;
  const busy=why=>{ logAdj({k:'busy',why:String(why||'').slice(0,90)}); AUTO.n--; AUTO.busyN++;   // v3.17 왜 바빴는지 진단 기록에(11-24 밤: 사방 찾기 한 장이 «바쁨»으로 끝났는데 까닭을 몰랐다)
    AUTO.wait=5000*2**(AUTO.busyN-1);   // v3.15 붐빔은 횟수에 안 친다 — 5·10·20초 뒤 다시, 네 번째 붐빔이면 그만(11-17 저녁: Gemini 503 이 몇 분씩)
    if(AUTO.busyN>=4){ AUTO.done=true; AUTO.refine=false; status('🧭 AI가 계속 바빠서 방향 자동 맞춤을 못 했어요 — 화면을 좌우로 끌어 맞추세요'+cmpTip()); }
    else status(`🧭 방향 자동 맞춤: AI가 바빠요 — ${Math.round(AUTO.wait/1000)}초 뒤 다시 해 봅니다`); };
  const what=ring?(cmpBad()?`🧭 나침반이 불안정해요(±${Math.round(S.cmpAcc)}°) — AI가 사방의 높은 건물로 방향을 찾는 중…`:'🧭 AI가 사방의 높은 건물로 방향을 찾는 중…'):'🧭 방향을 자동으로 맞추는 중…';
  status(what); let a;
  try{ a=await aiAsk(s=>{ if(!S.hold&&!drag) status(`${what} ${s}초`); },50,ring); }   // Worker 가 한 번 더·예비 모델까지 가면 40초 남짓
  catch(e){ if(AUTO.refine){ AUTO.refine=false; AUTO.done=true; return; }   // 다시 확인이 안 되면 첫 결과를 그대로 둔다
    if(/암호/.test(e.message)){ AUTO.done=true; status('🧭 방향 자동 맞춤 못 함 — '+e.message); } else busy(e.message); return; }
  finally{ S.aiBusy=false; AUTO.last=Date.now(); }
  const was=AUTO.refine, failed=!!a.res.error&&!(a.res.labels||[]).length, v=failed?null:visLearn(a);   // v3.14 보임/안 보임도 같이 배운다
  if((S.hold&&!was)||drag||S.userOff!==off0){ AUTO.done=true; AUTO.refine=false; return; }   // 기다리는 사이 손으로 맞췄다 → 그쪽을 따른다
  if(failed){ if(was){ AUTO.refine=false; AUTO.done=true; return; } busy(a.res.error||a.res.how); return; }   // Worker 가 «Gemini 붐빔·너무 늦음»을 알려 왔다
  if(v&&(v.blocked||v.dark)){ AUTO.n--; AUTO.turn=true; AUTO.wait=3000; if(was){ AUTO.refine=false; AUTO.done=true; return; }   // v3.15 실내·벽이거나 너무 어두우면 횟수에 안 치고 다른 쪽을 볼 때 다시
    status(v.blocked?'🧭 바깥이 안 보여요 — 창밖이나 트인 쪽을 비추면 방향을 맞춥니다':'🧭 어두워서 AI가 건물을 못 알아봐요 — 흐린 이름표는 확인 전이에요'); return; }
  S.lastFix=null; const fix=aiFix(a,true), m=S.lastFix;
  if(m!=null) AUTO.ring=false;   // v3.16 찾았으면 «다시 확인»은 평소대로(이제 화면 쪽 후보가 맞는 방향)
  // v3.13 크게(3°↑) 돌렸으면 한 번 더 확인한다 — AI 는 건넨 «계산상 자리»에 끌려 덜 돌리는 일이 있다(11-17 도심: 자동 −8° 뒤 손으로 −5° 더). 최대 3장 안에서
  if(m!=null&&Math.abs(m)>=3&&AUTO.n<3){ AUTO.refine=true; AUTO.wait=2500; status(fix+' · 한 번 더 확인할게요'); return; }
  if(m!=null){ AUTO.done=true; AUTO.refine=false; status(was?(Math.abs(m)<0.7?'🧭 다시 확인 — 방향이 맞아요':`🧭 다시 확인 — ${fmtD(-m)} 더 맞췄어요`):fix); return; }
  if(was){ AUTO.done=true; AUTO.refine=false; if(!AUTO.quiet) status('🧭 방향을 자동으로 맞췄어요'); return; }   // 다시 확인이 애매하면 첫 결과를 그대로 둔다
  // v3.16 화면 쪽 후보로 못 맞췄으면 나침반이 크게 틀렸을 수 있다 → 횟수에 안 치고 곧바로 사방에서 찾는다(11-23 아침: 여기서 «다른 쪽을 볼 때까지» 기다리다 끝났다)
  if(!ring){ AUTO.n--; AUTO.ring=true; AUTO.wait=1500; status('🧭 화면 쪽 건물로는 못 맞췄어요 — 사방의 높은 건물로 다시 찾아볼게요'); return; }
  if(S.fixWhy==='spread'&&!AUTO.redo){ AUTO.redo=true; AUTO.n--; AUTO.wait=2500; status('🧭 AI 답이 엇갈려요 — 한 번 더 물어볼게요'); return; }   // AI 는 물을 때마다 조금씩 다르게 짚는다 — 엇갈리면 곧바로 한 번 더
  AUTO.turn=true; AUTO.wait=12000; status(AUTO.n>=3?giveUp:'🧭 방향을 못 찾았어요 — 높은 건물이 보이는 쪽을 비추면 다시 해 봅니다'+cmpTip());
}

/* ---------- v3.14 눈에 보이는 건물만 — 폰을 멈추고 보면 AI가 후보마다 «보임/안 보임»을 가려 준다 ----------
   지도(높이 자료)만으로는 가로수·간판·자료에 없는 건물에 가린 것까지 알 수 없다. 그래서:
   · 확인 전 이름표는 흐리게, AI가 «보임»이라 하면 진하게(✓) + AI가 본 자리로 옮기고(지도와 어긋난 만큼, GPS·높이 자료 오차), «안 보임»이면 지운다.
   · 판정은 이 자리(40 m 안)에서만 쓴다 — 옮기면 다시 확인. 켤 때 방향 맞춤·🔍 의 답도 같이 쓴다.
   · 방향이 3° 넘게 틀린 사진에서는 «안 보임»을 매기지 않는다(화면 밖에 있을 뿐인 건물을 지우지 않게).
   · 멈춘 화면에 흐린 이름표가 있을 때만 묻는다(5초 간격, 한 번 켤 때 최대 40장). AI에 두 번 연달아 못 닿으면 1분 동안은 지도만으로. */
const VIS={at:null,m:new Map(),blk:[],n:0,last:0,hdg:0,wait:0,blind:0,fail:0,st:[]}, VIS_MAX=40;   // blk = AI가 «실내·벽(blocked)»이라 한 방향들(3분)
const visF=()=>(S.userOff||0)-(S.alphaOff??0);   // 화면 방향의 기준(보정값 − 나침반 맞춤). 이게 바뀐 만큼 «AI가 본 자리»를 따라 옮긴다
// 이름표를 지도 자리에서 얼마나 옮길지(°): 사진 찍을 때 잰 차이 d + 그 뒤 화면 방향 기준이 바뀐 만큼 — 끌기·자동 맞춤으로 방향을 고쳐도 AI가 본 실제 자리에 그대로 붙어 있다.
//  센서 기준이 새로 잡혔으면(앱 전환 등) 옮길 값을 알 수 없으니 지도 자리 그대로(보임 판정은 유지)
const visR=v=>v.ep===S.ep&&v.d!=null?v.d+wrap(visF()-v.F):0;
const visOn=()=>!!localStorage.aiUrl&&localStorage.aiVis!=='0';
function visPlace(){ if(S.lat==null) return; if(!VIS.at||bd(VIS.at[0],VIS.at[1],S.lat,S.lon)[1]>40){ VIS.at=[S.lat,S.lon]; VIS.m.clear(); VIS.blk.length=0; } }
// v3.15 지금 보는 방향이 AI가 «실내·벽»이라 한 방향(±15°, 3분 안, 같은 자리)인가 — 방향은 «화면 방향 − 기준 F»로 비교해 끌기·자동 맞춤에도 그대로
function visBlockedNow(B){ if(!VIS.blk.length||!visOn()) return false; B=B||camBasis(); if(!B) return false;
  const hr=headingOf(B.v)-visF(), now=Date.now(); return VIS.blk.some(b=>b.ep===S.ep&&now-b.t<180000&&Math.abs(wrap(hr-b.hr))<15); }
function visLearn(q){ // AI 답 → 후보마다 보임/안 보임, 보이면 지도와 어긋난 만큼(건물마다, 공통 방향 오차는 뺀다)
  visPlace(); const k=q.k, cx=q.W/2, hy=q.H/2, f=q.f, angX=x=>Math.atan((x/k-cx)/f)/D2R, angY=y=>Math.atan((hy-y/k)/f)/D2R, labs=q.res.labels||[];
  if(q.res.view==='blocked'){ VIS.blk.push({hr:wrap((q.h||0)-(q.off0||0)+(q.aOff0??0)),ep:q.ep,t:Date.now()}); if(VIS.blk.length>8) VIS.blk.shift(); return {seen:0,hidden:0,blocked:true}; }   // v3.15 실내·벽
  if(q.res.view==='dark') return {seen:0,hidden:0,dark:true};
  if(!labs.length) return {seen:0,hidden:0};                              // 아무것도 못 찾았으면(어둡거나 흔들림) 판정하지 않는다
  const got=new Map(); for(const r of labs){ const cd=q.byKey.get(r.key)||q.byName.get(r.name); if(!cd||r.x==null||cd.x==null||(r.conf??1)<0.6) continue; got.set(cd.key,{cd,r}); }
  const dOf=(cd,r)=>angX(r.x)-angX(cd.x)+(cd.vr||0);   // v3.15 지도 원래 자리 기준(이미 옮긴 이름표는 옮긴 만큼 더한다)
  // v3.18 ✓ 자리(건물마다 지도와 어긋난 만큼)는 방향이 맞을 때만 배운다 — 방향이 틀린 채 배우면 AI가 엉뚱하게 짚은 것까지 그 자리에 ✓ 로 박혔다
  //  (12-03: 한 탑의 ✓ 가 옆 단지 탑 위에 / 11-26 도심: 12~74° 어긋난 ✓). 방향 오차 = 300 m 넘는 건물들의 가운데값(없으면 전부)이 4° 안일 때만,
  //  건물마다 허용: 500 m 넘으면 3° · 150 m 넘으면 6° · 더 가까우면 12°(큰 단지는 어느 동을 짚었느냐에 따라 다르다). 방향이 틀렸으면 aiFix·visFix 가 먼저 고치고 다음 확인 때 배운다
  const all=[...got.values()].map(({cd,r})=>({cd,d:dOf(cd,r)})), farD=all.filter(e=>e.cd.dist==null||e.cd.dist>=300).map(e=>e.d).sort((a,b)=>a-b), allD=all.map(e=>e.d).sort((a,b)=>a-b);
  const DD=farD.length?farD:allD, med=DD.length?DD[DD.length>>1]:0, ok=Math.abs(med)<=4, tol=cd=>cd.dist==null?4:cd.dist>=500?3:cd.dist>=150?6:12;
  const canHide=got.size>=2&&Math.abs(med)<3, w=q.W*k; let seen=0,hidden=0;
  const F=wrap((q.off0||0)-(q.aOff0??0));
  for(const cd of q.cands){ const g=got.get(cd.key), o=VIS.m.get(cd.key);
    if(g){ const d=dOf(cd,g.r); if(!ok||Math.abs(d-med)>tol(cd)) continue;   // 방향이 틀렸거나, 혼자 크게 다르면(엉뚱한 건물을 짚은 것) 판정 보류
      const re=g.r.y==null?0:Math.max(-4,Math.min(4,angY(g.r.y)-angY(cd.y-6*k)+(cd.vre||0)));
      VIS.m.set(cd.key,{s:'seen',d,F,ep:q.ep,re,t:Date.now()}); seen++; }
    else if(canHide&&!cd.out&&cd.x>0.08*w&&cd.x<0.92*w&&!(o&&o.s==='seen')){ VIS.m.set(cd.key,{s:'hidden',t:Date.now()}); hidden++; }   // 화면 가장자리 후보는 빼고
  }
  // v3.19 믿음 표시등 — 먼 건물 둘 이상이 지도 자리 2° 안이면 «방향 확인», 같이 4° 넘게 어긋나 있으면 visCheck 가 «경고»로 쓴다
  const farN=farD.filter(d=>Math.abs(d-med)<=4).length, same=q.ep===S.ep&&S.userOff===q.off0;
  if(same&&farD.length>=2&&farN>=2&&Math.abs(med)<=2){ S.conf={t:Date.now(),ep:S.ep,by:'ai',n:farN}; S.warn=null; }
  return {seen,hidden,med:farD.length?med:null,farN,same};
}
function visUnpin(){ for(const v of VIS.m.values()) if(v.s==='seen') v.d=null; }   // v3.18 손으로 끌면 ✓ 이름표도 같이 움직인다 — AI가 본 자리에 묶여 있으면 끌어도 ✓ 만 제자리라 어긋나 보였다(12-03). 확인(✓)은 그대로
function visSum(){ const se=[],hi=[]; for(const [k,v] of VIS.m){ if(v.s==='seen') se.push([k,+visR(v).toFixed(1),+v.re.toFixed(1)]); else hi.push(k); }
  return {on:visOn(),n:VIS.n,seen:se.slice(0,30),hidden:hi.slice(0,30),blk:VIS.blk.length}; }
function visTick(){
  if(!visOn()||S.aiBusy||drag||$('hud').hidden||document.hidden||!$('cam').videoWidth||!S.blds.length||!S.M) return;
  if(autoOn()&&!AUTO.done) return;                                       // 켤 때 방향 맞춤이 먼저
  const now=Date.now(); if(VIS.n>=VIS_MAX) return;
  const B=camBasis(); if(!B) return; const h=headingOf(B.v), p=Math.asin(Math.max(-1,Math.min(1,B.v[2])))/D2R;
  VIS.st.push([h,p]); if(VIS.st.length>3) VIS.st.shift();
  if(VIS.st.length<3||VIS.st.some(s=>Math.abs(wrap(s[0]-h))>2.5||Math.abs(s[1]-p)>2.5)||p<-20||p>35) return;   // 1초쯤 가만히
  const un=S.labels.filter(l=>!l.peak&&l.dim).length; if(!un) return;    // 확인 전(흐린) 이름표가 있을 때만
  const gap=now-VIS.last, moved=Math.abs(wrap(h-VIS.hdg))>=15;
  if(gap<5000||(gap<VIS.wait&&!(VIS.blind&&moved))||(un<2&&gap<15000)||((kq.length||kBusy)&&gap<8000)) return;   // AI가 못 알아봤으면 20초(다른 쪽을 보면 바로), 바빴으면 6초
  visCheck(h);
}
async function visCheck(h){
  S.aiBusy=true; VIS.n++; VIS.last=Date.now(); VIS.hdg=h; status('👀 보이는 건물을 AI가 확인하는 중…'); let a;
  const fail=()=>{ VIS.fail++; VIS.blind=0; VIS.wait=Math.min(60000,6000*2**(VIS.fail-1)); status(`👀 AI가 바빠요 — ${Math.round(VIS.wait/1000)}초 뒤 다시 확인해요 · 흐린 이름표는 확인 전`); };   // v3.15 6·12·24·48·60초 — 흐린 채로 기다린다
  try{ a=await aiAsk(null,50); }
  catch(e){ if(/암호/.test(e.message)){ VIS.n=VIS_MAX; status('👀 AI 확인 못 함 — '+e.message); } else fail(); return; }
  finally{ S.aiBusy=false; VIS.last=Date.now(); }
  if(a.res.error&&!(a.res.labels||[]).length){ fail(); return; }
  VIS.fail=0; const v=visLearn(a);
  if(v.blocked){ VIS.blind=0; VIS.wait=5000; return; }                     // 알림은 compute 가 띄운다(🧱)
  if(v.dark){ VIS.blind=1; VIS.wait=30000; status('🌙 어두워서 AI가 건물을 못 알아봐요 — 흐린 이름표는 확인 전이에요'); return; }
  const fx=visFix(a);
  if(!fx&&v.same&&v.med!=null&&v.farN>=2&&Math.abs(v.med)>4) S.warn={t:Date.now(),d:+v.med.toFixed(1)};   // v3.19 먼 건물들이 같이 어긋나 있는데 못 고쳤다(둘뿐·손으로 막 맞춤 등) → 빨강
  VIS.blind=v.seen+v.hidden?0:1; VIS.wait=VIS.blind?20000:5000;
  status((v.seen+v.hidden?`👀 AI 확인 — 보임 ${v.seen} · 안 보임 ${v.hidden}`:'👀 AI가 건물을 못 알아봤어요 — 트인 쪽을 비춰 보세요')+(fx?` · 🧭 방향 ${fmtD(-S.lastFix)} 맞춤`:''));
}
// v3.17 보임 확인 답으로도 방향을 고친다 — 켤 때 맞춤이 실패했거나(Gemini 붐빔 → 가벼운 모델), 폰을 돌리거나 시간이 지나 어긋나도 저절로(11-24 밤: 손으로 여섯 번 끌어 맞춤).
//  손으로 막 맞췄으면 30초는 손을 믿는다 · 1.5° 넘게 어긋나야 · v3.18 셋 이상(가벼운 모델 Lite 는 넷)이 같은 만큼 어긋나야 — 둘만 보고 돌리면 AI가 둘을 잘못 짚었을 때 엉뚱하게 돌아간다(12-03: 두 건물이 같이 14° 어긋나 보였지만 방향은 맞았다) · 45° 까지
function visFix(a){
  if(!autoOn()||Date.now()-(S.dragT||0)<30000) return null;
  const lite=/lite[^→]*\sOK\s/.test(a.res.how||'');
  S.lastFix=null; const msg=aiFix(a,true,{tag:'vis',minIn:lite?4:3,bigMinIn:3,minMove:1.5,maxMove:45}); return S.lastFix?msg:null;
}

/* ================================================================
   v4.0 새 화면 — 여기부터는 보여 주는 일만 한다(방향·AI 계산 없음)
   ================================================================ */
const DIRS=['북','북북동','북동','동북동','동','동남동','남동','남남동','남','남남서','남서','서남서','서','서북서','북서','북북서'];
function dirName(h){ return DIRS[Math.round((((h%360)+360)%360)/22.5)%16]; }
// 손글씨 «저게뭐야?» — [왼쪽 자리, 획들]. 시작 화면과 찰칵 사진이 같이 쓴다. 물음표의 점은 (459, 92)
const WORD=[[0,'M10 25C24 22 40 21 55 22M34 23C31 44 22 62 7 77M31 47C38 58 46 67 57 74M60 48C67 46 75 46 83 46M84 7C85 36 85 65 83 96'],
  [104,'M9 24C20 22 32 21 43 22C42 45 33 67 13 83M45 49L64 48M66 14C67 38 67 62 66 88M88 6C89 36 89 66 87 97'],
  [212,'M14 14C13 26 13 36 14 47M13 14C28 12 42 12 54 13C55 25 55 36 54 46M14 46C28 45 41 45 54 45M4 67C24 65 44 64 66 63M35 66C35 77 34 87 30 97M68 79C74 79 80 78 86 78M88 6C89 36 89 66 87 98'],
  [318,'M34 25C18 25 9 36 9 50C9 64 19 75 33 75C47 75 57 63 57 49C57 36 48 25 34 25M76 6C77 36 77 66 75 98M78 37L97 36M77 60L97 59'],
  [424,'M10 30C11 14 24 6 38 7C54 8 62 20 58 34C54 47 36 50 35 69']];

/* 해의 방위·고도(°) — 간단한 식(오차 0.1° 안쪽). 나침반 눈금의 해 표시와 «해로 맞추기»에 쓴다 */
function sunPos(t,lat,lon){
  const d=t/864e5-10957.5, g=(357.529+.98560028*d)*D2R, L=(280.459+.98564736*d+1.915*Math.sin(g)+.02*Math.sin(2*g))*D2R, e=(23.439-3.6e-7*d)*D2R;
  const ra=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L)), de=Math.asin(Math.sin(e)*Math.sin(L)), H=((18.697374558+24.06570982441908*d)*15+lon)*D2R-ra, la=lat*D2R;
  return [((Math.atan2(-Math.cos(de)*Math.sin(H),Math.sin(de)*Math.cos(la)-Math.cos(de)*Math.sin(la)*Math.cos(H))/D2R)+360)%360,Math.asin(Math.sin(la)*Math.sin(de)+Math.cos(la)*Math.cos(de)*Math.cos(H))/D2R];
}

/* 나침반 눈금 — 가운데가 지금 보는 쪽. 5°마다 짧은 금, 45°마다 방위 글자, 해가 떠 있으면 해 */
function drawTape(g,h,[x0,y0,w,hh],sun){
  const cx=x0+w/2, ppd=2.7, half=w/2/ppd; g.save(); g.textAlign='center'; g.textBaseline='alphabetic'; g.lineCap='round'; const fade=x=>Math.max(0,1-Math.pow(Math.abs(x-cx)/(w/2),2.6));
  for(let a=Math.ceil((h-half)/5)*5;a<=h+half;a+=5){ const x=cx+(a-h)*ppd, k=((a%360)+360)%360, big=k%45===0; g.globalAlpha=fade(x)*(big?1:k%15===0?.8:.45); g.strokeStyle='#fff8ea'; g.lineWidth=big?2:1.3; g.beginPath(); g.moveTo(x,y0); g.lineTo(x,y0+(big?9:k%15===0?7:4)); g.stroke();
    if(big){ g.font=`700 ${k%90===0?13:11.5}px ${FONT}`; g.fillStyle='#fff8ea'; g.fillText(DIRS[k/22.5],x,y0+23); } }
  const s=sun===undefined?(S.lat!=null?(S.sunT>Date.now()-30000?S.sun:(S.sunT=Date.now(),S.sun=sunPos(S.sunT,S.lat,S.lon))):null):sun;
  if(s&&s[1]>-1){ const dx=wrap(s[0]-h); if(Math.abs(dx)<half){ const x=cx+dx*ppd; g.globalAlpha=fade(x); g.fillStyle='#ffd36b'; g.beginPath(); g.arc(x,y0-7,3.6,0,7); g.fill(); } }
  g.globalAlpha=1; g.fillStyle='#ff9466'; g.beginPath(); g.moveTo(cx-5,y0-8); g.lineTo(cx+5,y0-8); g.lineTo(cx,y0-1); g.closePath(); g.fill(); g.restore();
}

/* 알림 — 큰 글 한 줄과 작은 글 한 줄. 앞의 그림 글자는 선 그림으로 바꾸고, 다 읽을 만하면 접는다 */
const TICON={'🧭':'compass','🔍':'eye','👀':'eye','☁️':'cloud','🧱':'wall','🌙':'night','📤':'ok','🔴':'warn','🟢':'ok'};
function sayParts(m){ const e=m.match(/^(🧭|🔍|👀|☁️|🧱|🌙|📤|🔴|🟢)\s*/u), ic=e?TICON[e[1]]:'compass'; if(e) m=m.slice(e[0].length);
  m=m.replace(/⚙︎\s*→\s*/g,'설정 → ').replace(/⚙︎/g,'«설정»').replace(/📸/g,'«찰칵»').replace(/🧭\s+/g,'').replace(/🧭/g,'«방향»').replace(/👀\s*/g,'').replace(/🔍/g,'«확인»');
  const i=m.indexOf(' — '); return i<0?[ic,m,'']:[ic,m.slice(0,i),m.slice(i+3)]; }
function toastUI(){ const m=S.msg||'', el=$('toast'); if(m!==S.msgSeen){ S.msgSeen=m; S.msgT=Date.now(); }
  const idle=!m||/^눈높이 해발/.test(m)||/^위치 권한/.test(m), stay=/중…( \d+초)?$|^가까운 건물에 가려/.test(m), on=!idle&&(stay||Date.now()-S.msgT<(m.length>30?8500:5500));
  if(on&&el.dataset.m!==m){ el.dataset.m=m; const [ic,a,b]=sayParts(m); el.querySelector('use').setAttribute('href','#i-'+ic); el.querySelector('b').textContent=a; el.querySelector('span').textContent=b; }
  if(el.hidden===on){ el.hidden=!on; S.avoidT=0; } }
function diagUI(){ const cb=camBasis(), R=[], h=cb&&headingOf(cb.v), up=cb&&Math.round(Math.asin(Math.max(-1,Math.min(1,cb.v[2])))/D2R);
  R.push(['위치',S.lat==null?'아직 못 받았습니다':`약 ${Math.round(S.acc)} m 안`]);
  R.push(['방향',h==null?'센서를 기다립니다':`${dirName(h)} ${Math.round(h)%360}°`+(S.cmpAcc>0?`, 나침반 ±${Math.round(S.cmpAcc)}°`:'')+(Math.abs(S.userOff)>=.5?`, 보정 ${fmtD(S.userOff)}`:'')]);
  if(cb) R.push(['기울기',up===0?'수평':`${Math.abs(up)}° ${up>0?'위':'아래'}`]);
  R.push(['눈높이',S.blds.length?`해발 ${Math.round(S.eye)} m · ${S.floor}층`:'-']); R.push(['건물 지도',S.blds.length?`${S.blds.length.toLocaleString()}동`:S.loading?'받는 중':'없음']);
  if(S.msg&&!/^눈높이/.test(S.msg)){ const [,a,b]=sayParts(S.msg); R.push(['알림',a+(b?`. ${b}`:'')]); } R.push(['판','v'+VER]);
  const el=$('diag'), t=R.map(r=>r.join('|')).join('\n'); if(el.dataset.t===t) return; el.dataset.t=t; el.innerHTML=''; for(const [a,b] of R){ const x=document.createElement('dt'), y=document.createElement('dd'); x.textContent=a; y.textContent=b; el.append(x,y); } }
$('chip').onclick=()=>{ const d=$('diag'); d.hidden=!d.hidden; $('chip').setAttribute('aria-expanded',String(!d.hidden)); if(!d.hidden){ hideCard(); diagUI(); } };

/* 두 손가락 확대 — 영상만 키우고 계산은 원래 화면 기준으로 둔다 */
function zoomUI(){ const z=S.zoom||1; $('cam').style.transform=z>1?`scale(${z})`:''; const b=$('zoom'); b.hidden=z===1; b.textContent=z.toFixed(1)+'×'; }
function setZoom(z){ z=Math.max(1,Math.min(5,z)); S.zoom=z<1.05?1:z; zoomUI(); }
$('zoom').onclick=()=>{ setZoom(1); compute(); };

/* 톡 누른 자리의 이름표 — 상자를 눌렀으면 그 상자, 아니면 44 px 안 가장 가까운 점 */
function tapAt(x,y,L){ for(const p of S.boxes||[]) if(x>p.bx-4&&x<p.bx+p.bw+4&&y>p.by-4&&y<p.by+p.bh+4) return p.l;
  let best=null,m=44*44; for(const l of L){ const d2=(l.x-x)**2+(l.y-y)**2; if(d2<m){ m=d2; best=l; } } return best; }

/* 건물 카드 — 이름·방향·거리·층수와 옆에서 본 그림(가로세로 같은 비율) */
function cardFor(l){ S.card=l.key;
  if(l.pk){ const p=l.pk; showCard({name:p.name,az:p.az,d:p.d,top:p.top,peak:true,g:S.ground,eye:S.eye,lat:null}); return; }
  const b=l.b; if(!b){ showCard({name:l.name,az:0,d:l.dist||0}); return; }
  const lv=parseInt(b.t['building:levels']); showCard({name:l.name,az:b.az,d:b.d,h:l.h||b.h,lv,sure:!!(b.t.height||b.t['building:height']),n:l.n,g:S.ground,bg:b.ground,eye:S.eye,lat:b.c[0],lon:b.c[1],w:b.ar<60?2*b.d*Math.tan(b.ar*D2R):30,ok:l.ok,dim:l.dim}); }
function showCard(o){ $('cName').textContent=o.name||'이름이 적혀 있지 않은 건물';
  const P=[`${dirName(o.az)}쪽 ${km(o.d)}`]; if(o.peak) P.push(`해발 ${Math.round(o.top)} m`); else { if(o.n>1) P.push(`${o.n}개 동이 보입니다`); if(o.lv) P.push(`${o.lv}층`); if(o.h&&(o.sure||o.lv)) P.push(o.sure?`높이 ${Math.round(o.h)} m`:`높이 약 ${Math.round(o.h/5)*5} m`); }
  $('cSub').textContent=P.join(' · '); $('cFig').innerHTML=o.g==null||!o.peak&&!o.sure&&!o.lv?'':sideView(o);
  $('cNote').textContent=o.note||(o.dim?'아직 AI가 확인하지 않은 이름입니다.':o.h&&!o.sure&&o.lv?'높이는 층수로 어림한 값입니다.':''); $('cNote').hidden=!$('cNote').textContent;
  const a=$('cMap'); a.hidden=o.lat==null; if(o.lat!=null) a.href=`https://map.kakao.com/link/map/${encodeURIComponent(o.name||'이 건물')},${o.lat.toFixed(6)},${o.lon.toFixed(6)}`;
  $('card').hidden=false; S.avoidT=0; $('diag').hidden=true; $('chip').setAttribute('aria-expanded','false'); }
function hideDiag(){ $('diag').hidden=true; $('chip').setAttribute('aria-expanded','false'); } function hideCard(){ S.card=null; if(!$('card').hidden){ $('card').hidden=true; S.avoidT=0; } }
$('cardX').onclick=()=>{ hideCard(); if(typeof TOUR!=='undefined') TOUR.unpick(); };
function sideView(o){ // 옆에서 본 그림. 왼쪽 점 = 내 눈, 점선 = 눈길. 가로와 세로가 같은 비율이다
  const W=264, L=10, X=W-44, top=o.peak?o.top:o.bg+o.h, lo=Math.min(o.g,o.peak?o.g:o.bg), hi=Math.max(top,o.eye), k=Math.min((X-L)/Math.max(o.d,1),62/Math.max(hi-lo,1)), H=Math.round(Math.max(48,(hi-lo)*k+32)), gy=H-16, y=z=>gy-(z-lo)*k, x1=L+o.d*k, bw=Math.max(3,Math.min(26,(o.w||20)*k)), ang=elev(top-o.eye,o.d), r=n=>n.toFixed(1), tl=x1>W-60?'end':'start';
  const body=o.peak?`<path class="hill" d="M${r(Math.max(L+8,x1-46))} ${r(y(o.g))}Q${r(x1-14)} ${r(y(o.g+(top-o.g)*.35))} ${r(x1)} ${r(y(top))}Q${r(x1+12)} ${r(y(o.g+(top-o.g)*.4))} ${r(Math.min(W-2,x1+36))} ${r(y(o.g))}z"/>`:`<rect class="bd" x="${r(x1)}" y="${r(y(top))}" width="${r(bw)}" height="${r(Math.max(2,(top-o.bg)*k))}" rx="1"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="옆에서 본 그림. ${ang>=0?'올려다보는':'내려다보는'} 각도 ${Math.abs(ang).toFixed(1)}도"><path class="gd" d="M2 ${r(y(o.g))}L${r(L+16)} ${r(y(o.g))}L${r(x1-6)} ${r(y(o.peak?o.g:o.bg))}L${W-2} ${r(y(o.peak?o.g:o.bg))}"/>${body}<path class="me" d="M${L} ${r(y(o.g))}V${r(y(o.eye))}"/><circle class="ey" cx="${L}" cy="${r(y(o.eye))}" r="3"/><path class="sl" d="M${L+4} ${r(y(o.eye))}L${r(x1)} ${r(y(top))}"/><text x="${L+2}" y="${H-2}">나</text><text x="${r((L+x1)/2)}" y="${H-2}" text-anchor="middle">${km(o.d)}</text><text x="${r(tl==='end'?x1-6:x1+bw+5)}" y="${r(Math.max(10,y(top)+(tl==='end'?-3:8)))}" text-anchor="${tl}">${ang>=0?'올려':'내려'}본각 ${Math.abs(ang).toFixed(1)}°</text></svg>`; }

/* 화면 꺼짐 막기 · 다른 앱에 갔다 오면 멈춘 영상 다시 켜기 */
let wl=null; async function wake(){ try{ if(navigator.wakeLock&&!document.hidden&&document.body.classList.contains('live')) wl=await navigator.wakeLock.request('screen'); }catch(e){} }
document.addEventListener('visibilitychange',()=>{ if(document.hidden||!document.body.classList.contains('live')) return; wake(); const v=$('cam'); if(v.srcObject&&v.paused) v.play().catch(()=>{}); });

/* 시작 화면 — 손글씨가 써지고, 그림 속 진짜 건물에 이름표가 붙는다 */
{ let i=0; $('wm').innerHTML=WORD.map(([x,s])=>`<g transform="translate(${x} 0)">`+s.split('M').slice(1).map(q=>`<path pathLength="1" style="--i:${i++}" d="M${q}"/>`).join('')+'</g>').join('')+`<circle style="--i:${i}" cx="459" cy="92" r="7"/>`; }
const HERO={tall:{w:1080,h:2160,f:540/Math.tan(22*D2R),t:[['롯데월드타워','7.5 km · 123층',23.52,43.19,52,-1],['서울숲트리마제','1.7 km · 47층',39.34,44.21,16,1],['트레이드타워','5.0 km',78.86,45.18,70,0]]},wide:{w:1920,h:1080,f:960/Math.tan(32*D2R),t:[['롯데월드타워','7.5 km · 123층',15.1,37.23,16,0],['서울숲트리마제','1.7 km · 47층',26.41,39.92,26,1],['트레이드타워','5.0 km',52.23,42.53,34,0],['타워팰리스','7.0 km · 66층',73.99,43.85,30,0],['강남파이낸스센터','5.4 km · 45층',93.93,42.25,28,0]]}};   // f 는 그 그림을 그린 초점거리(둘러보기 첫 장면을 그림에 꼭 맞추려고 쓴다). t = [이름, 작은 글, 그림에서의 가로 %, 세로 %, 띄울 높이 px, 좌우]
function heroNow(){ const W=innerWidth, H=innerHeight, p=W>=H?HERO.wide:HERO.tall, s=Math.max(W/p.w,H/p.h); return {p,s,W,H,x:q=>W/2+(q/100-.5)*p.w*s,y:q=>H/2+(q/100-.5)*p.h*s}; }
function heroTags(){ // 자리가 되는 이름표만 놓는다 — 제목·단추·다른 이름표를 덮지 않게 높이와 좌우를 바꿔 본다
  const q=heroNow(), box=$('tags'), rg=document.createRange(); rg.selectNodeContents($('head').querySelector('p')); const no=[$('wm'),rg,$('deck')].map(e=>e.getBoundingClientRect()).filter(r=>r.width).map(r=>[r.left-6,r.top-4,r.right+6,r.bottom+4]), stems=[]; box.innerHTML='';
  const P=q.p.t.map(([n,sub,x,y,up,side])=>({n,sub,X:q.x(x),Y:q.y(y),up,side})).filter(o=>o.X>14&&o.X<q.W-14&&o.Y>40&&o.Y<q.H-20);
  P.forEach((o,i)=>{ const e=document.createElement('div'); e.className='nt'; e.innerHTML='<i></i><p><b></b><span></span></p>'; e.querySelector('b').textContent=o.n; e.querySelector('span').textContent=o.sub; box.appendChild(e); const p=e.querySelector('p'), w=p.offsetWidth, h=p.offsetHeight;
    for(const u of [o.up,o.up+22,o.up+46,o.up-10,o.up+70,14]) for(const s of [o.side,0,-1,1]){ const x0=Math.max(8,Math.min(q.W-8-w,s<0?o.X-w+16:s>0?o.X-16:o.X-w/2)), y1=o.Y-u, y0=y1-h, x1=x0+w;
      if(no.some(a=>x0<a[2]&&x1>a[0]&&y0<a[3]&&y1>a[1])||no.some(a=>o.X>a[0]&&o.X<a[2]&&o.Y>a[1]&&y1<a[3])||stems.some(a=>a[0]>x0-5&&a[0]<x1+5&&a[1]<y1&&a[2]>y0)||P.some(k=>k!==o&&k.X>x0-6&&k.X<x1+6&&k.Y>y0-6&&k.Y<y1+8)) continue;
      e.style.cssText=`left:${o.X.toFixed(1)}px;top:${o.Y.toFixed(1)}px;--u:${u}px;--dx:${(x0-o.X).toFixed(1)}px;--i:${i}`; no.push([x0-5,y0-4,x1+5,y1+4]); stems.push([o.X,y1,o.Y]); return; }
    e.remove(); }); }
addEventListener('resize',()=>{ if(!$('start').hidden) heroTags(); }); heroTags();

/* 층수 단추 */
for(const b of document.querySelectorAll('[data-step]')) b.onclick=()=>{ const i=b.parentNode.querySelector('input'), v=Math.max(1,Math.min(123,(+i.value||1)+ +b.dataset.step)); i.value=v; i.dispatchEvent(new Event('change')); };
{ const f=+localStorage.floor||0, b=$('fLast'); if(f>1){ b.hidden=false; b.textContent=`지난번 ${f}층`; b.onclick=()=>{ $('floor').value=f; b.hidden=true; }; } }
$('home').onclick=()=>location.reload();
$('errGo').onclick=()=>{ $('err').hidden=true; start(); }; $('errX').onclick=()=>{ $('err').hidden=true; };
$('errOpen').onclick=()=>{ location.href='kakaotalk://web/openExternal?url='+encodeURIComponent(location.href); };

/* 카메라 없이 둘러보기 — 누를 때만 scene.js·tour.js 를 받는다 */
const PHONE=matchMedia('(pointer:coarse)').matches; document.body.classList.toggle('pc',!PHONE);
const addJS=u=>new Promise((ok,no)=>{ const s=document.createElement('script'); s.src=u; s.onload=ok; s.onerror=()=>no(new Error(u)); document.head.appendChild(s); });
async function look(){ if(S.looking) return; if(document.body.classList.contains('live')){ location.replace('./?look=1'); return; } S.looking=true;   // 카메라를 보던 중이면 새로 연다
  $('err').hidden=true; $('load').hidden=false; document.body.classList.add('loading');
  try{ if(typeof Scene==='undefined') await addJS('scene.js?v=40'); if(typeof TOUR==='undefined') await addJS('tour.js?v=40'); await TOUR.open(k=>{ $('loadB').style.transform=`scaleX(${k})`; }); }
  catch(e){ console.warn(e); err('모형을 그리지 못했습니다',/webgl/.test(String(e&&e.message))?'이 기기의 브라우저가 3차원 그림을 지원하지 않습니다.':'지도 자료를 받지 못했습니다. 연결을 확인하고 다시 눌러 주세요.',{noRetry:true,close:true}); }
  $('load').hidden=true; document.body.classList.remove('loading'); S.looking=false; }
$('look').onclick=look; $('errLook').onclick=look; if(/[?&]look=1/.test(location.search)) look();
