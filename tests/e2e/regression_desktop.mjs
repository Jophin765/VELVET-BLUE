/* Real-browser regression: sidebar, controls, now playing, lyrics, queue, visualiser, navigation. */
import { launch, login, sleep, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792', OUT = process.env.SHOTS || '/mnt/user-data/outputs/screens/';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const shot = n => p.screenshot({ path: OUT + n + '.png' });
const ev = (f, ...a) => p.evaluate(f, ...a);
const PART = process.env.PART || 'icng';
const PARTS = { 'intro': 'i', 'home headline': 'i', 'sidebar': '', 'controls on an EMPTY queue (the reported bug)': 'c', 'playback controls': 'c', 'now playing: lyrics, queue, visualiser': 'n', 'navigation + sign out': 'g' };
const guard = async (name, fn) => { if (!PART.includes(PARTS[name] || 'zz')) return; try { await fn(); } catch (e) { ck(name + ' (script error)', false, e.message.slice(0, 160)); } };
const title = () => ev(() => document.querySelector('.bar .now__t b').textContent);
const audio = () => ev(() => { const a = document.getElementById('vb-audio'); return { t: a.currentTime, paused: a.paused, vol: a.volume, dur: a.duration, src: a.getAttribute('src'), err: a.error && a.error.code }; });
const until = (fn, ms = 6000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).then(() => true).catch(() => false);
const box = sel => ev(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);

await login(p, B); await sleep(250);
await guard('intro', async () => {
  ck('opening plays on first Home load of the session', await ev(() => document.documentElement.dataset.intro === '1' && !!document.getElementById('intro')));
  await sleep(1100); await shot('D-intro-mid');
  await sleep(2600);
  ck('opening finishes by itself in < 4 s and removes itself', await ev(() => !document.getElementById('intro') && document.documentElement.dataset.intro === undefined));
  ck('nothing blocks clicks after the opening', await ev(() => { const e = document.elementFromPoint(700, 400); return !!e && !e.closest('#intro'); }));
});
await guard('home headline', async () => {
  await sleep(1800);
  const t = await ev(() => ({ label: document.querySelector('.dh__title').getAttribute('aria-label'), vis: [...document.querySelectorAll('.dh__row .w')].map(e => e.textContent).join(' '), body: document.body.innerText.toLowerCase() }));
  ck('headline is THE DARK HOUR AWAITS.', t.label === 'The dark hour awaits.' && /the dark hour/i.test(t.vis) && /awaits/i.test(t.vis), t.vis);
  ck('"Welcome back" is gone', !t.body.includes('welcome back'));
  const rect = await box('.dh__title'); ck('headline is large (> 300px wide) and inside the viewport', rect.w > 300 && rect.x + rect.w <= 1366 + 2, Math.round(rect.w) + 'px');
});
await guard('sidebar', async () => {
  const st = () => ev(() => { const n = document.getElementById('nav'), cs = getComputedStyle(n), r = n.getBoundingClientRect(); return { open: n.classList.contains('is-open'), vis: cs.visibility, right: r.right, bottom: r.bottom, barTop: document.querySelector('.bar').getBoundingClientRect().top }; });
  let s = await st(); ck('sidebar hidden by default', !s.open && s.vis === 'hidden' && s.right <= 0, JSON.stringify(s));
  ck('blue edge indicator present', await ev(() => { const cs = getComputedStyle(document.getElementById('edge'), '::before'); return cs.width === '3px' && cs.boxShadow !== 'none'; }));
  
  await p.mouse.move(600, 400); await p.mouse.move(3, 400, { steps: 4 }); await sleep(700); s = await st();
  ck('mouse at left edge reveals sidebar', s.open && s.vis === 'visible');
  
  ck('sidebar never covers the bottom player', s.bottom <= s.barTop + 1, `nav bottom ${Math.round(s.bottom)} <= bar top ${Math.round(s.barTop)}`);
  ck('active page indicator preserved', await ev(() => document.querySelector('#nav a[aria-current="page"]')?.getAttribute('href') === '/home/'));
  // move across every link without leaving: must never flicker closed
  const links = await ev(() => [...document.querySelectorAll('#nav a')].map(a => { const r = a.getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2]; }));
  const samples = [];
  for (const [x, y] of links.concat(links.slice().reverse())) { await p.mouse.move(x, y, { steps: 3 }); await sleep(60); samples.push((await st()).open); }
  ck('no flicker while moving between sidebar items', samples.every(Boolean), samples.length + ' samples');
  await p.mouse.move(900, 300, { steps: 5 }); await sleep(1000); s = await st();
  ck('sidebar hides when mouse leaves it', !s.open);
  // keyboard
  await ev(() => document.getElementById('nav-toggle').focus()); await p.keyboard.press('Enter'); await sleep(700);
  ck('keyboard: Enter on Menu opens sidebar and focuses first link', await ev(() => document.getElementById('nav').classList.contains('is-open') && document.activeElement.closest('#nav') !== null));
  ck('keyboard: scrim shown while pinned open', await ev(() => !document.getElementById('navscrim').hidden));
  await p.keyboard.press('Escape'); await sleep(700);
  ck('keyboard: Esc closes and returns focus to Menu', await ev(() => !document.getElementById('nav').classList.contains('is-open') && document.activeElement.id === 'nav-toggle'));
  await ev(() => document.activeElement.blur()); await p.keyboard.press('b'); await sleep(600);
  ck('keyboard: B toggles sidebar', await ev(() => document.getElementById('nav').classList.contains('is-open')));
  await p.keyboard.press('b'); await sleep(600);
  ck('B closes it again', await ev(() => !document.getElementById('nav').classList.contains('is-open')));
  ck('closed sidebar links are not focusable (no hidden tab stops)', await until(() => getComputedStyle(document.querySelector('#nav a')).visibility === 'hidden' && !document.getElementById('nav').classList.contains('is-open')));
});

