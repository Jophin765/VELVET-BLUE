/* Real-browser accuracy test of the listening tracker. Needs the 4 test songs (Song A..D, 12-24 s tones) of regression_visuals.
 * Run: CHROME_PATH=... BASE=http://127.0.0.1:8000 NOVIDEO=1 node tests/e2e/regression_tracker.mjs */
import { launch, login, sleep, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const ev = (f, ...a) => p.evaluate(f, ...a);
const guard = async (n, fn) => { try { await fn(); } catch (e) { ck(n + ' (script error)', false, String(e.message).slice(0, 220)); } };
await login(p, B); await sleep(1200);
const hist = async () => (await ev(async () => (await (await fetch('/api/history/?tz=UTC&limit=200')).json()))).groups.flatMap(g => g.items);
const clear = () => ev(async () => (await fetch('/api/history/clear/', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRFToken': VB.csrf() }, body: JSON.stringify({ confirm: 1 }) })).status);
const play = title => ev(t => { const all = VB.pages.tracks.slice().sort((a, b) => a.title.localeCompare(b.title)); VB.engine.playList(all, all.findIndex(x => x.title.includes(t))); }, title);
const audio = f => ev(f);
await p.goto(B + '/library/'); await p.waitForFunction(() => window.VB && VB.pages && VB.pages.tracks.length >= 4);
await clear();

await guard('play / pause / resume', async () => {
  await play('Song B'); await sleep(6200);
  await audio(() => document.querySelector('audio').pause()); await sleep(1500);
  let h = await hist(); const a = h[0];
  ck('Playing ~6 s then pausing records ONE session of about 6 s', h.length === 1 && a.listened_ms > 4800 && a.listened_ms < 7600, `${h.length} session(s), ${a.listened_ms} ms`);
  await sleep(3500); h = await hist();
  ck('Paused time is not counted (still ~6 s after 3.5 s of pause)', h[0].listened_ms - a.listened_ms < 700, `${a.listened_ms} -> ${h[0].listened_ms}`);
  await audio(() => document.querySelector('audio').play()); await sleep(4200); await audio(() => document.querySelector('audio').pause()); await sleep(1200);
  h = await hist();
  ck('Resume continues the SAME session (+~4 s, still one record)', h.length === 1 && h[0].listened_ms - a.listened_ms > 2800 && h[0].listened_ms - a.listened_ms < 5600, `${h.length} session(s), total ${h[0].listened_ms}`);
});
await guard('seeking is not listening', async () => {
  const before = (await hist())[0].listened_ms;
  await audio(() => { const a = document.querySelector('audio'); a.currentTime = 2; a.play(); }); await sleep(1800);
  await audio(() => { document.querySelector('audio').currentTime = 20; }); await sleep(600);      // jump FORWARD 18 s
  await audio(() => { document.querySelector('audio').currentTime = 3; }); await sleep(1500);      // jump BACKWARD
  await audio(() => document.querySelector('audio').pause()); await sleep(1200);
  const h = await hist(), grew = h[0].listened_ms - before;
  ck('Seek forward 18 s and backward 17 s added only the ~4 s actually played, not the jumps', grew > 2000 && grew < 6500, `+${grew} ms`);
});
await guard('track change finalises the previous session', async () => {
  await audio(() => document.querySelector('audio').play()); await sleep(900);
  await play('Song C'); await sleep(5200); await audio(() => document.querySelector('audio').pause()); await sleep(1200);
  const h = await hist(); const titles = h.map(x => x.title);
  ck('Changing track leaves exactly one record per song, in order', h.length === 2 && titles[0].includes('Song C') && titles[1].includes('Song B'), titles.join(' | '));
  ck('Song C recorded ~5 s', h[0].listened_ms > 3800 && h[0].listened_ms < 6800, String(h[0].listened_ms));
});
await guard('repeated plays are separate sessions; short blips are not recorded', async () => {
  await play('Song A'); await sleep(1000); await audio(() => document.querySelector('audio').pause()); await sleep(1500);   // < 3 s
  await play('Song D'); await sleep(4000); await play('Song D'); await sleep(4200); await audio(() => document.querySelector('audio').pause()); await sleep(1500);
  const h = await hist();
  ck('A 1-second blip leaves no record', !h.some(x => x.title.includes('Song A')), h.map(x => x.title).join(' | '));
  ck('Playing the same song twice makes two separate sessions', h.filter(x => x.title.includes('Song D')).length === 2);
});
await guard('refresh while playing: no duplicates, nothing lost', async () => {
  await clear(); await play('Song B'); await sleep(5200);
  await p.reload(); await p.waitForFunction(() => window.VB && VB.engine); await sleep(1500);
  let h = await hist();
  ck('After a refresh the interrupted session is kept (~5 s) and is not duplicated', h.length === 1 && h[0].listened_ms > 3500 && h[0].listened_ms < 7500, `${h.length} session(s), ${h[0] && h[0].listened_ms} ms`);
  const paused = await ev(() => document.querySelector('audio').paused);
  ck('The refreshed page does not silently start a new session', paused && (await hist()).length === 1);
});
await guard('ended / completed status', async () => {
  await clear(); await play('Song C');                                      // 12 s long
  await ev(() => { document.querySelector('audio').currentTime = 6; }); await sleep(7600);
  const h = await hist();
  ck('A song played through to the end is recorded as completed', h.length === 1 && h[0].completed === true, JSON.stringify({ n: h.length, c: h[0] && h[0].completed, ms: h[0] && h[0].listened_ms }));
  ck('Seeking past the start does not count the skipped part (listened ~6 s of 12 s)', h[0].listened_ms < 8500 && h[0].listened_ms > 4200, String(h[0].listened_ms));
});
await guard('background tab: listening time follows the media clock', async () => {
  await clear(); await play('Song B'); await sleep(2000);
  const other = await b.newPage(); await other.goto('about:blank'); await other.bringToFront(); await sleep(9000);
  const state = await ev(() => document.visibilityState);
  await p.bringToFront(); await sleep(1200); await audio(() => document.querySelector('audio').pause()); await sleep(1500);
  const h = await hist(); await other.close();
  ck('Hidden for ~9 s of a ~13 s listen: recorded time matches real playback (not inflated, not collapsed)', h.length === 1 && h[0].listened_ms > 10000 && h[0].listened_ms < 15500, `visibility=${state}, ${h[0] && h[0].listened_ms} ms`);
});
await guard('playback error does not create a misleading record', async () => {
  await clear(); await play('Song B'); await sleep(400);
  await ev(() => { const a = document.querySelector('audio'); a.src = '/library/stream/999999/'; a.load(); a.play().catch(() => {}); }); await sleep(2500);
  ck('A failed stream leaves no history record', (await hist()).length === 0);
});
for (let i = issues.length - 1; i >= 0; i--) if (/listening\/update|stream\/999999|status of 404/.test(issues[i])) issues.splice(i, 1);   // expected: history was cleared mid-session by the test / deliberate bad stream
process.exitCode = summary(issues) ? 1 : 0;
await b.close();
