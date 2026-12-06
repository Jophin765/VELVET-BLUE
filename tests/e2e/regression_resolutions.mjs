/* Real-browser regression at ONE desktop resolution per run:  W=1920 H=1080 node regression_resolutions.mjs
   Layout, scrolling, sidebar, search, playback, Now Playing, video background — with screenshots. */
import { launch, login, sleep, settle, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792', OUT = process.env.SHOTS || '/mnt/user-data/outputs/screens/';
const W = +process.env.W || 1366, H = +process.env.H || 768, TAG = `${W}x${H}`;
const { ck, summary } = reporter();
const { b, p, issues } = await launch(W, H);
const ev = (f, ...a) => p.evaluate(f, ...a);
const until = (fn, ms = 8000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).then(() => true).catch(() => false);
const PART = process.env.PART || 'abc';
const guard = async (name, fn, tag) => { if (tag && !PART.includes(tag)) return; try { await fn(); } catch (e) { ck(name + ' (script error)', false, e.message.slice(0, 180)); } };
const goto = async path => { for (let i = 0; i < 3; i++) { try { await p.goto(B + path, { waitUntil: 'load' }); await sleep(1200); return; } catch (e) { await sleep(1500); if (i === 2) throw e; } } };
const shot = n => p.screenshot({ path: `${OUT}R-${TAG}-${n}.png` });
console.log(`=== ${TAG} ===`);
await login(p, B); await sleep(5500);

await guard('home + video', async () => {
  await goto('/home/'); await settle(p); await shot('home');
  const h = await ev(() => ({ label: document.querySelector('.dh__title')?.getAttribute('aria-label'), body: document.body.innerText.toLowerCase().includes('welcome back'), ow: document.documentElement.scrollWidth - innerWidth }));
  ck('Home headline THE DARK HOUR AWAITS., no "welcome back"', h.label === 'The dark hour awaits.' && !h.body);
  await until(() => { const v = document.getElementById('bgvideo'); return v && v.readyState >= 3 && !v.paused; }, 15000);
  const v1 = await ev(() => { const v = document.getElementById('bgvideo'); return { t: v.currentTime, rs: v.readyState, paused: v.paused, w: v.videoWidth, h: v.videoHeight }; }); await sleep(1500);
  const v2 = await ev(() => { const v = document.getElementById('bgvideo'), r = v.getBoundingClientRect(), top = document.elementFromPoint(innerWidth / 2, innerHeight / 2); return { t: v.currentTime, fit: getComputedStyle(v).objectFit, full: Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - innerHeight) < 2, blocks: !!top && top.id === 'bgvideo', muted: v.muted, loop: v.loop, failed: document.documentElement.classList.contains('bg-failed') }; });
  ck('Background video is playing (frames advance) and 3840×2160 source loaded', v1.rs >= 3 && !v1.paused && v2.t > v1.t && v1.w === 3840 && v1.h === 2160, `t ${v1.t.toFixed(1)} → ${v2.t.toFixed(1)}`);
  ck('Video covers the whole viewport, object-fit cover, muted, loop, never intercepts clicks', v2.full && v2.fit === 'cover' && v2.muted && v2.loop && !v2.blocks && !v2.failed);
  ck('No horizontal overflow on Home', h.ow <= 1, 'overflow ' + h.ow);
  const o = await ev(() => { const a = document.querySelector('.menu-btn').getBoundingClientRect(), w = document.querySelector('.walletbox').getBoundingClientRect(), hud = document.querySelector('.hud').getBoundingClientRect(), bar = document.querySelector('.bar').getBoundingClientRect(), t = document.querySelector('.dh__title').getBoundingClientRect(); const hit = (x, y) => !(x.right < y.left || x.left > y.right || x.bottom < y.top || x.top > y.bottom); return { wallet: hit(a, w), hudBar: hud.bottom > bar.top + 1, titleWallet: hit(t, w), titleMenu: hit(t, a) }; });
  ck('HUD furniture does not overlap menu button / headline / player bar', !o.wallet && !o.hudBar && !o.titleWallet && !o.titleMenu, JSON.stringify(o));
}, 'a');

