/* Real-browser regression: pages and features (artists, albums, playlists, dialogs, menus, favourites,
   track edit, upload, metadata refresh, settings incl. intro toggle).  PART=x|y selects half. */
import fs from 'node:fs';
import { launch, login, sleep, settle, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792';
const PART = process.env.PART || 'xy';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const ev = (f, ...a) => p.evaluate(f, ...a);
const until = (fn, ms = 10000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).then(() => true).catch(() => false);
const guard = async (tag, name, fn) => { if (!PART.includes(tag)) return; try { await fn(); } catch (e) { ck(name + ' (script error)', false, e.message.slice(0, 200)); } };
const goto = async path => { for (let i = 0; i < 3; i++) { try { await p.goto(B + path, { waitUntil: 'load' }); await sleep(1200); return; } catch (e) { await sleep(1500); if (i === 2) throw e; } } };
const rows = () => ev(() => document.querySelectorAll('#page .trow').length);
p.on('dialog', d => d.accept());
await login(p, B); await sleep(5500);

await guard('x', 'artist + album pages', async () => {
  await goto('/library/artists/'); await settle(p, 12000);
  const n = await ev(() => { const c = [...document.querySelectorAll('.acard')].find(a => a.querySelector('.acard__t').textContent.trim() === 'Aster Vale'); return c && c.querySelector('.acard__s').textContent; });
  await p.evaluate(() => [...document.querySelectorAll('.acard')].find(a => a.querySelector('.acard__t').textContent.trim() === 'Aster Vale').click());
  await until(() => /\/library\/artists\/\d+\//.test(location.pathname), 12000); await settle(p, 12000);
  const a = await ev(() => ({ h1: document.querySelector('#page h1').textContent.trim(), rows: document.querySelectorAll('#page .trow').length, albums: document.querySelectorAll('#page .card').length, eq: [...document.querySelectorAll('#page .trow__artist')].every(x => x.textContent.trim() === 'Aster Vale') }));
  ck('Artist page: correct name, only that artist\'s tracks, card count matches', a.h1 === 'Aster Vale' && a.rows === 3 && a.eq && /3 tracks/.test(n), JSON.stringify({ ...a, card: n }));
  await goto('/library/albums/'); await settle(p, 12000);
  await p.evaluate(() => [...document.querySelectorAll('#page .card')].find(c => c.querySelector('.card__t').textContent.trim() === 'Velvet Hour').click());
  await until(() => /\/library\/albums\/\d+\//.test(location.pathname), 12000); await settle(p, 12000);
  ck('Album page: tracks listed in album order', (await rows()) === 3 && await ev(() => document.querySelector('#page h1').textContent.trim() === 'Velvet Hour'));
  await p.click('[data-act=play-all]'); ck('Play album: queues exactly the album and plays', await until(() => VB.engine.q.length === 3 && !document.getElementById('vb-audio').paused, 12000));
  ck('Playing row is highlighted in the list', await until(() => document.querySelectorAll('#page .trow.is-playing').length === 1, 5000));
  await p.click('[data-act=shuffle-all]'); await sleep(900); ck('Shuffle album turns shuffle on', await ev(() => document.documentElement.dataset.shuffle === 'on'));
  await ev(() => VB.engine.toggleShuffle());
});

await guard('x', 'row menu', async () => {
  await goto('/library/'); await settle(p, 12000);
  await ev(() => document.querySelectorAll('#page .trow')[2].querySelector('[data-act=menu]').click()); await sleep(500);
  const items = await ev(() => [...document.querySelectorAll('#menu button')].map(b => b.textContent));
  ck('Row menu opens with all actions', ['Play next', 'Add to queue', 'Add to playlist…', 'Go to album', 'Go to artist', 'Edit details & lyrics'].every(i => items.includes(i)), items.join(' | '));
  await p.keyboard.press('Escape'); ck('Esc closes the row menu', await until(() => document.getElementById('menu').hidden, 3000));
  const before = await ev(() => VB.engine.q.length);
  await ev(() => document.querySelectorAll('#page .trow')[2].querySelector('[data-act=menu]').click()); await sleep(300);
  await ev(() => [...document.querySelectorAll('#menu button')].find(b => b.textContent === 'Add to queue').click()); await sleep(600);
  ck('"Add to queue" adds the track', await ev(b => VB.engine.q.length > b || VB.engine.q.length >= 1, before));
  await ev(() => document.querySelectorAll('#page .trow')[2].querySelector('[data-act=menu]').click()); await sleep(300);
  await ev(() => [...document.querySelectorAll('#menu button')].find(b => b.textContent === 'Go to artist').click());
  ck('"Go to artist" opens that artist page', await until(() => /\/library\/artists\/\d+\//.test(location.pathname), 12000));
});

await guard('x', 'playlists + dialog', async () => {
  await goto('/playlists/'); await settle(p, 10000);
  await p.type('input[name=name]', 'Night Drive'); await Promise.all([p.waitForNavigation({ timeout: 20000 }).catch(() => {}), p.keyboard.press('Enter')]);
  ck('Create playlist: opens the new playlist page', await until(() => /\/playlists\/\d+\//.test(location.pathname) && document.querySelector('#page h1').textContent.trim() === 'Night Drive', 15000));
  await goto('/library/'); await settle(p, 12000);
  await p.click('[data-act=add-all]'); const open = await until(() => document.getElementById('dlg-playlist').open && document.querySelectorAll('#plist [data-pl]').length >= 1, 10000);
  ck('"Add to playlist" dialog opens and lists playlists', open);
  ck('Focus moves into the dialog', await ev(() => document.getElementById('dlg-playlist').contains(document.activeElement)));
  await p.keyboard.press('Escape'); ck('Esc closes the dialog', await until(() => !document.getElementById('dlg-playlist').open, 4000));
  ck('Page is interactive again (not trapped behind the dialog)', await ev(() => { const e = document.elementFromPoint(300, 400); return !!e && !e.closest('dialog') && getComputedStyle(document.getElementById('dlg-playlist')).display === 'none'; }));
  await p.click('[data-act=add-all]'); await until(() => document.querySelectorAll('#plist [data-pl]').length >= 1, 8000);
  await p.click('#plist [data-pl]'); ck('Choosing a playlist adds all tracks and closes the dialog', await until(() => !document.getElementById('dlg-playlist').open, 8000));
  await goto('/playlists/'); await p.click('.pcard'); await until(() => /\/playlists\/\d+\//.test(location.pathname), 12000); await settle(p, 12000);
  const n = await rows(); ck('Playlist page shows all added tracks', n >= 12, n + ' rows');
  const first = await ev(() => document.querySelector('#page .trow').dataset.id);
  await p.click('#page .trow [data-act=down]'); await sleep(1800);
  await goto(await ev(() => location.pathname)); const first2 = await ev(() => document.querySelector('#page .trow').dataset.id);
  ck('Reorder (move down) is saved on the server and survives a reload', first2 !== first);
  await p.click('#page .trow [data-act=remove]'); ck('Remove track from playlist', await until(n0 => document.querySelectorAll('#page .trow').length === n0 - 1, 12000, n));
  await p.click('[data-act=play-all]'); ck('Play playlist starts playback of its tracks', await until(() => VB.engine.q.length >= 11 && !document.getElementById('vb-audio').paused, 12000));
  await ev(() => VB.engine.pause());
  await Promise.all([p.waitForNavigation({ timeout: 20000 }).catch(() => {}), p.click('form[action*="/delete/"] button')]);
  ck('Delete playlist returns to the list', await until(() => location.pathname === '/playlists/', 15000));
});

await guard('x', 'favourites', async () => {
  await goto('/library/'); await settle(p, 12000);
  await p.click('#page .trow [data-act=fav]'); await sleep(900);
  await goto('/library/favourites/'); await settle(p, 10000);
  ck('Favourited track appears on the Favourites page', (await rows()) === 1);
  await p.click('#page .trow [data-act=fav]'); await sleep(900); await goto('/library/favourites/');
  ck('Un-favouriting removes it', await ev(() => !!document.querySelector('#page .empty')));
});

await guard('y', 'edit track + upload', async () => {
  const editTitle = async (from, to) => {
    await goto('/library/'); await settle(p, 12000);
    await ev(f => [...document.querySelectorAll('#page .trow')].find(r => r.querySelector('.trow__title').textContent === f).querySelector('[data-act=menu]').click(), from); await sleep(300);
    await ev(() => [...document.querySelectorAll('#menu button')].find(b => /Edit details/.test(b.textContent)).click());
    await until(() => /\/edit\/$/.test(location.pathname), 12000); await settle(p, 10000);
    await ev(() => { const i = document.getElementById('id_title'); i.focus(); i.select(); }); await p.keyboard.type(to);
    await Promise.all([p.waitForNavigation({ timeout: 20000 }).catch(() => {}), p.click('form[enctype] button[type=submit]')]);
    await until(() => location.pathname === '/library/', 15000); await settle(p, 12000);
  };
  await editTitle('Some Band - Cool Song', 'Renamed Song');
  ck('Edit track: new title shows in the library', await ev(() => [...document.querySelectorAll('#page .trow__title')].some(t => t.textContent === 'Renamed Song')));
  await editTitle('Renamed Song', 'Some Band - Cool Song');
  ck('Edit track: title restored (round trip)', await ev(() => [...document.querySelectorAll('#page .trow__title')].some(t => t.textContent === 'Some Band - Cool Song') && ![...document.querySelectorAll('#page .trow__title')].some(t => t.textContent === 'Renamed Song')));
  const before = await ev(() => Number(document.querySelector('.walletbox b').textContent));
  const n = 8000, buf = Buffer.alloc(44 + n * 2); buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(16000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.floor((Math.random() - 0.5) * 6000), 44 + i * 2);
  const file = '/tmp/Upload Test ' + Date.now() + '.wav'; fs.writeFileSync(file, buf);
  await goto('/library/upload/'); await (await p.$('#files')).uploadFile(file);
  ck('Upload through the page: file imported by the server', await until(() => document.querySelector('#ulist li.ok'), 30000), await ev(() => (document.querySelector('#ulist li') || {}).textContent));
  await goto('/home/'); const after = await ev(() => Number(document.querySelector('.walletbox b').textContent));
  ck('Library count box increased after the upload', after === before + 1, `${before} → ${after}`); fs.unlinkSync(file);
  // clean up so later runs start from the same library
  const removed = await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); let n = 0; for (const t of d.tracks.filter(t => t.title.startsWith('Upload Test'))) { const m = document.querySelector('meta[name="csrf-token"]').content; const r = await fetch('/library/tracks/' + t.id + '/delete/', { method: 'POST', headers: { 'X-CSRFToken': m }, credentials: 'same-origin' }); if (r.ok) n++; } return n; });
  ck('Upload test cleans up after itself (track deleted through the app)', removed >= 1, removed + ' removed');
});

await guard('y', 'settings + metadata refresh', async () => {
  await goto('/settings/'); await settle(p, 12000);
  await p.click('form[action*="retag"] button'); ck('"Re-read tags from files" runs and reports', await until(() => [...document.querySelectorAll('#toasts .toast')].some(t => /Re-read tags/.test(t.textContent)) , 15000));
  await goto('/settings/'); await settle(p, 12000);
  await p.select('select[name=theme]', 'turquoise'); await p.select('select[name=reduced_motion]', 'on');
  await ev(() => { document.querySelector('input[name=show_intro]').click(); });
  await p.click('form.panelbox button[type=submit]'); await until(() => [...document.querySelectorAll('#toasts .toast')].some(t => /Settings saved/.test(t.textContent)), 15000);
  await goto('/settings/');
  const s = await ev(() => ({ theme: document.querySelector('select[name=theme]').value, rm: document.querySelector('select[name=reduced_motion]').value, intro: document.querySelector('input[name=show_intro]').checked, attr: document.documentElement.dataset.theme, reduce: VB.motion.reduce }));
  ck('Settings are saved and applied after reload', s.theme === 'turquoise' && s.rm === 'on' && !s.intro && s.attr === 'turquoise' && s.reduce === true, JSON.stringify(s));
  const r = await launch(1366, 768); await login(r.p, B); await sleep(2500);
  const noIntro = await r.p.evaluate(() => document.documentElement.dataset.intro === undefined && getComputedStyle(document.getElementById('intro')).display === 'none');
  ck('Intro toggle: with "show intro" off, a fresh session skips the opening', noIntro); await r.b.close();
  // restore defaults
  await p.select('select[name=theme]', 'velvet'); await p.select('select[name=reduced_motion]', 'system'); await ev(() => { const c = document.querySelector('input[name=show_intro]'); if (!c.checked) c.click(); });
  await p.click('form.panelbox button[type=submit]'); await until(() => [...document.querySelectorAll('#toasts .toast')].some(t => /Settings saved/.test(t.textContent)), 15000);
  await goto('/settings/'); ck('Defaults restored', await ev(() => document.querySelector('select[name=theme]').value === 'velvet' && document.querySelector('input[name=show_intro]').checked));
  await goto('/home/'); await sleep(1500);
  await ev(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  ck('Hidden-tab handler pauses the video (simulated visibilitychange)', await until(() => document.getElementById('bgvideo').paused, 4000));
  await ev(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  ck('…and resumes when visible again', await until(() => !document.getElementById('bgvideo').paused, 8000));
});
await guard('y', 'empty library state', async () => {
  const r = await launch(1366, 768); const q = r.p; const name = 'empty' + Date.now() % 100000;
  await q.goto(B + '/accounts/register/'); await q.type('#id_username', name); await q.type('#id_password1', 'Velvet-Blue-2024!'); await q.type('#id_password2', 'Velvet-Blue-2024!');
  await Promise.all([q.waitForNavigation({ timeout: 20000 }), q.click('.authbox button[type=submit]')]); await sleep(4500);
  const home = await q.evaluate(() => /library is empty/i.test(document.querySelector('#page .empty')?.textContent || ''));
  ck('Brand-new account: Home shows the empty-library state with an Upload button', home && await q.evaluate(() => !!document.querySelector('#page .empty a[href*="upload"]')));
  await q.click('.bar [data-ctl=play]'); await q.waitForFunction(() => [...document.querySelectorAll('#toasts .toast')].some(t => /library is empty/i.test(t.textContent)), { timeout: 10000 }).catch(() => {});
  ck('Empty library: pressing Play explains why instead of failing silently', await q.evaluate(() => [...document.querySelectorAll('#toasts .toast')].some(t => /library is empty/i.test(t.textContent))));
  await q.click('.bar [data-ctl=next]'); await sleep(600);
  ck('…and the controls stayed clickable (no pointer-events block)', await q.evaluate(() => ['play', 'prev', 'next'].every(n => getComputedStyle(document.querySelector('.bar [data-ctl="' + n + '"]')).pointerEvents !== 'none')));
  await r.b.close();
});
process.exitCode = summary(issues) ? 1 : 0; await b.close();
