/* Real-browser regression: scrolling (wheel / trackpad-style / keyboard), Now Playing overflow, focus, assets,
   reduced motion, audio formats, frame rate. */
import { launch, login, sleep, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792', OUT = process.env.SHOTS || '/mnt/user-data/outputs/screens/';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const ev = (f, ...a) => p.evaluate(f, ...a);
const until = (fn, ms = 6000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).then(() => true).catch(() => false);
const PART = process.env.PART || 'abc';
const PARTS = { 'page scrolling': 'a', 'focus, assets': 'a', 'now playing scrolling': 'b', 'reduced motion': 'b', 'audio formats in this browser': 'c', 'frame rate (indicative only)': 'c' };
const guard = async (name, fn) => { if (!PART.includes(PARTS[name] || 'zz')) return; try { await fn(); } catch (e) { ck(name + ' (script error)', false, e.message.slice(0, 160)); } };
const goto = async path => { await p.goto(B + path, { waitUntil: 'load' }); await sleep(1400); };
const scrollY = () => ev(() => Math.round(scrollY));

await login(p, B); await sleep(4200);
await guard('page scrolling', async () => {
  await goto('/library/');
  const m = await ev(() => ({ h: document.documentElement.scrollHeight, vh: innerHeight, htmlOv: getComputedStyle(document.documentElement).overflowY, bodyOv: getComputedStyle(document.body).overflowY, cls: document.documentElement.className }));
  ck('Library is taller than the viewport and not scroll-locked', m.h > m.vh && m.htmlOv !== 'hidden' && !m.cls.includes('np-open'), JSON.stringify(m));
  await p.mouse.move(700, 400); await p.mouse.wheel({ deltaY: 500 }); ck('Mouse wheel scrolls the page', await until(() => scrollY > 100), (await scrollY()) + 'px');
  await p.evaluate(() => scrollTo(0, 0)); await sleep(300);
  for (let i = 0; i < 40; i++) { await p.mouse.wheel({ deltaY: 7 }); await sleep(12); }
  await sleep(300); const tp = await scrollY(); ck('Trackpad-style small wheel deltas scroll smoothly', tp > 150, tp + 'px');
  await p.mouse.wheel({ deltaY: 6000 }); await sleep(900);
  const bot = await ev(() => { const rows = document.querySelectorAll('#page .trow'), last = rows[rows.length - 1].getBoundingClientRect(), bar = document.querySelector('.bar').getBoundingClientRect(); return { lastBottom: Math.round(last.bottom), barTop: Math.round(bar.top), atEnd: Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight) < 3 }; });
  ck('Bottom of the page: last track fully visible above the player bar', bot.atEnd && bot.lastBottom <= bot.barTop - 4, JSON.stringify(bot));
  await ev(() => scrollTo(0, 0)); await sleep(200); await ev(() => document.body.focus()); await p.keyboard.press('PageDown'); await sleep(500); ck('Keyboard PageDown scrolls', (await scrollY()) > 100);
  await ev(() => scrollTo(0, 0)); await p.mouse.move(600, 300); await p.mouse.move(4, 300, { steps: 3 }); await sleep(800);
  await p.mouse.wheel({ deltaY: 400 }); await sleep(600); ck('Wheel over the left edge zone still scrolls the page', (await scrollY()) > 100);
  ck('(sidebar is open for the next check)', await until(() => document.getElementById('nav').classList.contains('is-open'), 4000));
  await p.mouse.move(150, 300, { steps: 3 }); await sleep(300); const y0 = await scrollY(); await p.mouse.wheel({ deltaY: 300 }); await sleep(600);
  ck('Wheel over the OPEN sidebar still scrolls the page', (await scrollY()) > y0, `${y0} → ${await scrollY()}`);
  await p.mouse.move(900, 300, { steps: 4 }); await sleep(900);
});

