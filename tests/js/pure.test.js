const test = require('node:test');
const assert = require('node:assert/strict');
const { QueueModel, activeLineIndex, formatTime } = require('../../static/js/pure.js');

const mk = n => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
const ids = q => q.ordered().map(t => t.id);
function seeded(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

test('setQueue starts at index and plays in order', () => {
  const q = new QueueModel();
  assert.equal(q.setQueue(mk(5), 2).id, 3);
  assert.deepEqual(ids(q), [1, 2, 3, 4, 5]);
  assert.equal(q.next().id, 4); assert.equal(q.next().id, 5);
  assert.equal(q.next(), null);              // end, repeat off
  assert.equal(q.current().id, 5);
});

test('empty queue is safe', () => {
  const q = new QueueModel();
  assert.equal(q.next(), null); assert.equal(q.prev(), null); assert.equal(q.current(), null);
  assert.equal(q.setQueue([], 0), null);
  assert.equal(q.removeAtPos(0).current, null);
});

test('prev at start restarts, wraps with repeat all', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0);
  assert.equal(q.prev().id, 1);
  q.repeat = 'all'; assert.equal(q.prev().id, 3);
});

test('repeat all wraps; repeat one only on auto-advance', () => {
  const q = new QueueModel(); q.setQueue(mk(2), 1);
  q.repeat = 'all'; assert.equal(q.next(true).id, 1);
  q.repeat = 'one'; assert.equal(q.next(true).id, 1);   // stays
  assert.equal(q.next(false).id, 2);                    // manual skip still advances
  assert.equal(q.next(false), null);                    // end, manual, repeat one => no wrap
});

test('cycleRepeat order', () => {
  const q = new QueueModel();
  assert.deepEqual([q.cycleRepeat(), q.cycleRepeat(), q.cycleRepeat()], ['all', 'one', 'off']);
});

test('shuffle keeps current first and plays every track exactly once', () => {
  const q = new QueueModel(seeded(7)); q.shuffle = true;
  assert.equal(q.setQueue(mk(20), 4).id, 5);
  const seen = [q.current().id];
  for (let t; (t = q.next(true)); ) seen.push(t.id);
  assert.equal(seen.length, 20);
  assert.equal(new Set(seen).size, 20);
  assert.notDeepEqual(seen, mk(20).map(t => t.id));
});

test('shuffle repeat-all rewrap never repeats the finished track first', () => {
  for (let s = 1; s < 30; s++) {
    const q = new QueueModel(seeded(s)); q.shuffle = true; q.repeat = 'all'; q.setQueue(mk(6), 0);
    let last = q.current().id;
    for (let i = 0; i < 20; i++) { const t = q.next(true); assert.ok(t); if (i % 6 === 5) assert.notEqual(t.id, last); last = t.id; }
  }
});

test('toggleShuffle preserves current track and back', () => {
  const q = new QueueModel(seeded(3)); q.setQueue(mk(10), 6);
  q.toggleShuffle(); assert.equal(q.current().id, 7); assert.equal(q.pos, 0);
  q.toggleShuffle(); assert.equal(q.current().id, 7); assert.deepEqual(ids(q), mk(10).map(t => t.id));
  assert.equal(q.next().id, 8);
});

test('enqueueNext / enqueueEnd (sequential)', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0);
  q.enqueueNext({ id: 99 }); q.enqueueEnd({ id: 100 });
  assert.deepEqual(ids(q), [1, 99, 2, 3, 100]);
  assert.equal(q.next().id, 99); assert.equal(q.current().id, 99);
});

test('enqueue works while shuffled and keeps a valid permutation', () => {
  const q = new QueueModel(seeded(11)); q.shuffle = true; q.setQueue(mk(8), 2);
  q.next(); const cur = q.current().id;
  q.enqueueNext({ id: 50 }); q.enqueueEnd({ id: 60 });
  assert.equal(q.current().id, cur);
  assert.equal(q.next().id, 50);
  const all = ids(q); assert.equal(all.length, 10); assert.equal(new Set(all).size, 10);
  assert.equal(all[all.length - 1], 60);
});

