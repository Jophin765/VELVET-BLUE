/* VELVET BLUE — hidden Home double-click clip (Easter egg).
 *
 * The clip is the single fixed file static/video/velvet-easter-egg.mp4. That is the only source this overlay ever
 * plays: there is no file picker, no setting and no way to substitute another video.
 *
 * If that bundled file is not available (a public build never ships it) the overlay simply reports that the clip is
 * unavailable and closes as usual. It never asks for a file and never looks for another source.
 *
 * Rules: at most 100 s, no loop, click anywhere / Escape closes, one overlay only, and the triggering double-click
 * can never cancel the overlay it just opened. The music is never paused or restarted: while the clip plays the song
 * is ducked to a quarter of its current volume, and the exact value is put back when the overlay closes (also on page
 * hide, so a crash cannot persist it). The clip itself is never muted, so the easter egg is actually audible.
 * The clip is never preloaded or requested while the overlay is closed.
 */
(function () {
  'use strict';
  const MAX_SECONDS = 100;
  const RELEASE_DELAY = 280;          // ms a click must be older than to count as an outside click
  const E = window.VBEgg = { open: false };
  let box = null, video = null, hint = null, note = null;
  let openedAt = 0, timer = 0, tick = 0, lastFocus = null, failing = false;
  let ducked = null;                  // { audio, volume, target } while the music is turned down

  const has = el => !!(el && el.isConnected);

  function ensure() {
    box = box || document.getElementById('velvet-egg');
    video = video || document.getElementById('velvet-egg-video');
    hint = hint || (box && box.querySelector('.egg__hint'));
    note = note || (box && box.querySelector('.egg__note'));
    return has(box) && has(video);
  }

  function say(text) { if (hint) hint.textContent = text; }

  /* Duck, do not pause: the shared <audio> element keeps playing (and its own state is untouched). */
  function duckMusic() {
    const eng = window.VB && VB.engine;
    const audio = eng && eng.audio;
    if (!audio || audio.paused || audio.ended) return false;
    const target = Math.max(0, Math.min(1, audio.volume * 0.25));
    if (Math.abs(target - audio.volume) < 0.001) return false;
    ducked = { audio, volume: audio.volume, target };
    try { audio.volume = target; } catch (e) { ducked = null; return false; }
    return true;
  }

  function unduckMusic() {
    if (!ducked) return;
    const { audio, volume, target } = ducked;
    ducked = null;
    try {
      // If the listener changed the volume during the clip, that choice wins over the value we saved.
      if (Math.abs(audio.volume - target) < 0.001) audio.volume = volume;
    } catch (e) { /* element gone */ }
  }

  function stopVideo() {
    if (!video) return;
    try { video.pause(); } catch (e) { /* ignore */ }
    video.removeAttribute('src');           // release the decoder + the file handle
    try { video.load(); } catch (e) { /* ignore */ }
  }

  /* The designated clip is missing or unplayable: say so and keep the overlay closable. Never a picker. */
  function unavailable() {
    stopVideo();
    if (video) video.hidden = true;
    if (note) note.hidden = false;
    say('Click anywhere or press Esc to close');
  }

  function play(src) {
    if (!video || !src) { unavailable(); return; }
    failing = false;
    if (note) note.hidden = true;
    video.hidden = false;
    video.loop = false;                       // never loop
    video.muted = false;                      // the clip is the point of the easter egg
    try { video.currentTime = 0; } catch (e) { /* no source yet */ }
    video.src = src;
    const p = video.play();                   // inside the click gesture, so autoplay is allowed
    if (p && p.catch) p.catch(err => { if (!err || err.name !== 'AbortError') fail(); });
  }

  function onOutsideClick(e) {
    if (Date.now() - openedAt < RELEASE_DELAY) { e.preventDefault(); return; }
    e.preventDefault();
    close(true);
  }

  function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();               // do not also close the drawer / Now Playing underneath
    close(true);
  }

  function fail() {
    if (failing) return;                        // a 404 fires both `error` and a rejected play()
    failing = true;
    unavailable();
  }

  function close(restoreFocus) {
    if (!E.open) return;
    E.open = false;
    clearTimeout(timer); clearInterval(tick); timer = tick = 0;
    unduckMusic();
    document.removeEventListener('keydown', onKey, true);
    document.documentElement.classList.remove('egg-open');
    if (box) {
      box.removeEventListener('click', onOutsideClick);
      box.hidden = true;
      box.setAttribute('aria-hidden', 'true');
    }
    if (video) {
      video.removeEventListener('error', onError);
      video.removeEventListener('ended', onEnded);
      stopVideo();
      video.hidden = false;                    // reset for the next activation
    }
    if (note) note.hidden = true;
    if (restoreFocus) {
      const back = has(lastFocus) ? lastFocus : document.getElementById('page');
      if (back && back.focus) back.focus({ preventScroll: true });
    }
    lastFocus = null;
  }

  function onError() { fail(); }
  function onEnded() { close(true); }

  E.open = false;
  E.isOpen = function () { return E.open; };
  E.openClip = function () {
    if (E.open || !ensure()) return false;

    const ducking = duckMusic();
    lastFocus = document.activeElement;
    E.open = true;
    failing = false;
    openedAt = Date.now();

    document.documentElement.classList.add('egg-open');
    box.hidden = false;
    box.setAttribute('aria-hidden', 'false');

    video.addEventListener('error', onError);
    video.addEventListener('ended', onEnded);
    box.addEventListener('click', onOutsideClick);
    document.addEventListener('keydown', onKey, true);

    const src = video.dataset.src;              // the designated clip, set by the server; nothing else is accepted
    if (src) {
      say(ducking
        ? 'Music keeps playing softly · click anywhere or press Esc to close'
        : 'Click anywhere or press Esc to close');
      play(src);
    } else {
      unavailable();
    }

    timer = setTimeout(() => close(true), MAX_SECONDS * 1000);
    tick = setInterval(() => { if (video.currentTime >= MAX_SECONDS) close(true); }, 250);
    return true;
  };
  E.close = close;

  // Capture phase: the player's own pagehide save runs on the bubble phase, so restoring the volume here happens
  // first and a closed/crashed app never remembers the ducked level.
  window.addEventListener('pagehide', unduckMusic, true);
  window.addEventListener('beforeunload', unduckMusic, true);
})();