if (!PART.includes('i')) await sleep(5500);
await guard('controls on an EMPTY queue (the reported bug)', async () => {
  ck('queue starts empty', await ev(() => document.documentElement.dataset.empty === '1' && !VB.engine.track));
  const hit = await ev(() => ['play', 'prev', 'next', 'shuffle', 'repeat', 'seek', 'volume'].map(n => { const e = document.querySelector('.bar [data-ctl="' + n + '"]'), r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [n, t && t.closest('[data-ctl]') === e, getComputedStyle(e).pointerEvents]; }));
  ck('every bar control receives clicks (no overlay / pointer-events block)', hit.every(h => h[1] && h[2] !== 'none'), JSON.stringify(hit.filter(h => !h[1] || h[2] === 'none')));
  await p.click('.bar [data-ctl=play]'); await sleep(1800);
  const a = await audio(); ck('pressing Play with nothing queued starts your library', a.src && !a.paused && a.t > 0.5, `${await title()} t=${a.t.toFixed(1)}`);
});
await guard('playback controls', async () => {
  const q0 = await ev(() => VB.engine.q.length); ck('queue filled from library', q0 >= 10, q0 + ' tracks');
  // pause / play
  await p.click('.bar [data-ctl=play]'); await sleep(300); let a = await audio(); ck('Play/Pause: pause really pauses the <audio>', a.paused);
  const t1 = a.t; await sleep(600); ck('time stays frozen while paused', (await audio()).t === t1);
  await p.click('.bar [data-ctl=play]'); await sleep(900); a = await audio(); ck('Play/Pause: play resumes real audio', !a.paused && a.t > t1);
  // next / prev change src + metadata + artwork
  const s = await ev(() => ({ title: document.querySelector('.bar .now__t b').textContent, src: document.getElementById('vb-audio').getAttribute('src'), art: document.querySelector('.bar .now__art').getAttribute('src'), npArt: [...document.querySelectorAll('#np-stage .np__art')].pop().getAttribute('src') }));
  await p.click('.bar [data-ctl=next]'); await sleep(900);
  const n = await ev(() => ({ title: document.querySelector('.bar .now__t b').textContent, src: document.getElementById('vb-audio').getAttribute('src'), art: document.querySelector('.bar .now__art').getAttribute('src'), npArt: [...document.querySelectorAll('#np-stage .np__art')].pop().getAttribute('src'), cur: VB.engine.track, playing: !document.getElementById('vb-audio').paused }));
  ck('Next loads the next track (src, title, bar artwork all change)', n.src !== s.src && n.title !== s.title && n.art !== s.art && n.playing, `${s.title} → ${n.title}`);
  ck('Now Playing artwork + bar artwork match the new track', n.art === n.cur.thumb && n.npArt === n.cur.art);
  await p.click('.bar [data-ctl=prev]'); await sleep(900);
  const pv = await ev(() => ({ title: document.querySelector('.bar .now__t b').textContent, src: document.getElementById('vb-audio').getAttribute('src') }));
  ck('Previous returns to the previous track', pv.src === s.src && pv.title === s.title, pv.title);
  // seeking via a real click on the range
  await ev(() => VB.engine.playList(VB.pages.tracks.concat(VB.engine.q.items).filter(t => t.duration > 20), 0)); await sleep(1200);
  await p.click('.bar [data-ctl=play]'); await sleep(250);          // pause so playback does not move the thumb while we measure
  let r = await box('.bar .seek input[data-ctl=seek]'); await p.mouse.click(r.x + r.w * 0.6, r.y + r.h / 2); await sleep(500);
  a = await audio(); ck('Seeking: clicking 60% of the bar jumps to ~60% of the track', Math.abs(a.t / a.dur - 0.6) < 0.05, `${(a.t / a.dur * 100).toFixed(0)}% of ${a.dur.toFixed(0)}s`);
  await p.click('.bar [data-ctl=play]'); await sleep(900); ck('…and playback continues from the new position', (await audio()).t > a.t);
  // volume via a real click
  r = await box('.bar input[data-ctl=volume]'); await p.mouse.click(r.x + r.w * 0.3, r.y + r.h / 2); await sleep(300); a = await audio();
  ck('Volume: slider sets the real audio volume (~0.3)', Math.abs(a.vol - 0.3) < 0.1, a.vol.toFixed(2));
  await p.click('.bar [data-ctl=mute]'); await sleep(200); ck('Mute button mutes the <audio>', await ev(() => document.getElementById('vb-audio').muted)); await p.click('.bar [data-ctl=mute]');
  // shuffle
  const before = await ev(() => VB.engine.q.ordered().map(t => t.id).join(','));
  await p.click('.bar [data-ctl=shuffle]'); await sleep(300);
  const sh = await ev(() => ({ on: document.documentElement.dataset.shuffle, ord: VB.engine.q.ordered().map(t => t.id).join(','), cur: VB.engine.track.id }));
  ck('Shuffle: turns on and reorders the queue (current track kept first)', sh.on === 'on' && sh.ord !== before && Number(sh.ord.split(',')[0]) === sh.cur);
  await p.click('.bar [data-ctl=shuffle]'); await sleep(200);
  // repeat one: let the track end, it must restart the same track
  await p.click('.bar [data-ctl=repeat]'); await p.click('.bar [data-ctl=repeat]'); await sleep(200);
  ck('Repeat cycles off → all → one', await ev(() => document.documentElement.dataset.repeat === 'one'));
  const tt = await title(); await ev(() => { const a = document.getElementById('vb-audio'); a.currentTime = a.duration - 1.2; }); await sleep(3200);
  a = await audio(); ck('Repeat one: same track plays again after it ends', (await title()) === tt && !a.paused && a.t < 5, `t=${a.t.toFixed(1)}`);
  await p.click('.bar [data-ctl=repeat]'); await sleep(200);
  // repeat off: last track ends -> stops
  await ev(() => { const q = VB.engine.q; VB.engine.jumpPos(q.order.length - 1); }); await sleep(900);
  await ev(() => { const a = document.getElementById('vb-audio'); a.currentTime = a.duration - 1; }); await sleep(2600);
  ck('Repeat off: playback stops after the last track', (await audio()).paused);
  await p.click('.bar [data-ctl=repeat]'); await sleep(200);   // -> all
  await ev(() => VB.engine.jumpPos(VB.engine.q.order.length - 1)); await sleep(800);
  await ev(() => { const a = document.getElementById('vb-audio'); a.currentTime = a.duration - 1; }); await sleep(2800);
  ck('Repeat all: wraps to the first track after the last', await ev(() => !document.getElementById('vb-audio').paused && VB.engine.q.pos === 0), `pos=${await ev(() => VB.engine.q.pos)}`);
  await p.click('.bar [data-ctl=repeat]'); await sleep(200);
  ck('keyboard shortcut Space toggles playback', await (async () => { await ev(() => document.activeElement.blur()); const was = (await audio()).paused; await p.keyboard.press('Space'); await sleep(300); return (await audio()).paused !== was; })());
  await p.keyboard.press('Space'); await sleep(300);
});

