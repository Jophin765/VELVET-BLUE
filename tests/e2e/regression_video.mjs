/* Real-browser regression: animated background video behaviour, visualiser idling, memory growth. */
import { launch, login, sleep, settle, reporter } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const ev = (f, ...a) => p.evaluate(f, ...a);
const until = (fn, ms = 8000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 100 }, ...a).then(() => true).catch(() => false);
const guard = async (name, fn) => { try { await fn(); } catch (e) { ck(name + ' (script error)', false, e.message.slice(0, 180)); } };
await login(p, B); await sleep(5500);

await guard('load timing + loop', async () => {
  let tLoad = 0, tVideoReq = 0; const t0 = Date.now();
  const onReq = q => { if (/persona-3-reload.*\.mp4/.test(q.url()) && !tVideoReq) tVideoReq = Date.now() - t0; }; p.on('request', onReq);
  p.once('load', () => { tLoad = Date.now() - t0; });
  await p.goto(B + '/home/', { waitUntil: 'load' }); await until(() => { const v = document.getElementById('bgvideo'); return v.readyState >= 3 && !v.paused; }, 20000); p.off('request', onReq);
  const t = await ev(() => ({ src: document.getElementById('bgvideo').currentSrc }));
  ck('Video is NOT part of the critical load: its request starts only after the page load event', tVideoReq > 0 && tVideoReq >= tLoad, `load at +${tLoad}ms, video requested at +${tVideoReq}ms`);
  ck('Video comes from the local server (no remote URL)', t.src.startsWith(B + '/static/video/'), t.src);
  const dur = await ev(() => document.getElementById('bgvideo').duration); ck('Video duration read (13.97 s)', dur > 13 && dur < 15, dur.toFixed(1) + 's');
  await ev(() => { const v = document.getElementById('bgvideo'); v.currentTime = v.duration - 0.8; }); await sleep(4500);
  const l = await ev(() => { const v = document.getElementById('bgvideo'); return { t: v.currentTime, ended: v.ended, paused: v.paused, d: v.duration }; });
  ck('Video loops seamlessly (wraps to the start, keeps playing)', l.t < l.d - 5 && !l.ended && !l.paused, `t=${l.t.toFixed(1)}`);
  const r = await ev(() => { const v = document.getElementById('bgvideo'); return { muted: v.muted, pip: v.disablePictureInPicture, tab: v.tabIndex, pe: getComputedStyle(v).pointerEvents, poster: v.poster.slice(-24) }; });
  ck('Muted, no PiP, not focusable, pointer-events none, poster set', r.muted && r.pip && r.tab === -1 && r.pe === 'none' && /poster\.jpg/.test(r.poster), JSON.stringify(r));
});

await guard('tab hidden pauses background', async () => {
  const p2 = await b.newPage(); await p2.bringToFront(); await sleep(1200);
  const hidden = await ev(() => document.hidden);
  if (!hidden) console.log('INFO headless Chromium did not mark the background tab as hidden — visibilitychange pause could not be exercised here (UNVERIFIED)');
  else { ck('Video pauses when the tab is hidden', await until(() => document.getElementById('bgvideo').paused, 4000)); }
  await p.bringToFront(); await p2.close(); await sleep(800);
  if (hidden) ck('…and resumes when visible again', await until(() => !document.getElementById('bgvideo').paused, 6000));
});

await guard('intensity off pauses it', async () => {
  await ev(() => { document.documentElement.dataset.intensity = 'off'; VB.settings.intensity = 'off'; VB.applyMotion(); VBBackground.refresh(); }); await sleep(600);
  ck('Animation intensity "off" pauses the video', await ev(() => document.getElementById('bgvideo').paused));
  await ev(() => { document.documentElement.dataset.intensity = 'normal'; VB.settings.intensity = 'normal'; VB.applyMotion(); VBBackground.refresh(); });
  ck('Back to "normal" resumes it', await until(() => !document.getElementById('bgvideo').paused, 8000));
});

