/* Indicative frame-rate probe WITH the video playing. Software-rendered CI machines are not representative of a real GPU. */
import { launch, login, sleep, settle } from './lib.mjs';
const B = process.env.BASE || 'http://localhost:8792';
const { b, p } = await launch(+process.env.W || 1366, +process.env.H || 768); const ev = (f, ...a) => p.evaluate(f, ...a);
await login(p, B); await sleep(5500); await p.goto(B + '/home/', { waitUntil: 'load' }); await settle(p, 15000); await sleep(2500);
const fps = (ms = 3000) => ev(d => new Promise(res => { let n = 0, t0 = performance.now(), worst = 0, last = t0; const f = t => { n++; worst = Math.max(worst, t - last); last = t; t - t0 < d ? requestAnimationFrame(f) : res({ fps: Math.round(n / ((t - t0) / 1000)), worstFrameMs: Math.round(worst) }); }; requestAnimationFrame(f); }), ms);
console.log('Home, video playing      :', JSON.stringify(await fps()), 'video playing =', await ev(() => VBBackground.playing));
await ev(async () => { const d = await (await fetch('/library/api/tracks/')).json(); VB.engine.playList(d.tracks.filter(t => t.duration > 10), 0); }); await sleep(1500); await p.keyboard.press('n'); await sleep(3000);
console.log('Now Playing + visualiser :', JSON.stringify(await fps()), 'video playing =', await ev(() => VBBackground.playing));
await b.close();
