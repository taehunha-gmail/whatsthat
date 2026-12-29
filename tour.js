'use strict';
/* 저게뭐야? v4.0 «카메라 없이 둘러보기»
   그림은 scene.js(지도 자료로 그린 서울 모형), 이름표는 app.js 의 drawLabels 를 같이 쓴다.
   카메라·센서·AI 를 쓰지 않고, 방향 보정값(hdgOff…)도 건드리지 않는다. */
const TOUR = (() => {
  // tall·wide = 처음 바라보는 [방위, 기울기]. 응봉산은 시작 화면 그림과 같은 자리·같은 방향이라 그림이 그대로 살아난다
  const PLACES = [
    { n: '응봉산', full: '응봉산 팔각정', to: '응봉산 팔각정으로', la: 37.54785, lo: 127.02991, eye: 97, tall: [133.5, -2.6], wide: [145, -1.2], fov: [44, 64] },
    { n: '남산', full: '남산서울타워', to: '남산서울타워로', la: 37.55115, lo: 126.98825, eye: 375, tall: [152, -7], wide: [150, -7], fov: [46, 66] },
    { n: '서울스카이', full: '롯데월드타워 전망대', to: '롯데월드타워 전망대로', la: 37.51258, lo: 127.10253, eye: 500, tall: [296, -9], wide: [300, -9], fov: [48, 68] },
    { n: '북악산', full: '북악 팔각정', to: '북악 팔각정으로', la: 37.60205, lo: 126.98065, eye: 352, tall: [172, -7], wide: [172, -7], fov: [44, 62] },
    { n: '내 자리', me: 1, tall: [135, 6], wide: [135, 3], fov: [52, 74] }];
  const SUN = { day: [215, 28], dusk: [243, 5], night: [243, -20] }, MIX = { day: [1, 0, 0], dusk: [0, 1, 0], night: [0, 0, 1] };
  const cv = $('scene'), D = D2R, still = matchMedia('(prefers-reduced-motion:reduce)').matches, BEND = (1 - .13) / (2 * R);
  let on = false, ready = false, busy = false, cur = 0, at = PLACES[0], eye = 0, h = 0, p = 0, f = 400, W = 0, H = 0, dpr = 1, rise = 1, tod = 'dusk', mix = [0, 1, 0], sun = [243, 5], shSun = [243, 5];
  let list = [], todo = [], shown = new Map(), dirty = true, last = 0, lastDraw = 0, vh = 0, vp = 0, anim = [], hot = [], hotK = 0, sel = null, owner = new Map(), hintT = 0, touched = false;
  const vec = (az, el) => [Math.sin(az * D) * Math.cos(el * D), Math.cos(az * D) * Math.cos(el * D), Math.sin(el * D)];
  const basis = () => { const a = h * D, b = p * D, sh = Math.sin(a), ch = Math.cos(a), sp = Math.sin(b), cp = Math.cos(b); return { v: [sh * cp, ch * cp, sp], r: [ch, -sh, 0], u: [-sh * sp, -ch * sp, cp] }; };
  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function tween(ms, step, done) { if (still) { step(1); dirty = true; done && done(); return; } const a = { t: 0, ms, step, done }; anim.push(a); return a; }

  function fit() { // 보이는 크기에 맞춘다(사파리 주소창 때문에 px 로 못 박는다)
    W = innerWidth; H = innerHeight; dpr = Math.min(devicePixelRatio || 1, PHONE ? 2 : 1.75); f = Math.max(fMin(), Math.min(fMax(), f)); VIEW = { W, H, f };
    const o = $('overlay'), d = devicePixelRatio || 1; o.width = Math.round(W * d); o.height = Math.round(H * d); o.getContext('2d').setTransform(d, 0, 0, d, 0, 0); for (const e of [cv, o]) { e.style.width = W + 'px'; e.style.height = H + 'px'; } S.avoidT = 0; dirty = true;
  }
  const fMin = () => Math.max(W, H) / 2 / Math.tan(52 * D), fMax = () => Math.max(W, H) / 2 / Math.tan(5 * D);

  /* ---------- 이름 있는 것 모으기 ---------- */
  function gather() {
    const B = Scene.stat.B, G = new Map(), kx = 111320 * Math.cos(at.la * D); owner = new Map();
    for (const b of B.list) {
      let n = fixName((b.info[0] || '').trim(), at.la + b.y / 111320, at.lo + b.x / kx); if (!n || BAD.test(n)) { const g = groupOf(n); if (g !== n && /[가-힣]{2}/.test(g) && !BAD.test(g)) n = g; else { if (b.h < 36) continue; const a = Scene.areaOf(b); if (!a) continue; n = a; } }
      const k = groupOf(n); let i = 0, o; while ((o = G.get(k + '#' + i)) && Math.hypot(o.L[0].x - b.x, o.L[0].y - b.y) > 900) i++; if (!o) G.set(k + '#' + i, o = { key: 'b' + k + '#' + i, name: k, L: [] }); o.L.push(b); owner.set(b, o);
    }
    todo = []; for (const o of G.values()) { for (const b of o.L) { const w = Math.min(70, b.r * 2) / b.d, t = Math.max(0, b.h / b.d); b.sz = w * t * 1e6; } o.L.sort((a, b) => b.sz - a.sz); const b = o.L[0], top = b.z + b.h - eye, el = elev(top, b.d); o.h = o.L.reduce((m, x) => Math.max(m, x.h), 0); o.m = o.L.filter((x, i) => o.L.findIndex(y => Math.hypot(x.x - y.x, x.y - y.y) < 24) === i).length;   // 두 자료에 겹쳐 든 같은 건물은 한 동
      if (b.sz < 26 && el < .55) continue; o.score = Math.log2(1 + b.sz) * (1 + b.h / 40) * (b.d < 300 ? .35 : 1); todo.push(o); }
    todo.sort((a, b) => b.score - a.score); todo.length = Math.min(todo.length, 420);
    const m = Scene.stat.map; if (m) for (const [n, a, o] of m.raw.n.concat([['청담대교', 52530, 106500]])) { if (n === '아차산대교') continue; const x = (126 + o / 1e5 - at.lo) * kx, y = (37 + a / 1e5 - at.la) * 111320, d = Math.hypot(x, y); if (d < 9000 && d > 250) todo.push({ key: 'r' + n, name: n, bridge: 1, x, y, z: 16, d, score: 30 - d / 400 }); }
    peaks.then(P => { if (!on && !busy) return; for (const [n, la, lo, e] of P) { const x = (lo - at.lo) * kx, y = (la - at.la) * 111320, d = Math.hypot(x, y); if (d < 24000 && d > 500 && e > 90) todo.push({ key: '⛰' + n, name: n, peak: true, x, y, z: e, d, score: 4 + elev(e - eye, d) * 9 + e / 60 + (/산$/.test(n) ? 6 : 0) }); } });
    list = []; shown.clear(); S.lift = new Map(); S.boxes = [];
  }
  const peaks = fetch('data/peaks.json').then(r => r.json()).catch(() => []);
  const ray = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; }, drop = d => d * d * BEND;   // 지구가 둥글어 먼 것은 그만큼 내려가 보인다
  function clear(x, y, z, d, ease0) { for (let t = 300; t < d - 260; t *= 1.045) { const q = t / d, zr = eye + (z - eye - drop(d)) * q + drop(t); if (Scene.ground(x * q, y * q) > zr + ease0) return false; } return true; }
  function seen(o) { // 이 자리에서 정말 보이는지 — 모형에 눈길을 쏘아 본다
    if (o.L) { for (const b of o.L.slice(0, 5)) { const z = b.z + b.h - Math.min(6, b.h * .12), hit = Scene.pick(ray(b.x, b.y, z - eye - drop(b.d)), eye); if (hit && o.L.includes(hit.b)) { const a = hit.b === b ? b : hit.b; o.b = a; o.x = a.x; o.y = a.y; o.z = a.z + a.h; o.d = a.d; return true; } } return false; }
    const hit = Scene.pick(ray(o.x, o.y, o.z + (o.peak ? 0 : 3) - eye - drop(o.d)), eye); if (hit && hit.d < o.d - 90) return false; return clear(o.x, o.y, o.z, o.d, o.peak ? 14 : 5);
  }
  function work(ms) { if (!todo.length) return; const t = performance.now(); let k = 0; while (todo.length && performance.now() - t < ms) { const o = todo.shift(); if (seen(o)) { const lv = o.b && o.b.info[1]; o.cap = km(o.d) + (o.peak ? ` · 해발 ${Math.round(o.z)} m` : o.bridge ? '' : lv ? ` · ${o.m > 1 ? '최고 ' : ''}${Math.max(...o.L.map(b => b.info[1] || 0))}층` : o.h >= 60 ? ` · ${Math.round(o.h)} m` : ''); let i = list.length; while (i && list[i - 1].score < o.score) i--; list.splice(i, 0, o); k = 1; } } if (k) dirty = true; }

  /* ---------- 그리기 ---------- */
  function put(o, M) { const z = o.z - eye - drop(o.d), a = o.x * M.v[0] + o.y * M.v[1] + z * M.v[2]; if (a <= 1) return null; return [W / 2 + f * (o.x * M.r[0] + o.y * M.r[1]) / a, H / 2 - f * (o.x * M.u[0] + o.y * M.u[1] + z * M.u[2]) / a]; }
  function labels(M) { // 지금 화면에 붙일 이름표 — 큰 것부터, 서로 붙어 있으면 하나만
    const wide = W > 900, low = H < 400, cap = wide ? 13 : low ? 6 : scrCap() + 1, gap = wide ? 52 : 30, O = [], n = [0, 0, 0], lim = wide ? [cap, 2, 3] : [cap, 1, 1];   // [건물, 다리, 산]
    const kind = o => o.peak ? 2 : o.bridge ? 1 : 0, add = (o, force) => { const k = kind(o); if (!force && (n[k] >= lim[k] || k === 2 && tod === 'night')) return; const q = put(o, M); if (!q || q[0] < 8 || q[0] > W - 8 || q[1] < 30 || q[1] > H - 40 || !force && (S.avoid || []).some(r => q[0] > r[0] && q[0] < r[2] && q[1] > r[1] && q[1] < r[3])) return;   // 단추·카드에 가린 것은 뺀다
      if (!force && O.some(e => Math.abs(e.x - q[0]) < (k === 2 ? 60 : gap) && (k === 2) === e.peak && (k === 2 || Math.abs(e.d - o.d) < .3 * Math.max(e.d, o.d)))) return; n[k]++; O.push({ x: q[0], y: q[1], name: o.name, cap: o.cap, peak: k === 2, key: o.key, d: o.d, o, hot: !!sel && sel.key === o.key }); };
    if (sel && sel.name) add(sel, true); const rest = list.filter(o => !(sel && sel.key === o.key)); for (const o of rest) if (kind(o)) add(o); lim[0] = cap - n[1] - n[2]; for (const o of rest) if (!kind(o)) { if (n[0] >= lim[0]) break; add(o); } return O;
  }
  function paint(now) {
    const M = basis(); VIEW.f = f; Scene.draw(M, { W, H, f }, { eye, mix, sun: vec(...sun), sh: vec(...shSun), t: still ? 0 : now / 1000, rise, haze: 9000, dpr, hot: hotK > .01 ? hot : null, hotK });
    const g = $('overlay').getContext('2d'); g.clearRect(0, 0, W, H); if (rise < .75) return; const live = new Set(), k = still ? 1 : .14; let moving = false;
    for (const l of labels(M)) { live.add(l.key); const s = shown.get(l.key); l.a = s ? Math.min(1, s.a + k) : k; if (l.a < 1) moving = true; shown.set(l.key, l); }
    for (const [key, l] of shown) if (!live.has(key)) { l.a -= k; const q = put(l.o, M); if (l.a <= 0 || !q) { shown.delete(key); S.lift.delete(key); } else { l.x = q[0]; l.y = q[1]; moving = true; } }
    if (!S.avoid || now - S.avoidT > 400) { avoidNow(now); const t = $('tTape').getBoundingClientRect(); S.tape = [t.left, t.top, t.width, t.height]; S.avoid.push([t.left, t.top - 20, t.right, t.bottom + 2]); }
    const L = [...shown.values()].sort((a, b) => (b.a > .5) - (a.a > .5) || b.o.score - a.o.score); drawLabels(g, L, 1, S.avoid); drawTape(g, ((h % 360) + 360) % 360, S.tape, sun[1] > -2 ? sun : null); if (moving) dirty = true;
  }
  function tick(now) {
    if (!on) return; requestAnimationFrame(tick); const dt = Math.min(60, now - last); last = now; if (document.hidden || busy) return;
    if (anim.length) { dirty = true; for (const a of anim.slice()) { a.t += dt; const k = Math.min(1, a.t / a.ms); a.step(k); if (k >= 1) { anim.splice(anim.indexOf(a), 1); a.done && a.done(); } } }
    if (Math.abs(vh) + Math.abs(vp) > .002 && !P.size) { h += vh * dt; p = lim(p + vp * dt); const k = Math.exp(-dt / 220); vh *= k; vp *= k; dirty = true; }
    work(P.size || anim.length ? 3 : 8); const idle = PHONE ? 60 : 33;   // 가만히 있어도 물결과 찻길 불빛은 흐른다(폰은 조금 천천히)
    if (dirty || !still && tod !== 'day' && now - lastDraw > idle) { dirty = false; lastDraw = now; paint(now); }
    if (hintT && now > hintT) { hintT = 0; $('tHint').hidden = true; S.avoidT = 0; }
  }
  const lim = x => Math.max(-58, Math.min(38, x));
  function hint(s, ms) { const e = $('tHint'); e.textContent = s; e.hidden = false; hintT = performance.now() + (ms || 5200); S.avoidT = 0; }

  /* ---------- 자리 옮기기 ---------- */
  async function load(i, step) {
    let q = PLACES[i], eyeAt = q.eye; if (q.me) { const g = await new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }) : no({ code: 1 })); const la = g.coords.latitude, lo = g.coords.longitude; if (la < 37.32 || la > 37.78 || lo < 126.67 || lo > 127.33) throw { far: 1 }; q = { ...q, la, lo, full: '내 자리' }; eyeAt = { up: ((+$('floor').value || 1) - 1) * 2.8 + 1.6 }; }
    step(.06); at = q; eye = await Scene.land(q.la, q.lo, eyeAt, 'data/'); step(.32); await Scene.city(q.la, q.lo, 'data/', { R: PHONE ? 2600 : 3600, onStep: k => step(.32 + .56 * k) }); step(1); cur = i; gather();
    const t = innerWidth >= innerHeight ? 1 : 0, a = t ? q.wide : q.tall; h = a[0]; p = a[1]; vh = vp = 0; if (q.me) { const o = todo.slice(0, 60).find(o => o.L && seen(o)); if (o) h = (Math.atan2(o.x, o.y) / D + 360) % 360; }   // 내 자리는 가장 눈에 띄는 건물 쪽부터 f = innerWidth / 2 / Math.tan(q.fov[t] / 2 * D);
    const box = $('tPlaces'); for (const b of box.children) { const me = +b.dataset.i === i; b.setAttribute('aria-pressed', String(me)); if (me) box.scrollTo({ left: b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2, behavior: still ? 'auto' : 'smooth' }); }   // 고른 자리가 가려져 있으면 끌어다 보여 준다
  }
  async function go(i) {
    if (busy || i === cur && !PLACES[i].me) return; busy = true; hideCard(); sel = null; hot = []; hotK = 0; anim = []; touched = true; mix = MIX[tod].slice(); sun = SUN[tod].slice(); shSun = SUN[tod].slice(); const v = $('tVeil'), t = v.querySelector('p'), was = cur; t.textContent = PLACES[i].me ? '내 자리를 찾는 중…' : `${PLACES[i].to} 가는 중…`; v.hidden = false; void v.offsetWidth; v.classList.add('on'); await new Promise(r => setTimeout(r, still ? 0 : 320));
    let say = ''; try { await load(i, k => v.style.setProperty('--k', k)); say = PLACES[i].me ? `내 자리, ${+$('floor').value || 1}층 높이에서 본 모습입니다` : `${PLACES[i].full}에서 본 서울`; }
    catch (e) { say = e && e.far ? '지금 자리는 지도 자료 밖입니다. 서울과 가까운 수도권만 볼 수 있습니다' : e && e.code === 1 ? '위치 권한이 꺼져 있어 내 자리로 갈 수 없습니다' : e && e.code ? '지금 위치를 찾지 못했습니다. 잠시 뒤 다시 눌러 주세요' : '지도 자료를 받지 못했습니다. 잠시 뒤 다시 눌러 주세요'; if (!(e && (e.far || e.code))) { console.warn(e); await load(was, () => {}).catch(() => {}); } }
    fit(); rise = still ? 1 : 0; busy = false; dirty = true; v.classList.remove('on'); setTimeout(() => { v.hidden = true; }, 420); if (!still) tween(1700, k => { rise = k; }); hint(say, 4200);
  }
  function time(k, now) {
    if (k === tod && !now) return; const m0 = mix.slice(), s0 = sun.slice(), m1 = MIX[k], s1 = SUN[k]; tod = k; for (const b of $('tTimes').children) b.setAttribute('aria-pressed', String(b.dataset.t === k));
    const step = t => { const e = ease(t); mix = m0.map((x, i) => x + (m1[i] - x) * e); sun = s0.map((x, i) => x + (s1[i] - x) * e); const q = Math.round(e * 10) / 10; shSun = s0.map((x, i) => x + (s1[i] - x) * q); }; if (now) step(1); else tween(1500, step); dirty = true;
  }

  /* ---------- 손짓 ---------- */
  const P = new Map(); let tap = null, two = null;
  function calm() { touched = true; anim = anim.filter(a => !a.soft); if (hintT) hintT = Math.min(hintT, performance.now() + 900); }
  cv.addEventListener('pointerdown', e => { if (!on || busy) return; try { cv.setPointerCapture(e.pointerId); } catch (_) {} P.set(e.pointerId, [e.clientX, e.clientY]); vh = vp = 0; calm(); cv.classList.add('grab');
    if (P.size === 1) tap = { x: e.clientX, y: e.clientY, t: performance.now() }; else { tap = null; const [a, b] = [...P.values()]; two = { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, f }; } });
  cv.addEventListener('pointermove', e => { const q = P.get(e.pointerId); if (!q) return; const dx = e.clientX - q[0], dy = e.clientY - q[1]; q[0] = e.clientX; q[1] = e.clientY; if (P.size > 1) { if (two) { const [a, b] = [...P.values()]; f = Math.max(fMin(), Math.min(fMax(), two.f * Math.hypot(a[0] - b[0], a[1] - b[1]) / two.d)); } dirty = true; return; }
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 7) tap = null; if (tap) return; const now = performance.now(), dt = Math.max(8, now - (q.t || now - 16)); q.t = now; const dh = -dx / f / D / Math.max(.35, Math.cos(p * D)), dp = dy / f / D; h += dh; p = lim(p + dp); vh = vh * .6 + dh / dt * .4; vp = vp * .6 + dp / dt * .4; dirty = true; });
  const up = e => { if (!P.delete(e.pointerId)) return; if (!P.size) cv.classList.remove('grab'); two = null; const q = tap; tap = null; if (e.type === 'pointerup' && q && !P.size && performance.now() - q.t < 600) press(e.clientX, e.clientY); if (still) vh = vp = 0; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { if (!on) return; e.preventDefault(); calm(); const M = basis(), a = [(e.clientX - W / 2) / f, (e.clientY - H / 2) / f], g = Math.max(fMin(), Math.min(fMax(), f * Math.exp(-e.deltaY * .0014))); h += (Math.atan(a[0]) - Math.atan(a[0] * f / g)) / D; p = lim(p - (Math.atan(a[1]) - Math.atan(a[1] * f / g)) / D); f = g; dirty = true; }, { passive: false });   // 가리킨 곳을 붙든 채 가까이
  addEventListener('keydown', e => { if (!on || e.target.matches('input')) return; const s = 9 * 400 / f, k = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s / 2], ArrowDown: [0, -s / 2] }[e.key]; if (k) { calm(); const h0 = h, p0 = p; tween(260, t => { h = h0 + k[0] * ease(t); p = lim(p0 + k[1] * ease(t)); }); e.preventDefault(); } else if (e.key === '+' || e.key === '=' || e.key === '-') { calm(); f = Math.max(fMin(), Math.min(fMax(), f * (e.key === '-' ? .8 : 1.25))); dirty = true; } else if (e.key === 'Escape') { if (!$('card').hidden) { hideCard(); unpick(); } else back(); } });
  addEventListener('resize', () => { if (on) fit(); });

  function press(x, y) { const l = tapAt(x, y, []); if (l && l.o) { choose(l.o, l.o.b || null, l.o.L); return; }
    const M = basis(), a = (x - W / 2) / f, b = -(y - H / 2) / f, d = ray(M.v[0] + M.r[0] * a + M.u[0] * b, M.v[1] + M.r[1] * a + M.u[1] * b, M.v[2] + M.r[2] * a + M.u[2] * b), hit = Scene.pick(d, eye); if (!hit) { hideCard(); unpick(); return; }
    const o = owner.get(hit.b), q = hit.b; choose(o ? { ...o, b: q, x: q.x, y: q.y, z: q.z + q.h, d: q.d, cap: km(q.d) + (q.info[1] ? ` · ${q.info[1]}층` : ''), score: 99 } : { key: 'x' + q.i0, name: '', b: q, x: q.x, y: q.y, z: q.z + q.h, d: q.d, cap: '', score: 99 }, q, [q]); }
  function choose(o, b, L) { calm(); sel = o; hot = L ? L.slice(0, 40) : []; const k0 = hotK; tween(220, k => { hotK = k0 + (hot.length ? 1 - k0 : -k0) * k; }); dirty = true; const kx = 111320 * Math.cos(at.la * D), az = (Math.atan2(o.x, o.y) / D + 360) % 360, c = { name: o.name, az, d: o.d, g: Math.min(Scene.ground(0, 0), eye - 1.5), eye, lat: at.la + o.y / 111320, lon: at.lo + o.x / kx };
    S.card = o.key; if (o.peak) showCard({ ...c, peak: true, top: o.z, lat: null }); else if (o.bridge) showCard({ ...c, g: null, note: '한강 다리' }); else { const [, lv, ht] = b.info; showCard({ ...c, h: b.h, lv, sure: ht > 0, bg: b.z, w: Math.min(60, b.r * 1.6), note: L.length > 1 ? '' : o.name ? '' : '지도에 이름이 없는 건물입니다.' }); } }
  function unpick() { sel = null; if (!hot.length && hotK < .01) return; const k0 = hotK; tween(200, k => { hotK = k0 * (1 - k); }, () => { hot = []; }); dirty = true; }

  /* ---------- 열고 닫기 ---------- */
  async function open(step) {
    while (busy) await new Promise(r => setTimeout(r, 80));   // 앞서 가던 자리를 다 받을 때까지
    busy = true; try { await enter(step); } finally { busy = false; }
  }
  async function enter(step) {
    if (!ready) { let ok = false; try { ok = Scene.init(cv, { low: PHONE }); } catch (e) { console.warn(e); } if (!ok) throw new Error('webgl');
      cv.addEventListener('webglcontextlost', e => { e.preventDefault(); if (on) location.reload(); });
      PLACES.forEach((q, i) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.i = i; b.innerHTML = q.me ? '<svg><use href="#i-pin"/></svg>' : ''; b.append(q.n); b.onclick = () => go(i); $('tPlaces').append(b); }); for (const b of $('tTimes').children) b.onclick = () => { calm(); time(b.dataset.t); }; $('tBack').onclick = back; }
    if (!ready || cur) { await load(0, step); ready = true; }
    const q = heroNow(); cv.hidden = false; fit(); f = q.p.f * q.s; const a = q.W >= q.H ? at.wide : at.tall; h = a[0]; p = a[1]; fit(); time('dusk', true); rise = 1; hideCard(); sel = null; hot = []; hotK = 0;
    on = true; busy = false; last = performance.now(); document.body.classList.add('touring'); $('tour').hidden = false; paint(last); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); requestAnimationFrame(tick);
    $('start').classList.add('out'); setTimeout(() => { if (on) $('start').hidden = true; }, still ? 0 : 950); touched = false; hint(PHONE ? '끌어서 둘러보고, 건물을 누르면 이름이 나옵니다' : '끌어서 둘러보고 휠로 다가갑니다. 건물을 누르면 이름이 나옵니다', 7000);
    if (!still) { const h0 = h, f0 = f; const s = tween(5200, k => { if (touched) return; const e = ease(k); h = h0 + 5 * e; f = f0 * (1 + .1 * e); }); if (s) s.soft = 1; }
  }
  function back() { on = false; hideCard(); unpick(); anim = []; $('tour').hidden = true; document.body.classList.remove('touring'); const s = $('start'); s.hidden = false; void s.offsetWidth; s.classList.remove('out'); setTimeout(() => { if (!on) { cv.hidden = true; const g = $('overlay').getContext('2d'); g.clearRect(0, 0, W, H); } }, 900); S.tape = null; S.avoid = null; S.card = null; heroTags(); }
  return { open, back, go, time, unpick, get state() { return { on, busy, cur, h, p, f, eye, tod, mix, sun, rise, list, todo, shown, sel, hotK, at }; }, set state(o) { if (o.h != null) h = o.h; if (o.p != null) p = o.p; if (o.f != null) f = o.f; touched = true; dirty = true; }, press };
})();