await guard('now playing: lyrics, queue, visualiser', async () => {
  await ev(async () => { if (!VB.engine.q.length) { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList(d.tracks, 0); } }); await sleep(1200);
  await ev(() => { const i = VB.engine.q.items.findIndex(t => t.title === 'Midnight Signal'); const pos = VB.engine.q.order.indexOf(i); VB.engine.jumpPos(pos); VB.engine.q.repeat = 'one'; VB.engine.emit('mode'); }); await sleep(1200);
  await p.keyboard.press('n'); await sleep(1400); await shot('D-now-playing');
  ck('Now Playing overlay opens', await ev(() => document.getElementById('np').classList.contains('is-open')));
  ck('title/artist/album shown', await ev(() => document.getElementById('np-title').textContent === 'Midnight Signal' && /Aster Vale/.test(document.getElementById('np-artist').textContent)));
  await ev(() => { const a = document.getElementById('vb-audio'); a.currentTime = 7; }); await sleep(900);
  let L = await ev(() => ({ n: document.querySelectorAll('.ly').length, act: document.querySelector('.ly.active')?.dataset.i, t: document.getElementById('vb-audio').currentTime, txt: document.querySelector('.ly.active')?.textContent }));
  ck('Lyrics: synchronised line is highlighted for the current time', L.n === 8 && Number(L.act) === Math.floor(L.t / 3), `t=${L.t.toFixed(1)}s → line ${L.act} “${L.txt}”`);
  await sleep(3000); const L2 = await ev(() => ({ act: document.querySelector('.ly.active')?.dataset.i, t: document.getElementById('vb-audio').currentTime }));
  ck('Lyrics: highlight advances with playback', Number(L2.act) > Number(L.act) && Number(L2.act) === Math.floor(L2.t / 3), `line ${L.act} → ${L2.act}`);
  await shot('D-lyrics');
  await p.click('.ly[data-i="6"]'); await sleep(600); ck('Lyrics: clicking a line seeks to it', Math.abs((await audio()).t - 18) < 1.2, `t=${(await audio()).t.toFixed(1)}`);
  // visualiser reacts to real audio
  const viz = () => ev(() => { const c = document.getElementById('viz'), g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; const an = VB.viz.an, f = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(f); return { lit: n, peak: Math.max(...f), ctx: VB.viz.ac.state, style: VB.viz.style }; });
  await sleep(500); const v1 = await viz(); ck('Visualiser: AudioContext running and analyser sees real signal', v1.ctx === 'running' && v1.peak > 20, `state=${v1.ctx} peak=${v1.peak}`);
  ck('Visualiser: canvas draws bars while playing', v1.lit > 400, v1.lit + ' lit px');
  await shot('D-visualizer-bars');
  const seen = new Set(); for (let i = 0; i < 3; i++) { const v = await viz(); seen.add(v.style); ck('Visualiser style “' + v.style + '” draws', v.lit > 150, v.lit + ' lit px'); if (i === 0) await shot('D-visualizer-' + v.style); await p.click('#np [data-ctl=viz-style]'); await sleep(900); }
  ck('3 distinct visualiser styles', seen.size === 3, [...seen].join(','));
  const en1 = await ev(() => VB.viz.energy); await p.click('#np [data-ctl=play]'); await until(() => VB.viz.energy < 0.03, 12000); const en2 = await ev(() => VB.viz.energy); const vp = await viz();
  ck('Visualiser follows the audio: real analyser energy while playing, falls to ~0 when paused (not random)', en1 > 0.1 && en2 < 0.03, `energy ${en1.toFixed(2)} → ${en2.toFixed(3)}`);
  // queue tab
  await p.click('#tab-queue'); await sleep(900); await shot('D-queue');
  let q = await ev(() => ({ rows: document.querySelectorAll('#panel-queue .q').length, len: VB.engine.q.length, cur: document.querySelector('#panel-queue .q.current b')?.textContent }));
  ck('Queue lists upcoming tracks and marks the current one', q.rows === q.len && q.cur === 'Midnight Signal', `${q.rows} rows`);
  await until(() => ![...document.querySelectorAll('#panel-queue .q')].some(e => e.style.transform), 8000); await p.click('#panel-queue [data-qremove="3"]'); ck('Queue: remove works', await until(n => document.querySelectorAll('#panel-queue .q').length === n, 5000, q.len - 1));
  await ev(() => VB.engine.jumpPos(0)); await sleep(800);
  const cur0 = await ev(() => VB.engine.track.id); await p.click('#np [data-ctl=next]'); await sleep(1100);
  const qu = await ev(c => ({ row: document.querySelector('#panel-queue .q.current b')?.textContent, cur: VB.engine.track.title, id: VB.engine.track.id, was: c, pos: VB.engine.q.pos, len: VB.engine.q.length }), cur0);
  ck('Queue updates when playback changes', qu.row === qu.cur && qu.id !== qu.was, JSON.stringify(qu));
  await p.click('#panel-queue .q:nth-child(2)'.replace('.q:nth-child(2)', '.q:last-child')); await sleep(1100);
  ck('Queue: selecting a row jumps to that track', await ev(() => VB.engine.q.pos === VB.engine.q.order.length - 1));
  await p.click('#panel-queue [data-qclear]'); await sleep(500);
  ck('Queue: clear upcoming keeps only the current track', await ev(() => VB.engine.q.length === 1 && document.querySelectorAll('#panel-queue .q').length === 1));
  // lyric edge cases
  await ev(() => VB.engine.playList(VB.pages.tracks, 0)); 
  await ev(async () => { const r = await fetch('/library/api/tracks/'); const d = await r.json(); const t = d.tracks.find(t => t.title === 'Blue Hours'); VB.engine.playList([t], 0); }); await sleep(1500); await p.click('#tab-lyrics'); await sleep(700);
  const U = await ev(() => ({ note: document.querySelector('.lyrics__note')?.textContent, active: document.querySelectorAll('.ly.active').length, lines: document.querySelectorAll('.ly').length }));
  ck('Unsynchronised lyrics are shown as plain text and flagged (not faked as synced)', /not time-synchronised/i.test(U.note || '') && U.active === 0 && U.lines >= 4, JSON.stringify(U));
  await shot('D-lyrics-unsynced');
  await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList([d.tracks.find(t => t.title === 'Paper Moons')], 0); }); await sleep(1300);
  ck('No-lyrics track shows a graceful message and an attach link', await ev(() => /No (verified )?lyrics (found )?for this track|Lyrics could not be fetched/.test(document.getElementById('panel-lyrics').textContent) && !!document.querySelector('#panel-lyrics a[href*="/edit/"]')));
  await p.keyboard.press('Escape');
  ck('Esc closes Now Playing and the page behind works again', await until(() => !document.getElementById('np').classList.contains('is-open') && !document.documentElement.classList.contains('np-open'), 8000));
});