test('enqueue into empty queue starts it', () => {
  const q = new QueueModel(); assert.equal(q.enqueueNext({ id: 1 }).id, 1); assert.equal(q.length, 1);
});

test('removeAtPos adjusts position', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 2);                  // cur = 3
  assert.deepEqual(q.removeAtPos(0), { removedCurrent: false, current: q.current() });
  assert.equal(q.current().id, 3);
  const r = q.removeAtPos(q.pos);                                   // remove current
  assert.equal(r.removedCurrent, true); assert.equal(r.current.id, 4);
  q.removeAtPos(q.order.length - 1);                                // remove last (5)
  const r2 = q.removeAtPos(q.pos);                                  // current is now last item (4)
  assert.equal(r2.removedCurrent, true); assert.equal(q.length, 1);
});

test('removing the only track resets', () => {
  const q = new QueueModel(); q.setQueue(mk(1), 0);
  const r = q.removeAtPos(0); assert.equal(r.current, null); assert.equal(q.length, 0); assert.equal(q.pos, -1);
});

test('clearUpcoming keeps only current', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 3); q.clearUpcoming();
  assert.deepEqual(ids(q), [4]); assert.equal(q.next(), null);
});

test('jumpToPos', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 0);
  assert.equal(q.jumpToPos(3).id, 4); assert.equal(q.jumpToPos(9), null); assert.equal(q.current().id, 4);
});

test('manual reorder changes playback order but preserves the currently playing track', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 2); // current id 3
  const result = q.moveAtPos(4, 0);
  assert.equal(result.moved, true);
  assert.deepEqual(ids(q), [5, 1, 2, 3, 4]);
  assert.equal(q.current().id, 3);
  assert.equal(q.pos, 3);
  assert.equal(q.next().id, 4);
});

test('move up/down/top-upcoming/bottom operate on playback positions', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 2); // [1,2,3*,4,5]
  assert.equal(q.moveUp(4).moved, true);
  assert.deepEqual(ids(q), [1, 2, 3, 5, 4]);
  assert.equal(q.moveDown(3).moved, true);
  assert.deepEqual(ids(q), [1, 2, 3, 4, 5]);
  assert.equal(q.moveToUpcomingStart(0).moved, true);
  assert.deepEqual(ids(q), [2, 3, 1, 4, 5]);
  assert.equal(q.current().id, 3);
  assert.equal(q.moveToUpcomingStart(1).moved, false); // current row cannot be moved to upcoming
  assert.equal(q.moveToEnd(2).moved, true);
  assert.deepEqual(ids(q), [2, 3, 4, 5, 1]);
  assert.equal(q.current().id, 3);
});

test('manual reorder works with shuffle and keeps a valid permutation/current track', () => {
  const q = new QueueModel(seeded(31)); q.shuffle = true; q.setQueue(mk(8), 4);
  q.next(); q.next();
  const current = q.current().id;
  const before = ids(q);
  assert.equal(q.moveAtPos(before.length - 1, q.pos + 1).moved, true);
  assert.equal(q.current().id, current);
  assert.equal(q.order.length, q.items.length);
  assert.equal(new Set(q.order).size, q.items.length);
  assert.deepEqual(q.order.slice().sort((a, b) => a - b), q.items.map((_, i) => i));
});

test('reordered queue survives snapshot/restore with current track and modes intact', () => {
  const q = new QueueModel(seeded(9)); q.shuffle = true; q.setQueue(mk(7), 3); q.next();
  const current = q.current().id;
  q.moveToEnd(0);
  const snap = JSON.parse(JSON.stringify(q.snapshot()));
  const restored = new QueueModel();
  assert.equal(restored.restore(snap), true);
  assert.deepEqual(ids(restored), ids(q));
  assert.equal(restored.current().id, current);
  assert.equal(restored.shuffle, true);
  assert.equal(restored.repeat, q.repeat);
});

