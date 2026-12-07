// Rude Wall slide: canvas avalanche of every rude message, then a giant number.
// mountWall(container, opts) -> { play, pause, resume, seek0, destroy, time, onDone }
// Timeline is authored in "ms of a 16 s slide" and scaled by durationMs/16000.

const T_KICK_END = 2500, T_CHIP_END = 10700, T_COUNT_END = 11000, T_CUT = 11300, T_BASE = 16000;
const CAP = 1500;
const DISP = "Archivo,'Arial Narrow',Impact,sans-serif";
const TXT = "'Instrument Sans','Helvetica Neue',Arial,sans-serif";
const BLACK = '#000';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = t => 1 - Math.pow(1 - t, 3);
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
const fmt = n => Math.round(n).toLocaleString('en-US');

export function mountWall(container, opts = {}) {
  const o = Object.assign({ instances: [], count: 0, perThousand: 0, topPhrases: [], thanksAfter: 0,
    kicker: 'We need to talk about how you treat your coworkers.', line: '', durationMs: 16000, reducedMotion: false }, opts);
  const pal = Object.assign({ bg: '#D7FF3C', fg: '#0E3B2E', accents: ['#FF5FA2', '#FFE45C', '#FFFFFF', '#7CE0FF'] }, o.palette || {});
  if (!pal.accents || !pal.accents.length) pal.accents = [pal.fg];
  const S = (o.durationMs || T_BASE) / T_BASE;   // time scale
  const D = T_BASE;                               // timeline length in unscaled ms

  // ---- data ----------------------------------------------------------
  let src = (o.instances || []).map(x => (typeof x === 'string' ? x : (x && x.text) || '')).map(s => String(s));
  const total0 = Math.max(0, o.count | 0);
  const total = total0 || src.length;
  let n = Math.min(src.length, CAP, total);
  if (src.length > n) { // sample evenly, keep chronology
    const pick = []; for (let i = 0; i < n; i++) pick.push(src[Math.floor(i * src.length / n)]); src = pick;
  }
  src = src.slice(0, n);
  const small = n <= 40;

  // ---- DOM -----------------------------------------------------------
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  const root = document.createElement('div');
  root.style.cssText = `position:absolute;inset:0;overflow:hidden;background:${pal.bg};contain:strict;user-select:none`;
  const cv = document.createElement('canvas');
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  const kickEl = document.createElement('div');
  kickEl.style.cssText = `position:absolute;left:8%;right:8%;top:0;bottom:0;display:flex;align-items:center;font-family:${DISP};font-weight:900;font-stretch:125%;text-transform:uppercase;letter-spacing:.02em;line-height:1.05;color:${pal.fg};overflow-wrap:anywhere;unicode-bidi:plaintext`;
  const strip = document.createElement('div');
  strip.style.cssText = `position:absolute;left:0;right:0;bottom:0;background:${BLACK};display:none;align-items:center;justify-content:space-between;box-sizing:border-box;overflow:hidden`;
  const cntEl = document.createElement('span');
  cntEl.style.cssText = `font-family:${DISP};font-weight:900;font-stretch:62%;font-variant-numeric:tabular-nums;line-height:.9;color:${pal.accents[0]};white-space:nowrap`;
  const lblEl = document.createElement('span');
  lblEl.style.cssText = `font-family:${DISP};font-weight:800;font-stretch:125%;text-transform:uppercase;letter-spacing:.08em;color:#fff;text-align:right;line-height:1.15`;
  lblEl.textContent = 'times you were rude';
  strip.append(cntEl, lblEl);
  const fin = document.createElement('div');
  fin.style.cssText = `position:absolute;inset:0;display:none;align-items:center;justify-content:center;box-sizing:border-box`;
  const panel = document.createElement('div');
  panel.style.cssText = `display:flex;flex-direction:column;align-items:flex-start;box-sizing:border-box;background:${BLACK};max-width:100%`;
  const numEl = document.createElement('div');
  numEl.style.cssText = `font-family:${DISP};font-weight:900;font-stretch:62%;font-variant-numeric:tabular-nums;line-height:.82;letter-spacing:-.02em;color:${pal.accents[0]};white-space:nowrap;transform-origin:0 100%`;
  const unitEl = document.createElement('div');
  unitEl.style.cssText = `font-family:${DISP};font-weight:900;font-stretch:100%;text-transform:uppercase;line-height:1.05;color:#fff;opacity:0`;
  unitEl.textContent = 'times you were rude to a computer.';
  const mostEl = document.createElement('div');
  mostEl.style.cssText = `font-family:${TXT};font-weight:600;line-height:1.3;color:${pal.accents[1] || '#fff'};opacity:0;overflow-wrap:anywhere;unicode-bidi:plaintext`;
  const lineEl = document.createElement('div');
  lineEl.style.cssText = `font-family:${TXT};font-weight:600;line-height:1.25;color:#fff;opacity:0;text-wrap:pretty;overflow-wrap:anywhere;unicode-bidi:plaintext`;
  lineEl.textContent = o.line || '';
  numEl.textContent = fmt(total);
  const tp = (o.topPhrases || [])[0];
  if (tp && tp.phrase) mostEl.textContent = `Most used: “${tp.phrase}” ×${tp.count}`;
  panel.append(numEl, unitEl, mostEl, lineEl);
  fin.append(panel);
  root.append(cv, kickEl, strip, fin);
  container.appendChild(root);

  const ctx = cv.getContext('2d');
  const acc = document.createElement('canvas');
  const actx = acc.getContext('2d');

  // ---- colours -------------------------------------------------------
  const norm = document.createElement('canvas').getContext('2d');
  function toRGB(c) { norm.fillStyle = '#000'; norm.fillStyle = c; const h = norm.fillStyle; if (h[0] === '#') return [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16)); const m = h.match(/\d+/g) || [0, 0, 0]; return m.slice(0, 3).map(Number); }
  const lum = c => { const [r, g, b] = toRGB(c).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; };
  const inkFor = c => { const L = lum(c); return (L + .05) / .05 > 1.05 / (L + .05) ? '#0b0b0b' : '#ffffff'; };
  const accInk = pal.accents.map(inkFor);

  // ---- chips ---------------------------------------------------------
  const rnd = mulberry32(total * 7919 + n * 104729 + 17);
  const hOff = Math.floor(rnd() * 5000) + 50;
  const chips = [];
  const firstBands = [[.5, .15], [.36, .38], [.64, .6], [.45, .82]];
  let ci = 0;
  for (let i = 0; i < n; i++) {
    let t = String(src[i]).replace(/\s+/g, ' ').trim();
    const cp = Array.from(t); if (cp.length > 70) t = cp.slice(0, 69).join('').trimEnd() + '…';
    if (!t) t = '…';
    let nx, ny;
    if (i < 4) { nx = firstBands[i][0] + (rnd() - .5) * .06; ny = firstBands[i][1] + (rnd() - .5) * .04; }
    else { nx = (halton(i + hOff, 2) + (rnd() - .5) * .04 + 1) % 1; ny = (halton(i + hOff, 3) + (rnd() - .5) * .04 + 1) % 1; }
    let k = Math.floor(rnd() * pal.accents.length); if (k === ci) k = (k + 1) % pal.accents.length; ci = k;
    const rotMax = i < 4 ? 6 : 6;
    chips.push({ text: t, nx, ny, k, rot: (rnd() * 2 - 1) * rotMax * Math.PI / 180,
      anim: i < 4 ? 280 : (small ? 220 : 150), start: 0, size: 0, lines: null, w: 0, h: 0, cx: 0, cy: 0 });
  }
  // schedule
  (function schedule() {
    const t0 = T_KICK_END;
    if (small) {
      const gap = n <= 4 ? 700 : Math.min(900, 8000 / n);
      chips.forEach((c, i) => c.start = t0 + i * gap);
    } else {
      for (let i = 0; i < 4; i++) chips[i].start = t0 + i * 600;
      const a = t0 + 4 * 600 + 200, m = n - 4, p = 1.7;
      for (let i = 4; i < n; i++) chips[i].start = a + Math.pow((i - 4 + 1) / m, 1 / p) * (T_CHIP_END - a);
    }
  })();
  const sizeFor = i => {
    if (i < 4) return 7;
    if (small) return lerp(6.2, 4.4, (i - 4) / Math.max(1, n - 4));
    const L = Math.log(1 + n / 3);
    return lerp(6.4, 2.4, clamp(Math.log(1 + i / 3) / L, 0, 1) ** 1.05);
  };

  // ---- sizing --------------------------------------------------------
  let W = 0, H = 0, dpr = 1, stripH = 0, Hc = 0;
  const fontCss = px => `900 condensed ${px}px ${DISP}`;
  function wrap(c, text, px, maxW) {
    c.font = fontCss(px);
    const words = text.split(' '), lines = []; let cur = '';
    const push = s => { if (s) lines.push(s); };
    for (const w of words) {
      let wd = w;
      while (c.measureText(wd).width > maxW && wd.length > 1) { // break very long words
        let lo = 1; while (lo < wd.length && c.measureText(wd.slice(0, lo + 1)).width <= maxW) lo++;
        push(cur); cur = ''; push(wd.slice(0, lo)); wd = wd.slice(lo);
      }
      const test = cur ? cur + ' ' + wd : wd;
      if (c.measureText(test).width <= maxW) cur = test; else { push(cur); cur = wd; }
    }
    push(cur);
    return lines.length ? lines.slice(0, 8) : [''];
  }
  function layoutAll() {
    const u = W / 100;
    for (let i = 0; i < chips.length; i++) {
      const c = chips[i], px = sizeFor(i) * u; c.size = px;
      const padX = px * .3, padY = px * .16;
      const maxW = Math.min(W * .9, px * (i < 4 ? 9 : 11)) - 2 * padX;
      c.lines = wrap(actx, c.text, px, maxW);
      actx.font = fontCss(px);
      let lw = 0; for (const l of c.lines) lw = Math.max(lw, actx.measureText(l).width);
      c.w = lw + 2 * padX; c.h = c.lines.length * px * 1.0 + 2 * padY;
      c.cx = clamp(c.nx * W, c.w / 2, Math.max(c.w / 2, W - c.w / 2));
      c.cy = clamp(c.ny * Hc, c.h / 2, Math.max(c.h / 2, Hc - c.h / 2));
    }
  }
  function drawChip(c2, c, s) {
    c2.save(); c2.translate(c.cx, c.cy); c2.rotate(c.rot); if (s !== 1) c2.scale(s, s);
    c2.fillStyle = pal.accents[c.k]; c2.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    c2.fillStyle = accInk[c.k]; c2.font = fontCss(c.size); c2.textAlign = 'center'; c2.textBaseline = 'middle';
    const y0 = -(c.lines.length - 1) * c.size / 2 + c.size * .04;
    for (let j = 0; j < c.lines.length; j++) c2.fillText(c.lines[j], 0, y0 + j * c.size);
    c2.restore();
  }
  function applySizes() {
    const u = W / 100;
    kickEl.style.fontSize = (8 * u) + 'px';
    strip.style.height = stripH + 'px'; strip.style.padding = `0 ${3.5 * u}px`;
    cntEl.style.fontSize = (13 * u) + 'px'; lblEl.style.fontSize = (2.6 * u) + 'px'; lblEl.style.maxWidth = (30 * u) + 'px';
    fin.style.padding = `${8 * u}px`;
    panel.style.padding = reduced ? `${4 * u}px` : '0';
    const text = fmt(total);
    norm.font = `900 extra-condensed 100px ${DISP}`;
    const w100 = norm.measureText(text).width || 1;
    const target = W * (reduced ? .76 : .84);
    const px = Math.min(W * .62, 100 * target / w100);
    numEl.style.fontSize = px + 'px';
    unitEl.style.fontSize = (5.6 * u) + 'px'; unitEl.style.marginTop = (3 * u) + 'px'; unitEl.style.maxWidth = (84 * u) + 'px';
    mostEl.style.fontSize = (3.3 * u) + 'px'; mostEl.style.marginTop = (3.5 * u) + 'px'; mostEl.style.maxWidth = (84 * u) + 'px';
    lineEl.style.fontSize = (4.6 * u) + 'px'; lineEl.style.marginTop = (6 * u) + 'px'; lineEl.style.maxWidth = (84 * u) + 'px';
  }

  // ---- state ---------------------------------------------------------
  const reduced = !!o.reducedMotion;
  let tt = 0, running = false, done = false, raf = 0, last = 0, ready = false, wantRun = false, destroyed = false;
  let next = 0, animating = [], dirty = true, phase = -1, finDone = false, lastCnt = '', shakeAmp = 0;

  function resetState() {
    next = 0; animating = []; dirty = true; phase = -1; finDone = false; lastCnt = ''; done = false;
    actx.setTransform(1, 0, 0, 1, 0, 0); actx.clearRect(0, 0, acc.width, acc.height); actx.setTransform(dpr, 0, 0, dpr, 0, 0);
    unitEl.style.opacity = mostEl.style.opacity = lineEl.style.opacity = '0'; numEl.style.opacity = '0';
    fin.style.transform = '';
  }
  function rebuild() {
    actx.setTransform(1, 0, 0, 1, 0, 0); actx.clearRect(0, 0, acc.width, acc.height); actx.setTransform(dpr, 0, 0, dpr, 0, 0);
    animating = []; next = 0;
    if (reduced) { collage(); return; }
    while (next < n && chips[next].start <= tt) { const c = chips[next]; if (tt - c.start >= c.anim) drawChip(actx, c, 1); else animating.push(next); next++; }
    dirty = true;
  }
  function collage() {
    const m = Math.min(n, 60);
    for (let j = 0; j < m; j++) { const i = Math.floor(j * n / m); const c = chips[i];
      // re-pack: reduced collage uses a fixed mid size for readability
      drawChip(actx, c, 1); }
    dirty = true;
  }
  function resize() {
    const r = container.getBoundingClientRect();
    const w = container.clientWidth || r.width, h = container.clientHeight || r.height;
    if (!w || !h) return;
    W = w; H = h; dpr = Math.min(2, window.devicePixelRatio || 1);
    stripH = Math.round(W * .17); Hc = H - stripH;
    for (const c of [cv, acc]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); actx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = actx.textAlign = 'center';
    if (ready) { layoutAll(); applySizes(); rebuild(); render(); }
  }

  // ---- phases / render -----------------------------------------------
  function showPhase(p) {
    if (p === phase) return; phase = p;
    kickEl.style.display = p === 0 ? 'flex' : 'none';
    strip.style.display = p === 1 || (p === 2 && reduced) ? 'flex' : 'none';
    fin.style.display = p === 2 ? 'flex' : 'none';
    cv.style.display = p === 2 && !reduced ? 'none' : 'block';
    fin.style.background = p === 2 && !reduced ? BLACK : 'transparent';
    if (p === 2 && reduced) strip.style.display = 'none';
    dirty = true;
  }
  function counterAt(t) {
    let base = next; // chips spawned
    let v = base;
    if (t >= T_COUNT_END - 1000) {
      const u = clamp((t - (T_COUNT_END - 1000)) / 1000, 0, 1);
      v = Math.max(base, n) + (total - n) * u * u;
    }
    return Math.min(total, Math.round(v));
  }
  function render() {
    if (!ready || !W) return;
    const t = tt;
    if (reduced) {
      showPhase(2);
      if (dirty) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H); ctx.drawImage(acc, 0, 0, W, H); dirty = false; }
      numEl.style.opacity = unitEl.style.opacity = mostEl.style.opacity = lineEl.style.opacity = '1';
      return;
    }
    if (t < T_KICK_END) {
      showPhase(0);
      const txt = String(o.kicker || '');
      const chars = Array.from(txt); const k = Math.ceil(chars.length * clamp(t / 1500, 0, 1));
      const shown = chars.slice(0, k).join('') + (t < 1500 ? '█' : '');
      if (kickEl.textContent !== shown) kickEl.textContent = shown;
      if (dirty) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H); dirty = false; }
      return;
    }
    if (t < T_CUT) {
      showPhase(1);
      // spawn
      while (next < n && chips[next].start <= t) { if (next < 4) shakeAmp = 1; animating.push(next); next++; dirty = true; }
      // settle
      if (animating.length) {
        let keep = [];
        for (const i of animating) { const c = chips[i]; if (t - c.start >= c.anim) drawChip(actx, c, 1); else keep.push(i); }
        animating = keep; dirty = true;
      }
      let sx = 0, sy = 0;
      for (let i = 0; i < Math.min(4, next); i++) { const age = t - chips[i].start; if (age < 260) { const a = (1 - age / 260) * W * .012; sx += (Math.random() - .5) * 2 * a; sy += (Math.random() - .5) * 2 * a; dirty = true; } }
      if (dirty) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
        ctx.save(); ctx.translate(sx, sy); ctx.drawImage(acc, 0, 0, W, H);
        for (const i of animating) {
          const c = chips[i], p = clamp((t - c.start) / c.anim, 0, 1);
          const s = p < .6 ? .6 + .48 * easeOut(p / .6) : 1.08 - .08 * easeOut((p - .6) / .4);
          drawChip(ctx, c, s);
        }
        ctx.restore(); dirty = false;
      }
      const cs = fmt(counterAt(t)); if (cs !== lastCnt) { lastCnt = cs; cntEl.textContent = cs; }
      return;
    }
    // final
    showPhase(2);
    if (finDone) return;
    const u = t - T_CUT;
    numEl.style.opacity = '1';
    const p = clamp(u / 260, 0, 1);
    const sc = p < .7 ? lerp(3.2, .93, (p / .7) ** 2) : lerp(.93, 1, (p - .7) / .3);
    numEl.style.transform = `scale(${sc})`;
    if (u > 180 && u < 420) { const a = (1 - (u - 180) / 240) * W * .014; fin.style.transform = `translate(${(Math.random() - .5) * 2 * a}px,${(Math.random() - .5) * 2 * a}px)`; } else fin.style.transform = '';
    const fade = (el, at, dur, rise) => { const q = clamp((u - at) / dur, 0, 1); el.style.opacity = String(q); el.style.transform = `translateY(${(1 - easeOut(q)) * rise}px)`; return q; };
    fade(unitEl, 600, 350, W * .02); fade(mostEl, 1400, 300, W * .015);
    const q = fade(lineEl, 2000, 700, W * .03);
    if (q >= 1 && u > 2800) finDone = true;
  }

  function tick(now) {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    const dt = Math.min(now - last, 100); last = now;
    tt += dt / S;
    if (tt >= D) { tt = D; render(); running = false; cancelAnimationFrame(raf); if (!done) { done = true; api.onDone && api.onDone(); } return; }
    render();
  }
  function startLoop() { if (running || destroyed || done) return; running = true; last = performance.now(); raf = requestAnimationFrame(tick); }

  const api = {
    onDone: o.onDone || null,
    play() { if (done || tt >= D) api.seek0(); wantRun = true; if (ready) startLoop(); },
    pause() { wantRun = false; running = false; cancelAnimationFrame(raf); },
    resume() { if (done) return; wantRun = true; if (ready) startLoop(); },
    seek0() { running = false; cancelAnimationFrame(raf); tt = 0; resetState(); if (reduced && ready) rebuild(); render(); },
    time() { return tt * S; },
    destroy() { destroyed = true; running = false; wantRun = false; cancelAnimationFrame(raf); ro.disconnect(); root.remove(); }
  };

  const ro = new ResizeObserver(resize); ro.observe(container);
  const fontsP = Promise.race([
    Promise.all([document.fonts && document.fonts.load(`900 40px Archivo`), document.fonts && document.fonts.load(`600 20px "Instrument Sans"`), document.fonts && document.fonts.ready].filter(Boolean)).catch(() => {}),
    new Promise(r => setTimeout(r, 2500))]);
  fontsP.then(() => {
    if (destroyed) return;
    ready = true; resize(); if (!W) { W = 360; H = 640; }
    resetState(); if (reduced) { layoutAll(); applySizes(); rebuild(); }
    render();
    if (wantRun) startLoop();
  });
  return api;
}