await guard('navigation + sign out', async () => {
  await ev(async () => { if (!VB.engine.q.length) { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList(d.tracks, 0); } }); await sleep(1200);
  const pages = [['Home', '/home/'], ['Library', '/library/'], ['Albums', '/library/albums/'], ['Artists', '/library/artists/'], ['Playlists', '/playlists/'], ['Favourites', '/library/favourites/'], ['Upload', '/library/upload/'], ['Settings', '/settings/']];
  for (const [name, path] of pages) {
    await p.click('#nav-toggle'); await until(() => document.getElementById('nav').getBoundingClientRect().left >= -1 && getComputedStyle(document.getElementById('nav')).visibility === 'visible', 8000);
    await p.click(`#nav a[href="${path}"]`);
    await until(pth => location.pathname === pth && !!document.querySelector('#page h1'), 12000, path); await sleep(900);
    const ok = await ev((pth) => location.pathname === pth && !!document.querySelector('#page h1') && document.querySelector('#nav a[aria-current="page"]')?.getAttribute('href') === pth && !document.getElementById('nav').classList.contains('is-open'), path);
    ck('Sidebar → ' + name + ' loads, highlights, closes menu', ok);
    if (name === 'Library') { await shot('A11-library'); }
    if (name === 'Albums') await shot('A12-albums');
    if (name === 'Artists') await shot('A13-artists');
    if (name === 'Settings') await shot('A14-settings');
  }
  const a = await audio(); ck('Music kept playing/loaded across all navigation (single audio element)', !!a.src && a.err == null);
  await p.click('#nav-toggle'); await until(() => document.getElementById('nav').getBoundingClientRect().left >= -1 && getComputedStyle(document.getElementById('nav')).visibility === 'visible', 8000);
  await Promise.all([p.waitForNavigation({ timeout: 15000 }), p.click('#nav .nav__foot button')]);
  await p.goto(B + '/home/'); ck('Sign out ends the session', await ev(() => location.pathname.startsWith('/accounts/login')));
});
process.exitCode = summary(issues) ? 1 : 0; await b.close();