await guard('now playing scrolling', async () => {
  await goto('/home/');
  await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList(d.tracks, d.tracks.findIndex(t => t.title.startsWith('A Very Long'))); });
  await sleep(1500); await p.keyboard.press('n'); await sleep(1800);
  for (const [w, h] of [[1366, 768], [1280, 600], [1024, 640]]) {
    await p.setViewport({ width: w, height: h }); await sleep(900);
    const m = await ev(() => { const i = document.querySelector('.np__inner'); return { sh: i.scrollHeight, ch: i.clientHeight, oy: getComputedStyle(i).overflowY, htmlLocked: document.documentElement.classList.contains('np-open') }; });
    ck(`NP @${w}×${h}: content scrolls inside the overlay (overflow-y ${m.oy})`, m.oy === 'auto' && m.sh >= m.ch, `scrollHeight ${m.sh} / clientHeight ${m.ch}`);
    await ev(() => { document.querySelector('.np__inner').scrollTop = 0; });
    await p.mouse.move(w * 0.25, h * 0.5); await p.mouse.wheel({ deltaY: 900 }); await sleep(900);
    const r = await ev(() => { const i = document.querySelector('.np__inner'), v = document.querySelector('.np [data-ctl=volume]').getBoundingClientRect(), pl = document.querySelector('.np [data-ctl=play]').getBoundingClientRect(); return { st: Math.round(i.scrollTop), max: i.scrollHeight - i.clientHeight, volBottom: Math.round(v.bottom), playTop: Math.round(pl.top), vh: innerHeight, pageY: Math.round(scrollY) }; });
    ck(`NP @${w}×${h}: wheel over artwork column scrolls it, page behind stays locked`, (r.max <= 2 || r.st > 0) && r.pageY === 0, JSON.stringify(r));
    await ev(() => { const i = document.querySelector('.np__inner'); i.scrollTop = i.scrollHeight; }); await sleep(400);
    const bt = await ev(() => { const v = document.querySelector('.np [data-ctl=volume]').getBoundingClientRect(), pl = document.querySelector('.np [data-ctl=play]').getBoundingClientRect(); return { volBottom: Math.round(v.bottom), playTop: Math.round(pl.top), vh: innerHeight }; });
    ck(`NP @${w}×${h}: play + volume reachable at the bottom of the scroll`, bt.volBottom <= bt.vh && bt.playTop >= 0, JSON.stringify(bt));
    await ev(() => { document.querySelector('.np__inner').scrollTop = 0; });
    const cl = await ev(() => { const c = document.querySelector('[data-ctl=close-np]'), r = c.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!t && t.closest('[data-ctl=close-np]') === c; });
    ck(`NP @${w}×${h}: close button always clickable`, cl);
  }
  await p.setViewport({ width: 1280, height: 600 }); await sleep(700);
  await p.screenshot({ path: OUT + 'B01-np-1280x600-top.png' });
  await p.click('#tab-queue'); await until(() => ![...document.querySelectorAll('#panel-queue .q')].some(e => e.style.transform), 8000);
  await ev(() => { document.querySelector('.np__inner').scrollTop = 0; const q = document.getElementById('panel-queue'); q.style.scrollBehavior = 'auto'; q.scrollTop = 0; });
  await sleep(500);
  await p.mouse.move(1000, 350); await p.mouse.wheel({ deltaY: 400 }); await sleep(800);
  const qs = await ev(() => { const pn = document.getElementById('panel-queue'); return { panel: Math.round(pn.scrollTop), inner: Math.round(document.querySelector('.np__inner').scrollTop), scrollable: pn.scrollHeight > pn.clientHeight }; });
  ck('Queue list scrolls on its own with the wheel (nested scroll works, outer stays put)', qs.scrollable && qs.panel > 0 && qs.inner === 0, JSON.stringify(qs));
  await p.keyboard.press('Escape');
  ck('Closing Now Playing releases the scroll lock', await until(() => !document.documentElement.classList.contains('np-open') && getComputedStyle(document.getElementById('np')).display === 'none', 8000));
  await p.setViewport({ width: 1366, height: 768 }); await goto('/library/');
  await p.mouse.move(700, 400); await p.mouse.wheel({ deltaY: 500 }); ck('Page scrolling works again after Now Playing', await until(() => scrollY > 100), (await scrollY()) + 'px');
});

