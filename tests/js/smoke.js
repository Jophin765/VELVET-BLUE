/* Integration smoke test: real Django server + real browser scripts inside jsdom.
   Needs:  npm i jsdom   and a running server with a seeded user (see README "Testing").
   Run:    BASE=http://localhost:8765 USER=smoke PASS=smoke-pass-123 node tests/js/smoke.js            */
const { JSDOM, CookieJar, VirtualConsole } = require('jsdom');
const assert = require('node:assert/strict');
const BASE = process.env.BASE || 'http://localhost:8765';
const USER = process.env.USER_NAME || 'smoke', PASS = process.env.PASS || 'smoke-pass-123';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const errors = [];
let passed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { errors.push(name + ': ' + (e && e.message)); console.log('  FAIL ' + name + '\n       ' + (e && e.message)); }
}

(async () => {
  const jar = new CookieJar();
  // ---- log in with plain HTTP, share the session cookie with jsdom ----
  let r = await fetch(BASE + '/accounts/login/'); 
  const html = await r.text(); r.headers.getSetCookie().forEach(c => jar.setCookieSync(c, BASE));
  const token = /name="csrfmiddlewaretoken" value="([^"]+)"/.exec(html)[1];
  r = await fetch(BASE + '/accounts/login/', { method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: jar.getCookieStringSync(BASE), referer: BASE + '/accounts/login/' },
    body: new URLSearchParams({ csrfmiddlewaretoken: token, username: USER, password: PASS }) });
  assert.equal(r.status, 302, 'login should redirect');
  r.headers.getSetCookie().forEach(c => jar.setCookieSync(c, BASE));

  const vc = new VirtualConsole();
  vc.on('jsdomError', e => { if (!/Not implemented: (navigation|HTMLCanvasElement|window.scrollTo|HTMLMediaElement)/.test(e.message)) errors.push('jsdomError: ' + e.message); });
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));
  vc.on('warn', (...a) => { if (!/Press play/.test(a.join(' '))) errors.push('console.warn: ' + a.join(' ')); });

  const opts = {
    cookieJar: jar, runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
      w.ResizeObserver = class { observe() {} disconnect() {} };
      w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      const ctx = new Proxy({}, { get: (t, k) => k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : (typeof k === 'string' ? () => {} : undefined), set: () => true });
      w.HTMLCanvasElement.prototype.getContext = () => ctx;
      w.Element.prototype.scrollTo = function () {}; w.Element.prototype.scrollIntoView = function () {}; w.scrollTo = () => {};
      if (w.HTMLDialogElement) {
        w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
        w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new w.Event('close')); };
      }
      // fake media element
      const P = w.HTMLMediaElement.prototype;
      Object.defineProperties(P, {
        paused: { get() { return this.__p !== false; } }, ended: { get() { return false; } },
        duration: { get() { return this.__d || NaN; } },
        currentTime: { get() { return this.__t || 0; }, set(v) { this.__t = v; } },
        volume: { get() { return this.__v == null ? 1 : this.__v; }, set(v) { this.__v = v; this.dispatchEvent(new w.Event('volumechange')); } },
        muted: { get() { return !!this.__m; }, set(v) { this.__m = v; this.dispatchEvent(new w.Event('volumechange')); } },
      });
      P.play = function () { this.__p = false; this.dispatchEvent(new w.Event('play')); this.dispatchEvent(new w.Event('playing')); return Promise.resolve(); };
      P.pause = function () { if (this.__p === false) { this.__p = true; this.dispatchEvent(new w.Event('pause')); } };
      P.load = function () {};
      const srcDesc = Object.getOwnPropertyDescriptor(P, 'src');
      Object.defineProperty(P, 'src', { get() { return srcDesc.get.call(this); }, set(v) { srcDesc.set.call(this, v); this.__t = 0; this.__d = 1.0; setTimeout(() => this.dispatchEvent(new w.Event('loadedmetadata')), 0); } });
      // fetch with the shared cookie jar
      w.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, w.location.href).href;
        const headers = new Headers(init.headers || {});
        const ck = jar.getCookieStringSync(url); if (ck) headers.set('cookie', ck);
        if (init.body && typeof init.body !== 'string') throw new Error('smoke: unsupported body');
        const res = await fetch(url, { method: init.method || 'GET', headers, body: init.body, redirect: 'follow' });
        res.headers.getSetCookie().forEach(c => jar.setCookieSync(c, url));
        return res;
      };
    },
  };
  const dom = await JSDOM.fromURL(BASE + '/library/', opts);
  const w = dom.window, d = w.document;
  await new Promise(res => (d.readyState === 'complete' ? res() : w.addEventListener('load', res)));
  await sleep(600);
  const $ = (s, r) => (r || d).querySelector(s), $$ = (s, r) => Array.from((r || d).querySelectorAll(s));
  const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  const key = (k, o) => d.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, o)));
  const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; };
  const E = () => w.VB.engine, html$ = d.documentElement;

  console.log('Library page');
  await step('boot: engine, visualiser, router exist; page tracks parsed', async () => {
    assert.ok(E() && w.VB.viz && w.VBRouter && w.VBUI);
    assert.equal(w.VB.pages.tracks.length, 4);
    assert.equal($$('.trow').length, 4);
    assert.equal(html$.dataset.empty, '1');
  });
  const audioEl = $('#vb-audio');
  await step('click a row plays it; bar, queue, row highlight update', async () => {
    click($('.trow .trow__idx'));
    assert.ok(await until(() => E().track));
    assert.equal(E().q.length, 4);
    assert.equal(html$.dataset.playing, '1');
    assert.equal(html$.dataset.empty, '0');
    assert.equal($('.now__t b').textContent, E().track.title);
    assert.equal($$('.is-playing').length, 1);
    assert.match(audioEl.getAttribute('src'), /^\/library\/stream\/\d+\/$/);
  });
  const first = () => E().track.id;
  await step('next / previous really change the audio source and the UI', async () => {
    const srcOf = () => audioEl.getAttribute('src'), titleOf = () => $('.now__t b').textContent;
    const a = first(), srcA = srcOf(), titleA = titleOf();
    click($('[data-ctl="next"]')); await sleep(50);
    assert.notEqual(first(), a); assert.notEqual(srcOf(), srcA, 'audio src changed'); assert.notEqual(titleOf(), titleA, 'bar title changed');
    assert.equal(srcOf(), E().track.src); assert.equal(titleOf(), E().track.title);
    assert.equal($$('.is-playing').length, 1); assert.equal($('.is-playing').dataset.id, String(first()));
    const srcB = srcOf(); audioEl.currentTime = 0; click($('[data-ctl="prev"]')); await sleep(50);
    assert.equal(first(), a); assert.equal(srcOf(), srcA); assert.notEqual(srcOf(), srcB); assert.equal(titleOf(), titleA);
    audioEl.currentTime = 5; audioEl.__d = 30; click($('[data-ctl="prev"]')); await sleep(30);
    assert.equal(first(), a, 'prev after >3s restarts current'); assert.equal(audioEl.currentTime, 0);
    audioEl.__d = 1;
  });
  await step('keyboard: space pauses/plays, S shuffles, R cycles repeat, arrows seek/volume, M mutes', async () => {
    key(' '); await sleep(30); assert.equal(html$.dataset.playing, '0');
    key(' '); await sleep(30); assert.equal(html$.dataset.playing, '1');
    key('s'); assert.equal(html$.dataset.shuffle, 'on'); key('s'); assert.equal(html$.dataset.shuffle, 'off');
    key('r'); assert.equal(html$.dataset.repeat, 'all'); key('r'); assert.equal(html$.dataset.repeat, 'one'); key('r'); assert.equal(html$.dataset.repeat, 'off');
    audioEl.currentTime = 0.1; key('ArrowRight'); assert.ok(audioEl.currentTime >= 0.9 || audioEl.currentTime === 1, 'seek clamps to duration, got ' + audioEl.currentTime);
    audioEl.volume = 0.5; key('ArrowUp'); assert.ok(Math.abs(audioEl.volume - 0.55) < 1e-6); key('ArrowDown'); key('ArrowDown'); assert.ok(Math.abs(audioEl.volume - 0.45) < 1e-6);
    key('m'); assert.equal(html$.dataset.muted, '1'); key('m'); assert.equal(html$.dataset.muted, '0');
  });
  await step('typing in search does not trigger shortcuts', async () => {
    const q = $('[data-live] [name="q"]'); const was = html$.dataset.playing;
    q.dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    assert.equal(html$.dataset.playing, was);
  });
  await step('progress/time bind to playback', async () => {
    audioEl.currentTime = 0.5; audioEl.dispatchEvent(new w.Event('timeupdate')); await sleep(80);
    assert.equal($('[data-bind="dur"]').textContent, '0:01');
    assert.ok(Number($('[data-ctl="seek"]').value) >= 400);
  });
  await step('history is recorded after listening', async () => {
    audioEl.currentTime = 0.6; audioEl.dispatchEvent(new w.Event('timeupdate')); await sleep(400);
    const h = await (await fetch(BASE + '/home/', { headers: { cookie: jar.getCookieStringSync(BASE) } })).text();
    assert.match(h, /Recently played/);
  });

  console.log('Now playing, lyrics, queue');
  await step('open now-playing overlay', async () => {
    const id = E().track.id;
    // jump to the track that has lyrics ("Mass Destruction")
    const t = w.VB.pages.tracks.find(t => t.lyrics); E().playList(w.VB.pages.tracks, w.VB.pages.tracks.indexOf(t), false); await sleep(100);
    click($('.now__open')); await sleep(100);
    assert.ok($('#np').classList.contains('is-open'));
    assert.equal($('#np-title').textContent, t.title);
    assert.equal($('#np-title').dataset.echo, t.title);
  });
  await step('lyrics load and highlight follows playback time', async () => {
    assert.ok(await until(() => $$('#panel-lyrics .ly').length === 4), 'lyrics rendered');
    audioEl.currentTime = 0.2; audioEl.dispatchEvent(new w.Event('timeupdate')); await sleep(100);
    assert.equal($('#panel-lyrics .ly.active'), null);
    audioEl.currentTime = 3.2; audioEl.dispatchEvent(new w.Event('timeupdate')); await sleep(100);
    assert.equal($('#panel-lyrics .ly.active').textContent, 'Second line');
    audioEl.currentTime = 9; audioEl.dispatchEvent(new w.Event('timeupdate')); await sleep(100);
    assert.equal($('#panel-lyrics .ly.active').textContent, 'Chorus'); assert.equal($$('#panel-lyrics .ly.active').length, 1);
  });
  await step('clicking a lyric line seeks to it', async () => {
    audioEl.__d = 30; click($$('#panel-lyrics .ly')[1]); assert.ok(Math.abs(audioEl.currentTime - 3.0) < 0.01);
  });
  await step('track without lyrics shows graceful message with attach link', async () => {
    audioEl.currentTime = 0; click($('[data-ctl="prev"]', $('#np'))); await sleep(150);
    assert.match($('#panel-lyrics').textContent, /No lyrics for this track/);
    assert.match($('#panel-lyrics a').getAttribute('href'), /\/library\/tracks\/\d+\/edit\//);
  });
  await step('queue panel lists, jumps and removes', async () => {
    click($('#tab-queue')); await sleep(50);
    assert.equal($$('#panel-queue .q').length, 4);
    const cur = $('#panel-queue .q.current'); assert.ok(cur);
    click($$('#panel-queue [data-qremove]')[3]); await sleep(50);
    assert.equal($$('#panel-queue .q').length, 3); assert.equal(E().q.length, 3);
    click($$('#panel-queue .q')[0]); await sleep(100);
    assert.equal(E().q.pos, 0);
  });
  await step('Escape closes overlay; audio keeps playing', async () => {
    key('Escape'); await sleep(450);
    assert.ok(!$('#np').classList.contains('is-open')); assert.equal(html$.dataset.playing, '1');
  });

  console.log('Favourites, menu, playlists');
  await step('favourite toggles optimistically and persists on the server', async () => {
    const btn = $('.trow [data-act="fav"]'), id = btn.dataset.favId;
    click(btn); assert.equal(btn.getAttribute('aria-pressed'), 'true');
    await sleep(500);
    const page = await (await fetch(BASE + '/library/favourites/', { headers: { cookie: jar.getCookieStringSync(BASE) } })).text();
    assert.ok(page.includes('data-id="' + id + '"'), 'server has favourite');
    click(btn); await sleep(500); assert.equal(btn.getAttribute('aria-pressed'), 'false');
  });
  await step('row menu: add to queue / opens playlist dialog / creates playlist and adds', async () => {
    const row = $$('.trow')[2];
    click($('[data-act="menu"]', row)); await sleep(30);
    const items = $$('#menu button'); assert.ok(items.length >= 6, 'menu items ' + items.length);
    const before = E().q.length, queued = E().q.hasTrack({ id: Number(row.dataset.id) });
    click(items.find(b => b.textContent === 'Add to queue')); await sleep(30);
    assert.equal(E().q.length, queued ? before : before + 1);   // a track already queued is never added twice
    assert.equal(new Set(E().q.items.map(t => t.id)).size, E().q.items.length);
    click($('[data-act="menu"]', row)); await sleep(30);
    click($$('#menu button').find(b => /Add to playlist/.test(b.textContent)));
    assert.ok(await until(() => $('#dlg-playlist').hasAttribute('open')));
    await sleep(300);
    const f = $('#plist-new'); f.elements.name.value = 'Smoke list';
    f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
    await sleep(800);
    assert.ok(!$('#dlg-playlist').hasAttribute('open'));
    const pl = await (await fetch(BASE + '/playlists/api/list/', { headers: { cookie: jar.getCookieStringSync(BASE) } })).json();
    assert.deepEqual(pl.playlists.map(p => [p.name, p.count]), [['Smoke list', 1]]);
  });

  console.log('Navigation keeps the audio alive');
  await step('clicking a nav link swaps the page without reloading', async () => {
    const trackBefore = E().track.id, bar = $('#bar');
    click($('.nav a[href="/library/albums/"]'));
    assert.ok(await until(() => w.location.pathname === '/library/albums/', 6000), 'url changed');
    await sleep(200);
    assert.ok($('#page .grid .card'), 'albums grid rendered');
    assert.equal($('#vb-audio'), audioEl); assert.equal($('#bar'), bar);
    assert.equal(E().track.id, trackBefore); assert.equal(html$.dataset.playing, '1');
    assert.equal($('.nav a[aria-current="page"]').getAttribute('href'), '/library/albums/');
  });
  await step('album page: play album / row playing state', async () => {
    click($('#page .card'));
    assert.ok(await until(() => /\/library\/albums\/\d+\//.test(w.location.pathname), 6000)); await sleep(250);
    assert.equal($$('#page .trow').length, 3);
    click($('[data-act="play-all"]')); await sleep(100);
    assert.equal(E().q.length, 3);
    assert.equal($$('#page .trow.is-playing').length, 1);
  });
  await step('playlist page lists the track; reorder buttons exist', async () => {
    click($('.nav a[href="/playlists/"]')); assert.ok(await until(() => w.location.pathname === '/playlists/', 6000)); await sleep(200);
    click($('.pcard')); assert.ok(await until(() => /\/playlists\/\d+\//.test(w.location.pathname), 6000)); await sleep(250);
    assert.equal($$('#page .trow').length, 1); assert.ok($('[data-act="remove"]'));
    assert.equal($('#plhead h1').textContent.trim(), 'Smoke list');
  });
  await step('playlist reorder (arrow buttons) is saved on the server; remove works', async () => {
    const pid = /\/playlists\/(\d+)\//.exec(w.location.pathname)[1];
    const tr = w.VB.pages.tracks.map(t => t.id);
    const all = await (await fetch(BASE + '/library/', { headers: { cookie: jar.getCookieStringSync(BASE) } })).text();
    const libIds = Array.from(all.matchAll(/class="trow" role="listitem" data-id="(\d+)"/g)).map(m => Number(m[1]));
    await w.VB.api('/playlists/' + pid + '/add/', { track_ids: libIds });
    w.VBRouter.go(w.location.href, { replace: true, quiet: true }); await sleep(500);
    const order = () => $$('#page .trow').map(r => Number(r.dataset.id));
    const before = order(); assert.ok(before.length >= 3, 'rows ' + before.length);
    click($('[data-act="down"]', $$('#page .trow')[0])); await sleep(600);
    const after = order(); assert.deepEqual(after.slice(0, 2), [before[1], before[0]]);
    const srv = await (await fetch(BASE + '/playlists/' + pid + '/', { headers: { cookie: jar.getCookieStringSync(BASE) } })).text();
    const srvIds = Array.from(srv.matchAll(/class="trow" role="listitem" data-id="(\d+)"/g)).map(m => Number(m[1]));
    assert.deepEqual(srvIds, after, 'server order matches');
    assert.equal($$('#page .trow .n')[0].textContent, '1');
    click($('[data-act="remove"]', $$('#page .trow')[0])); await sleep(700);
    assert.equal($$('#page .trow').length, before.length - 1);
  });
  await step('live search filters library via the server', async () => {
    click($('.nav a[href="/library/"]')); assert.ok(await until(() => w.location.pathname === '/library/', 6000)); await sleep(250);
    const q = $('[data-live] [name="q"]'); q.value = 'burn'; q.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.ok(await until(() => w.location.search === '?q=burn', 4000), 'url ' + w.location.search); await sleep(300);
    assert.equal($$('#page .trow').length, 1); assert.equal($('#page .trow__title').textContent, 'Burn My Dread');
    assert.equal(E().track != null, true);
  });
  await step('settings: live theme preview', async () => {
    click($('.nav a[href="/settings/"]')); assert.ok(await until(() => w.location.pathname === '/settings/', 6000)); await sleep(250);
    const sel = $('select[name="theme"]'); sel.value = 'turquoise'; sel.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(html$.dataset.theme, 'turquoise');
    const m = $('select[name="reduced_motion"]'); m.value = 'on'; m.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.equal(w.VB.motion.reduce, true);
  });
  await step('upload page: drop a file, it is imported by the server', async () => {
    click($('.nav a[href="/library/upload/"]')); assert.ok(await until(() => w.location.pathname === '/library/upload/', 6000)); await sleep(250);
    const { execSync } = require('node:child_process');
    // build a tiny valid WAV in node
    const n = 8000, buf = Buffer.alloc(44 + n * 2); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(16000, 28);
    buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) buf.writeInt16LE((i * 37) % 2000, 44 + i * 2);
    const file = new w.File([buf], 'Uploaded_Song.wav', { type: 'audio/wav' });
    const ev = new w.Event('drop', { bubbles: true, cancelable: true }); ev.dataTransfer = { files: [file] };
    $('#drop').dispatchEvent(ev);
    assert.ok(await until(() => $('#ulist li.ok') || $('#ulist li.fail'), 8000), 'upload finished');
    assert.ok($('#ulist li.ok'), 'upload result: ' + ($('#ulist li') || {}).textContent);
    assert.match($('#ulist li.ok').textContent, /Uploaded Song/);
    const bad = new w.File([Buffer.from('not audio')], 'bad.mp3'); const ev2 = new w.Event('drop', { bubbles: true, cancelable: true }); ev2.dataTransfer = { files: [bad] };
    $('#drop').dispatchEvent(ev2); assert.ok(await until(() => $$('#ulist li.fail').length === 1, 6000));
    assert.match($('#ulist li.fail').textContent, /valid audio/);
  });
  await step('state is persisted for restore after a full reload', async () => {
    const saved = JSON.parse(w.localStorage.getItem(E().key)); assert.ok(saved.q.items.length >= 1); assert.equal(typeof saved.t, 'number');
  });


  console.log('Welcome, login, restore');
  const open2 = async (path, o) => {
    const dd = await JSDOM.fromURL(BASE + path, Object.assign({}, opts, o || {}, { beforeParse(w2) { opts.beforeParse(w2); if (o && o.pre) o.pre(w2); } }));
    await new Promise(res => (dd.window.document.readyState === 'complete' ? res() : dd.window.addEventListener('load', res)));
    await sleep(500); return dd;
  };
  await step('welcome screen animates, splits title, enter key leaves', async () => {
    const d2 = await open2('/', { cookieJar: new CookieJar() }); const w2 = d2.window;   // signed-in users are redirected Home; visitors see the entry screen
    assert.equal(w2.document.querySelectorAll('.welcome__title .ch').length, 10);
    assert.ok(w2.document.getElementById('enter'));
    w2.document.dispatchEvent(new w2.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(900); assert.ok(w2.document.querySelector('body > div[style*="clip-path"]'), 'wipe overlay created'); w2.close();
  });
  await step('login page renders for anonymous visitors', async () => {
    const d2 = await open2('/accounts/login/', { cookieJar: new CookieJar() }); const doc = d2.window.document;
    assert.ok(doc.querySelector('.authbox form')); assert.ok(doc.querySelector('input[name="csrfmiddlewaretoken"]')); d2.window.close();
  });
  await step('queue, position and volume are restored after a full reload (paused)', async () => {
    const key = E().key, saved = w.localStorage.getItem(key); assert.ok(saved);
    const want = JSON.parse(saved).q; const wantTrack = want.items[want.order[want.pos]];
    const d2 = await open2('/home/', { pre: w2 => w2.localStorage.setItem(key, saved) }); const w2 = d2.window;
    const e2 = w2.VB.engine;
    assert.equal(e2.track.id, wantTrack.id); assert.equal(e2.q.length, want.items.length);
    assert.equal(e2.playing, false); assert.equal(w2.document.documentElement.dataset.empty, '0');
    assert.equal(w2.document.querySelector('.now__t b').textContent, wantTrack.title);
    assert.equal(w2.document.getElementById('vb-audio').getAttribute('src'), wantTrack.src);
    w2.close();
  });

  console.log('Result');
  const real = errors.filter(e => !/^(console\.(error|warn)|jsdomError)/.test(e));
  const noise = errors.filter(e => /^(console\.(error|warn)|jsdomError)/.test(e));
  console.log(passed + ' steps passed, ' + real.length + ' failed, ' + noise.length + ' console errors/warnings');
  noise.forEach(n => console.log('   console: ' + n));
  w.close();
  process.exit(real.length || noise.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
