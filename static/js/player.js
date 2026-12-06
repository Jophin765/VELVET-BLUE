/* The single shared playback engine. One <audio> element for the whole app. */
(function () {
  'use strict';
  const { QueueModel } = VBPure;

  class Engine {
    constructor(audio) {
      this.audio = audio;
      this.q = new QueueModel();
      this.handlers = {};
      this.hooks = { beforePlay: null };
      this.recorded = false;
      this.errStreak = 0;
      this.dir = 1;
      this.loadedId = null;
      this.key = 'vb.state.' + (VB.user ? VB.user.id : 'anon');
      this._saveAt = 0;
      this._flushTimer = 0;
      this._savedJson = '';
      this._saving = false;
      this._dirty = false;
      audio.preload = 'metadata';
      audio.crossOrigin = 'anonymous';   // required for Web Audio on redirected object-storage URLs (same-origin unaffected)
      audio.volume = Math.min(1, Math.max(0, (VB.settings.volume != null ? VB.settings.volume : 70) / 100));
      const on = (e, f) => audio.addEventListener(e, f);
      on('play', () => this.emit('state'));
      on('pause', () => { this.emit('state'); this.persist(true); });
      on('playing', () => { this.errStreak = 0; this.emit('state'); });
      on('ended', () => this._ended());
      on('timeupdate', () => this._tick());
      on('loadedmetadata', () => this.emit('time'));
      on('durationchange', () => this.emit('time'));
      on('error', () => this._error());
      on('volumechange', () => this.emit('volume'));
      this._mediaSession();
      // Every way the window can go away flushes synchronously (localStorage is synchronous, so it lands).
      window.addEventListener('pagehide', () => this.persist(true));
      window.addEventListener('beforeunload', () => this.persist(true));
      document.addEventListener('visibilitychange', () => { if (document.hidden) this.persist(true); });
    }

    on(evt, fn) { (this.handlers[evt] = this.handlers[evt] || []).push(fn); }
    emit(evt, data) { (this.handlers[evt] || []).forEach(f => { try { f(data); } catch (e) { console.error(e); } }); }
    get track() { return this.q.current(); }
    get playing() { return !this.audio.paused && !this.audio.ended; }
    get duration() { const d = this.audio.duration; return isFinite(d) && d > 0 ? d : (this.track ? this.track.duration : 0) || 0; }

    load(track, opts) {
      const o = Object.assign({ autoplay: true, startAt: 0 }, opts || {});
      const a = this.audio;
      this.recorded = false;
      this.loadedId = track ? track.id : null;     // id of what the <audio> element actually holds
      if (!track) {
        a.pause(); a.removeAttribute('src'); a.load();
        this.emit('track', null); this.emit('queue'); this.emit('state'); this.persist(true);
        return Promise.resolve();
      }
      a.src = track.src;
      if (o.startAt > 0) {
        a.addEventListener('loadedmetadata', () => { try { a.currentTime = o.startAt; } catch (e) { /* ignore */ } }, { once: true });
      }
      this.emit('track', track); this.emit('queue'); this.emit('time');
      this.persist(true);
      return o.autoplay ? this.play() : (this.emit('state'), Promise.resolve());
    }

    async play() {
      if (!this.track) return;
      try {
        if (this.hooks.beforePlay) this.hooks.beforePlay();
        await this.audio.play();
      } catch (e) {
        if (e && e.name === 'NotAllowedError') VB.toast('Press play to start playback.');
        else if (e && e.name !== 'AbortError') console.warn('play() failed', e);
      }
    }
    pause() { this.audio.pause(); }
    toggle() { if (!this.track) return; this.playing ? this.pause() : this.play(); }
    seek(t) {
      if (!isFinite(t)) return;
      const d = this.duration;
      this.audio.currentTime = Math.max(0, d ? Math.min(t, d) : t);
      this.emit('time');
    }
    seekFraction(f) { this.seek(f * this.duration); }

    _goto(track, dir) {
      this.dir = dir;
      if (track && track.id === this.loadedId && this.audio.getAttribute('src')) { this.seek(0); return this.play(); }
      return this.load(track, { autoplay: true });
    }
    next(auto) {
      const n = this.q.next(!!auto);
      if (n) return this._goto(n, 1);
      if (auto) { this.audio.pause(); this.audio.currentTime = 0; this.emit('state'); this.emit('time'); }
    }
    prev() {
      if (this.audio.currentTime > 3) { this.seek(0); return; }
      const p = this.q.prev();
      if (p) this._goto(p, -1);
    }
    playList(tracks, index, shuffle) {
      if (!tracks || !tracks.length) return;
      if (typeof shuffle === 'boolean') this.q.shuffle = shuffle;
      const t = this.q.setQueue(tracks, index || 0);
      this.dir = 1;
      this.emit('mode');
      return this.load(t, { autoplay: true });
    }
    shuffleAll(tracks) {
      if (!tracks || !tracks.length) return;
      return this.playList(tracks, Math.floor(Math.random() * tracks.length), true);
    }
    /* Play Next moves an already queued track to the first upcoming position and inserts a new one there; it is
       not the same thing as Add to queue, which never adds a second copy of a track. */
    enqueueNext(t) {
      if (!t) return;
      if (!this.q.length) { this.playList([t], 0); return; }
      const before = this.q.order.join(',') + '/' + this.q.items.length;
      this.q.playNext(t);
      if (this.q.order.join(',') + '/' + this.q.items.length === before) return;   // already next: nothing to report
      this.emit('queue'); this.persist(true);
      VB.toast('Playing next: ' + t.title);
    }
    enqueueEnd(t) { this._enqueue(t, 'enqueueEnd', 'Added to queue: '); }
    _enqueue(t, fn, msg) {
      if (!t) return;
      if (!this.q.length) { this.playList([t], 0); return; }
      if (this.q.hasTrack(t)) { VB.toast('Already in the queue: ' + t.title); return; }   // one entry per track
      this.q[fn](t);
      this.emit('queue'); this.persist(true);
      VB.toast(msg + t.title);
    }
    jumpPos(p) { const t = this.q.jumpToPos(p); if (t) { this.dir = 1; this.load(t, { autoplay: true }); } }
    reorderAt(from, to) {
      const result = this.q.moveAtPos(from, to);
      if (result.moved) { this.emit('queue'); this.persist(true); }
      return result.moved;
    }
    moveQueueItem(p, direction) {
      const methods = { up: 'moveUp', down: 'moveDown', top: 'moveToUpcomingStart', bottom: 'moveToEnd' };
      const method = methods[direction];
      if (!method || typeof this.q[method] !== 'function') return false;
      const result = this.q[method](p);
      if (result.moved) { this.emit('queue'); this.persist(true); }
      return result.moved;
    }
    removeAt(p) {
      const wasPlaying = this.playing;
      const r = this.q.removeAtPos(p);
      if (r.removedCurrent) this.load(r.current, { autoplay: wasPlaying && !!r.current });
      else { this.emit('queue'); this.persist(true); }
    }
    clearUpcoming() { this.q.clearUpcoming(); this.emit('queue'); this.persist(true); }
    toggleShuffle() { this.q.toggleShuffle(); this.emit('mode'); this.emit('queue'); this.persist(true); }
    cycleRepeat() { this.q.cycleRepeat(); this.emit('mode'); this.persist(true); }
    setVolume(v) {
      this.audio.volume = Math.min(1, Math.max(0, v));
      if (this.audio.volume > 0) this.audio.muted = false;
      this.persist(true);
    }
    toggleMute() { this.audio.muted = !this.audio.muted; }

    _ended() {
      if (this.q.repeat === 'one') {
        // Repeat One: loop the current track indefinitely until the user manually
        // presses Next, Previous, or switches the repeat mode.
        this.audio.currentTime = 0;
        this.play();
        return;
      }
      this.next(true);
    }
    _error() {
      if (!this.audio.getAttribute('src')) return;
      const t = this.track;
      this.errStreak++;
      VB.toast('Could not play “' + (t ? t.title : 'this track') + '”.', 'error');
      if (this.q.length > 1 && this.errStreak < Math.min(this.q.length, 5)) setTimeout(() => this.next(true), 700);
      else { this.audio.pause(); this.emit('state'); }
    }
    _tick() {
      const a = this.audio;
      this.emit('time');
      if (!this.recorded && this.track && a.currentTime >= Math.min(10, (this.duration || 20) * 0.5)) {
        this.recorded = true;
        const played = this.track;
        if (VB.urls.history) {
          VB.api(VB.urls.history, { track_id: played.id })
            .then(() => this.emit('history', played))     // only after the server stored it
            .catch(() => {});
        }
      }
      this.persist(false);
      this._position();
    }

    /* Queue + position persistence.
     * A forced save (queue edit, pause, page hide) writes synchronously right away, so reordering and closing the
     * app immediately cannot lose the new order. Unforced saves (the position while playing) are throttled to one
     * write every 5 s through a single trailing timer; starting a forced save cancels that timer, and a re-entrant
     * call is folded into one follow-up write, so the same state is never written twice. The payload is built at
     * write time, so a late timer can never resurrect an older queue. */
    persist(force) {
      if (force) { this._flush(); return; }
      if (this._flushTimer) return;                       // one pending write, never a queue of them
      const wait = 5000 - (Date.now() - this._saveAt);
      if (wait > 0) this._flushTimer = setTimeout(() => { this._flushTimer = 0; this._flush(); }, wait);
    }
    _flush() {
      if (this._flushTimer) { clearTimeout(this._flushTimer); this._flushTimer = 0; }
      if (this._saving) { this._dirty = true; return; }    // never re-enter a save
      this._saving = true;
      try {
        const json = JSON.stringify({
          q: this.q.snapshot(), t: this.audio.currentTime || 0, v: this.audio.volume, m: this.audio.muted });
        if (json !== this._savedJson) { localStorage.setItem(this.key, json); this._savedJson = json; }
        this._saveAt = Date.now();
      } catch (e) { /* storage full or blocked: playback is unaffected */ }
      this._saving = false;
      if (this._dirty) { this._dirty = false; this._flush(); }
    }
    /* Restore the locally saved queue, then validate it against the library BEFORE anything is loaded.
     * A queue saved in an older session can name songs that were deleted, or songs whose audio file has gone;
     * loading the current one blindly fires a stream request that 404s and stops playback. The bad entries are
     * dropped, the order of the rest is kept, and the cleaned queue is written back. */
    async restore() {
      try {
        const s = JSON.parse(localStorage.getItem(this.key) || 'null');
        if (!s || !s.q || !this.q.restore(s.q)) return false;
        if (typeof s.v === 'number') this.audio.volume = Math.min(1, Math.max(0, s.v));
        this.audio.muted = !!s.m;
        this.emit('mode');
        const saved = s.q.items.length;
        await this._dropUnavailable();
        const cur = this.q.current();
        this.load(cur, { autoplay: false, startAt: cur ? (s.t || 0) : 0 });
        this._savedJson = JSON.stringify({ q: this.q.snapshot(), t: cur ? (s.t || 0) : 0, v: this.audio.volume, m: this.audio.muted });
        // Duplicates (or songs the server no longer has) were dropped on the way in: write the cleaned queue back
        // now, so the next start does not have to clean the same saved state again.
        if (this.q.length < saved) { this._savedJson = ''; this._flush(); }
        return true;
      } catch (e) { return false; }              // corrupt state: start with an empty queue, never crash
    }

    /* One request, before the first stream: which restored ids are gone? A failed check keeps the queue as it is
     * (being offline must not wipe it) and only ids the server explicitly reports are ever removed. */
    async _dropUnavailable() {
      const items = this.q.items;
      if (!items.length) return;
      const ids = Array.from(new Set(items.map(t => { const id = t ? Number(t.id) : 0; return Number.isInteger(id) && id > 0 ? id : 0; })
        .filter(id => id > 0)));
      const url = VB.urls && VB.urls.queueCheck;
      if (!ids.length || !url) return;
      let verdict = null;
      try { verdict = await VB.api(url, { ids }, 'POST'); } catch (e) { return; }
      if (!verdict) return;
      const missing = new Set((verdict.missing || []).map(Number));
      const unknown = new Set((verdict.unknown || []).map(Number));
      if (!missing.size && !unknown.size) return;
      const before = this.q.length;
      let deleted = 0, gone = 0;
      this.q.keep(item => {
        const id = item ? Number(item.id) : 0;
        if (missing.has(id)) { gone++; return false; }
        if (unknown.has(id)) { deleted++; return false; }
        return true;
      });
      if (this.q.length === before) return;
      this.emit('queue');
      if (deleted) VB.toast(deleted + ' queued track' + (deleted === 1 ? ' is' : 's are') + ' no longer in your library — removed.');
      if (gone) VB.toast(gone + ' queued track' + (gone === 1 ? ' has' : 's have') + ' a missing audio file — removed.', 'error');
      this.persist(true);
    }

    _mediaSession() {
      if (!('mediaSession' in navigator)) return;
      const ms = navigator.mediaSession, a = this.audio;
      const set = (act, fn) => { try { ms.setActionHandler(act, fn); } catch (e) { /* unsupported action */ } };
      set('play', () => this.play());
      set('pause', () => this.pause());
      set('previoustrack', () => this.prev());
      set('nexttrack', () => this.next());
      set('seekbackward', d => this.seek(a.currentTime - ((d && d.seekOffset) || 10)));
      set('seekforward', d => this.seek(a.currentTime + ((d && d.seekOffset) || 10)));
      set('seekto', d => { if (d && d.seekTime != null) this.seek(d.seekTime); });
      this.on('track', t => {
        if (!t || typeof MediaMetadata === 'undefined') return;
        const src = new URL(t.art, location.href).href;
        ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album || '',
          artwork: [{ src, sizes: '512x512', type: /\.svg$/.test(t.art) ? 'image/svg+xml' : 'image/jpeg' }] });
      });
      this.on('state', () => { ms.playbackState = this.track ? (this.playing ? 'playing' : 'paused') : 'none'; });
    }
    _position() {
      if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
      const now = Date.now();
      if (this._posAt && now - this._posAt < 1000) return;
      this._posAt = now;
      const d = this.audio.duration;
      if (!isFinite(d) || d <= 0) return;
      try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: this.audio.playbackRate || 1, position: Math.min(this.audio.currentTime, d) }); } catch (e) { /* ignore */ }
    }
  }
  window.VBEngine = Engine;
})();
