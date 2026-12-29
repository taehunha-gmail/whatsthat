'use strict';
/* 저게뭐야? v4.0 «둘러보기» — 카메라 없이 보는 서울 모형
   이름표에 쓰는 자료(건물 윤곽·층수·높이, 지형)를 그대로 세워 WebGL2 로 그린다. «카메라 없이 둘러보기»를 눌렀을 때만 불러온다.
   한강·다리·큰길은 data/han.json(OpenStreetMap). 그림자는 해 쪽에서 한 번 그려 둔 깊이 그림으로 만든다.
   좌표: 보는 자리가 원점, x 동 · y 북 · z 해발(m). 화면 계산(초점거리·땅의 굽음)은 app.js 의 이름표 계산과 같아서 이름표가 건물 위에 놓인다. */
const Scene = (() => {
  const D = Math.PI / 180, BEND = (1 - 0.13) / (2 * 6371000);
  let gl = null, cv = null, prog = {}, G = null, B = null, T = null, map = null, ao = null, shd = null, shdKey = '', low = false, eyeZ = 0;

  /* ---------- 쉐이더 ---------- */
  const HEAD = `#version 300 es
  precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow;`;
  const SKY = `
  uniform vec3 uSun, uMix; uniform float uTime;
  float h21(vec2 p){ p=fract(p*vec2(123.34,345.45)); p+=dot(p,p+34.345); return fract(p.x*p.y); }
  float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
  vec3 dith(vec3 c){ return c+(h21(gl_FragCoord.xy*.731)-.5)/170.; }                                  // 하늘에 띠가 지지 않게
  vec3 skyBase(vec3 d){
    float h=clamp(d.z,0.,1.), a=dot(normalize(d.xy+1e-5),normalize(uSun.xy+1e-5));
    vec3 c=vec3(0.);
    if(uMix.x>0.){ vec3 k=mix(vec3(.83,.89,.93),vec3(.53,.72,.90),smoothstep(0.,.22,h)); k=mix(k,vec3(.20,.44,.76),smoothstep(.10,.80,h)); k+=vec3(.10,.07,.02)*smoothstep(.2,1.,a)*(1.-smoothstep(0.,.5,h)); c+=k*uMix.x; }
    if(uMix.y>0.){ vec3 lo=mix(vec3(.62,.34,.53),vec3(.98,.60,.36),smoothstep(-.35,1.,a)), k=mix(lo,mix(vec3(.43,.25,.50),vec3(.80,.40,.44),smoothstep(-.2,1.,a)),smoothstep(0.,.17,h));
      k=mix(k,vec3(.245,.18,.43),smoothstep(.09,.36,h)); k=mix(k,vec3(.095,.10,.28),smoothstep(.26,.80,h)); c+=k*uMix.y; }
    if(uMix.z>0.){ vec3 k=mix(vec3(.300,.215,.335),vec3(.105,.105,.235),smoothstep(-.02,.17,h)); k=mix(k,vec3(.030,.040,.115),smoothstep(.10,.62,h)); c+=k*uMix.z; }
    return c; }
  vec3 sky(vec3 d){ vec3 c=skyBase(d); float s=max(dot(d,uSun),0.);
    c+=uMix.y*(vec3(1.,.58,.26)*pow(s,14.)*.20+vec3(1.,.74,.44)*pow(s,260.)*.42)+uMix.x*vec3(1.,.95,.85)*(pow(s,10.)*.10+pow(s,400.)*.6); return c; }
  vec3 haze(vec3 d){ return sky(normalize(vec3(d.xy,max(d.z,.012)))); }
  vec3 moon(vec3 n){ return vec3(.105,.125,.215)*uMix.z*max(dot(n,normalize(vec3(-.55,.35,.75)))*.8+.2,0.); }`;
  const PROJ = `
  uniform vec3 uR,uU,uV,uE; uniform vec2 uK; uniform float uNear,uFar; uniform mat4 uL;
  vec4 proj(vec3 w){ float d2=dot(w.xy,w.xy); vec3 q=vec3(w.xy,w.z-uE.z-d2*${BEND.toExponential(6)}); vec3 c=vec3(dot(q,uR),dot(q,uU),dot(q,uV)); return vec4(c.x/uK.x,c.y/uK.y,(c.z*(uFar+uNear)-2.*uFar*uNear)/(uFar-uNear),c.z); }`;
  const LIT = `
  uniform sampler2DShadow uSh; uniform float uShOn, uShR; in vec3 sc;
  float shade(float bias){ if(uShOn<.01) return 1.; vec3 q=sc*.5+.5; vec2 e=abs(sc.xy); float edge=smoothstep(1.,.94,max(e.x,e.y)); if(edge<=0.) return 1.;
    float a=h21(gl_FragCoord.xy)*6.283, s=0.; vec2 r=vec2(cos(a),sin(a))*1.7/uShR; q.z-=bias;
    s=texture(uSh,vec3(q.xy+r,q.z))+texture(uSh,vec3(q.xy-r,q.z))+texture(uSh,vec3(q.xy+vec2(-r.y,r.x)*.55,q.z))+texture(uSh,vec3(q.xy-vec2(-r.y,r.x)*.55,q.z)); return mix(1.,s*.25,uShOn*edge); }`;
  const VS_SKY = `${HEAD}
  in vec2 p; uniform vec3 uR,uU,uV; uniform vec2 uK; out vec3 dir;
  void main(){ dir=uV+uR*p.x*uK.x+uU*p.y*uK.y; gl_Position=vec4(p,.99999,1.); }`;
  const FS_SKY = `${HEAD}
  in vec3 dir; out vec4 o; ${SKY}
  void main(){ vec3 d=normalize(dir); vec3 c=sky(vec3(d.xy,max(d.z,-.02)));
    float disc=smoothstep(.99990,.999945,dot(d,uSun)); c=mix(c,max(c,vec3(1.,.94,.76)),disc*(uMix.y+uMix.x));
    vec2 q=vec2(atan(d.x,d.y)*58.,asin(clamp(d.z,-1.,1.))*62.), id=floor(q); float r=h21(id);          // 별: 노을에는 위쪽에만 몇 개, 밤에는 조금 더
    if(r>.86&&d.z>.05){ vec2 at=vec2(h21(id+3.1),h21(id+7.7))*.7+.15; float s=smoothstep(.07,.0,length(fract(q)-at))*fract(r*91.); c+=vec3(.95,.93,1.)*s*(uMix.z*.9+uMix.y*.75*smoothstep(.3,.7,d.z)); }
    o=vec4(dith(c),1.); }`;
  const VS_LAND = `${HEAD}
  in vec3 p; in vec4 a; ${PROJ} out vec3 wp, nn, sc; out float wat;
  void main(){ wp=p; nn=vec3(a.xy,sqrt(max(0.,1.-dot(a.xy,a.xy)))); wat=a.z; sc=(uL*vec4(p,1.)).xyz; gl_Position=proj(p); }`;
  const FS_LAND = `${HEAD}
  in vec3 wp, nn; in float wat; uniform vec3 uE; uniform float uHaze, uMapR, uAoR, uAoL, uCity; uniform sampler2D uMap, uAo; out vec4 o; ${SKY} ${LIT}
  void main(){ vec3 q=vec3(wp.xy,wp.z-uE.z); float dist=length(q); vec3 d=q/dist, n=normalize(nn);
    vec2 uv=wp.xy/uMapR; float in1=smoothstep(1.,.97,max(abs(uv.x),abs(uv.y))); vec4 m=texture(uMap,uv*vec2(.5,-.5)+.5)*in1; float w=mix(smoothstep(.42,.58,wat),m.b,in1);   // 지도 그림: r 큰길, g 녹지, b 물
    float hill=mix(clamp(smoothstep(.045,.17,1.-n.z)+smoothstep(55.,120.,wp.z),0.,1.)*(1.-w),smoothstep(.62,.9,m.g),in1), park=smoothstep(.2,.45,m.g)*(1.-hill)*in1;
    vec3 town=mix(vec3(.63,.605,.63),vec3(.80,.775,.745),uMix.x), wood=vec3(.25,.335,.225), lawn=vec3(.46,.53,.335); vec3 al=mix(mix(town,lawn,park*.9),wood,hill); al*=.88+.24*n2(wp.xy/mix(30.,9.,max(hill,park*.6))); al=mix(al,mix(vec3(.45,.44,.48),vec3(.58,.58,.60),uMix.x),m.r*.8*(1.-w));
    vec2 au=wp.xy/uAoR; float ain=smoothstep(1.,.94,max(abs(au.x),abs(au.y))), oc=0.; if(ain>0.){ au=au*vec2(.5,-.5)+.5; oc=(textureLod(uAo,au,uAoL).r*.9+textureLod(uAo,au,uAoL+1.5).r+textureLod(uAo,au,uAoL+3.).r*1.1)/3.*ain; } float occ=1.-.62*smoothstep(0.,.85,oc);   // 건물 발치의 옅은 그늘
    float tw=smoothstep(uCity*.88,uCity*1.12,dist)*(1.-max(hill,park))*(1.-w); vec2 bg=wp.xy/41., bw=fwidth(bg); float bk=1.-smoothstep(.25,.9,max(bw.x,bw.y)); al*=mix(1.,mix(.66,.44+.52*h21(floor(bg)),bk),tw);   // 낮은 건물을 세우지 않은 먼 동네 — 지붕들처럼 얼룩지게
    vec3 up=skyBase(vec3(0.,0.,1.)), side=skyBase(normalize(vec3(n.xy+1e-4,.12)));
    vec3 sun=uMix.x*vec3(.95,.88,.76)+uMix.y*vec3(1.35,.62,.30); float s=max(dot(n,uSun),0.); if(s>0.) s*=shade(.0012);
    vec3 c=al*(mix(side,up,.45)*(.66*uMix.x+.92*uMix.y+1.05*uMix.z)*occ+sun*s*.95+moon(n)*occ+vec3(.02));
    float night=uMix.y*.45+uMix.z, near=smoothstep(120.,520.,dist);
    vec2 g=wp.xy/27., id=floor(g); float r=h21(id), fw=clamp(length(fwidth(g))*1.4,0.,1.), lamp=smoothstep(.16,.03,length(fract(g)-vec2(h21(id+5.),h21(id+9.))*.6-.2))*step(.80,r);
    c+=vec3(1.,.72,.40)*(1.-max(hill,park*.7))*night*(mix(lamp*.7,.05,fw)+.10*oc*uMix.z)*(1.-w)*near*(1.-tw);                               // 동네의 불빛 — 멀면 점 대신 고른 밝기
    if(tw>0.&&night>0.){ float lv=max(0.,log2(max(max(bw.x,bw.y),1e-4)*2.6)), l0=exp2(floor(lv)); vec2 p1=bg/l0*1.7, p2=p1*.5; float a1=step(.70,h21(floor(p1)))*smoothstep(.40,.12,length(fract(p1)-.5)), a2=step(.70,h21(floor(p2)))*smoothstep(.40,.12,length(fract(p2)-.5)); c+=vec3(1.,.76,.46)*mix(a1,a2,fract(lv))*tw*night*.62; }
    float car=.55+.75*n2(wp.xy/7.+vec2(uTime*.7,0.)); c+=mix(vec3(1.,.66,.30),vec3(1.,.86,.62),n2(wp.xy/140.))*m.r*(1.-w)*night*(.55+.35*uMix.z)*car*mix(.35,1.,near);   // 큰길의 차 불빛
    if(w>.01){ vec2 rp=vec2(n2(wp.xy/vec2(34.,12.)+uTime*.05),n2(wp.yx/vec2(26.,9.)-uTime*.04))-.5; rp*=1.-smoothstep(1500.,6000.,dist)*.7; vec3 m2=normalize(vec3(d.xy+rp*.05,abs(d.z)+.03+abs(rp.x)*.12));
      vec3 wc=mix(vec3(.05,.07,.14),sky(m2),.60+.32*pow(1.-abs(d.z),4.))*.92; float az=atan(d.x,d.y), st=smoothstep(.55,.95,n2(vec2(az*230.,7.)))*.55+smoothstep(.62,1.,n2(vec2(az*760.,3.)))*.8; st*=(.35+.65*n2(vec2(az*900.,dist/11.-uTime*.5)))*pow(1.-abs(d.z),26.);
      wc+=vec3(1.,.70,.42)*st*(uMix.z*.62+uMix.y*.10); c=mix(c,wc,w); }                                  // 물에 길게 비친 불빛
    c=mix(c,haze(d),(1.-exp(-dist/uHaze))*.96); o=vec4(dith(c),1.); }`;
  const VS_BLD = `${HEAD}
  in vec2 p; in vec2 bh; in vec4 a; in float u; ${PROJ} uniform float uRise; out vec3 wp, nn, sc; out vec2 uv; out float H, sd, kind;
  void main(){ float t=floor(a.z*127.+.5), top=(t==1.||t==2.)?1.:0., roof=t==2.||t==5.?1.:0., slab=t>=3.?1.:0., d=length(p); float k=clamp(uRise*2.2-d/7500.*1.2,0.,1.); k=1.-pow(1.-k,3.); if(slab>.5){ top=t==3.?0.:1.; k=smoothstep(.0,.6,uRise); }
    H=bh.y; float zz=mix(slab>.5?0.:-16.,bh.y*mix(k,1.,slab),top); wp=vec3(p,bh.x+zz-(1.-k)*slab*30.); nn=roof>.5?vec3(0.,0.,1.):vec3(a.xy,0.); uv=vec2(u,zz); sd=a.w*.5+.5; kind=slab; sc=(uL*vec4(wp,1.)).xyz; gl_Position=proj(wp); }`;
  const FS_BLD = `${HEAD}
  in vec3 wp, nn; in vec2 uv; in float H, sd, kind; uniform vec3 uE; uniform float uHaze, uHot; out vec4 o; ${SKY} ${LIT}
  float pane(vec2 g, vec2 fw){ vec2 f=fract(g); return smoothstep(.12,.12+fw.x*1.5+.02,f.x)*smoothstep(.88,.88-fw.x*1.5-.02,f.x)*smoothstep(.24,.24+fw.y*1.5+.02,f.y)*smoothstep(.80,.80-fw.y*1.5-.02,f.y); }
  vec3 lights(vec2 g, vec2 fw, float on, float r2){ vec2 id=floor(g); float lit=step(1.-on*(.55+.9*r2),h21(id+floor(sd*255.)*vec2(3.,7.))); return mix(vec3(1.,.74,.42),vec3(1.,.92,.78),h21(id*1.7+2.))*lit*pane(g,min(fw,vec2(.45))); }
  void main(){ vec3 q=vec3(wp.xy,wp.z-uE.z); float dist=length(q); vec3 d=q/dist, n=normalize(nn); float wall=1.-n.z, r1=fract(sd*57.3), r2=fract(sd*131.7);
    vec3 al=mix(mix(vec3(.84,.82,.80),vec3(.71,.70,.74),r1),mix(vec3(.95,.935,.91),vec3(.83,.83,.84),r1),uMix.x); al=mix(al,vec3(.76,.63,.55),step(.84,r2)*.75); al=mix(al,vec3(.66,.65,.68),kind);   // 모형처럼 거의 한 색, 벽돌빛만 조금
    vec3 up=skyBase(vec3(0.,0.,1.)), side=skyBase(normalize(vec3(n.xy+1e-4,.16)));
    vec3 sun=uMix.x*vec3(.95,.88,.76)+uMix.y*vec3(1.42,.66,.33); float s=max(dot(n,uSun),0.); if(s>0.) s*=shade(.0009);
    float ao=mix(mix(.50,1.,smoothstep(-4.,34.,uv.y)),1.,kind);
    vec3 amb=mix(side,up,.35+.4*n.z)*(.62*uMix.x+.82*uMix.y+1.10*uMix.z)+vec3(.02);
    vec3 c=al*(amb*ao+sun*s+moon(n)*ao);
    float tall=smoothstep(75.,120.,H), glass=tall*step(.30,r1)*wall; vec3 rf=reflect(d,n); rf.z=abs(rf.z)+.02; float fr=.24+.62*pow(1.-abs(dot(d,n)),2.5);
    c=mix(c,sky(normalize(rf))*mix(.72,.95,min(s*2.,1.)),glass*fr);                                    // 유리 외벽 — 하늘이 비친다
    vec2 g=vec2(uv.x/mix(3.6,4.4,r2),uv.y/3.1), fw=fwidth(g); float fade=(1.-smoothstep(.28,.75,max(fw.x,fw.y)))*wall*(1.-kind);
    c*=1.-pane(g,fw)*fade*.20*(uMix.x+uMix.y*.8)*step(1.,uv.y);
    float on=uMix.y*.13+uMix.z*.46, warm=uMix.y+uMix.z, lv=max(0.,log2(max(max(fw.x,fw.y),1e-4)*3.1)), l0=exp2(floor(lv)); vec3 em=vec3(0.);
    if(warm>0.&&wall>.5&&kind<.5){ em=mix(lights(g/l0,fw/l0,on,r2),lights(g/l0*.5,fw/l0*.5,on,r2),fract(lv)); em*=step(1.5,uv.y)*step(uv.y,H-1.2)*warm*mix(.62,1.12,smoothstep(20.,260.,dist)); }   // 멀면 창을 묶어 한 점으로
    if(kind>.5) em=vec3(1.,.78,.46)*warm*wall*(.10+.75*smoothstep(.72,.95,fract(uv.x/22.))*step(.4,uv.y/H)); // 다리 난간의 불빛
    c+=vec3(1.,.93,.85)*smoothstep(H-1.6,H,uv.y)*wall*(1.-kind)*.09*(1.-smoothstep(600.,2600.,dist));  // 옥상 모서리의 밝은 선
    c=mix(c,vec3(1.,.77,.28)*(.55+.45*max(dot(n,normalize(vec3(-d.xy,.6))),0.)),uHot*.82);
    c=mix(c,haze(d),(1.-exp(-dist/uHaze))*mix(.96,.35,uHot))+em*exp(-dist/(uHaze*1.4))*(1.-uHot); o=vec4(dith(c),1.); }`;
  // 나무 — 모형에 심는 솜 나무처럼 둥글게
  const VS_TREE = `${HEAD}
  in vec3 p; in vec4 at; ${PROJ} uniform float uRise; out vec3 wp, nn, sc; out float sd;
  void main(){ float k=smoothstep(.15,.9,uRise); wp=at.xyz+vec3(p.xy*at.w,p.z*at.w*1.15+at.w*.72)*k; nn=normalize(vec3(p.xy,p.z)); sd=fract(at.x*.37+at.y*.73); sc=(uL*vec4(wp,1.)).xyz; gl_Position=proj(wp); }`;
  const FS_TREE = `${HEAD}
  in vec3 wp, nn; in float sd; uniform vec3 uE; uniform float uHaze; out vec4 o; ${SKY} ${LIT}
  void main(){ vec3 q=vec3(wp.xy,wp.z-uE.z); float dist=length(q); vec3 d=q/dist, n=normalize(nn); vec3 al=mix(vec3(.31,.42,.25),vec3(.47,.50,.29),sd); al=mix(al,vec3(.62,.44,.27),step(.93,sd)*.6);
    vec3 up=skyBase(vec3(0.,0.,1.)), side=skyBase(normalize(vec3(n.xy+1e-4,.12))); vec3 sun=uMix.x*vec3(.95,.88,.76)+uMix.y*vec3(1.35,.62,.30); float s=max(dot(n,uSun)*.8+.2,0.); if(s>0.) s*=shade(.0016);
    vec3 c=al*(mix(side,up,.5+.4*n.z)*(.62*uMix.x+.90*uMix.y+1.*uMix.z)*(.62+.38*n.z)+sun*s+moon(n)+vec3(.015)); c=mix(c,haze(d),(1.-exp(-dist/uHaze))*.96); o=vec4(dith(c),1.); }`;
  const VS_SHT = `${HEAD}
  in vec3 p; in vec4 at; uniform mat4 uL; void main(){ vec4 c=uL*vec4(at.xyz+vec3(p.xy*at.w,p.z*at.w*1.15+at.w*.72),1.); c.z=max(c.z,-.999); gl_Position=c; }`;
  const VS_SHL = `${HEAD}
  in vec3 p; uniform mat4 uL; void main(){ vec4 c=uL*vec4(p,1.); c.z=max(c.z,-.999); gl_Position=c; }`;
  const VS_SHB = `${HEAD}
  in vec2 p; in vec2 bh; in vec4 a; uniform mat4 uL; void main(){ float t=floor(a.z*127.+.5); float zz=t>=3.?(t==3.?0.:bh.y):(t==0.?-16.:bh.y); vec4 c=uL*vec4(p,bh.x+zz,1.); c.z=max(c.z,-.999); gl_Position=c; }`;
  const FS_SH = `${HEAD}
  void main(){}`;

  function shader(vs, fs, attrs) {
    const mk = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error('쉐이더 ' + gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('쉐이더 ' + gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u };
  }
  function init(canvas, o) {
    cv = canvas; low = !!(o && o.low); gl = cv.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }); if (!gl) return false;
    prog.sky = shader(VS_SKY, FS_SKY, ['p']); prog.land = shader(VS_LAND, FS_LAND, ['p', 'a']); prog.bld = shader(VS_BLD, FS_BLD, ['p', 'bh', 'a', 'u']);
    prog.tree = shader(VS_TREE, FS_TREE, ['p', 'at']); prog.sht = shader(VS_SHT, FS_SH, ['p', 'at']); prog.shl = shader(VS_SHL, FS_SH, ['p']); prog.shb = shader(VS_SHB, FS_SH, ['p', 'bh', 'a']);
    const v = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); prog.sky.v = v; gl.bindVertexArray(null);
    // 그림자 판(깊이만)
    const n = low ? 2048 : 4096, m = low ? 1024 : 2048, t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, n, m);
    for (const [k, x] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, x);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    shd = { t, f, n, m, ok, L: new Float32Array(16), drawn: false };
    return true;
  }

  /* ---------- 지형 ---------- */
  const tiles = new Map();
  function demTileZ(z, x, y) { const k = z + '/' + x + '/' + y; if (tiles.has(k)) return tiles.get(k);
    const p = new Promise(ok => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, 256, 256).data, o = new Float32Array(65536); for (let i = 0; i < 65536; i++) o[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768; ok(o); }; im.onerror = () => { tiles.delete(k); ok(null); }; im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`; });
    tiles.set(k, p); return p; }
  async function raster(lat, lon, z, R) { // 보는 자리 둘레 R(m) 의 높이판 하나로 이어 붙인다
    const n = 2 ** z * 256, px = lo => (lo + 180) / 360 * n, py = la => (1 - Math.asinh(Math.tan(la * D)) / Math.PI) / 2 * n, dl = R / 111320, dn = R / (111320 * Math.cos(lat * D));
    const x0 = Math.floor(px(lon - dn) / 256), x1 = Math.floor(px(lon + dn) / 256), y0 = Math.floor(py(lat + dl) / 256), y1 = Math.floor(py(lat - dl) / 256), w = (x1 - x0 + 1) * 256, h = (y1 - y0 + 1) * 256, H = new Float32Array(w * h), q = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) q.push(demTileZ(z, x, y).then(d => { if (!d) return; for (let j = 0; j < 256; j++) H.set(d.subarray(j * 256, j * 256 + 256), ((y - y0) * 256 + j) * w + (x - x0) * 256); }));
    await Promise.all(q); const m = 40075016.7 * Math.cos(lat * D) / n, cx = px(lon) - x0 * 256, cy = py(lat) - y0 * 256;
    return { w, h, H, m, cx, cy, at: (x, y) => [cx + x / m - .5, cy - y / m - .5] };                     // (동 m, 북 m) → 칸
  }
  const lerpAt = (r, A, x, y) => { let [i, j] = r.at(x, y); i = Math.max(0, Math.min(r.w - 1.001, i)); j = Math.max(0, Math.min(r.h - 1.001, j)); const a = i | 0, b = j | 0, s = i - a, t = j - b, k = b * r.w + a; return (A[k] * (1 - s) + A[k + 1] * s) * (1 - t) + (A[k + r.w] * (1 - s) + A[k + r.w + 1] * s) * t; };
  function box(A, w, h, n) { // 가로·세로 이동 평균
    const T = new Float32Array(A.length), O = new Float32Array(A.length), k = 2 * n + 1; for (let y = 0; y < h; y++) { let s = 0; for (let x = -n; x <= n; x++) s += A[y * w + Math.max(0, Math.min(w - 1, x))]; for (let x = 0; x < w; x++) { T[y * w + x] = s / k; s += A[y * w + Math.min(w - 1, x + n + 1)] - A[y * w + Math.max(0, x - n)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -n; y <= n; y++) s += T[Math.max(0, Math.min(h - 1, y)) * w + x]; for (let y = 0; y < h; y++) { O[y * w + x] = s / k; s += T[Math.min(h - 1, y + n + 1) * w + x] - T[Math.max(0, y - n) * w + x]; } } return O; }
  function low7(A, w, h, n) { // 둘레 가장 낮은 값(물 높이)
    const T = new Float32Array(A.length), O = new Float32Array(A.length); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1e9; for (let i = -n; i <= n; i++) { const e = A[y * w + Math.max(0, Math.min(w - 1, x + i))]; if (e < m) m = e; } T[y * w + x] = m; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 1e9; for (let i = -n; i <= n; i++) { const e = T[Math.max(0, Math.min(h - 1, y + i)) * w + x]; if (e < m) m = e; } O[y * w + x] = m; } return O; }
  const rings = (c, P, T) => { c.beginPath(); for (const p of P) { for (let i = 0; i < p.length; i += 2) { const [x, y] = T(p[i], p[i + 1]); i ? c.lineTo(x, y) : c.moveTo(x, y); } c.closePath(); } };
  function refine(r) { // 도심의 ±5 m 출렁임은 고르고 산등성이는 남긴다. 한강 자리는 물 높이로 반듯하게
    const { w, h, H } = r, S3 = box(H, w, h, 4), O = new Float32Array(H.length); let W = null;
    if (map) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.fillStyle = '#fff'; rings(g, map.han.w, (x, y) => [r.cx + x / r.m, r.cy - y / r.m]); g.fill('evenodd'); const d = g.getImageData(0, 0, w, h).data; W = new Float32Array(w * h); for (let i = 0; i < W.length; i++) W[i] = d[i * 4 + 3] / 255; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = y * w + x; if (!x || !y || x === w - 1 || y === h - 1) { O[k] = S3[k]; continue; }
      const f = (H[k] * 4 + (H[k - 1] + H[k + 1] + H[k - w] + H[k + w]) * 2 + H[k - w - 1] + H[k - w + 1] + H[k + w - 1] + H[k + w + 1]) / 16, rough = Math.min(1, Math.max(0, (Math.abs(f - S3[k]) - 6) / 12)), hill = Math.min(1, Math.max(0, (S3[k] - 42) / 40)), m = Math.max(rough, hill); O[k] = S3[k] * (1 - m) + f * m; }
    if (W) { const M = low7(H, w, h, 3), A = box(W, w, h, 1); for (let k = 0; k < O.length; k++) if (A[k] > .02) { const t = Math.min(1, A[k] * 1.6); O[k] = O[k] * (1 - t) + M[k] * t; } r.W = W; } else r.W = new Float32Array(w * h);
    r.S = O; return r; }
  let near = null, far = null;
  function ground(x, y) { const d = Math.hypot(x, y), a = lerpAt(near, near.S, x, y); if (d < 7600 || !far) return a; const t = Math.min(1, (d - 7600) / 1700), b = lerpAt(far, far.H, x, y); return a * (1 - t) + b * t; }

  /* 지도 그림 — r 큰길 · b 물. 가까운 ±5~7 km 만, 그 밖은 지형의 물 표시를 쓴다 */
  const grab = async u => { for (let i = 0; ; i++) try { const r = await fetch(u); if (r.ok) return await r.json(); if (r.status === 404) return null; throw new Error(r.status); } catch (e) { if (i > 1) throw e; await new Promise(r => setTimeout(r, 500 + 900 * i)); } };   // 잠깐 끊긴 것은 두 번 더 받아 본다
  async function mapLoad(lat, lon, base) {
    const J = map && map.raw ? map.raw : await grab(base + 'han.json'), kx = 111320 * Math.cos(lat * D), ky = 111320;
    const un = a => { const o = new Float32Array(a.length); let la = 0, lo = 0; for (let i = 0; i < a.length; i += 2) { la += a[i]; lo += a[i + 1]; o[i] = (lo / 1e5 + 126 - lon) * kx; o[i + 1] = (la / 1e5 + 37 - lat) * ky; } return o; };
    map = { raw: J, tex: map && map.tex, han: { w: J.w.map(un), b: J.b.map(([w, k, l, p]) => [w, k, l, un(p)]), r: J.r.map(([k, n, p]) => [k, n, un(p)]), g: (J.g || []).map(([k, ...R]) => [k, R.map(un)]) } };
    const R = low ? 5000 : 6800, n = low ? 2048 : 4096, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { alpha: false }), T = (x, y) => [(x / R * .5 + .5) * n, (.5 - y / R * .5) * n]; g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.lineCap = g.lineJoin = 'round';
    for (const k of [2, 1]) { g.fillStyle = k === 1 ? '#00ff00' : '#008000'; for (const [c, P] of map.han.g) if (c === k && P.some(p => Math.abs(p[0]) < R + 1500 && Math.abs(p[1]) < R + 1500)) { rings(g, P, T); g.fill('evenodd'); } }   // 공원 위에 숲
    g.fillStyle = '#00f'; rings(g, map.han.w, T); g.fill('evenodd');
    g.globalCompositeOperation = 'lighten'; for (const [k, ln, p] of map.han.r) { let near = false; for (let i = 0; i < p.length && !near; i += 2) near = Math.abs(p[i]) < R && Math.abs(p[i + 1]) < R; if (!near) continue; g.strokeStyle = ['#ff0000', '#e00000', '#a80000'][k]; g.lineWidth = Math.max(1.15, (ln * 3.3 + 2) / (2 * R) * n); g.beginPath(); for (let i = 0; i < p.length; i += 2) { const [x, y] = T(p[i], p[i + 1]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    if (map.tex) gl.deleteTexture(map.tex); const t = map.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const af = gl.getExtension('EXT_texture_filter_anisotropic'); if (af) gl.texParameterf(gl.TEXTURE_2D, af.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(af.MAX_TEXTURE_MAX_ANISOTROPY_EXT))); map.R = R;
  }

  async function land(lat, lon, eye, base) { // eye: 눈높이 해발(m) 또는 {up: 땅에서 몇 m}. 정해진 눈높이를 돌려준다
    await mapLoad(lat, lon, base).catch(e => { console.warn('지도 그림 없음', String(e && e.stack || e)); map = null; });
    [near, far] = await Promise.all([raster(lat, lon, 12, 9800), raster(lat, lon, 10, 27000)]); refine(near); street = typeof eye !== 'number'; if (street) eye = ground(0, 0) + eye.up;
    const NA = low ? 960 : 1536, rs = [0]; for (let r = 18; r < 26500; r *= low ? 1.043 : 1.031) rs.push(r); const NR = rs.length, P = new Float32Array(NA * NR * 3), A = new Int8Array(NA * NR * 4), sec = 24, per = NA / sec;
    eyeZ = eye;
    for (let j = 0; j < NR; j++) { const r = rs[j], e = Math.max(14, r * .012); for (let i = 0; i < NA; i++) { const t = i / NA * 2 * Math.PI, x = Math.sin(t) * r, y = Math.cos(t) * r, k = j * NA + i; P[k * 3] = x; P[k * 3 + 1] = y; P[k * 3 + 2] = zAt(x, y, r);
        const gx = (ground(x + e, y) - ground(x - e, y)) / (2 * e), gy = (ground(x, y + e) - ground(x, y - e)) / (2 * e), l = 1 / Math.hypot(gx, gy, 1), w = r < 9600 ? lerpAt(near, near.W, x, y) : 0; A[k * 4] = -gx * l * 127; A[k * 4 + 1] = -gy * l * 127; A[k * 4 + 2] = Math.min(1, w) * 127; } }
    const I = new Uint32Array(NA * (NR - 1) * 6); let n = 0; for (let s = 0; s < sec; s++) for (let i = s * per; i < (s + 1) * per; i++) { const i2 = (i + 1) % NA; for (let j = 0; j < NR - 1; j++) { const a = j * NA + i, b = j * NA + i2, c = a + NA, d = b + NA; I[n++] = a; I[n++] = c; I[n++] = b; I[n++] = b; I[n++] = c; I[n++] = d; } }
    drop(G); const v = gl.createVertexArray(), b1 = gl.createBuffer(), b2 = gl.createBuffer(), b3 = gl.createBuffer(); gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, P, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, A, gl.STATIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b3); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); gl.bindVertexArray(null);
    G = { v, bufs: [b1, b2, b3], sec, n: I.length / sec }; shdKey = ''; return eye;
  }
  let street = false; function zAt(x, y, r) { let z = ground(x, y); if (r < 260) z = Math.min(z, eyeZ - (street ? 1.5 : 2.2 + r * .16)); return z; }                                              // 발밑은 내려다보는 눈을 가리지 않게 낮춘다
  const drop = o => { if (o) { o.bufs.forEach(b => gl.deleteBuffer(b)); gl.deleteVertexArray(o.v); } };

  /* ---------- 나무 ---------- */
  function trees() { // 숲에는 빽빽이, 공원에는 드문드문. 길·건물 자리는 비운다
    drop(T); T = null; if (!map) return 0; const R = low ? 1300 : 1900, n = 760, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { alpha: false, willReadFrequently: true }), P = (x, y) => [(x / R * .5 + .5) * n, (.5 - y / R * .5) * n], k = n / (2 * R); g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
    for (const q of [2, 1]) { g.fillStyle = q === 1 ? '#fff' : '#404040'; for (const [c, p] of map.han.g) if (c === q) { rings(g, p, P); g.fill('evenodd'); } } g.fillStyle = '#000'; rings(g, map.han.w, P); g.fill('evenodd'); g.strokeStyle = '#000'; g.lineCap = 'round';
    for (const [q, ln, p] of map.han.r) { g.lineWidth = (ln * 3.3 + 9) * k; g.beginPath(); for (let i = 0; i < p.length; i += 2) { const [x, y] = P(p[i], p[i + 1]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    if (B) { g.lineWidth = 8 * k; g.beginPath(); for (const b of B.list) if (b.d < R * 1.5) { for (let i = 0; i < b.F.length; i += 2) { const [x, y] = P(b.F[i], b.F[i + 1]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); } g.fill(); g.stroke(); }
    const m = g.getImageData(0, 0, n, n).data, O = []; let r0 = 9; const rnd = () => (r0 = (r0 * 16807) % 2147483647) / 2147483647;
    for (let y = -R; y < R; y += 12.5) for (let x = -R; x < R; x += 12.5) { const a = x + rnd() * 11, b = y + rnd() * 11, u = rnd(), s = rnd(), r = Math.hypot(a, b); if (r > R || r < 118) continue; const [i, j] = P(a, b), q = m[((j | 0) * n + (i | 0)) * 4]; if (!q || u > (q > 128 ? .92 : .13) * Math.min(1, Math.pow(620 / r, 1.15)) * Math.min(1, (R - r) / 260)) continue;
      const z = zAt(a, b, r); let w = 2.2 + s * 1.7 + Math.min(2.6, r / 420); if (r < 260) w = Math.min(w, (eyeZ - 1.4 - r * .06 - z) / 1.9); if (w < 1.3) continue; O.push(a, b, z, w); }
    if (!O.length) return 0; const V = [], I = [], S = low ? 7 : 10, ring = [[.62, .82], [1, .12], [.74, -.55]]; V.push(0, 0, 1.06); for (const [r, z] of ring) for (let i = 0; i < S; i++) { const t = (i + z) / S * 2 * Math.PI; V.push(Math.cos(t) * r, Math.sin(t) * r, z); } V.push(0, 0, -.8);
    for (let i = 0; i < S; i++) { const j = (i + 1) % S; I.push(0, 1 + i, 1 + j); for (let k = 0; k < 2; k++) { const a = 1 + k * S; I.push(a + i, a + S + i, a + j, a + j, a + S + i, a + S + j); } I.push(1 + 2 * S + i, 1 + 3 * S, 1 + 2 * S + j); }
    const v = gl.createVertexArray(), b1 = gl.createBuffer(), b2 = gl.createBuffer(), b3 = gl.createBuffer(); gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b2); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(O), gl.STATIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(1, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b3); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW); gl.bindVertexArray(null); T = { v, bufs: [b1, b2, b3], n: I.length, count: O.length / 4 }; shdKey = ''; return T.count;
  }
  function footprints() { // 건물 발치 그늘 그림
    const R = 3000, n = low ? 1024 : 2048, c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d', { alpha: false }); g.fillStyle = '#000'; g.fillRect(0, 0, n, n); g.fillStyle = '#fff'; g.beginPath(); let k = 0;
    for (const b of B.list) { if (Math.abs(b.x) > R + 80 || Math.abs(b.y) > R + 80) continue; for (let i = 0; i < b.F.length; i += 2) { const x = (b.F[i] / R * .5 + .5) * n, y = (.5 - b.F[i + 1] / R * .5) * n; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); if (++k % 500 === 0) { g.fill(); g.beginPath(); } } g.fill();
    if (ao) gl.deleteTexture(ao.tex); const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); ao = { tex: t, R, L: low ? 0 : 1 };
  }

  /* ---------- 건물 ---------- */
  function ears(p) { // 옥상 면 나누기(귀 자르기) — p: 반시계 방향 [x,y,…]
    const n = p.length / 2, v = []; for (let i = 0; i < n; i++) v.push(i); const out = [], cr = (a, b, c) => (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[a * 2 + 1]) - (p[b * 2 + 1] - p[a * 2 + 1]) * (p[c * 2] - p[a * 2]);
    while (v.length > 3) { const m = v.length; let cut = -1; for (let i = 0; i < m; i++) { const a = v[(i + m - 1) % m], b = v[i], c = v[(i + 1) % m]; if (cr(a, b, c) <= 0) continue; let ok = true; for (const k of v) { if (k === a || k === b || k === c) continue; if (cr(a, b, k) >= 0 && cr(b, c, k) >= 0 && cr(c, a, k) >= 0) { ok = false; break; } } if (ok) { cut = i; out.push(a, b, c); break; } } if (cut < 0) cut = 0, out.push(v[m - 1], v[0], v[1]); v.splice(cut, 1); }
    out.push(v[0], v[1], v[2]); return out; }
  function slabs() { // 한강 다리 — 상판과 교각을 얇은 상자로
    const L = []; if (!map) return L; for (const [w, k, ly, p] of map.han.b) { const n = p.length / 2, top = 13.5 + ly * 3.6 - (k && ly < 2 ? 2 : 0), th = k ? 3.2 : 2.6; let far = true; for (let i = 0; i < n; i++) if (Math.hypot(p[i * 2], p[i * 2 + 1]) < 9000) far = false; if (far) continue;
      const F = [], back = []; for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = p[b * 2] - p[a * 2], dy = p[b * 2 + 1] - p[a * 2 + 1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2; F.push(p[i * 2] - nx, p[i * 2 + 1] - ny); back.unshift([p[i * 2] + nx, p[i * 2 + 1] + ny]); }
      for (const q of back) F.push(q[0], q[1]); L.push({ F, z: top - th, h: th, slab: 1 });
      let acc = 34; for (let i = 1; i < n; i++) { const x0 = p[i * 2 - 2], y0 = p[i * 2 - 1], dx = p[i * 2] - x0, dy = p[i * 2 + 1] - y0, l = Math.hypot(dx, dy) || 1; for (; acc < l; acc += 68) { const cx = x0 + dx / l * acc, cy = y0 + dy / l * acc, ux = dx / l * 1.6, uy = dy / l * 1.6, vx = -dy / l * w * .3, vy = dx / l * w * .3, g = Math.min(ground(cx, cy), top - th - 1); L.push({ F: [cx - ux - vx, cy - uy - vy, cx + ux - vx, cy + uy - vy, cx + ux + vx, cy + uy + vy, cx - ux + vx, cy - uy + vy], z: g - 3, h: top - th - g + 3, slab: 1 }); } acc -= l; } }
    for (const b of L) { let a = 0, cx = 0, cy = 0; const F = b.F, n = F.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += F[i * 2] * F[j * 2 + 1] - F[j * 2] * F[i * 2 + 1]; cx += F[i * 2]; cy += F[i * 2 + 1]; } if (a < 0) { const T = []; for (let i = n - 1; i >= 0; i--) T.push(F[i * 2], F[i * 2 + 1]); b.F = T; } b.x = cx / n; b.y = cy / n; b.d = 0; } return L; }
  async function city(lat, lon, base, o) { // o: {R, onStep}
    const kx = 111320 * Math.cos(lat * D), ky = 111320, L = [], seen = new Set(), get = u => grab(u).catch(() => null);
    const put = (h, F, info) => { // F: [x,y,…](m)
      let n = F.length / 2; if (n > 3 && Math.hypot(F[0] - F[n * 2 - 2], F[1] - F[n * 2 - 1]) < .3) { F.length -= 2; n--; } if (n < 3) return; let a = 0, cx = 0, cy = 0, r = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; a += F[i * 2] * F[j * 2 + 1] - F[j * 2] * F[i * 2 + 1]; cx += F[i * 2]; cy += F[i * 2 + 1]; } a /= 2; cx /= n; cy /= n; const d = Math.hypot(cx, cy); for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(F[i * 2] - cx, F[i * 2 + 1] - cy)); if (d < r + 45) return;   // 서 있는 자리의 건물(전망대·정자)은 비운다
      if (Math.abs(a) < (d > 1400 ? 70 : d > 700 ? 36 : 12)) return; if (a < 0) { const T = []; for (let i = n - 1; i >= 0; i--) T.push(F[i * 2], F[i * 2 + 1]); F = T; } L.push({ F, h, x: cx, y: cy, d, r, info }); };
    const R = o.R, da = R / ky, dn = R / kx, q = [], areas = []; let done = 0;
    for (let a = Math.floor((lat - da) * 100); a <= Math.floor((lat + da) * 100); a++) for (let b = Math.floor((lon - dn) * 100); b <= Math.floor((lon + dn) * 100); b++) q.push(get(`${base}t/${a}_${b}.json`).then(c => { o.onStep && o.onStep(++done / q.length); if (!c) return; const oy = (a / 100 - lat) * ky, ox = (b / 100 - lon) * kx, xy = f => { const F = []; for (let i = 0; i < f.length; i += 2) F.push(ox + f[i + 1] / 1e5 * kx, oy + f[i] / 1e5 * ky); return F; };
      for (const x of c.b) { const [nm, lv, h, apt, f] = x; seen.add((a / 100 + f[0] / 1e5).toFixed(4) + ',' + (b / 100 + f[1] / 1e5).toFixed(4)); put(h > 0 ? h : lv > 0 ? lv * 3 : apt ? 45 : 10, xy(f), x); } for (const [nm, f] of c.r || []) areas.push([nm, xy(f)]); }));
    const da2 = 9000 / ky, dn2 = 9000 / kx, q2 = []; for (let a = Math.floor((lat - da2) * 10); a <= Math.floor((lat + da2) * 10); a++) for (let b = Math.floor((lon - dn2) * 10); b <= Math.floor((lon + dn2) * 10); b++) q2.push(get(`${base}tall/${a}_${b}.json`));
    await Promise.all(q); for (const T of await Promise.all(q2)) for (const x of T || []) { const [nm, lv, h, apt, p] = x; if (seen.has(p[0][0].toFixed(4) + ',' + p[0][1].toFixed(4))) continue; const F = []; for (const [la, lo] of p) F.push((lo - lon) * kx, (la - lat) * ky); if (Math.hypot(F[0], F[1]) > 9200) continue; put(h > 0 ? h : lv > 0 ? lv * 3 : 45, F, x); }
    // 24방위로 묶어 화면 쪽 묶음만 그린다. 바로 옆 건물과 다리는 늘 그린다
    for (const b of slabs()) L.push(b);
    const sec = 24, bin = b => b.d < 260 ? sec : Math.floor(((Math.atan2(b.x, b.y) / D + 360) % 360) / (360 / sec)) % sec; L.sort((a, b) => bin(a) - bin(b));
    let nv = 0, ni = 0; for (const b of L) { const n = b.F.length / 2; nv += n * 5; ni += n * 6 + (n - 2) * 3; }
    const V = new ArrayBuffer(nv * 24), f32 = new Float32Array(V), i8 = new Int8Array(V), I = new Uint32Array(ni), off = new Array(sec + 2).fill(0); let v = 0, i = 0, last = performance.now(), cur = 0;
    const vert = (x, y, z, h, nx, ny, t, s, u) => { const k = v * 6; f32[k] = x; f32[k + 1] = y; f32[k + 2] = z; f32[k + 3] = h; const j = v * 24 + 16; i8[j] = nx * 127; i8[j + 1] = ny * 127; i8[j + 2] = t; i8[j + 3] = s; f32[k + 5] = u; v++; };
    for (let c = 0; c < L.length; c++) { const b = L[c], F = b.F, n = F.length / 2, s = ((c * 2654435761 >>> 0) % 255) - 127, k = bin(b), t = b.slab ? 3 : 0; while (cur < k) off[++cur] = i; const z = b.z = b.slab ? b.z : ground(b.x, b.y); let u = 0; b.i0 = i;
      for (let e = 0; e < n; e++) { const g = (e + 1) % n, x0 = F[e * 2], y0 = F[e * 2 + 1], x1 = F[g * 2], y1 = F[g * 2 + 1], l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = (y1 - y0) / l, ny = (x0 - x1) / l, a = v; vert(x0, y0, z, b.h, nx, ny, t, s, u); vert(x1, y1, z, b.h, nx, ny, t, s, u + l); vert(x0, y0, z, b.h, nx, ny, t + 1, s, u); vert(x1, y1, z, b.h, nx, ny, t + 1, s, u + l); u += l; I[i++] = a; I[i++] = a + 1; I[i++] = a + 2; I[i++] = a + 2; I[i++] = a + 1; I[i++] = a + 3; }
      const a = v; for (let e = 0; e < n; e++) vert(F[e * 2], F[e * 2 + 1], z, b.h, 0, 0, t + 2, s, 0); for (const j of ears(F)) I[i++] = a + j; b.i1 = i;
      if (performance.now() - last > 14) { await new Promise(r => setTimeout(r)); last = performance.now(); } }
    while (cur < sec + 1) off[++cur] = i;
    drop(B); const va = gl.createVertexArray(), b1 = gl.createBuffer(), b2 = gl.createBuffer(); gl.bindVertexArray(va); gl.bindBuffer(gl.ARRAY_BUFFER, b1); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 8); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.BYTE, true, 24, 16); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 24, 20);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b2); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW); gl.bindVertexArray(null);
    B = { v: va, bufs: [b1, b2], off, sec, list: L.filter(b => !b.slab), areas, R, count: L.length, verts: v, tris: i / 3 }; footprints(); B.trees = trees(); shdKey = ''; return B;
  }

  /* ---------- 그리기 ---------- */
  function shadow(sun) { // 해가 바뀔 때만 다시 그린다
    const key = sun.map(x => x.toFixed(4)).join() + (G ? 1 : 0) + (B ? B.count : 0); if (key === shdKey || !shd.ok) return; shdKey = key; const el = Math.max(.02, sun[2]), ch = Math.hypot(sun[0], sun[1]), rx = -sun[1] / ch, ry = sun[0] / ch, ux = -sun[0] / ch * el, uy = -sun[1] / ch * el, uz = ch;   // 오른쪽 = 수평, 위 = 해에 직각
    const Rs = (B ? B.R : 3000) + 260, y0 = -Rs * el - 10, y1 = Rs * el + 580 * uz, yc = (y0 + y1) / 2, yh = (y1 - y0) / 2, Zr = Rs * 1.5 + 700, L = shd.L;   // z: 해에 가까울수록 작다
    L.set([rx / Rs, ux / yh, -sun[0] / Zr, 0, ry / Rs, uy / yh, -sun[1] / Zr, 0, 0, uz / yh, -sun[2] / Zr, 0, 0, -yc / yh, 0, 1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shd.f); gl.viewport(0, 0, shd.n, shd.m); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.CULL_FACE); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    if (G) { gl.useProgram(prog.shl.p); gl.uniformMatrix4fv(prog.shl.u.uL, false, L); gl.bindVertexArray(G.v); gl.drawElements(gl.TRIANGLES, G.n * G.sec, gl.UNSIGNED_INT, 0); }
    if (T) { gl.useProgram(prog.sht.p); gl.uniformMatrix4fv(prog.sht.u.uL, false, L); gl.bindVertexArray(T.v); gl.drawElementsInstanced(gl.TRIANGLES, T.n, gl.UNSIGNED_SHORT, 0, T.count); }
    if (B) { gl.useProgram(prog.shb.p); gl.uniformMatrix4fv(prog.shb.u.uL, false, L); gl.bindVertexArray(B.v); gl.drawElements(gl.TRIANGLES, B.off[B.sec + 1], gl.UNSIGNED_INT, 0); }
    gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null); shd.drawn = true;
  }
  function draw(M, view, o) { // M: {r,u,v} · view: {W,H,f}(CSS px) · o: {eye, mix:[낮,노을,밤], sun:[x,y,z], sh:그림자용 해(띄엄띄엄), t, rise, haze, dpr, hot:건물}
    const w = Math.round(view.W * o.dpr), h = Math.round(view.H * o.dpr); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } if (o.sun[2] > 0 && o.mix[2] < 1) shadow(o.sh && o.sh[2] > 0 ? o.sh : o.sun); gl.viewport(0, 0, w, h);
    const kx = view.W / 2 / view.f, ky = view.H / 2 / view.f, set = P => { gl.useProgram(P.p); const u = P.u; u.uR && gl.uniform3fv(u.uR, M.r); u.uU && gl.uniform3fv(u.uU, M.u); u.uV && gl.uniform3fv(u.uV, M.v); u.uK && gl.uniform2f(u.uK, kx, ky); u.uE && gl.uniform3f(u.uE, 0, 0, o.eye); u.uSun && gl.uniform3fv(u.uSun, o.sun); u.uMix && gl.uniform3fv(u.uMix, o.mix); u.uTime && gl.uniform1f(u.uTime, o.t); u.uHaze && gl.uniform1f(u.uHaze, o.haze); u.uNear && gl.uniform1f(u.uNear, 1.5); u.uFar && gl.uniform1f(u.uFar, 36000); u.uRise && gl.uniform1f(u.uRise, o.rise); u.uHot && gl.uniform1f(u.uHot, 0);
      u.uL && gl.uniformMatrix4fv(u.uL, false, shd.L); u.uShOn && gl.uniform1f(u.uShOn, shd.drawn ? Math.max(0, o.rise * 2 - 1) : 0); u.uShR && gl.uniform1f(u.uShR, shd.n); if (u.uSh) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shd.t); gl.uniform1i(u.uSh, 1); } if (u.uMap) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, map ? map.tex : null); gl.uniform1i(u.uMap, 0); gl.uniform1f(u.uMapR, map ? map.R : 1e-3); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, ao ? ao.tex : null); gl.uniform1i(u.uAo, 2); gl.uniform1f(u.uAoR, ao ? ao.R : 1e-3); gl.uniform1f(u.uAoL, ao ? ao.L : 0); u.uCity && gl.uniform1f(u.uCity, B ? B.R : 3000); gl.activeTexture(gl.TEXTURE0); } };
    gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); set(prog.sky); gl.bindVertexArray(prog.sky.v); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthMask(true); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clear(gl.DEPTH_BUFFER_BIT);
    const hd = Math.atan2(M.v[0], M.v[1]) / D, half = Math.min(180, Math.atan(Math.hypot(kx, ky)) / D / Math.max(.25, Math.hypot(M.v[0], M.v[1])) + 2), see = (s, n) => { const w0 = 360 / n, c = (s + .5) * w0, a = Math.abs(((c - hd + 540) % 360) - 180); return a < half + w0 / 2 + 3; };
    if (B) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW); set(prog.bld); gl.bindVertexArray(B.v); for (let s = B.sec; s >= 0; s--) if (s === B.sec || see(s, B.sec)) { const a = B.off[s], n = B.off[s + 1] - a; if (n > 0) gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, a * 4); }
      if (o.hot) { gl.uniform1f(prog.bld.u.uHot, o.hotK == null ? 1 : o.hotK); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(-1, -2); for (const b of [].concat(o.hot)) gl.drawElements(gl.TRIANGLES, b.i1 - b.i0, gl.UNSIGNED_INT, b.i0 * 4); gl.disable(gl.POLYGON_OFFSET_FILL); } gl.disable(gl.CULL_FACE); }
    if (T) { set(prog.tree); gl.enable(gl.CULL_FACE); gl.frontFace(gl.CCW); gl.bindVertexArray(T.v); gl.drawElementsInstanced(gl.TRIANGLES, T.n, gl.UNSIGNED_SHORT, 0, T.count); gl.disable(gl.CULL_FACE); }
    if (G) { set(prog.land); gl.bindVertexArray(G.v); for (let s = 0; s < G.sec; s++) if (see(s, G.sec)) gl.drawElements(gl.TRIANGLES, G.n, gl.UNSIGNED_INT, s * G.n * 4); }
    gl.bindVertexArray(null);
  }

  /* ---------- 짚은 건물 찾기 ---------- */
  function pick(dir, eye) { // dir: 세계 방향(길이 1). 맞은 건물 {b, d} 또는 null
    if (!B) return null; const l = Math.hypot(dir[0], dir[1]); if (l < 1e-6) return null; const ux = dir[0] / l, uy = dir[1] / l, k = dir[2] / l; let best = null, bd = 1e9; const zAt = d => eye + k * d + d * d * BEND;
    for (const b of B.list) { const t = b.x * ux + b.y * uy; if (t < -b.r || t - b.r > bd) continue; const s = Math.abs(b.x * uy - b.y * ux); if (s > b.r) continue; const F = b.F, n = F.length / 2, hit = [];
      for (let i = 0; i < n; i++) { const j = (i + 1) % n, ax = F[i * 2], ay = F[i * 2 + 1], ex = F[j * 2] - ax, ey = F[j * 2 + 1] - ay, q = ux * ey - uy * ex; if (Math.abs(q) < 1e-9) continue; const d = (ax * ey - ay * ex) / q, v = (ax * uy - ay * ux) / q; if (v >= 0 && v <= 1 && d > 1) hit.push(d); }
      if (!hit.length) continue; hit.sort((a, c) => a - c); const top = b.z + b.h; for (let i = 0; i < hit.length; i += 2) { const d0 = hit[i], d1 = hit[i + 1] || d0, z0 = zAt(d0); if (z0 <= top && z0 > b.z - 16) { if (d0 < bd) { bd = d0; best = b; } break; } const z1 = zAt(d1); if (z0 > top && z1 <= top) { const d = d0 + (d1 - d0) * (z0 - top) / (z0 - z1); if (d < bd) { bd = d; best = b; } break; } } }
    if (!best) return null; for (let d = 300; d < bd - 30; d *= 1.04) if (zAt(d) < ground(ux * d, uy * d) - 6) return null; return { b: best, d: bd }; }                    // 산에 가렸으면 없는 것으로
  const inside = (F, x, y) => { let c = false; const n = F.length / 2; for (let i = 0, j = n - 1; i < n; j = i++) { const yi = F[i * 2 + 1], yj = F[j * 2 + 1]; if ((yi > y) !== (yj > y) && x < (F[j * 2] - F[i * 2]) * (y - yi) / (yj - yi) + F[i * 2]) c = !c; } return c; };
  function areaOf(b) { for (const [n, F] of B ? B.areas : []) if (inside(F, b.x, b.y)) return n; return ''; }
  function near1(x, y, r) { let best = null, m = r || 60; for (const b of B ? B.list : []) { const d = Math.hypot(b.x - x, b.y - y); if (d < m) { m = d; best = b; } } return best; }
  function free() { drop(G); drop(B); drop(T); G = B = T = null; if (ao) { gl.deleteTexture(ao.tex); ao = null; } if (map && map.tex) { gl.deleteTexture(map.tex); map.tex = null; } shdKey = ''; if (shd) shd.drawn = false; }
  return { init, land, city, draw, ground, pick, areaOf, near1, free, get stat() { return { B, G, near, far, map }; } };
})();
