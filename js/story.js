// Story player: 9:16 frame, segmented progress, tap zones, hold-to-pause, keyboard.
import { renderSlide, shade } from './slides.js';

export function playStory({ host, slides, startAt = 0, ctx = {}, onExit, onEnd }) {
  host.hidden = false;
  host.innerHTML = `
    <div class="frame" role="region" aria-label="Your Unwrapped story">
      <div class="seg" aria-hidden="true">${slides.map(() => '<i><b></b></i>').join('')}</div>
      <button class="xbtn" type="button" aria-label="Close story"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 3L21 21M21 3L3 21" stroke="currentColor" stroke-width="3.5" fill="none"/></svg></button>
      <div class="pausetag" aria-hidden="true">Paused</div>
      <div class="stage" aria-live="polite" aria-atomic="true"></div>
    </div>`;
  const frame = host.querySelector('.frame'), stage = host.querySelector('.stage');
  const fills = [...host.querySelectorAll('.seg b')];
  let i = -1, t = 0, cur = null, paused = false, holdT = null, held = false, raf = 0, last = performance.now(), dead = false;

  function show(n) {
    n = Math.max(0, Math.min(slides.length - 1, n));
    try { cur?.leave?.(); } catch {}
    i = n; t = 0;
    const sp = slides[n];
    cur = renderSlide(sp, stage, { ...ctx, onSlide: n });
    host.style.setProperty('--page', shade(sp.pal.bg, .7));
    frame.style.setProperty('--bg', sp.pal.bg);
    frame.style.color = sp.pal.fg;
    frame.dataset.hold = sp.hold ? '1' : '';
    paint();
    try { cur.enter?.(); if (paused) cur.pause?.(); } catch (e) { console.warn(e); }
  }
  function paint() {
    const sp = slides[i];
    fills.forEach((f, k) => { f.style.transform = `scaleX(${k < i ? 1 : k > i ? 0 : (sp.hold ? 1 : Math.min(1, t / sp.dur))})`; });
  }
  function next() { if (i >= slides.length - 1) { if (!slides[i].hold) onEnd?.(); return; } show(i + 1); }
  function prev() { show(i === 0 ? 0 : i - 1); }
  function loop(now) {
    if (dead) return;
    const dt = Math.min(100, now - last); last = now;
    if (!paused) {
      t += dt; cur?.tick(t); paint();
      if (!slides[i].hold && t >= slides[i].dur) next();
    }
    raf = requestAnimationFrame(loop);
  }
  const setPaused = v => { if (v === paused) return; paused = v; frame.classList.toggle('paused', v); try { v ? cur?.pause?.() : cur?.resume?.(); } catch {} };

  frame.addEventListener('pointerdown', e => {
    if (e.target.closest('button, a')) return;
    held = false; clearTimeout(holdT);
    holdT = setTimeout(() => { held = true; setPaused(true); }, 220);
  });
  const up = e => {
    clearTimeout(holdT);
    if (e.target.closest && e.target.closest('button, a')) return;
    if (held) { held = false; setPaused(false); return; }
    if (e.type === 'pointercancel') return;
    const r = frame.getBoundingClientRect();
    (e.clientX - r.left) < r.width / 3 ? prev() : next();
  };
  frame.addEventListener('pointerup', up);
  frame.addEventListener('pointercancel', e => { clearTimeout(holdT); if (held) { held = false; setPaused(false); } });
  frame.addEventListener('contextmenu', e => e.preventDefault());
  host.querySelector('.xbtn').addEventListener('click', e => { e.stopPropagation(); exit(); });
  host.addEventListener('pointerdown', e => { if (e.target === host) { /* backdrop ignored */ } });

  function key(e) {
    if (e.key === 'Escape') { exit(); return; }
    if (e.key === 'ArrowRight') { next(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { prev(); e.preventDefault(); }
    else if (e.key === ' ' && !e.target.closest?.('button')) { next(); e.preventDefault(); }
  }
  let autoP = false;
  const vis = () => { if (document.hidden) { if (!paused) { autoP = true; setPaused(true); } } else if (autoP) { autoP = false; setPaused(false); } };
  document.addEventListener('keydown', key);
  document.addEventListener('visibilitychange', vis);

  function destroy() { dead = true; try { cur?.leave?.(); } catch {} cancelAnimationFrame(raf); clearTimeout(holdT); document.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', vis); host.innerHTML = ''; host.hidden = true; }
  function exit() { destroy(); onExit?.(); }

  show(startAt);
  raf = requestAnimationFrame(loop);
  return { destroy, next, prev, goto: show, hold(v) { setPaused(!!v); }, get index() { return i; } };
}