await guard('visualiser idles when nothing plays', async () => {
  await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList([d.tracks[0]], 0); }); await sleep(1500); await p.keyboard.press('n'); await sleep(2500);
  ck('Visualiser loop runs while audio plays', await ev(() => VB.viz.running && !VB.viz.idle));
  await ev(() => VB.engine.pause()); const idle = await until(() => VB.viz.idle === true, 9000);
  ck('Paused: visualiser stops rendering once the bars settle (idle, zero frames)', idle);
  await ev(() => VB.engine.play()); ck('Resuming playback wakes the visualiser', await until(() => VB.viz.idle === false, 5000));
  await ev(() => VB.engine.pause()); await p.keyboard.press('Escape'); await sleep(900);
  ck('Closed overlay: visualiser fully stopped', await ev(() => VB.viz.running === false));
});

await guard('memory / listener growth over repeated navigation', async () => {
  await p.goto(B + '/home/', { waitUntil: 'load' }); await sleep(2500);
  const cdp = await p.createCDPSession(); await cdp.send('HeapProfiler.enable');
  const snap = async () => { await cdp.send('HeapProfiler.collectGarbage'); await sleep(400); const c = await cdp.send('Memory.getDOMCounters'); const m = await cdp.send('Runtime.getHeapUsage'); return { nodes: c.nodes, listeners: c.jsEventListeners, heapMB: +(m.usedSize / 1048576).toFixed(2) }; };
  const pages = ['/library/', '/library/albums/', '/library/artists/', '/playlists/', '/library/favourites/', '/library/upload/', '/settings/', '/home/'];
  const loop = async () => { for (const pg of pages) { await ev(path => VBRouter.go(path, { quiet: true }), pg); await sleep(1400); } };
  await loop(); const s1 = await snap(); await loop(); const s2 = await snap(); await loop(); await loop(); const s3 = await snap();
  console.log('INFO leak probe (after loop 1 / 2 / 4):', JSON.stringify([s1, s2, s3]));
  ck('DOM nodes stable across repeated navigation (no leak)', s3.nodes <= s1.nodes * 1.05 + 50, `${s1.nodes} → ${s3.nodes}`);
  ck('JS event listeners stable (no per-page listener leak)', s3.listeners <= s1.listeners * 1.1 + 30, `${s1.listeners} → ${s3.listeners}`);
  ck('JS heap growth after 4 navigation loops < 6 MB', s3.heapMB - s1.heapMB < 6, `${s1.heapMB} → ${s3.heapMB} MB`);
});
const real = issues.filter(i => !/ERR_ABORTED/.test(i));

{ // reduced motion: poster only
  const r = await launch(1366, 768); await r.p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await login(r.p, B); await sleep(3500);
  const v = await r.p.evaluate(() => { const v = document.getElementById('bgvideo'); return { src: v.currentSrc, paused: v.paused, poster: !!v.poster, particles: getComputedStyle(document.getElementById('particles')).display }; });
  ck('Reduced motion: video never loads (poster frame only), particles off', !v.src && v.paused && v.poster && v.particles === 'none', JSON.stringify(v));
  issues.push(...r.issues); await r.b.close();
}
{ // video request fails: app must keep working
  const r = await launch(1366, 768); await r.p.setRequestInterception(true);
  r.p.on('request', q => /persona-3-reload.*\.mp4/.test(q.url()) ? q.abort('failed') : q.continue());
  await login(r.p, B); await sleep(5500);
  const f = await r.p.evaluate(() => ({ failed: document.documentElement.classList.contains('bg-failed'), poster: !!document.getElementById('bgvideo').poster }));
  await r.p.click('.bar [data-ctl=play]'); await sleep(2500);
  const playing = await r.p.evaluate(() => !document.getElementById('vb-audio').paused);
  const pageErrors = r.issues.filter(i => /^PAGEERROR/.test(i));
  ck('Video failure is handled gracefully: poster stays, app + audio still work, no JS errors', f.failed && f.poster && playing && pageErrors.length === 0, JSON.stringify({ ...f, playing, pageErrors }));
  await r.b.close();
}
process.exitCode = summary(real) ? 1 : 0; await b.close();
