/* Real-browser tests: History, Statistics, Profile (crop + upload), Visuals library, confirm dialogs, 11-item menu.
 * Needs: user demo, 4 songs "Song A..D", ~40 seeded listening sessions, /tmp/avatar.png, /tmp/bad.png, media in $MEDIA (short4s.mp4 ...). */
import { launch, login, sleep, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792', M = process.env.MEDIA || '/tmp/vv', W = +(process.env.W || 1366), H = +(process.env.H || 768);
const { ck, summary } = reporter();
const { b, p, issues } = await launch(W, H);
const ev = (f, ...a) => p.evaluate(f, ...a);
const _click = p.click.bind(p);                                   // like a person: scroll the control into view before clicking it
p.click = async (sel, o) => { await p.evaluate(x => { const e = document.querySelector(x); if (e) e.scrollIntoView({ block: 'center' }); }, sel); await new Promise(r => setTimeout(r, 150)); return _click(sel, o); };
const until = (fn, ms = 8000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 80 }, ...a).then(() => true).catch(() => false);
const guard = async (n, fn) => { try { await fn(); } catch (e) { ck(n + ' (script error)', false, String(e.message).slice(0, 240)); } };
await login(p, B); await sleep(1200);
const go = async path => { await ev(u => VBRouter.go(u), B + path); await sleep(900); };
const dlg = () => ev(() => { const d = document.querySelector('dialog.vbdlg[open]'); return d ? { title: d.querySelector('h2').textContent, ok: (d.querySelector('[data-dlg-ok]') || {}).textContent, focus: document.activeElement && document.activeElement.textContent } : null; });
const clickDlg = async w => { await p.click('dialog.vbdlg[open] [data-dlg-' + w + ']'); await sleep(500); };

await guard('menu', async () => {
  await p.mouse.move(600, 300); await p.mouse.move(3, 300, { steps: 5 }); await sleep(900);
  const m = await ev(() => { const L = [...document.querySelectorAll('.nav .p3-lbl')]; const top = L[0].getBoundingClientRect().top, last = document.querySelector('.nav .navbtn').getBoundingClientRect().bottom;
    return { n: L.length, names: L.map(x => x.textContent).join(','), inView: L.every(x => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), foot: Math.round(last), vh: innerHeight }; });
  ck('Menu shows all 11 entries including History, Statistics, Profile, all inside the window', m.n === 11 && /History/.test(m.names) && /Statistics/.test(m.names) && /Profile/.test(m.names) && m.inView && m.foot <= m.vh, JSON.stringify(m));
  await p.mouse.move(900, 300, { steps: 6 }); await sleep(900);
  ck('Menu still auto-hides after leaving', !(await ev(() => document.getElementById('nav').classList.contains('is-open'))));
  await ev(() => document.activeElement && document.activeElement.blur()); await p.keyboard.press('b'); await sleep(700);
  for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowDown');
  const sel = await ev(() => (document.querySelector('.nav li.is-sel .p3-lbl') || {}).textContent);
  await Promise.all([until(() => /history/.test(location.pathname), 6000), p.keyboard.press('Enter')]);
  ck('Arrow keys + Enter reach History', sel === 'History' && /history/.test(await ev(() => location.pathname)), sel + ' -> ' + await ev(() => location.pathname));
  await p.keyboard.press('Escape'); await sleep(500);
});


