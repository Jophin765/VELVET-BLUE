/* VELVET VISUALS - personal portrait video for Now Playing.
 *
 * The shared <audio> element stays the ONLY source of sound and the master clock. This module owns one muted <video>
 * that FOLLOWS the audio: it never creates a second player and never touches the playback engine's state.
 *
 *   audio play / pause / seek / ratechange / ended  ->  video play / pause / sync / rate / stop
 *   video position = audio.currentTime mod video.duration       (short clips loop natively with `loop`)
 *   drift: checked at most once per second from the audio's own timeupdate; corrected only above DRIFT seconds
 *
 * Nothing runs unless the track has a video AND Now Playing is open AND the page is visible; otherwise the video is
 * paused, and when the track has no video its source is released (removeAttribute + load) so no decoder is kept alive.
 */
(function () {
  'use strict';
  const KEY = 'vb-np-mode';
  const DRIFT = 0.35;              // seconds of audio/video difference tolerated before a correction seek
  const CHECK_EVERY = 1000;        // ms between drift checks
  const V = window.VBVisuals = { state: 'off' };
  let engine, audio, np, video, vstage, btns = [];
  let track = null, url = '', loadedUrl = '', available = false, failed = false, visible = false;
  let pref = 'auto', ready = false, resync = false, lastCheck = 0, inited = false;

  const reduced = () => !!(window.VB && VB.motion && VB.motion.reduce);
  const store = (k, v) => { try { v == null ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch (e) { /* private mode */ } };
  const load = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };

  function effective() {
    if (pref === 'viz') return 'viz';
    if (pref === 'artwork') return 'artwork';
    return available && !failed ? 'video' : 'artwork';     // 'auto' and 'video' both mean "video when this track has one"
  }
  const want = () => effective() === 'video' && visible && !document.hidden;

  function render() {
    const m = effective();
    np.dataset.mode = m;
    np.dataset.video = available && !failed ? '1' : '0';
    btns.forEach(b => {
      const k = b.dataset.npmode, off = k === 'video' && (!available || failed);
      b.disabled = off;
      b.setAttribute('aria-selected', String((k === 'artwork' && m === 'artwork') || (k === 'video' && m === 'video') || (k === 'viz' && m === 'viz')));
      b.title = off ? (failed ? 'The video could not be played; showing the artwork' : 'This track has no personal video') : '';
    });
    V.state = !available ? 'off' : failed ? 'failed' : !want() ? 'idle' : video.paused ? 'paused' : 'playing';
    np.dataset.videoState = V.state;
  }

  function release() {
    try { video.pause(); } catch (e) { /* ignore */ }
    if (video.getAttribute('src')) { video.removeAttribute('src'); video.load(); }
    loadedUrl = ''; ready = false; resync = false;
    video.classList.remove('is-ready');
  }

  function fail(err) {
    if (err && (err.name === 'AbortError')) return;          // interrupted by a new load: not a failure
    failed = true;
    try { video.pause(); } catch (e) { /* ignore */ }
    if (window.console) console.info('VELVET VISUALS: video unavailable, showing artwork.', err && err.name);
    render();
  }

  function sync(force) {
    if (!ready || !track) return;
    const d = video.duration;
    if (!(d > 0) || !isFinite(d)) return;
    if (video.seeking) { resync = true; return; }               // rapid seeks: wait, then correct once
    const rate = audio.playbackRate; video.playbackRate = rate > 0.25 && rate < 4 ? rate : 1;
    const target = (audio.currentTime || 0) % d;
    let diff = video.currentTime - target;
    diff = (((diff + d / 2) % d) + d) % d - d / 2;              // shortest distance on the loop circle (no jump at the wrap)
    if (force || Math.abs(diff) > DRIFT) { try { video.currentTime = target; } catch (e) { /* not seekable yet */ } }
  }

  function drive() {
    if (!audio.paused && !audio.ended && !reduced()) {
      if (video.paused) { const p = video.play(); if (p && p.catch) p.catch(fail); }
    } else if (!video.paused) video.pause();
    render();
  }

  function reconcile() {
    if (!inited) return;
    if (!available) { release(); render(); return; }
    if (!want()) { try { video.pause(); } catch (e) { /* ignore */ } render(); return; }
    if (loadedUrl !== url) {
      ready = false; video.classList.remove('is-ready');
      video.muted = true; video.loop = true; video.src = url; loadedUrl = url; video.load();
    } else if (ready) sync(true);
    drive();
  }

  V.setTrack = function (t) {
    track = t || null;
    const next = (t && t.video) || '';
    if (next !== url) { failed = false; if (loadedUrl && loadedUrl !== next) release(); }
    url = next; available = !!next;
    if (t && t.videoMeta && t.videoMeta.w && t.videoMeta.h) vstage.style.setProperty('--vr', (t.videoMeta.w / t.videoMeta.h).toFixed(4));
    reconcile();
  };
  V.setVisible = function (v) { visible = !!v; reconcile(); };
  V.setMode = function (m) { pref = m; store(KEY, m); reconcile(); };
  V.mode = () => effective();

  V.init = function (eng) {
    if (inited) return;
    engine = eng; audio = eng.audio; np = document.getElementById('np');
    video = document.getElementById('np-video'); vstage = document.getElementById('np-vstage');
    if (!np || !video || !vstage) return;
    btns = Array.prototype.slice.call(np.querySelectorAll('[data-npmode]'));
    const saved = load(KEY); if (['auto', 'artwork', 'video', 'viz'].indexOf(saved) >= 0) pref = saved;
    video.muted = true; video.defaultMuted = true; video.loop = true; video.playsInline = true;
    inited = true;
    btns.forEach(b => b.addEventListener('click', () => { if (!b.disabled) V.setMode(b.dataset.npmode); }));

    const a = (e, f) => audio.addEventListener(e, f);
    a('play', () => { if (want() && ready) sync(true); if (want()) drive(); });
    a('playing', () => { if (want() && ready) sync(false); });
    a('pause', () => { if (!video.paused) video.pause(); render(); });
    a('seeked', () => { if (want()) sync(true); });                 // forward AND backward seeks
    a('ratechange', () => { if (ready) sync(false); });
    a('ended', () => { try { video.pause(); if (ready) video.currentTime = 0; } catch (e) { /* ignore */ } render(); });
    a('timeupdate', () => {
      const now = performance.now();
      if (now - lastCheck < CHECK_EVERY || !want() || video.paused) return;
      lastCheck = now; sync(false);
    });
    const v = (e, f) => video.addEventListener(e, f);
    v('loadedmetadata', () => { ready = true; sync(true); drive(); });
    v('loadeddata', () => { video.classList.add('is-ready'); render(); });
    v('seeked', () => { if (resync) { resync = false; sync(false); } });
    v('error', () => { if (video.getAttribute('src')) fail(video.error); });
    v('ended', () => { if (!audio.paused && want()) { video.currentTime = 0; const p = video.play(); if (p && p.catch) p.catch(fail); } });
    v('play', render); v('pause', render);
    document.addEventListener('visibilitychange', reconcile);
    render();
  };
})();