test('reorder rejects invalid positions and safely handles a single item', () => {
  const q = new QueueModel(); q.setQueue(mk(1), 0);
  assert.equal(q.moveAtPos(0, 0).moved, false);
  assert.equal(q.moveAtPos(-1, 0).moved, false);
  assert.equal(q.moveAtPos(0, 1).moved, false);
  assert.equal(q.current().id, 1);
  q.setQueue([], 0);
  assert.equal(q.moveAtPos(0, 0).moved, false);
});

test('snapshot/restore round trip and rejects corrupt data', () => {
  const q = new QueueModel(seeded(5)); q.shuffle = true; q.repeat = 'all'; q.setQueue(mk(6), 3); q.next();
  const snap = JSON.parse(JSON.stringify(q.snapshot()));
  const r = new QueueModel(); assert.ok(r.restore(snap));
  assert.deepEqual(ids(r), ids(q)); assert.equal(r.current().id, q.current().id);
  assert.equal(r.shuffle, true); assert.equal(r.repeat, 'all');
  for (const bad of [null, {}, { items: [1], order: [0, 0], pos: 0 }, { items: [1, 2], order: [0, 5], pos: 0 }, { items: [1], order: [0], pos: 3 }, { items: [], order: [], pos: 0 }])
    assert.equal(new QueueModel().restore(bad), false);
});

test('setQueue keeps one entry per track id and still starts on the chosen song', () => {
  const q = new QueueModel();
  const baby = { id: 4, title: 'Baby By Me' }, sun = { id: 2, title: 'Sun Showers' };
  assert.equal(q.setQueue([baby, sun, baby, baby], 3).id, 4);   // the third copy resolves to the kept occurrence
  assert.deepEqual(ids(q), [4, 2]);
  assert.equal(q.current().id, 4);
  assert.equal(q.next().id, 2); assert.equal(q.next(), null);
});

test('different tracks with the same title are both kept (identity is the id)', () => {
  const q = new QueueModel();
  q.setQueue([{ id: 7, title: 'Intro' }, { id: 8, title: 'Intro' }, { id: 7, title: 'Intro' }], 0);
  assert.deepEqual(ids(q), [7, 8]);
  assert.deepEqual(q.ordered().map(t => t.title), ['Intro', 'Intro']);
});

test('enqueueNext / enqueueEnd never add a second copy of a queued track', () => {
  const q = new QueueModel(); q.setQueue([{ id: 1 }, { id: 2 }, { id: 3 }], 0);
  q.enqueueEnd({ id: 2 }); q.enqueueNext({ id: 1 }); q.enqueueEnd({ id: 3, title: 'a different object' });
  assert.deepEqual(ids(q), [1, 2, 3]);
  assert.equal(q.current().id, 1);                 // the current song is not restarted by a refused add
  assert.equal(q.hasTrack({ id: 3 }), true); assert.equal(q.hasTrack({ id: 9 }), false);
  q.enqueueNext({ id: 4 }); q.enqueueEnd({ id: 5 });
  assert.deepEqual(ids(q), [1, 4, 2, 3, 5]);
});

test('playNext moves a queued track to the first upcoming position', () => {
  const q = new QueueModel();
  q.setQueue(mk(5), 1);                     // [1, 2*, 3, 4, 5]
  q.playNext({ id: 4 });
  assert.deepEqual(ids(q), [1, 2, 4, 3, 5]);
  assert.equal(q.current().id, 2);           // the playing song and its position are untouched
  assert.equal(q.next().id, 4);
  assert.equal(q.items.length, 5);           // nothing was added
});

test('playNext on the track already next leaves the queue exactly as it was', () => {
  const q = new QueueModel(); q.setQueue(mk(4), 0);
  const before = q.order.slice();
  q.playNext({ id: 2 });
  assert.deepEqual(q.order, before);
  assert.deepEqual(ids(q), [1, 2, 3, 4]);
});

test('playNext inserts a track that is not queued right after the current song', () => {
  const q = new QueueModel(); q.setQueue(mk(4), 1);
  q.playNext({ id: 99 });
  assert.deepEqual(ids(q), [1, 2, 99, 3, 4]);
  assert.equal(q.current().id, 2);
});

