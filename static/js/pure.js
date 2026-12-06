/* Pure, DOM-free logic (queue model, lyric sync, time format). Unit-tested with `node --test tests/js`. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VBPure = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function shuffled(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /* Queue identity is the database track id, never the title or artist: two different songs may share a title. */
  function trackKey(item) {
    if (!item) return '';
    const id = Number(item.id);
    return Number.isInteger(id) && id > 0 ? 'id:' + id : '';
  }
  function sameTrack(a, b) {
    if (!a || !b) return false;
    const ka = trackKey(a);
    return ka ? ka === trackKey(b) : a === b;
  }
  function indexOfTrack(list, item) {
    for (let i = 0; i < list.length; i++) if (sameTrack(list[i], item)) return i;
    return -1;
  }
  /* First occurrence of each track id; items without a usable id cannot be compared and are all kept. */
  function uniqueTracks(list) {
    const seen = new Set(), out = [];
    for (const item of list) {
      const k = trackKey(item);
      if (k) { if (seen.has(k)) continue; seen.add(k); }
      out.push(item);
    }
    return out;
  }

  /* items stay in their original order; `order` is the play order (a permutation of item indices);
     `pos` is the position inside `order`. */
  class QueueModel {
    constructor(rng) {
      this.rng = rng || Math.random;
      this.shuffle = false;
      this.repeat = 'off'; // off | all | one
      this._reset();
    }
    _reset() { this.items = []; this.order = []; this.pos = -1; }
    get length() { return this.items.length; }
    get index() { return this.pos < 0 ? -1 : this.order[this.pos]; }
    current() { return this.pos < 0 ? null : (this.items[this.order[this.pos]] || null); }
    ordered() { return this.order.map(i => this.items[i]); }

    _build(first) {
      const idx = this.items.map((_, i) => i);
      if (!this.shuffle) { this.order = idx; this.pos = first; return; }
      this.order = [first].concat(shuffled(idx.filter(i => i !== first), this.rng));
      this.pos = 0;
    }
    setQueue(items, start) {
      const src = Array.isArray(items) ? items : [];
      const s = Math.min(Math.max(start | 0, 0), Math.max(0, src.length - 1));
      const want = src[s] || null;
      this.items = uniqueTracks(src);                 // one entry per track id, in their first-seen order
      if (!this.items.length) { this._reset(); return null; }
      const at = want ? indexOfTrack(this.items, want) : -1;   // a repeated request still starts on that song
      this._build(Math.min(at >= 0 ? at : s, this.items.length - 1));
      return this.current();
    }
    _rewrap() {
      const prev = this.index, idx = this.items.map((_, i) => i);
      let o = this.shuffle ? shuffled(idx, this.rng) : idx;
      if (this.shuffle && o.length > 1 && o[0] === prev) {
        const j = 1 + Math.floor(this.rng() * (o.length - 1));
        [o[0], o[j]] = [o[j], o[0]];
      }
      this.order = o; this.pos = 0;
    }
    next(auto) {
      if (!this.items.length) return null;
      if (auto && this.repeat === 'one') return this.current();
      if (this.pos < this.order.length - 1) { this.pos++; return this.current(); }
      if (this.repeat === 'all') { this._rewrap(); return this.current(); }
      return null;
    }
    prev() {
      if (!this.items.length) return null;
      if (this.pos > 0) { this.pos--; return this.current(); }
      if (this.repeat === 'all') { this.pos = this.order.length - 1; return this.current(); }
      return this.current();
    }
    jumpToPos(p) {
      if (p < 0 || p >= this.order.length) return null;
      this.pos = p; return this.current();
    }
    /* Reorder the visible/playback sequence without changing the underlying item
       indices. Keeping the current item index stable means the song already
       playing never changes as a side effect of moving another queue row. */
    moveAtPos(from, to) {
      const n = this.order.length;
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= n || to < 0 || to >= n)
        return { moved: false, from, to, current: this.current() };
      if (from === to) return { moved: false, from, to, current: this.current() };

      const currentItemIndex = this.index;
      const [itemIndex] = this.order.splice(from, 1);
      this.order.splice(to, 0, itemIndex);
      this.pos = currentItemIndex < 0 ? -1 : this.order.indexOf(currentItemIndex);
      return { moved: true, from, to, current: this.current() };
    }
    moveUp(p) { return this.moveAtPos(p, p - 1); }
    moveDown(p) { return this.moveAtPos(p, p + 1); }
    moveToUpcomingStart(p) {
      if (!Number.isInteger(p) || p < 0 || p >= this.order.length || p === this.pos || this.pos < 0)
        return { moved: false, from: p, to: p, current: this.current() };
      // If the item is before the current song, inserting at the old current
      // position places it immediately after the current song after removal.
      return this.moveAtPos(p, p < this.pos ? this.pos : this.pos + 1);
    }
    moveToEnd(p) { return this.moveAtPos(p, this.order.length - 1); }
    hasTrack(item) { return indexOfTrack(this.items, item) >= 0; }
    enqueueNext(item) {
      if (!this.items.length) return this.setQueue([item], 0);
      if (this.hasTrack(item)) return this.current();   // already queued: keep that occurrence where it is
      const at = this.index + 1;
      this.items.splice(at, 0, item);
      this.order = this.order.map(v => (v >= at ? v + 1 : v));
      this.order.splice(this.pos + 1, 0, at);
      return this.current();
    }
    /* Play Next: the track belongs at the first upcoming position. A track already in the queue is MOVED there
       (never duplicated, never refused); one already in that position stays put. The playing song is untouched. */
    playNext(item) {
      if (!this.items.length) return this.setQueue([item], 0);
      const at = indexOfTrack(this.items, item);
      if (at < 0) return this.enqueueNext(item);       // not queued: a plain insert after the current song
      const curItem = this.index;
      if (at === curItem) return this.current();       // it is the song playing: no upcoming copy
      const from = this.order.indexOf(at);
      if (from === this.pos + 1) return this.current();   // already next: nothing to move
      const pos = this.pos;
      this.order.splice(from, 1);
      // After the removal an entry from before the current song shifts it down one place, so the old pos is
      // exactly the position right after it; an entry from later goes to pos + 1.
      this.order.splice(from <= pos ? pos : pos + 1, 0, at);
      this.pos = curItem >= 0 ? this.order.indexOf(curItem) : 0;
      return this.current();
    }
    enqueueEnd(item) {
      if (!this.items.length) return this.setQueue([item], 0);
      if (this.hasTrack(item)) return this.current();   // already queued: no second entry
      this.items.push(item);
      this.order.push(this.items.length - 1);
      return this.current();
    }
    removeAtPos(p) {
      if (p < 0 || p >= this.order.length) return { removedCurrent: false, current: this.current() };
      const itemIdx = this.order[p];
      this.items.splice(itemIdx, 1);
      this.order.splice(p, 1);
      this.order = this.order.map(v => (v > itemIdx ? v - 1 : v));
      let removedCurrent = false;
      if (p < this.pos) this.pos--;
      else if (p === this.pos) { removedCurrent = true; if (this.pos >= this.order.length) this.pos = this.order.length - 1; }
      if (!this.items.length) this._reset();
      return { removedCurrent, current: this.current() };
    }
    /* Drop the items the caller rejects (deleted songs, unreadable files) while keeping the play order of the rest.
       `keepFn(item)` returns true to keep. The current song stays current when it survives; otherwise the next
       surviving song in play order takes over, then the previous one, then the queue empties. */
    keep(keepFn) {
      const n = this.items.length;
      if (!n) return { removed: 0, current: null, currentRemoved: false };
      const kept = [], remap = new Map();
      for (let i = 0; i < n; i++) {
        let ok = false;
        try { ok = !!keepFn(this.items[i], i); } catch (e) { ok = false; }
        if (!ok) continue;
        remap.set(i, kept.length);
        kept.push(this.items[i]);
      }
      const removed = n - kept.length;
      const oldCurrent = this.index;
      if (!kept.length) { this._reset(); return { removed, current: null, currentRemoved: oldCurrent >= 0 }; }
      const order = [];
      for (const itemIndex of this.order) if (remap.has(itemIndex)) order.push(remap.get(itemIndex));
      for (let i = 0; i < kept.length; i++) if (order.indexOf(i) === -1) order.push(i);   // never lose a survivor

      let pos = -1;
      if (oldCurrent >= 0 && remap.has(oldCurrent)) pos = order.indexOf(remap.get(oldCurrent));
      else {
        for (let p = Math.max(0, this.pos); p < this.order.length && pos < 0; p++) {
          if (remap.has(this.order[p])) pos = order.indexOf(remap.get(this.order[p]));
        }
        for (let p = Math.min(this.pos - 1, this.order.length - 1); p >= 0 && pos < 0; p--) {
          if (remap.has(this.order[p])) pos = order.indexOf(remap.get(this.order[p]));
        }
        if (pos < 0) pos = 0;
      }
      this.items = kept; this.order = order; this.pos = Math.max(0, Math.min(pos, order.length - 1));
      return { removed, current: this.current(), currentRemoved: oldCurrent >= 0 && !remap.has(oldCurrent) };
    }
    /* Collapse repeated track ids, keeping the first occurrence of each and the order of everything that stays.
       The song that was playing stays current (its id survives, even when the entry itself was a repeat). */
    dedupe() {
      const n = this.items.length;
      if (!n) return 0;
      const seen = new Set(), kept = [], remap = new Map();
      for (let i = 0; i < n; i++) {
        const k = trackKey(this.items[i]);
        if (k && seen.has(k)) continue;
        if (k) seen.add(k);
        remap.set(i, kept.length);
        kept.push(this.items[i]);
      }
      const removed = n - kept.length;
      if (!removed) return 0;
      const cur = this.index >= 0 ? this.items[this.index] : null;
      const order = [];
      for (const itemIndex of this.order) {
        if (!remap.has(itemIndex)) continue;
        const mapped = remap.get(itemIndex);
        if (order.indexOf(mapped) === -1) order.push(mapped);
      }
      for (let i = 0; i < kept.length; i++) if (order.indexOf(i) === -1) order.push(i);   // never lose a survivor
      const at = cur ? indexOfTrack(kept, cur) : -1;
      const pos = at >= 0 ? order.indexOf(at) : Math.min(Math.max(this.pos, 0), order.length - 1);
      this.items = kept; this.order = order; this.pos = Math.max(0, pos);
      return removed;
    }
    clearUpcoming() {
      const cur = this.current();
      if (!cur) return;
      this.items = [cur]; this.order = [0]; this.pos = 0;
    }
    toggleShuffle() {
      this.shuffle = !this.shuffle;
      const cur = this.index;
      if (cur >= 0) this._build(cur);
      return this.shuffle;
    }
    cycleRepeat() {
      this.repeat = ({ off: 'all', all: 'one', one: 'off' })[this.repeat] || 'off';
      return this.repeat;
    }
    snapshot() {
      return { items: this.items, order: this.order, pos: this.pos, shuffle: this.shuffle, repeat: this.repeat };
    }
    restore(s) {
      try {
        if (!s || !Array.isArray(s.items) || !Array.isArray(s.order)) return false;
        const n = s.items.length;
        const ok = s.order.length === n && new Set(s.order).size === n && s.order.every(i => Number.isInteger(i) && i >= 0 && i < n);
        if (!n || !ok || !(s.pos >= 0 && s.pos < n)) return false;
        this.items = s.items; this.order = s.order; this.pos = s.pos;
        this.shuffle = !!s.shuffle;
        this.repeat = ['off', 'all', 'one'].includes(s.repeat) ? s.repeat : 'off';
        this.dedupe();            // a queue saved before duplicate prevention still restores clean
        return true;
      } catch (e) { return false; }
    }
  }

  /* Index of the last lyric line whose time <= t (lines sorted by .t), or -1. */
  function activeLineIndex(lines, t) {
    let lo = 0, hi = lines.length - 1, ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lines[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
             : m + ':' + String(s).padStart(2, '0');
  }

  return { QueueModel, activeLineIndex, formatTime, shuffled };
});
