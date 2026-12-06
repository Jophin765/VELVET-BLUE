/* Real-browser regression for VELVET VISUALS (personal portrait music videos).
 * Needs: running server with a user (demo / Velvet-Blue-2024!) and 4 tracks titled
 *   "Song A No Video", "Song B Short Loop", "Song C Long Video", "Song D Lyrics And Video"
 * and test media files in $MEDIA (default /tmp/vv): short4s.mp4 (4 s portrait), long30s.mp4 (30 s), d5s.mp4, landscape.mp4, clip.webm, withaudio.mp4.
 * Run: CHROME_PATH=/path/to/chrome BASE=http://127.0.0.1:8000 NOVIDEO=1 node tests/e2e/regression_visuals.mjs */
import { launch, login, sleep, reporter } from './lib.mjs';
import fs from 'node:fs';
const B = process.env.BASE || 'http://localhost:8792', M = process.env.MEDIA || '/tmp/vv';
const { ck, summary } = reporter();
const { b, p, issues } = await launch(1366, 768);
const ev = (f, ...a) => p.evaluate(f, ...a);
const until = (fn, ms = 8000, ...a) => p.waitForFunction(fn, { timeout: ms, polling: 80 }, ...a).then(() => true).catch(() => false);
const guard = async (name, fn) => { try { await fn(); } catch (e) { ck(name + ' (script error)', false, String(e.message).slice(0, 200)); } };
await login(p, B); await sleep(1500);

const snap = () => ev(() => { const a = document.querySelector('audio'), v = document.getElementById('np-video'), np = document.getElementById('np');
  const d = v.duration, circ = (d > 0 && v.getAttribute('src')) ? (((v.currentTime - (a.currentTime % d)) + d / 2) % d + d) % d - d / 2 : null;
  return { a: a.currentTime, ap: a.paused, am: a.muted, av: a.volume, v: v.currentTime, vd: d, vp: v.paused, vm: v.muted, vsrc: v.getAttribute('src'), vloop: v.loop,
    state: np.dataset.mode + '/' + np.dataset.videoState, mode: np.dataset.mode, st: np.dataset.videoState, drift: circ, ready: v.readyState }; });
const tracks = async () => { await p.goto(B + '/library/'); await until(() => window.VB && VB.pages && VB.pages.tracks.length >= 4, 8000); return ev(() => VB.pages.tracks.map(t => ({ id: t.id, title: t.title, video: t.video }))); };
const idOf = (ts, s) => ts.find(t => t.title.includes(s)).id;
const playIdx = async (title) => ev(async t => { const all = VB.pages.tracks.slice().sort((x, y) => x.title.localeCompare(y.title)), i = all.findIndex(x => x.title.includes(t)); VB.engine.playList(all, i); return i; }, title);   // queue is always A, B, C, D
const openNP = async () => { if (!(await ev(() => document.getElementById('np').classList.contains('is-open')))) { await ev(() => VBUI.openNP()); await sleep(900); } };
const closeNP = async () => { await ev(() => VBUI.closeNP()); await sleep(900); };

let T, ids = {};
const removeVideo = async id => { await p.goto(B + '/library/tracks/' + id + '/edit/'); if (!(await p.$('#id_remove_video'))) return false; await p.click('#id_remove_video');
  await Promise.all([p.waitForNavigation().catch(() => {}), p.click('form.panelbox button[type=submit]')]); await sleep(400); return true; };
await guard('setup: find tracks (and start clean)', async () => { T = await tracks(); for (const t of T.filter(t => t.video)) await removeVideo(t.id); T = await tracks();
  ck('4 test tracks present, none has a video yet', T.length >= 4 && T.every(t => !t.video)); for (const k of ['A', 'B', 'C', 'D']) ids[k] = idOf(T, 'Song ' + k); });