test('playNext on the song that is playing adds no upcoming copy', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 1);
  q.playNext({ id: 2 });
  assert.deepEqual(ids(q), [1, 2, 3]);
  assert.equal(q.current().id, 2); assert.equal(q.next().id, 3);
});

test('playNext from earlier or later keeps every other track in its relative order', () => {
  const q = new QueueModel(); q.setQueue(mk(5), 2);      // [1, 2, 3*, 4, 5]
  q.playNext({ id: 1 });                                 // already played, now next
  assert.deepEqual(ids(q), [2, 3, 1, 4, 5]);
  assert.equal(q.current().id, 3);
  q.playNext({ id: 5 });
  assert.deepEqual(ids(q), [2, 3, 5, 1, 4]);
  assert.equal(q.current().id, 3);
  assert.equal(new Set(q.items.map(t => t.id)).size, q.items.length);
});

test('playNext works on a shuffled queue and keeps a valid permutation', () => {
  const q = new QueueModel(seeded(13)); q.shuffle = true; q.setQueue(mk(6), 2);
  q.next();
  const cur = q.current().id, target = q.ordered()[4].id;
  q.playNext({ id: target });
  assert.equal(q.current().id, cur);
  assert.equal(q.ordered()[q.pos + 1].id, target);
  assert.equal(q.order.length, q.items.length);
  assert.deepEqual(q.order.slice().sort((a, b) => a - b), q.items.map((_, i) => i));
});

test('restore drops saved duplicates, keeps the first occurrence and the playing track', () => {
  const q = new QueueModel();
  const items = [{ id: 3 }, { id: 2 }, { id: 4 }, { id: 4 }, { id: 6 }, { id: 2 }];
  assert.equal(q.restore({ items, order: [0, 1, 2, 3, 4, 5], pos: 3, shuffle: false, repeat: 'off' }), true);
  assert.deepEqual(ids(q), [3, 2, 4, 6]);
  assert.equal(q.current().id, 4);                 // the playing repeat collapses onto the kept copy
  assert.equal(q.next().id, 6);
});

test('restore cleans a shuffled queue without disturbing the remaining play order', () => {
  const q = new QueueModel();
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 2 }, { id: 4 }];
  assert.equal(q.restore({ items, order: [2, 3, 0, 4, 1], pos: 1, shuffle: true, repeat: 'all' }), true);
  // the kept entry of each id stays where it already was; only the repeats are removed
  assert.deepEqual(q.ordered().map(t => t.id), [3, 1, 4, 2]);
  assert.equal(q.current().id, 2);                 // still the playing song, now at its kept position
  assert.equal(q.shuffle, true); assert.equal(q.repeat, 'all');
  assert.equal(q.order.length, q.items.length); assert.equal(new Set(q.order).size, q.items.length);
  const wrapped = q.next();                        // repeat all wraps, and never replays the finished song first
  assert.ok(wrapped && wrapped.id !== 2);
});

test('cleaned queue keeps reordering and removal working', () => {
  const q = new QueueModel();
  q.setQueue([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 1 }], 0);        // [1, 2, 3]
  assert.equal(q.moveAtPos(2, 1).moved, true); assert.deepEqual(ids(q), [1, 3, 2]);
  assert.equal(q.current().id, 1);
  assert.equal(q.removeAtPos(1).removedCurrent, false); assert.deepEqual(ids(q), [1, 2]);
  q.setQueue([{ id: 5 }, { id: 5 }, { id: 6 }], 0);
  assert.equal(q.length, 2); assert.equal(q.dedupe(), 0);
});

test('activeLineIndex', () => {
  const L = [{ t: 1 }, { t: 3.5 }, { t: 5 }, { t: 5 }, { t: 9 }];
  assert.equal(activeLineIndex(L, 0), -1);
  assert.equal(activeLineIndex(L, 1), 0);
  assert.equal(activeLineIndex(L, 3.49), 0);
  assert.equal(activeLineIndex(L, 3.5), 1);
  assert.equal(activeLineIndex(L, 5), 3);
  assert.equal(activeLineIndex(L, 100), 4);
  assert.equal(activeLineIndex([], 5), -1);
});