await guard('sidebar', async () => {
  const st = () => ev(() => { const n = document.getElementById('nav'); return { open: n.classList.contains('is-open'), vis: getComputedStyle(n).visibility, bottom: n.getBoundingClientRect().bottom, barTop: document.querySelector('.bar').getBoundingClientRect().top }; });
  let s = await st(); ck('Sidebar hidden by default; blue edge indicator present', !s.open && s.vis === 'hidden' && await ev(() => getComputedStyle(document.getElementById('edge'), '::before').width === '3px'));
  await p.mouse.move(W / 2, 300); await p.mouse.move(3, 300, { steps: 3 }); await until(() => document.getElementById('nav').classList.contains('is-open'), 6000); await sleep(900); s = await st();
  ck('Mouse at the left edge reveals the sidebar', s.open && s.vis === 'visible'); await shot('menu');
  ck('Sidebar never covers the player bar', s.bottom <= s.barTop + 1);
  const links = await ev(() => [...document.querySelectorAll('#nav a')].map(a => { const r = a.getBoundingClientRect(); return [r.x + 30, r.y + r.height / 2]; }));
  const open = []; for (const [x, y] of links.concat(links.slice().reverse())) { await p.mouse.move(x, y, { steps: 2 }); await sleep(50); open.push((await st()).open); }
  ck('No flicker moving across sidebar items', open.every(Boolean));
  await p.mouse.move(W * 0.7, 400, { steps: 4 }); ck('Sidebar hides shortly after the mouse leaves', await until(() => !document.getElementById('nav').classList.contains('is-open'), 6000));
  await ev(() => document.activeElement.blur()); await p.keyboard.press('b'); ck('B toggles the sidebar open', await until(() => document.getElementById('nav').classList.contains('is-open'), 5000)); await p.keyboard.press('b'); ck('…and closed', await until(() => !document.getElementById('nav').classList.contains('is-open'), 5000));
  await p.click('#nav-toggle'); ck('Menu button toggles it', await until(() => document.getElementById('nav').classList.contains('is-open'), 5000)); await p.keyboard.press('Escape'); await until(() => !document.getElementById('nav').classList.contains('is-open'), 5000);
}, 'a');

await guard('library, search, typing guard', async () => {
  await goto('/library/'); await settle(p); await shot('library');
  const q = await ev(() => document.querySelectorAll('#page .trow').length); ck('Library lists tracks', q >= 10, q + ' rows');
  await p.click('[data-live] [name=q]'); await p.keyboard.type('b n s r ', { delay: 30 }); await until(() => location.search.includes('q=b'), 12000); await sleep(1800);
  ck('Typing b/n/s/r/space in the search box does NOT trigger shortcuts', await ev(() => !document.getElementById('nav').classList.contains('is-open') && !document.getElementById('np').classList.contains('is-open') && document.documentElement.dataset.shuffle !== 'on' && document.documentElement.dataset.repeat === 'off' && document.querySelector('[data-live] [name=q]').value.trim() === 'b n s r'));
  await ev(() => { const i = document.querySelector('[data-live] [name=q]'); i.focus(); i.select(); }); await p.keyboard.type('neon', { delay: 30 });
  ck('Search filters the list by typing', await until(() => document.querySelectorAll('#page .trow').length === 2 && location.search.includes('q=neon'), 25000), (await ev(() => document.querySelectorAll('#page .trow').length)) + ' rows, url ' + (await ev(() => location.search)));
  await sleep(1500); await ev(() => { const i = document.querySelector('[data-live] [name=q]'); i.focus(); i.select(); }); await p.keyboard.press('Backspace');
  await until(() => document.querySelectorAll('#page .trow').length >= 10, 12000);
}, 'b');

await guard('page sweep: no overflow, nothing under the bar', async () => {
  const bad = [];
  for (const path of ['/home/', '/library/', '/library/albums/', '/library/artists/', '/playlists/', '/library/favourites/', '/library/upload/', '/settings/']) {
    let r; try { await goto(path); await settle(p, 12000);
    r = await ev(() => { const de = document.documentElement; const out = []; if (de.scrollWidth > innerWidth + 1) out.push('overflow ' + (de.scrollWidth - innerWidth)); scrollTo(0, de.scrollHeight); const bar = document.querySelector('.bar').getBoundingClientRect().top; const els = [...document.querySelectorAll('#page :is(.trow,.card,.acard,.pcard,.panelbox,.empty,.drop,.btn-row,.tlist,.feature,.shelf)')]; if (els.length && Math.max(...els.map(e => e.getBoundingClientRect().bottom)) > bar + 2) out.push('content under player bar'); scrollTo(0, 0); return out; }); } catch (e) { r = [`script error: ${e.message.slice(0, 80)}`]; }
    r.forEach(x => bad.push(path + ': ' + x));
  }
  ck('All 8 pages: no horizontal overflow, nothing hidden under the player bar', bad.length === 0, bad.join(' | '));
}, 'b');

