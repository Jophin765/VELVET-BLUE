/* Animated Velvet Room background. Never blocks the page: the video source is attached after the window
   has loaded. Pauses when the tab is hidden or Now Playing covers it; honours reduced motion. */
(function () {
  'use strict';
  const v = document.getElementById('bgvideo');
  if (!v) return;
  const root = document.documentElement;
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let started = false, covered = false;

  const allowed = () => {
    const d = root.dataset;
    return d.intensity !== 'off' && !(d.motion === 'on' || (d.motion === 'system' && mq.matches));
  };
  const play = () => {
    if (!started || covered || document.hidden || !allowed()) return;
    v.muted = true;
    const p = v.play();
    if (p && p.catch) p.catch(() => { /* autoplay refused: the poster frame simply stays */ });
  };
  const start = () => {
    if (started || !allowed()) return;
    started = true;
    try { if (localStorage.getItem('vb-bg-still') === '1') { root.classList.add('bg-still'); return; } } catch (e) { /* ignore */ }
    v.muted = true;
    const lite = (() => { try { return localStorage.getItem('vb-bg-lite') === '1'; } catch (e) { return false; } })();
    v.src = (lite && v.dataset.srcLite) || v.dataset.src;
    play();
    if (v.dataset.srcLite) watchDecode(lite ? 'lite' : 'full');
  };
  // Decode watchdog. The 4K source is ALWAYS the default. If this computer cannot decode it smoothly (>20% of frames
  // dropped over ~6 s of real playback) it switches once to the optional 1080p copy, and if even that drops >35% of
  // frames it freezes on the poster instead of starving the interface of CPU. Each decision is remembered in
  // localStorage ("vb-bg-lite" = 1080p copy, "vb-bg-still" = poster only); clear them to retry the 4K video.
  function watchDecode(stage) {
    let checks = 0, t0 = 0, d0 = 0;
    const id = setInterval(() => {
      if (document.hidden || covered || v.paused || !v.getVideoPlaybackQuality) return;
      const q = v.getVideoPlaybackQuality();
      if (!t0) { t0 = q.totalVideoFrames; d0 = q.droppedVideoFrames; return; }
      if (++checks < 3) return;
      clearInterval(id);
      const total = q.totalVideoFrames - t0, dropped = q.droppedVideoFrames - d0;
      const limit = stage === 'full' ? 0.2 : 0.35;
      if (total > 40 && dropped / total <= limit) return;
      if (total <= 40 && stage !== 'full') return;
      if (stage === 'full' && v.dataset.srcLite) {
        const at = v.currentTime;
        try { localStorage.setItem('vb-bg-lite', '1'); } catch (e) { /* private mode */ }
        v.src = v.dataset.srcLite; v.currentTime = at; play(); watchDecode('lite');
      } else {
        try { localStorage.setItem('vb-bg-still', '1'); } catch (e) { /* private mode */ }
        v.pause(); root.classList.add('bg-still');
      }
    }, 2000);
  }
  v.addEventListener('error', () => { root.classList.add('bg-failed'); started = false; });   // poster stays; app unaffected
  document.addEventListener('visibilitychange', () => { document.hidden ? v.pause() : play(); });

  window.VBBackground = {
    pause() { covered = true; v.pause(); },
    resume() { covered = false; play(); },
    refresh() { if (!allowed()) v.pause(); else { start(); play(); } },
    get playing() { return started && !v.paused; },
  };
  const go = () => setTimeout(start, 150);
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
})();