/* ---------- management through the real Edit Track page ---------- */
const edit = id => B + '/library/tracks/' + id + '/edit/';
async function attach(id, file, extra) {
  await p.goto(edit(id)); await until(() => !!document.querySelector('[data-vv-input]'), 5000);
  const inp = await p.$('[data-vv-input]'); await inp.uploadFile(file);
  await sleep(700); const info = await ev(() => document.querySelector('[data-vv-info]').textContent);
  if (extra) await extra();
  await Promise.all([p.waitForNavigation({ timeout: 30000 }).catch(() => {}), p.click('form.panelbox button[type=submit]')]); await sleep(500);
  return info;
}
await guard('edit page: section, validation messages, attach MP4/WebM, persisted status', async () => {
  await p.goto(edit(ids.A));
  const s = await ev(() => ({ h: document.querySelector('.vv legend').textContent, none: !!document.querySelector('[data-vv-none]'), input: document.querySelector('[data-vv-input]').accept, rm: !!document.getElementById('id_remove_video') }));
  ck('Edit page has PERSONAL MUSIC VIDEO section, "no video" status, no Remove checkbox yet', /personal music video/i.test(s.h) && s.none && !s.rm && /mp4/.test(s.input));
  let info = await attach(ids.A, `${M}/landscape.mp4`);
  const err = await ev(() => (document.querySelector('.vv .err') || {}).textContent || '');
  ck('Landscape video: client preview warns, server rejects with a useful message and stays on the page', /not a portrait/.test(info) && /portrait/i.test(err) && /edit/.test(p.url()), err.slice(0, 90));
  fs.writeFileSync('/tmp/not-a-video.mp4', 'this is plain text renamed to mp4');
  await p.goto(edit(ids.A)); await (await p.$('[data-vv-input]')).uploadFile('/tmp/not-a-video.mp4');
  await Promise.all([p.waitForNavigation().catch(() => {}), p.click('form.panelbox button[type=submit]')]); await sleep(400);
  ck('Text file renamed .mp4 is rejected by content, not name', /not MP4/i.test(await ev(() => (document.querySelector('.vv .err') || {}).textContent || '')));
  info = await attach(ids.B, `${M}/short4s.mp4`);
  ck('Selecting a file shows duration / resolution / size before saving', /0:04 · 360×640/.test(info), info);
  ck('MP4 attached: redirected to library', /\/library\/?$/.test(p.url()), p.url());
  await attach(ids.C, `${M}/long30s.mp4`);
  await attach(ids.D, `${M}/d5s.mp4`, async () => { await (await p.$('#id_lyrics')).uploadFile('/tmp/vv.lrc'); });
  await p.goto(edit(ids.B));
  const cur = await ev(() => ({ cur: !!document.querySelector('[data-vv-current] video'), meta: (document.querySelector('.vv__meta') || {}).textContent, rm: !!document.getElementById('id_remove_video'), lbl: document.querySelector('.vv .field label').textContent }));
  ck('Re-opening the editor shows the attached video, its details, Replace + Remove', cur.cur && /0:04 · 360×640/.test(cur.meta) && cur.rm && /replace/i.test(cur.lbl), cur.meta);
});
await guard('payload exposes video only where attached', async () => {
  T = await tracks();
  ck('Library payload: video URL on B, C, D; none on A', T.filter(t => t.video).length === 3 && !T.find(t => t.title.includes('Song A')).video, JSON.stringify(T.map(t => !!t.video)));
});