await guard('playback + now playing', async () => {
  await goto('/library/'); await p.click('.bar [data-ctl=play]'); await until(() => { const a = document.getElementById('vb-audio'); return !a.paused && a.currentTime > 0.5; }, 12000);
  ck('Play (empty queue) starts real audio', await ev(() => !document.getElementById('vb-audio').paused));
  await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList([d.tracks.find(t => t.title === 'Midnight Signal')], 0); VB.engine.q.repeat = 'one'; VB.engine.emit('mode'); }); await sleep(1500);
  await p.keyboard.press('n'); await until(() => document.getElementById('np').classList.contains('is-open'), 8000); await settle(p, 15000); await sleep(3500);
  await shot('nowplaying');
  const m = await ev(() => { const i = document.querySelector('.np__inner'), pl = document.querySelector('.np [data-ctl=play]').getBoundingClientRect(), c = document.querySelector('[data-ctl=close-np]'), cr = c.getBoundingClientRect(), t = document.elementFromPoint(cr.x + cr.width / 2, cr.y + cr.height / 2); return { oy: getComputedStyle(i).overflowY, sh: i.scrollHeight, ch: i.clientHeight, close: !!t && t.closest('[data-ctl=close-np]') === c, bgFrozen: !VBBackground.playing, lyr: document.querySelectorAll('.ly').length }; });
  ck('Now Playing: scroll container, close button reachable, lyrics loaded', m.oy === 'auto' && m.close && m.lyr === 8, JSON.stringify(m));
  ck('Velvet Room video freezes on its last frame while Now Playing is open (saves CPU/GPU)', m.bgFrozen);
  ck('"Resume sync" is hidden unless the user scrolled the lyrics manually', await ev(() => getComputedStyle(document.getElementById('resync')).display === 'none'));
  await ev(() => { const i = document.querySelector('.np__inner'); i.scrollTop = i.scrollHeight; }); await sleep(400);
  const r = await ev(() => { const v = document.querySelector('.np [data-ctl=volume]').getBoundingClientRect(), pl = document.querySelector('.np [data-ctl=play]').getBoundingClientRect(); return { volBottom: Math.round(v.bottom), playTop: Math.round(pl.top), vh: innerHeight }; });
  ck('At the bottom of Now Playing, play + volume are inside the viewport', r.volBottom <= r.vh && r.playTop >= 0, JSON.stringify(r));
  await ev(() => { document.querySelector('.np__inner').scrollTop = 0; });
  await p.mouse.move(W * 0.25, H * 0.5); await p.mouse.wheel({ deltaY: 700 }); await sleep(800);
  ck('Mouse wheel scrolls the Now Playing column (page behind stays locked)', await ev(() => { const i = document.querySelector('.np__inner'); return (i.scrollHeight - i.clientHeight <= 2 || i.scrollTop > 0) && scrollY === 0; }));
  await ev(() => { document.querySelector('.np__inner').scrollTop = 0; });
  const viz = await ev(() => { const c = document.getElementById('viz'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; const an = VB.viz.an, f = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(f); return { lit: n, peak: Math.max(...f), ctx: VB.viz.ac.state }; });
  ck('Visualiser draws real analyser data while playing', viz.ctx === 'running' && viz.peak > 20 && viz.lit > 300, JSON.stringify(viz));
  await p.keyboard.press('Escape'); ck('Esc closes Now Playing; scroll lock released; video still playing', await until(() => !document.documentElement.classList.contains('np-open') && VBBackground.playing, 12000));
  await goto('/library/'); await p.mouse.move(W / 2, H / 2); await p.mouse.wheel({ deltaY: 400 }); ck('Page scrolling works after Now Playing', await until(() => scrollY > 50, 6000));
}, 'c');
process.exitCode = summary(issues) ? 1 : 0; await b.close();