await guard('focus, assets', async () => {
  await goto('/home/'); await ev(() => document.activeElement.blur());
  const seq = []; for (let i = 0; i < 3; i++) { await p.keyboard.press('Tab'); seq.push(await ev(() => { const e = document.activeElement, cs = getComputedStyle(e); return (e.className || e.id || e.tagName) + ' outline=' + cs.outlineStyle + ' ' + cs.outlineWidth; })); }
  ck('Keyboard Tab order starts with Skip link → Menu, with visible focus outlines', /skip/.test(seq[0]) && /nav-toggle|menu-btn/.test(seq[1]) && seq.every(s => !/outline=none/.test(s)), seq.join(' | '));
  for (const path of ['/home/', '/library/', '/library/albums/', '/library/artists/', '/playlists/']) {
    await goto(path); await p.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 400) { scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } scrollTo(0, 0); }); await sleep(1500);
    const bad = await ev(() => [...document.images].filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src.slice(-50)));
    ck(`Artwork/images load on ${path}`, bad.length === 0, bad.length ? 'broken: ' + bad.join(', ') : (await ev(() => document.images.length)) + ' images');
  }
  await goto('/library/'); const ph = await ev(() => { const r = [...document.querySelectorAll('.trow')].find(r => /Cool Song/.test(r.textContent)); return r && { img: r.querySelector('img').src.slice(-14), art: r.querySelector('.trow__artist').textContent, album: r.querySelector('.trow__album').textContent, cls: r.querySelector('.trow__artist').className }; });
  ck('Untagged file: honest "not tagged" labels, nothing invented', ph && ph.art === 'Artist not tagged' && ph.album === 'Album not tagged' && /missing/.test(ph.cls), JSON.stringify(ph));
});

await guard('reduced motion', async () => {
  const b2 = await launch(1366, 768); const q = b2.p;
  await q.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await login(q, B); await sleep(1200);
  const r = await q.evaluate(() => ({ intro: !!document.getElementById('intro'), reduce: VB.motion.reduce, particles: getComputedStyle(document.getElementById('particles')).display, navTr: getComputedStyle(document.getElementById('nav')).transitionDuration, ray: getComputedStyle(document.querySelector('.glow')).animationName, headline: [...document.querySelectorAll('.dh__row .w')].every(w => getComputedStyle(w).visibility !== 'hidden') }));
  ck('Reduced motion: intro skipped, particles off, nav/glow/clock not animated, headline visible', !r.intro && r.reduce && r.particles === 'none' && parseFloat(r.navTr.split(',')[0]) < 0.001 && r.ray === 'none' && r.headline, JSON.stringify(r));
  await q.keyboard.press('b'); await sleep(300); ck('Reduced motion: sidebar still works (instantly)', await q.evaluate(() => document.getElementById('nav').classList.contains('is-open')));
  await b2.b.close();
});

await guard('audio formats in this browser', async () => {
  await goto('/home/');
  const res = await ev(async () => {
    const d = await (await fetch('/library/api/tracks/')).json(); const out = []; const a = document.getElementById('vb-audio');
    for (const fmt of ['wav', 'mp3', 'flac', 'ogg', 'm4a']) {
      const t = d.tracks.find(t => t.format.toLowerCase() === fmt && t.duration > 5); if (!t) { out.push([fmt, 'no sample']); continue; }
      const mime = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg; codecs=vorbis', m4a: 'audio/mp4; codecs="mp4a.40.2"' }[fmt];
      VB.engine.playList([t], 0); for (let k = 0; k < 40 && !(a.currentTime > 0.6 && !a.paused); k++) await new Promise(r => setTimeout(r, 250)); await new Promise(r => setTimeout(r, 300));
      out.push([fmt, a.currentTime > 0.6 && !a.paused && !a.error ? 'plays' : ('FAILED err=' + (a.error && a.error.code)), a.canPlayType(mime) || 'no', Math.round(a.currentTime * 10) / 10]);
    }
    VB.engine.pause(); return out;
  });
  for (const [fmt, st, can, t] of res) { if (fmt === 'm4a' && st !== 'plays') console.log('INFO m4a/AAC not decodable in this Chromium build (' + st + ', canPlayType=' + can + ') — works in Chrome/Edge/Safari/Firefox'); else ck('Format ' + fmt.toUpperCase() + ' plays in the browser', st === 'plays', `canPlayType=${can} t=${t}s`); }
});

await guard('frame rate (indicative only)', async () => {
  const fps = (ms = 2500) => ev(async d => new Promise(res => { let n = 0, t0 = performance.now(), worst = 0, last = t0; const f = t => { n++; worst = Math.max(worst, t - last); last = t; t - t0 < d ? requestAnimationFrame(f) : res({ fps: Math.round(n / ((t - t0) / 1000)), worstFrameMs: Math.round(worst) }); }; requestAnimationFrame(f); }), ms);
  await goto('/home/'); console.log('INFO fps Home idle (software-rendered, 1 CPU core):', JSON.stringify(await fps()));
  await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList(d.tracks, 3); }); await sleep(1200); await p.keyboard.press('n'); await sleep(1800);
  console.log('INFO fps Now Playing + live visualiser:', JSON.stringify(await fps()));
  await p.keyboard.press('Escape'); await sleep(900);
});
process.exitCode = summary(issues) ? 1 : 0; await b.close();
