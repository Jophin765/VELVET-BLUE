/* Listening tracker - records what you actually listened to, using the SHARED audio element as the only source of truth.
 *
 * Time is measured from the audio's own media clock (audio.currentTime), never from setInterval, so a throttled background
 * tab cannot inflate it. On every `timeupdate` we add the media-clock advance since the last one ONLY when it is consistent
 * with real elapsed time (a seek makes the clock jump much more than the wall clock did, so that jump is ignored). Pause,
 * buffering ("waiting"), seeking and errors stop the accumulation; resuming re-baselines it.
 *
 * One session = one continuous playback instance of one song (uid generated here). It is created when playback really
 * starts ("playing"), flushed every 15 s and on pause, finalised on track change / ended / error, and sent with
 * sendBeacon when the tab closes or refreshes, so nothing is lost and a refresh never leaves two open sessions: the
 * server stores the highest value it has seen for a uid (idempotent) and drops sessions shorter than HISTORY_MIN_SECONDS.
 */
(function () {
  'use strict';
  const T = window.VBTracker = { sessions: 0, last: null };
  const FLUSH_MS = 15000, SLACK = 0.6;
  let audio, engine, urls, cur = null, timer = 0;

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const now = () => performance.now();

  function send(path, data, beacon) {
    try {
      if (beacon && navigator.sendBeacon) {
        const f = new FormData(); Object.keys(data).forEach(k => f.append(k, data[k])); f.append('csrfmiddlewaretoken', VB.csrf());
        if (navigator.sendBeacon(path, f)) return;
      }
      fetch(path, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-CSRFToken': VB.csrf() }, body: JSON.stringify(data) }).catch(() => {});
    } catch (e) { /* tracking must never break playback */ }
  }

  function accumulate() {
    if (!cur || cur.lastT == null || audio.paused || cur.seeking) return;
    const t = audio.currentTime, w = (now() - cur.lastWall) / 1000, d = t - cur.lastT;
    if (d > 0 && d <= w * (audio.playbackRate || 1) + SLACK) cur.listened += d;       // seeks / loops are not listening
    cur.lastT = t; cur.lastWall = now();
  }
  function snapshot(final, completed) {
    return { uid: cur.uid, listened_ms: Math.round(cur.listened * 1000), position_s: Math.round(audio.currentTime), final: final ? 1 : 0, completed: completed ? 1 : 0 };
  }
  function flush(beacon) {
    if (!cur) return;
    accumulate();
    if (cur.started) send(urls.update, snapshot(false, false), beacon);
  }
  function finalize(completed, beacon) {
    if (!cur) return;
    accumulate();
    const c = cur; cur = null; clearInterval(timer);
    if (c.started) send(urls.update, { uid: c.uid, listened_ms: Math.round(c.listened * 1000), position_s: Math.round(audio.currentTime), final: 1, completed: completed ? 1 : 0 }, beacon);
    T.last = { uid: c.uid, listened: c.listened };
  }
  function begin() {
    const tr = engine.track;
    if (!tr || !tr.id) return;
    cur = { uid: uuid(), trackId: tr.id, listened: 0, lastT: audio.currentTime, lastWall: now(), started: false, seeking: false };
    send(urls.start, { uid: cur.uid, track_id: tr.id });
    cur.started = true; T.sessions++;
    clearInterval(timer); timer = setInterval(() => { if (!audio.paused) flush(false); }, FLUSH_MS);
  }

  T.init = function (eng) {
    engine = eng; audio = eng.audio; urls = (VB.urls && VB.urls.listening) || null;
    if (!urls || T.ready) return;
    T.ready = true;
    const on = (e, f) => audio.addEventListener(e, f);
    // a different track (or the same one restarted by the queue) always closes the previous session first
    engine.on('track', () => { if (cur && audio.ended) finalize(true); else if (cur && cur.trackId !== (engine.track && engine.track.id)) finalize(false); else if (cur && audio.currentTime < 1 && cur.listened > 1) finalize(false); });
    on('playing', () => {
      if (!cur) begin();
      else { cur.lastT = audio.currentTime; cur.lastWall = now(); cur.seeking = false; }
    });
    on('timeupdate', accumulate);
    on('pause', () => { if (!cur) return; accumulate(); cur.lastT = null; flush(false); });
    on('waiting', () => { if (!cur) return; accumulate(); cur.lastT = null; });
    on('seeking', () => { if (!cur) return; accumulate(); cur.seeking = true; cur.lastT = null; });
    on('seeked', () => { if (!cur) return; cur.seeking = false; if (!audio.paused) { cur.lastT = audio.currentTime; cur.lastWall = now(); } });
    // capture phase: the engine's own 'ended' handler (registered earlier) immediately loads the NEXT track, which would otherwise
    // close this session as "not completed" before we see that it played to the end
    audio.addEventListener('ended', () => finalize(true), true);
    on('error', () => finalize(false));
    on('emptied', () => { if (cur) finalize(false); });          // the audio source was replaced
    window.addEventListener('pagehide', () => { if (cur) { accumulate(); send(urls.update, snapshot(false, false), true); } });
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(true); });
  };
})();