test('formatTime', () => {
  assert.equal(formatTime(0), '0:00'); assert.equal(formatTime(65.9), '1:05'); assert.equal(formatTime(3725), '1:02:05');
  assert.equal(formatTime(NaN), '0:00'); assert.equal(formatTime(-4), '0:00'); assert.equal(formatTime(Infinity), '0:00');
});

/*
 * Repeat One: the Engine loops the current track indefinitely on every natural 'ended'
 * event while repeat === 'one'. The QueueModel's next(true) with repeat='one' always
 * returns this.current() — that is what the Engine calls to stay on the same track.
 * Manual skips use next(false), which bypasses the repeat-one early return and advances
 * pos normally (or wraps with repeat='all', or returns null at the end with repeat='one').
 *
 * The Engine's _ended() therefore does, for repeat='one':
 *   this.audio.currentTime = 0;
 *   this.play();
 * and never calls next() at all. There is no per-track repeat counter and no "repeat once"
 * budget to consume.
 */

test('repeat one: next(true) always returns the current track (indefinite loop)', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Every auto-advance (next(true)) with repeat='one' returns the current track.
  // This is what Engine._ended() relies on: it sets currentTime=0 and calls play(),
  // and the queue model's next(true) would return the same track if asked.
  for (let i = 0; i < 10; i++) {
    assert.equal(q.next(true).id, 1, `iteration ${i}: expected track 1, got ${q.current().id}`);
  }
  assert.equal(q.current().id, 1);
});

test('repeat one: manual next (next(false)) advances to the next track', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  assert.equal(q.next(false).id, 2);   // manual skip advances
  assert.equal(q.next(false).id, 3);   // manual skip advances
  assert.equal(q.next(false), null);   // end of queue, no wrap for repeat one
  assert.equal(q.repeat, 'one');        // mode unchanged by manual skips
});

test('repeat one: at least five consecutive natural endings all replay the same track', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Simulate 5 natural 'ended' events: each calls next(true) to confirm the track stays.
  for (let i = 0; i < 5; i++) {
    assert.equal(q.next(true).id, 1, `ending ${i + 1}: track must remain 1`);
  }
  assert.equal(q.current().id, 1);
});

test('repeat one with a single-track queue loops indefinitely', () => {
  const q = new QueueModel(); q.setQueue(mk(1), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  for (let i = 0; i < 10; i++) {
    assert.equal(q.next(true).id, 1, `loop ${i + 1}: single track must keep replaying`);
  }
  assert.equal(q.current().id, 1);
  // Manual next on a single-track queue with repeat='one' returns null (no other track).
  assert.equal(q.next(false), null);
});

test('repeat one with shuffle: current track still loops indefinitely', () => {
  const q = new QueueModel({ rng: () => 0.5 }); q.setQueue(mk(3), 0); q.repeat = 'one'; q.shuffle = true;
  assert.equal(q.current().id, 1);
  // With shuffle on, next(true) still returns the current track (indefinite loop).
  for (let i = 0; i < 5; i++) {
    assert.equal(q.next(true).id, 1, `shuffle loop ${i + 1}: current track must stay`);
  }
  assert.equal(q.current().id, 1);
  // Manual next (next(false)) advances to the next shuffled track.
  const afterManual = q.next(false);
  assert.ok(afterManual);
  assert.ok(afterManual.id !== 1 || q.length === 1);
});

test('manual next while repeat one is active switches to the requested track immediately', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Manual next during the first playback: advances immediately, no repeat budget.
  assert.equal(q.next(false).id, 2);
  assert.equal(q.current().id, 2);
  assert.equal(q.repeat, 'one');
  // From track 2, next(true) loops indefinitely on track 2.
  for (let i = 0; i < 3; i++) {
    assert.equal(q.next(true).id, 2, `track 2 loop ${i + 1}`);
  }
  assert.equal(q.current().id, 2);
});

test('manual previous while repeat one is active goes to the previous track', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  q.next(false); q.next(false);   // advance to track 3
  assert.equal(q.current().id, 3);
  assert.equal(q.prev().id, 2);    // previous goes to track 2
  assert.equal(q.prev().id, 1);    // previous goes to track 1
  // From track 1, repeat one loops indefinitely.
  for (let i = 0; i < 3; i++) {
    assert.equal(q.next(true).id, 1, `back on track 1 loop ${i + 1}`);
  }
});