/* ---------- playback ---------- */
await guard('1-2 song without video shows artwork', async () => {
  await playIdx('Song A'); await sleep(1200); await openNP(); const s = await snap();
  const o = await ev(() => ({ art: !!document.querySelector('#np-stage .np__art'), artShown: getComputedStyle(document.getElementById('np-stage')).display !== 'none', vstage: getComputedStyle(document.getElementById('np-vstage')).display,
    vbtn: document.querySelector('[data-npmode=video]').disabled }));
  ck('No video: Artwork mode, album art shown, video stage hidden, VIDEO tab disabled, no source loaded', s.mode === 'artwork' && s.st === 'off' && o.art && o.artShown && o.vstage === 'none' && o.vbtn && !s.vsrc, JSON.stringify({ s: s.state, o }));
});
await guard('3-6 song with video: portrait stage, muted video, original audio', async () => {
  await playIdx('Song B'); await sleep(1500); const s = await snap();
  ck('Video mode chosen automatically for a track that has one', s.mode === 'video' && s.vsrc && /\/video\//.test(s.vsrc), s.state);
  await until(() => document.getElementById('np-video').readyState >= 2, 8000);
  const g = await ev(() => { const v = document.getElementById('np-video'), st = document.getElementById('np-vstage').getBoundingClientRect(), a = document.querySelector('audio');
    return { w: st.width, h: st.height, fit: getComputedStyle(v).objectFit, vw: v.videoWidth, vh: v.videoHeight, vm: v.muted, vdef: v.defaultMuted, hasAudioTrack: v.audioTracks ? v.audioTracks.length : -1, audioSrc: a.getAttribute('src'), nAudio: document.querySelectorAll('audio').length, ar: getComputedStyle(document.getElementById('np-vstage')).aspectRatio, artHidden: getComputedStyle(document.getElementById('np-stage')).display === 'none', vis: getComputedStyle(v).opacity, mini: document.querySelector('.bar .now__art').src }; });
  ck('Portrait stage keeps the clip ratio (9:16) and uses object-fit: contain', Math.abs(g.w / g.h - 0.5625) < 0.03 && g.fit === 'contain' && g.vw === 360 && g.vh === 640, `${g.w.toFixed(0)}x${g.h.toFixed(0)} ${g.fit}`);
  ck('Video element is muted; there is still exactly ONE audio element playing the song', g.vm && g.vdef && g.nAudio === 1 && /\/stream\//.test(g.audioSrc));
  ck('Square artwork hidden, video visible; mini-player keeps album art', g.artHidden && +g.vis === 1 && /cover|\/art\//.test(g.mini), g.mini.slice(-30));
  const s1 = await snap(); await sleep(1500); const s2 = await snap();
  ck('Original audio is audible: unmuted, volume > 0, clock advancing in real time', !s2.am && s2.av > 0 && !s2.ap && s2.a - s1.a > 1.2, `+${(s2.a - s1.a).toFixed(2)}s in 1.5s`);
  ck('Video is playing with the song and is looping natively', !s2.vp && s2.vloop && s2.st === 'playing');
});
await guard('7-10 pause / resume / seeks keep the video aligned', async () => {
  await ev(() => document.querySelector('audio').pause()); await sleep(500); let s = await snap();
  ck('Pause: video pauses with the audio', s.vp && s.ap);
  const frozen = s.v; await sleep(700); s = await snap(); ck('Paused video does not advance', Math.abs(s.v - frozen) < 0.05);
  await ev(() => document.querySelector('audio').play()); await sleep(1200); s = await snap();
  ck('Resume: video resumes, in sync', !s.vp && Math.abs(s.drift) < 0.5, `drift ${s.drift.toFixed(2)}s`);
  await ev(() => { document.querySelector('audio').currentTime = 17; }); await sleep(1500); s = await snap();
  ck('Seek forward to 17 s: a 4 s clip is repositioned to ~1 s (17 mod 4)', Math.abs(s.drift) < 0.5 && !s.vp, `audio ${s.a.toFixed(1)} video ${s.v.toFixed(2)} drift ${s.drift.toFixed(2)}`);
  await ev(() => { document.querySelector('audio').currentTime = 3; }); await sleep(1500); s = await snap();
  ck('Seek backward to 3 s: video follows', Math.abs(s.drift) < 0.5, `audio ${s.a.toFixed(1)} video ${s.v.toFixed(2)} drift ${s.drift.toFixed(2)}`);
  await ev(async () => { const a = document.querySelector('audio'); for (const t of [5, 19, 2, 21, 7, 13, 1, 9, 15, 6]) { a.currentTime = t; await new Promise(r => setTimeout(r, 40)); } }); await sleep(2000); s = await snap();
  ck('Ten rapid seeks in 0.4 s: ends aligned, still playing, no errors', Math.abs(s.drift) < 0.6 && !s.vp && !s.ap, `drift ${s.drift.toFixed(2)}`);
});
await guard('11-12 short clip loops until the song ends; drift measured', async () => {
  const samples = []; const t0 = Date.now(); let wraps = 0, prev = -1, ended = false;
  while (Date.now() - t0 < 9000) { const s = await snap(); if (prev >= 0 && s.v < prev - 1) wraps++; prev = s.v; samples.push(s.drift); ended = ended || s.vp; await sleep(220); }
  const mx = Math.max(...samples.map(Math.abs)), mean = samples.reduce((a, c) => a + Math.abs(c), 0) / samples.length;
  ck('4 s clip wrapped 2+ times during 9 s of song and never stopped', wraps >= 2 && !ended, `wraps ${wraps}`);
  ck('Audio/video drift over 9 s of playback stays small (max <= 0.6 s)', mx <= 0.6, `max ${mx.toFixed(2)}s mean ${mean.toFixed(2)}s over ${samples.length} samples`);
  console.log(`   SYNC: max drift ${mx.toFixed(3)}s, mean ${mean.toFixed(3)}s (${samples.length} samples)`);
});
await guard('13-14 track changes and a video longer than the song', async () => {
  const before = (await snap()).vsrc;
  await ev(() => VB.engine.next()); await sleep(1800); let s = await snap();
  ck('Next track (Song C): video replaced by C\'s own video', s.vsrc && s.vsrc !== before && s.mode === 'video' && !s.vp, s.vsrc);
  await until(() => document.getElementById('np-video').duration > 20, 6000);
  s = await snap(); ck('30 s video on a 12 s song: video longer than the song', s.vd > 29, 'duration ' + s.vd.toFixed(1));
  await ev(() => { document.querySelector('audio').currentTime = 8; }); await sleep(1500); s = await snap();
  ck('Seek to 8 s in the 30 s video: video follows the audio position directly (no wrapping)', Math.abs(s.drift) < 0.6 && s.v > 7.5 && s.v < s.a + 0.6, `audio ${s.a.toFixed(2)} video ${s.v.toFixed(2)}`);
});
await guard('15 repeat-one restarts the video with the song; repeat-all / queue navigation', async () => {
  await ev(() => { const q = VB.engine.q; while (q.repeat !== 'one') VB.engine.cycleRepeat(); document.querySelector('audio').currentTime = 11.0; });
  await until(() => document.querySelector('audio').currentTime < 3 && document.querySelector('audio').currentTime > 0, 9000);
  await sleep(1200); const s = await snap();
  ck('Repeat-one: song restarted, video restarted with it and is playing', s.a < 5 && !s.vp && Math.abs(s.drift) < 0.6 && s.mode === 'video', `audio ${s.a.toFixed(1)} video ${s.v.toFixed(1)}`);
  await ev(() => { while (VB.engine.q.repeat !== 'all') VB.engine.cycleRepeat(); });
  await ev(() => { document.querySelector('audio').currentTime = Math.max(0, document.querySelector('audio').duration - 1.5); });
  await until(async () => true, 100); await sleep(4500); const n = await ev(() => VB.engine.track.title);
  ck('Repeat-all: song ended and the queue advanced to the next track', /Song D/.test(n) || /Song A/.test(n), n);
  await ev(() => { while (VB.engine.q.repeat !== 'off') VB.engine.cycleRepeat(); });
});
await guard('16 stop at end of queue', async () => {
  await ev(() => VB.engine.playList(VB.pages.tracks.filter(t => t.title.includes('Song B')), 0)); await sleep(1200);
  await ev(() => { const a = document.querySelector('audio'); a.currentTime = a.duration - 0.6; }); await sleep(2500); const s = await snap();
  ck('Last song of the queue ended: audio stopped, video not left running', s.ap && s.vp);
});
await guard('17-20 no stale video after a video track; open/close keeps position', async () => {
  await playIdx('Song B'); await sleep(1500); await ev(() => { document.querySelector('audio').currentTime = 10; }); await sleep(1200);
  await closeNP(); await sleep(2500); let s = await snap();
  ck('Now Playing closed: video paused (no hidden decoding) while the song keeps playing', s.vp && !s.ap && s.st === 'idle', s.state);
  const a1 = s.a; await openNP(); await sleep(1500); s = await snap();
  ck('Reopened: video resumes at the matching position (audio mod duration), not from 0', !s.vp && Math.abs(s.drift) < 0.6 && s.a > a1 + 2, `audio ${s.a.toFixed(1)} video ${s.v.toFixed(2)} drift ${s.drift.toFixed(2)}`);
  await playIdx('Song A'); await sleep(1500); s = await snap();
  ck('Track without video after a video track: source released, state off, artwork shown, no stale picture',
    !s.vsrc && s.st === 'off' && s.mode === 'artwork' && (await ev(() => getComputedStyle(document.getElementById('np-stage')).display !== 'none' && getComputedStyle(document.getElementById('np-vstage')).display === 'none')), s.state);
});
await guard('21 mode switch ARTWORK / VIDEO / VISUALIZER', async () => {
  await playIdx('Song B'); await sleep(1500);
  const px = () => ev(() => { const c = document.getElementById('viz'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 20) n++; return { n, h: c.getBoundingClientRect().height }; });
  await p.click('[data-npmode=artwork]'); await sleep(500); let s = await snap();
  ck('ARTWORK tab: album art shown, video paused', s.mode === 'artwork' && s.vp && (await ev(() => getComputedStyle(document.getElementById('np-stage')).display !== 'none')));
  await p.click('[data-npmode=viz]'); await sleep(900); s = await snap(); let v1 = await px(); await sleep(250); const v2 = await px();
  ck('VISUALIZER tab: large audio-reactive visualizer, video paused', s.mode === 'viz' && s.vp && v1.h > 200 && v1.n > 300 && v1.n !== v2.n, `h=${v1.h.toFixed(0)} px ${v1.n}->${v2.n}`);
  await p.click('[data-npmode=video]'); await sleep(1500); s = await snap();
  ck('VIDEO tab: back to the video, in sync, playing', s.mode === 'video' && !s.vp && Math.abs(s.drift) < 0.6);
  await p.click('[data-npmode=artwork]'); await sleep(300); await playIdx('Song C'); await sleep(1500); s = await snap();
  ck('Choosing ARTWORK is remembered: next track with a video stays on artwork (not forced to video)', s.mode === 'artwork' && s.vp);
  await p.click('[data-npmode=video]'); await sleep(600);
  await playIdx('Song A'); await sleep(1200); s = await snap();
  ck('Preference "video" on a track without one never forces video mode', s.mode === 'artwork' && s.st === 'off' && (await ev(() => document.querySelector('[data-npmode=video]').disabled)));
  await ev(() => localStorage.removeItem('vb-np-mode'));
});
await guard('22 lyrics + video (manual LRC) and the visualizer keep working', async () => {
  await playIdx('Song D'); await sleep(1800); await openNP();
  const l = await ev(() => ({ n: document.querySelectorAll('#panel-lyrics .ly').length, txt: (document.querySelector('#panel-lyrics .ly') || {}).textContent }));
  ck('Song with manual lyrics AND video: lyric lines shown', l.n >= 3, JSON.stringify(l));
  await ev(() => { document.querySelector('audio').currentTime = 4.2; }); await sleep(1500);
  const act = await ev(() => (document.querySelector('#panel-lyrics .ly.is-active, #panel-lyrics .ly.on, #panel-lyrics .ly.active') || {}).textContent || '');
  const s = await snap(); ck('Lyrics sync follows the seek while the video is playing', /two|second/i.test(act) && s.mode === 'video' && !s.vp, act);
  await p.click('[data-npmode=viz]'); await sleep(800);
  const c1 = await ev(() => { const c = document.getElementById('viz'), x = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < x.length; i += 4) if (x[i] > 20) n++; return n; });
  ck('Visualizer still draws real audio next to video tracks', c1 > 300, 'px ' + c1);
  await p.click('[data-npmode=video]'); await sleep(500);
  await playIdx('Song A'); await sleep(1500);
  const l2 = await ev(() => document.querySelectorAll('#panel-lyrics .ly').length);
  ck('Song with neither lyrics nor video shows the normal "no lyrics" state', l2 === 0);
});
await guard('23 autoplay / decode failure falls back to artwork and never stops the song', async () => {
  await playIdx('Song B'); await sleep(1200);
  await ev(() => { const o = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (this.id === 'np-video') return Promise.reject(new DOMException('blocked', 'NotAllowedError')); return o.apply(this, arguments); }; window.__origPlay = o; });
  await ev(() => document.querySelector('audio').pause()); await sleep(300); await ev(() => document.querySelector('audio').play()); await sleep(1500);
  let s = await snap(); ck('Video play() rejected: artwork fallback, audio keeps playing, no crash', s.mode === 'artwork' && s.st === 'failed' && !s.ap, s.state);
  await ev(() => { HTMLMediaElement.prototype.play = window.__origPlay; });
  await playIdx('Song C'); await sleep(1500); s = await snap(); ck('Next video track recovers (failure is per track)', s.mode === 'video' && !s.vp, s.state);
});
await guard('24 audio never interrupted; no leaks', async () => {
  await playIdx('Song B'); await sleep(1500); const a0 = await snap(); const t0 = Date.now();
  for (let i = 0; i < 4; i++) { await p.click('[data-npmode=viz]'); await sleep(150); await p.click('[data-npmode=video]'); await sleep(150); }
  await closeNP(); await openNP(); await sleep(800); const a1 = await snap(); const dt = (Date.now() - t0) / 1000;
  ck('Audio kept playing continuously through mode switches and open/close', !a1.ap && a1.a - a0.a > dt * 0.8, `+${(a1.a - a0.a).toFixed(1)}s in ${dt.toFixed(1)}s`);
  const n = await ev(() => ({ videos: document.querySelectorAll('video').length, audios: document.querySelectorAll('audio').length, graph: !!document.querySelector('audio').__vbGraph }));
  ck('Single shared audio element; one personal <video> (+ the background video)', n.audios === 1 && n.videos <= 2, JSON.stringify(n));
});

await guard('25 replace, audio-bearing video stays muted, remove restores artwork', async () => {
  const old = await ev(id => (VB.pages.byId.get(id) || {}).video, ids.C);
  await attach(ids.C, `${M}/withaudio.mp4`); T = await tracks();
  const nu = T.find(t => t.id === ids.C).video;
  ck('Replacing C with an MP4 that has its OWN sound track: accepted, new URL (cache-busted)', !!nu && nu !== old, nu);
  await playIdx('Song C'); await openNP(); await sleep(1800); const s = await snap();
  ck('That video\'s own audio is never used: element muted, song audio plays, video in sync', s.vm && !s.ap && !s.vp && Math.abs(s.drift) < 0.6, JSON.stringify({ vm: s.vm, drift: s.drift }));
  await attach(ids.B, `${M}/clip.webm`); T = await tracks();
  ck('WebM replaces an MP4 on B', /video\//.test(T.find(t => t.id === ids.B).video));
  await playIdx('Song B'); await openNP(); await sleep(1800); const w = await snap();
  ck('WebM plays in Now Playing, muted, synced', w.mode === 'video' && !w.vp && w.vm && Math.abs(w.drift) < 0.8, w.state);
  ck('Remove via the editor', await removeVideo(ids.B));
  T = await tracks(); await playIdx('Song B'); await openNP(); await sleep(1200); const z = await snap();
  ck('After removal: payload has no video, artwork returns, source released', !T.find(t => t.id === ids.B).video && z.mode === 'artwork' && !z.vsrc && z.st === 'off');
  const st = await p.evaluate(async id => (await fetch('/library/video/' + id + '/')).status, ids.B);
  ck('Removed video URL is 404', st === 404, String(st));
  for (let i = issues.length - 1; i >= 0; i--) if (/HTTP 404: .*\/library\/video\/\d+\/|status of 404/.test(issues[i])) issues.splice(i, 1);   // the deliberate 404 probe above
});

process.exitCode = summary(issues) ? 1 : 0;
await b.close();