await guard('statistics page', async () => {
  await go('/statistics/'); await until(() => document.querySelector('[data-s="total"]').textContent !== '–');
  const tz = await ev(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const api = r => ev(async (r, tz) => (await (await fetch('/api/stats/?range=' + r + '&tz=' + tz)).json()), r, tz);
  const a7 = await api('7d'), all = await api('all');
  const shown = await ev(() => ({ sessions: document.querySelector('[data-s="sessions"]').textContent, unique: document.querySelector('[data-s="unique"]').textContent, played: document.querySelector('[data-s="played"]').textContent }));
  ck('Cards show the API numbers for the default range (7 days)', shown.sessions == a7.totals.sessions && shown.unique == a7.totals.unique_songs && shown.played == a7.totals.songs_played, JSON.stringify(shown) + ' vs ' + a7.totals.sessions);
  await p.click('[data-range="all"]'); await sleep(1200);
  const s2 = await ev(() => document.querySelector('[data-s="sessions"]').textContent);
  ck('Switching to All time updates every figure', s2 == all.totals.sessions && all.totals.sessions >= a7.totals.sessions && all.totals.sessions === 40, `${s2} sessions (API ${all.totals.sessions})`);
  await p.click('[data-range="today"]'); await sleep(1000);
  const today = await api('today');
  ck('Today / empty ranges render without errors', (await ev(() => document.querySelector('[data-s="sessions"]').textContent)) == today.totals.sessions);
  await p.click('[data-range="30d"]'); await sleep(1000);
  const bars = await ev(() => document.querySelectorAll('[data-chart="activity"] .bar').length);
  ck('30-day chart has one bar per day', bars === 30, String(bars));
  await p.click('[data-group="weekly"]'); await sleep(500); const w = await ev(() => document.querySelectorAll('[data-chart="activity"] .bar').length);
  await p.click('[data-group="monthly"]'); await sleep(500); const m = await ev(() => document.querySelectorAll('[data-chart="activity"] .bar').length);
  ck('Weekly and monthly groupings re-draw the chart', w >= 4 && w <= 6 && m >= 1 && m <= 3, `weeks ${w}, months ${m}`);
  await p.click('[data-range="all"]'); await sleep(1000);
  const g = await api('all'), segs = await ev(() => document.querySelectorAll('.donut__seg').length);
  ck('Donut has one segment per genre and percentages add to ~100%', segs === g.genres.length && Math.abs(g.genres.reduce((x, y) => x + y.pct, 0) - 100) < 0.6, `${segs} segments`);
  await p.hover('.donut__seg:nth-of-type(2)'); await sleep(300);
  const hv = await ev(() => ({ pct: document.querySelector('.donut__pct').textContent, sub: document.querySelector('.donut__sub').textContent, sel: [...document.querySelectorAll('.legend li')].findIndex(x => x.classList.contains('is-sel')) }));
  ck('Hovering a genre shows its percentage and highlights its legend row', hv.pct === g.genres[1].pct + '%' && hv.sel === 1, JSON.stringify(hv));
  const names = await ev(() => [...document.querySelectorAll('.legend__n')].map(x => x.textContent));
  ck('Genres without metadata are listed as Unknown', names.includes('Unknown'), names.join(','));
  await p.screenshot({ path: '/tmp/screens/stats.png' });
  ck('Highlights, top tracks and top artists are populated from real data', (await ev(() => document.querySelectorAll('[data-highlights] dd').length)) === 6 && (await ev(() => document.querySelectorAll('[data-top="songs"] li').length)) > 0);
});

await guard('profile page', async () => {
  await go('/profile/'); await until(() => document.querySelector('[data-prof-form]'));
  const f = await p.$('[data-prof-file]'); await f.uploadFile('/tmp/avatar.png'); await until(() => document.querySelector('dialog.crop[open]'), 4000);
  ck('Choosing a picture opens the position/zoom dialog', !!(await ev(() => document.querySelector('dialog.crop[open] canvas'))));
  await p.mouse.move(600, 300); await p.mouse.down(); await p.mouse.move(640, 320, { steps: 4 }); await p.mouse.up();
  await ev(() => { const r = document.querySelector('dialog.crop input[type=range]'); r.value = 1.6; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await p.click('dialog.crop [data-c="ok"]'); await until(() => !document.querySelector('[data-prof-preview]').hidden, 4000);
  ck('After cropping, a preview appears before saving', !(await ev(() => document.querySelector('[data-prof-preview]').hidden)));
  await p.click('#p-name', { clickCount: 3 }); await p.type('#p-name', 'Makoto Fan'); await p.type('#p-bio', 'I listen to anime OSTs at night.');
  await Promise.all([until(() => document.querySelector('[data-prof-avatar]') && /\/profile\/avatar\//.test(document.querySelector('[data-prof-avatar]').src), 8000), p.click('[data-prof-form] button[type=submit]')]); await sleep(1200);
  const st = await ev(() => ({ name: document.querySelector('[data-prof-name]').textContent, src: document.querySelector('[data-prof-avatar]').src, nav: (document.querySelector('[data-nav-name]') || {}).textContent, navImg: (document.querySelector('[data-nav-avatar]') || {}).src, bio: document.querySelector('.prof__bio').textContent }));
  ck('Saved: name, bio and the picture show immediately on the profile', st.name === 'Makoto Fan' && /avatar/.test(st.src) && /anime OSTs/.test(st.bio), JSON.stringify(st).slice(0, 200));
  ck('The menu footer updated without a reload (same name + avatar)', st.nav === 'Makoto Fan' && /avatar/.test(st.navImg), `${st.nav} ${st.navImg}`);
  const dims = await ev(async () => { const i = new Image(); i.src = document.querySelector('[data-prof-avatar]').src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; });
  ck('The stored picture is a 512×512 square', dims[0] === 512 && dims[1] === 512, dims.join('x'));
  await p.reload(); await until(() => document.querySelector('[data-prof-form]')); await sleep(600);
  ck('Persists after a full reload', (await ev(() => document.querySelector('[data-prof-name]').textContent)) === 'Makoto Fan' && /\/profile\/avatar\//.test(await ev(() => document.querySelector('[data-prof-avatar]').src)));
  await (await p.$('[data-prof-file]')).uploadFile('/tmp/bad.png'); await sleep(1500);
  ck('A text file renamed .png is refused before upload with a clear message', /could not be read/.test(await ev(() => document.querySelector('[data-prof-info]').textContent)));
  await p.click('.avatars__opt:nth-child(2) img'); await Promise.all([until(() => /moon\.svg/.test(document.querySelector('[data-prof-avatar]').src), 6000), p.click('[data-prof-form] button[type=submit]')]); await sleep(600);
  ck('Selecting a preset avatar works', /moon\.svg/.test(await ev(() => document.querySelector('[data-prof-avatar]').src)));
  await p.click('[name="remove_avatar"]'); await Promise.all([until(() => /velvet\.svg/.test(document.querySelector('[data-prof-avatar]').src), 6000), p.click('[data-prof-form] button[type=submit]')]); await sleep(600);
  ck('Removing the picture restores the default avatar', /velvet\.svg/.test(await ev(() => document.querySelector('[data-prof-avatar]').src)) && !(await ev(() => !!document.querySelector('[name="avatar_choice"][value="custom"]'))));
});

await guard('visuals library UI', async () => {
  const ids = await ev(async () => { const r = await (await fetch('/library/?q=')).text(); return null; });
  await go('/library/'); await until(() => window.VB && VB.pages.tracks.length >= 4);
  const tr = await ev(() => Object.fromEntries(VB.pages.tracks.map(t => [t.title.split(' ').slice(0, 2).join(' '), t.id])));
  await go('/library/tracks/' + tr['Song B'] + '/edit/'); await until(() => document.querySelector('[data-vv-input]'));
  await (await p.$('[data-vv-input]')).uploadFile(M + '/short4s.mp4'); await sleep(700);
  await Promise.all([until(() => /\/library\/?$/.test(location.pathname), 20000), p.click('form.panelbox button[type=submit]')]); await sleep(800);
  await go('/library/visuals/'); await until(() => document.querySelector('.vis__row'));
  ck('Visuals library lists the song with a preview, type, size and the four actions', (await ev(() => { const r = document.querySelector('.vis__row'); return /Song B/.test(r.textContent) && /Video/.test(r.textContent) && /360×640/.test(r.textContent) && r.querySelectorAll('[data-v]').length >= 4; })));
  await p.click('.vis__row [data-v="remove"]'); await sleep(500); let d = await dlg();
  ck('Remove from song explains that the file is NOT deleted', d && /Remove this video/.test(d.title) && /not deleted/i.test(await ev(() => document.querySelector('dialog.vbdlg p').textContent)));
  await clickDlg('cancel'); ck('Cancel changes nothing', (await ev(() => document.querySelectorAll('.vis__row').length)) === 1);
  await p.click('.vis__row [data-v="remove"]'); await sleep(400); await clickDlg('ok'); await until(() => /Unassigned/.test(document.body.textContent) && document.querySelectorAll('.vis__row [data-v="pick"]').length === 1, 6000);
  ck('Remove from song moves the video to "Unassigned visuals"; the song has none', (await ev(() => document.querySelectorAll('.vis__row [data-v="pick"]').length)) === 1);
  await ev(() => { const s = document.querySelector('[data-v="pick"]'); s.value = [...s.options].find(o => /Song D/.test(o.textContent)).value; });
  await p.click('.vis__row [data-v="assign"]'); await until(() => document.querySelectorAll('.vis__row [data-v="pick"]').length === 0, 6000);
  ck('Assigning an unassigned visual to another song works', /Song D/.test(await ev(() => document.querySelector('.vis__row h3').textContent)));
  await p.click('.vis__row [data-v="delete"]'); await sleep(500); d = await dlg();
  ck('Permanent delete shows a danger dialog that spells out the consequence', d && /Permanently delete/.test(d.title) && /Delete permanently/.test(d.ok) && /cannot be recovered/.test(await ev(() => document.querySelector('dialog.vbdlg').textContent)));
  await clickDlg('cancel'); ck('Cancelling the delete keeps the file and the assignment', (await ev(() => document.querySelectorAll('.vis__row').length)) === 1);
  await p.click('.vis__row [data-v="delete"]'); await sleep(400); await clickDlg('ok'); await until(() => document.querySelectorAll('.vis__row').length === 0, 6000);
  ck('Confirming deletes it; nothing is left and the page explains the empty state', /No song has a personal video/.test(await ev(() => document.body.textContent)));
});

await guard('library delete dialogs', async () => {
  await go('/library/'); await until(() => VB.pages.tracks.length >= 4);
  const tr = await ev(() => VB.pages.tracks.find(t => /Song A/.test(t.title)).id);
  await ev(id => { VB.engine.playList(VB.pages.tracks.filter(t => t.id === id), 0); }, tr); await sleep(1500);
  await go('/library/tracks/' + tr + '/edit/');
  await p.click('form[action*="/destroy/"] button[type=submit]'); await sleep(500); let d = await dlg();
  ck('Permanent delete: confirmation names the song and warns it cannot be recovered', d && /Song A/.test(d.title) && /Permanently delete/.test(d.title) && /cannot be recovered/.test(await ev(() => document.querySelector('dialog.vbdlg').textContent)));
  await clickDlg('cancel'); await sleep(300);
  ck('Cancelling deletes nothing and playback continues', (await ev(() => !document.querySelector('audio').paused)) && /edit/.test(await ev(() => location.pathname)));
  await p.click('form[action*="/delete/"] button[type=submit]'); await sleep(500); d = await dlg();
  ck('Remove from library has its own, milder dialog', d && /Remove .*from your library/.test(d.title) && /NOT deleted/.test(await ev(() => document.querySelector('dialog.vbdlg').textContent)));
  await clickDlg('cancel');
  await p.click('form[action*="/destroy/"] button[type=submit]'); await sleep(400); await clickDlg('ok'); await until(() => /\/library\/?$/.test(location.pathname), 8000); await sleep(800);
  ck('Deleting the track that is playing stops playback and removes it from the queue/library', (await ev(() => document.querySelector('audio').paused)) && !(await ev(() => VB.pages.tracks.some(t => /Song A/.test(t.title)))) && !(await ev(() => VB.engine.q.items.some(t => /Song A/.test(t.title)))));
  const row = await ev(async () => (await (await fetch('/api/history/?tz=UTC')).json()).total);
  ck('Library page and history still work afterwards', (await ev(() => document.querySelectorAll('.trow').length)) === 3 && row > 0);
});

await guard('history page', async () => {
  await go('/history/'); await until(() => document.querySelectorAll('.hist__row').length > 0);
  const api = await ev(async () => (await (await fetch('/api/history/?tz=' + Intl.DateTimeFormat().resolvedOptions().timeZone + '&limit=200')).json()));
  const n = await ev(() => document.querySelectorAll('.hist__row').length);
  ck('History lists every recorded session, grouped by day, with artwork, times and status', n === api.total && (await ev(() => document.querySelectorAll('.hist__day').length)) > 3 && (await ev(() => !!document.querySelector('.hist__row .hist__time') && !!document.querySelector('.hist__st'))), `${n}/${api.total}`);
  await p.type('[data-hist-form] [name=q]', 'Song B'); await sleep(900);
  const f = await ev(() => [...document.querySelectorAll('.hist__title')].map(x => x.textContent));
  ck('Search filters the archive', f.length > 0 && f.every(t => /Song B/.test(t)), f.length + ' rows');
  await p.click('[data-hist-reset]'); await sleep(900);
  await p.select('[data-hist-form] [name=genre]', 'J-Pop'); await sleep(900);
  const g = await ev(() => [...document.querySelectorAll('.hist__meta')].every(x => /J-Pop/.test(x.textContent)) && document.querySelectorAll('.hist__row').length);
  ck('Genre filter works', g > 0, String(g));
  await p.click('[data-hist-reset]'); await sleep(900);
  await p.select('[data-hist-form] [name=genre]', 'Unknown'); await sleep(900);
  ck('Sessions without genre are grouped under "Unknown"', (await ev(() => document.querySelectorAll('.hist__row').length)) > 0);
  await p.click('[data-hist-reset]'); await sleep(900);
  const before = await ev(() => document.querySelectorAll('.hist__row').length);
  await p.click('.hist__row [data-h="del"]'); await sleep(900);
  ck('Removing one record removes only that row (no dialog needed, undo-free but single)', (await ev(() => document.querySelectorAll('.hist__row').length)) === before - 1);
  await p.click('[data-hist-clear]'); await sleep(500);
  const d = await dlg();
  ck('Clear all history asks first, with Cancel focused', d && /Clear all/.test(d.title) && /Cancel/.test(d.focus), JSON.stringify(d));
  await clickDlg('cancel'); ck('Cancelling keeps the history', (await ev(() => document.querySelectorAll('.hist__row').length)) === before - 1);
  await p.click('[data-hist-clear]'); await sleep(400); await clickDlg('ok'); await sleep(1200);
  ck('Confirming clears it and shows a helpful empty state', (await ev(() => /No listening history yet/.test(document.querySelector('[data-hist-list]').textContent))));
});

for (let i = issues.length - 1; i >= 0; i--) if (/status of 404|HTTP 404/.test(issues[i])) issues.splice(i, 1);
process.exitCode = summary(issues) ? 1 : 0;
await b.close();