test('switching from repeat one to repeat off stops the loop and advances normally', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Confirm repeat one is looping.
  assert.equal(q.next(true).id, 1);
  assert.equal(q.next(true).id, 1);
  // Switch to repeat off.
  q.repeat = 'off';
  assert.equal(q.repeat, 'off');
  // Now next(true) advances normally (no loop).
  assert.equal(q.next(true).id, 2);
  assert.equal(q.next(true).id, 3);
  assert.equal(q.next(true), null);   // end of queue with repeat off
});

test('switching from repeat one to repeat all enables queue wrap', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Advance to the end with repeat one (manual skips).
  q.next(false); q.next(false);   // now at track 3
  assert.equal(q.current().id, 3);
  // Switch to repeat all.
  q.repeat = 'all';
  assert.equal(q.repeat, 'all');
  // next(true) now wraps to the beginning.
  assert.equal(q.next(true).id, 1);
  assert.equal(q.next(true).id, 2);
});

test('repeat all retains existing behaviour: wraps to start when queue ends', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'all';
  assert.equal(q.current().id, 1);
  q.next(true); q.next(true);   // advance to track 3
  assert.equal(q.current().id, 3);
  assert.equal(q.next(true).id, 1);   // wraps to start
  assert.equal(q.next(true).id, 2);
});

test('repeat off retains existing behaviour: stops at end of queue', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'off';
  assert.equal(q.current().id, 1);
  q.next(true); q.next(true);   // advance to track 3
  assert.equal(q.current().id, 3);
  assert.equal(q.next(true), null);   // stops at end
  assert.equal(q.next(false), null);  // manual next at end also returns null
});

test('restarting the application does not introduce stale repeat state', () => {
  // Simulate a fresh start: a new QueueModel starts with repeat='off'.
  const q = new QueueModel();
  assert.equal(q.repeat, 'off');
  assert.equal(q.current(), null);
  // Set up a queue and enable repeat one.
  q.setQueue(mk(2), 0);
  q.repeat = 'one';
  assert.equal(q.repeat, 'one');
  assert.equal(q.current().id, 1);
  // Loop a few times.
  for (let i = 0; i < 5; i++) {
    assert.equal(q.next(true).id, 1);
  }
  // Simulate app restart: create a fresh QueueModel (like reloading the page).
  const q2 = new QueueModel();
  assert.equal(q2.repeat, 'off');   // fresh start: repeat is off, no stale state
  q2.setQueue(mk(2), 0);
  q2.repeat = 'one';
  assert.equal(q2.current().id, 1);
  assert.equal(q2.next(true).id, 1);   // fresh repeat one works correctly
  assert.equal(q2.next(true).id, 1);
});

test('repeat one: removing the current track during looping handles cleanly', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Remove the current track (pos 0).
  const r = q.removeAtPos(0);
  assert.equal(r.removedCurrent, true);
  assert.equal(q.current().id, 2);   // next track becomes current
  assert.equal(q.repeat, 'one');
  // Now loop on the new current track.
  for (let i = 0; i < 3; i++) {
    assert.equal(q.next(true).id, 2, `new current track loop ${i + 1}`);
  }
});

test('repeat one: reordering the queue does not break the loop on the current track', () => {
  const q = new QueueModel(); q.setQueue(mk(3), 0); q.repeat = 'one';
  assert.equal(q.current().id, 1);
  // Move track at pos 2 to pos 0 (before current).
  q.moveAtPos(2, 0);
  assert.deepEqual(q.ordered().map(t => t.id), [3, 1, 2]);
  assert.equal(q.current().id, 1);   // current track unchanged
  // Loop still works on the current track.
  for (let i = 0; i < 3; i++) {
    assert.equal(q.next(true).id, 1, `after reorder loop ${i + 1}`);
  }
  // Manual next advances to the next track in the new order.
  assert.equal(q.next(false).id, 2);
});
