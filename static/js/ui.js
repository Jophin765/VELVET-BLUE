/* UI layer: binds the shared engine to every control, the now-playing overlay, lyrics, queue, menus. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const html = document.documentElement;
  const { activeLineIndex } = VBPure;
  const UI = window.VBUI = {};
  const Pages = VB.pages = { tracks: [], byId: new Map() };
  let engine, viz, np, seeking = false, coverSrc = '';
  let seekEls = [], volEls = [];          // cached: no querySelectorAll on every animation frame

  /* ---------- page track registry ---------- */
  Pages.load = function () {
    let arr = [];
    const el = $('#page-tracks');
    try { arr = el ? JSON.parse(el.textContent) : []; } catch (e) { arr = []; }
    this.tracks = arr; this.byId = new Map(arr.map(t => [t.id, t]));
  };
  function containerFor(el) { return (el && el.closest('[data-tracklist],[data-shelf]')) || $('#page [data-tracklist]'); }
  function tracksIn(container) {
    const ids = $$('.trow[data-id],.tcard[data-id]', container || document).map(e => Number(e.dataset.id));
    return { ids, tracks: ids.map(id => Pages.byId.get(id)).filter(Boolean) };
  }
  function trackById(id) {
    id = Number(id);
    return Pages.byId.get(id) || (engine && engine.q.items.find(t => t.id === id)) || null;
  }

  /* ---------- favourites ---------- */
  function isFav(id) { const t = trackById(id); return !!(t && t.fav); }
  function setFav(id, fav) {
    id = Number(id);
    const p = Pages.byId.get(id); if (p) p.fav = fav;
    engine.q.items.forEach(t => { if (t.id === id) t.fav = fav; });
    $$('[data-fav-id="' + id + '"]').forEach(b => { b.classList.toggle('is-fav', fav); b.setAttribute('aria-pressed', String(fav)); });
    renderCurrentFav();
  }
  async function toggleFav(id) {
    id = Number(id);
    const before = isFav(id);
    setFav(id, !before);
    try {
      const r = await VB.api(VB.url(VB.urls.favourite, id));
      setFav(id, r.fav);
      if (!r.fav) dropFavouriteRow(id);      // only after the server confirmed it
    } catch (e) { setFav(id, before); VB.toast('Could not update favourite.', 'error'); }
  }
  /* On the Favourites page an unfavourited song leaves the list; other pages are untouched. */
  function dropFavouriteRow(id) {
    const page = $('#page');
    if (!page || page.dataset.page !== 'favourites') return;
    const list = $('[data-tracklist]', page); if (!list) return;
    const row = $('.trow[data-id="' + id + '"]', list);
    if (row) row.remove();
    const ids = $$('.trow[data-id]', list).map(r => Number(r.dataset.id));
    const sub = $('.phead .sub', page);
    if (sub) {
      const secs = ids.reduce((n, tid) => n + ((Pages.byId.get(tid) || {}).duration || 0), 0);
      sub.textContent = ids.length + ' track' + (ids.length === 1 ? '' : 's') + ' · ' + VB.fmt(secs);
    }
    if (!ids.length) {
      list.outerHTML = '<div class="empty"><h2>No favourites yet</h2><p>Tap the heart on any track to keep it here.</p></div>';
      const play = $('[data-act="play-all"]', page);
      if (play && play.closest('.btn-row')) play.closest('.btn-row').remove();
    }
  }
  function renderCurrentFav() {
    const t = engine.track, fav = !!(t && t.fav);
    $$('[data-ctl="fav"]').forEach(b => { b.classList.toggle('is-fav', fav); b.setAttribute('aria-pressed', String(fav)); });
  }

  /* ---------- rendering engine state ---------- */
  function setText(sel, v) { $$(sel).forEach(e => { if (e.textContent !== v) e.textContent = v; }); }
  function onTrack(t) {
    html.dataset.empty = t ? '0' : '1';
    setText('[data-bind="title"]', t ? t.title : 'Nothing playing');
    setText('[data-bind="artist"]', t ? t.artist : 'Choose a track to begin');
    $$('[data-bind="thumb"]').forEach(i => { i.src = t ? t.thumb : coverSrc; });
    const title = $('#np-title');
    title.textContent = t ? t.title : 'Nothing playing'; title.dataset.echo = title.textContent;
    $('#np-artist').textContent = t ? t.artist : '';
    $('#np-album').textContent = t && t.album ? ' · ' + t.album : '';
    const color = (t && t.color) || '#19d3ff';
    html.style.setProperty('--accent', color); np.style.setProperty('--accent', color); viz.setColor(color);
    setNpArt(t);
    if (window.VBVisuals) VBVisuals.setTrack(t);
    if (np.classList.contains('is-open') && !VB.motion.reduce && window.gsap && t) {
      gsap.from(title, { y: 26 * VB.motion.factor, opacity: 0, duration: 0.55, ease: 'power3.out', clearProps: 'transform,opacity' });
      gsap.fromTo($$('.np__bg .blob', np), { opacity: 0 }, { opacity: (i, el) => (i === 2 ? 0.3 : 0.55), duration: 0.9 });
    }
    if (t && !VB.motion.reduce && window.gsap) gsap.fromTo('.bar .now__art', { scale: 0.86, opacity: 0.5 }, { scale: 1, opacity: 1, duration: 0.4, ease: 'power2.out', clearProps: 'transform,opacity' });
    loadLyrics(t); markPlaying(); renderCurrentFav(); renderQueue(); updateTime(true);
    if (t) document.title = t.title + ' — ' + t.artist + ' · VELVET BLUE'; 
  }
  function setNpArt(t) {
    const stage = $('#np-stage');
    const src = t ? t.art : coverSrc;
    const olds = $$('.np__art', stage);
    if (olds.length && olds[olds.length - 1].getAttribute('src') === src) return;
    const img = new Image(); img.className = 'np__art'; img.alt = ''; img.decoding = 'async'; img.src = src;
    stage.appendChild(img);
    if (VB.motion.reduce || !window.gsap || !np.classList.contains('is-open')) { olds.forEach(o => o.remove()); return; }
    const d = engine.dir, f = VB.motion.factor;
    gsap.fromTo(img, { opacity: 0, x: 70 * d * f, rotate: 3 * d, scale: 1.04 }, { opacity: 1, x: 0, rotate: 0, scale: 1, duration: 0.7, ease: 'power3.out' });
    olds.forEach(o => gsap.to(o, { opacity: 0, x: -50 * d * f, duration: 0.5, ease: 'power2.in', onComplete: () => o.remove() }));
  }
  function onState() {
    const p = engine.playing;
    html.dataset.playing = p ? '1' : '0';
    if (p && viz) viz.wake();
    $$('[data-ctl="play"]').forEach(b => b.setAttribute('aria-label', p ? 'Pause' : 'Play'));
    if (p && !raf) raf = requestAnimationFrame(loop);
    updateTime(true);
  }
  function onVolume() {
    const a = engine.audio, v = a.muted ? 0 : a.volume;
    volEls.forEach(r => { r.value = Math.round(a.volume * 100); r.style.setProperty('--p', Math.round(a.volume * 100) + '%'); });
    html.dataset.muted = (a.muted || v === 0) ? '1' : '0';
    $$('[data-ctl="mute"]').forEach(b => b.setAttribute('aria-label', a.muted ? 'Unmute' : 'Mute'));
  }
  function onMode() {
    html.dataset.shuffle = engine.q.shuffle ? 'on' : 'off';
    html.dataset.repeat = engine.q.repeat;
    $$('[data-ctl="shuffle"]').forEach(b => b.setAttribute('aria-pressed', String(engine.q.shuffle)));
    $$('[data-ctl="repeat"]').forEach(b => b.setAttribute('aria-label', 'Repeat: ' + engine.q.repeat));
  }

  let raf = 0, lastCur = -1, lastDur = -1;
  function loop() { updateTime(); raf = engine.playing ? requestAnimationFrame(loop) : 0; }
  function updateTime(force) {
    const a = engine.audio, cur = a.currentTime || 0, dur = engine.duration;
    const sc = Math.floor(cur), sd = Math.floor(dur);
    if (force || sc !== lastCur) { lastCur = sc; if (!seeking) setText('[data-bind="cur"]', VB.fmt(cur)); }
    if (force || sd !== lastDur) { lastDur = sd; setText('[data-bind="dur"]', VB.fmt(dur)); }
    if (!seeking) {
      const frac = dur ? Math.min(1, cur / dur) : 0;
      seekEls.forEach(r => { r.value = Math.round(frac * 1000); r.style.setProperty('--p', (frac * 100).toFixed(2) + '%'); });
    }
    lyricsTick(cur);
  }

  /* ---------- now playing overlay ---------- */
  let lastFocus = null;
  const npOpen = () => np.classList.contains('is-open');
  function openNP(tab) {
    if (tab) setTab(tab);
    if (npOpen()) return;
    lastFocus = document.activeElement;
    np.classList.add('is-open'); np.setAttribute('aria-hidden', 'false');
    html.classList.add('np-open');
    if (window.VBVisuals) VBVisuals.setVisible(true);
    if (window.VBParticles) VBParticles.pause();
    if (window.VBBackground) VBBackground.pause();     // freeze the video on its last frame: it is barely visible under the overlay
    viz.start();
    if (!VB.motion.reduce && window.gsap) {
      const f = VB.motion.factor;
      gsap.fromTo(np, { clipPath: 'polygon(0 100%,100% 100%,100% 100%,0 100%)' }, { clipPath: 'polygon(0 0,100% 0,100% 100%,0 100%)', duration: 0.55, ease: 'power3.inOut', clearProps: 'clipPath' });
      gsap.from($$('.np__modes,.np__stage,.np__vstage,.np__title,.np__meta,#viz,.np__ctl,.np__side', np), { y: 40 * f, opacity: 0, duration: 0.6, stagger: 0.07, delay: 0.2, ease: 'power3.out', clearProps: 'transform,opacity' });
    }
    const c = $('[data-ctl="close-np"]', np); if (c) c.focus();
    renderQueue(true); scrollLyrics(true);
  }
  function closeNP() {
    if (!npOpen()) return;
    const done = () => {
      np.classList.remove('is-open'); np.setAttribute('aria-hidden', 'true');
      html.classList.remove('np-open'); viz.stop();
      if (window.VBVisuals) VBVisuals.setVisible(false);
      if (window.VBParticles) VBParticles.resume();
      if (window.VBBackground) VBBackground.resume();
      if (window.gsap) gsap.set(np, { clearProps: 'opacity' });
      if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    };
    let finished = false;
    const finish = () => { if (finished) return; finished = true; done(); };
    if (VB.motion.reduce || !window.gsap) finish(); else { gsap.to(np, { opacity: 0, duration: 0.28, onComplete: finish }); setTimeout(finish, 600); }
  }
  UI.openNP = openNP; UI.closeNP = closeNP; UI.isNPOpen = npOpen;
  function setTab(name) {
    $$('.tab', np).forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === name)));
    $('#panel-lyrics').hidden = name !== 'lyrics'; $('#panel-queue').hidden = name !== 'queue';
    const fx = $('#panel-fx'); if (fx) fx.hidden = name !== 'fx';
    if (name === 'queue') renderQueue(true);
    else if (name === 'fx') { if (window.VBSoundLab) VBSoundLab.refresh(); }
    else scrollLyrics(true);
    $('#resync').hidden = true;
  }

  /* ---------- lyrics ---------- */
  const ly = { token: 0, lines: [], synced: false, els: [], active: -1, manualUntil: 0, cache: new Map(), timer: 0 };
  function lyricsNone(t, state) {
    ly.lines = []; ly.els = []; ly.synced = false;
    const edit = t ? VB.esc(VB.url(VB.urls.edit, t.id)) : '';
    $('#panel-lyrics').innerHTML = !t ? '<p class="lyrics__none">Nothing playing.</p>'
      : state === 'error' ? '<p class="lyrics__none">Lyrics could not be fetched right now (offline or LRCLIB unreachable). The music is unaffected; they are tried again next time. <a href="' + edit + '">Attach an .lrc file</a> instead.</p>'
      : '<p class="lyrics__none">No verified lyrics found for this track. <a href="' + edit + '">Attach an .lrc file</a>.</p>';
  }
  async function loadLyrics(t) {
    const panel = $('#panel-lyrics'), my = ++ly.token;
    ly.active = -1; ly.manualUntil = 0;
    if (!t) { lyricsNone(t); return; }
    panel.innerHTML = '<p class="lyrics__none">' + (t.lyrics || ly.cache.has(t.id) ? 'Loading lyrics…' : 'Searching for lyrics…') + '</p>';
    let data = ly.cache.get(t.id);
    if (!data) {
      try { const r = await fetch(VB.url(VB.urls.lyrics, t.id), { credentials: 'same-origin' }); data = await r.json(); if (data.state !== 'error') ly.cache.set(t.id, data); }
      catch (e) { if (my === ly.token) panel.innerHTML = '<p class="lyrics__none">Lyrics could not be loaded.</p>'; return; }
    }
    if (my !== ly.token) return;
    if (!data.exists || !data.lines.length) { lyricsNone(t, data.state); return; }
    ly.synced = data.synced; ly.lines = data.lines;
    panel.innerHTML = (data.synced ? '' : '<p class="lyrics__note">Not time-synchronised — scroll to read</p>') + '<div class="lyrics' + (data.synced ? '' : ' lyrics--plain') + '">' +
      data.lines.map((l, i) => '<p class="ly" data-i="' + i + '">' + (VB.esc(l.text) || '♪') + '</p>').join('') + '</div>';
    ly.els = $$('.ly', panel);
    lyricsTick(engine.audio.currentTime || 0, true);
    if (!VB.motion.reduce && window.gsap) gsap.from(ly.els.slice(0, 24), { opacity: 0, y: 14, duration: 0.45, stagger: 0.03, ease: 'power2.out', clearProps: 'transform,opacity' });
  }
  function lyricsTick(cur, force) {
    if (!ly.synced || !ly.lines.length) return;
    const i = activeLineIndex(ly.lines, cur + 0.05);
    if (i === ly.active && !force) return;
    if (ly.els[ly.active]) ly.els[ly.active].classList.remove('active');
    if (ly.els[i]) ly.els[i].classList.add('active');
    ly.active = i;
    if (npOpen() && Date.now() > ly.manualUntil) scrollLyrics(force);
  }
  function scrollLyrics(instant) {
    const panel = $('#panel-lyrics'), el = ly.els[ly.active];
    if (!el || panel.hidden) return;
    const top = el.offsetTop - panel.clientHeight / 2 + el.offsetHeight / 2;
    panel.scrollTo({ top, behavior: instant || VB.motion.reduce ? 'auto' : 'smooth' });
  }
  function lyricsManual() {
    ly.manualUntil = Date.now() + 5000;
    $('#resync').hidden = !ly.synced;
    clearTimeout(ly.timer);
    ly.timer = setTimeout(() => { $('#resync').hidden = true; ly.manualUntil = 0; scrollLyrics(); }, 5000);
  }

  /* ---------- queue panel ---------- */
  function renderQueue(scroll) {
    const panel = $('#panel-queue');
    if (!panel || panel.hidden || !npOpen()) return;
    const list = engine.q.ordered(), cur = engine.q.pos;
    if (!list.length) { panel.innerHTML = '<p class="lyrics__none">The queue is empty. Play something to fill it.</p>'; return; }
    panel.innerHTML = '<div class="queue"><div class="q__head"><span>' + list.length + ' track' + (list.length === 1 ? '' : 's') +
      (engine.q.shuffle ? ' · shuffled' : '') + '</span><button type="button" data-qclear>Clear upcoming</button></div>' +
      list.map((t, i) => {
        const title = VB.esc(t.title), artist = VB.esc(t.artist);
        const current = i === cur;
        return '<div class="q' + (current ? ' current' : '') + '" data-pos="' + i + '" tabindex="0"' + (current ? ' aria-current="true"' : '') + '>' +
          '<button class="q__handle" type="button" data-qhandle aria-label="Reorder ' + title + '" title="Drag to reorder">⠿</button>' +
          '<img src="' + VB.esc(t.thumb) + '" width="44" height="44" alt="" loading="lazy">' +
          '<div class="q__info"><b>' + title + '</b><span>' + artist + (current ? ' · Now playing' : '') + '</span></div>' +
          '<div class="q__actions" aria-label="Queue position controls">' +
            '<button type="button" data-qmove="up" data-pos="' + i + '" aria-label="Move ' + title + ' up" title="Move up"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" data-qmove="down" data-pos="' + i + '" aria-label="Move ' + title + ' down" title="Move down"' + (i === list.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" data-qmove="top" data-pos="' + i + '" aria-label="Move ' + title + ' to top of upcoming queue" title="Top of upcoming"' + (current || i === cur + 1 ? ' disabled' : '') + '>⇡</button>' +
            '<button type="button" data-qmove="bottom" data-pos="' + i + '" aria-label="Move ' + title + ' to bottom of queue" title="Move to bottom"' + (i === list.length - 1 ? ' disabled' : '') + '>⇣</button>' +
            '<button class="iconbtn" type="button" data-qremove="' + i + '" aria-label="Remove ' + title + ' from queue" title="Remove from queue"><svg class="ico"><use href="#i-close"/></svg></button>' +
            '<button class="iconbtn q__menu" type="button" data-qmenu="' + i + '" aria-haspopup="menu" aria-label="More actions for ' + title + '"><svg class="ico ico--fill" aria-hidden="true"><use href="#i-more"/></svg></button>' +
          '</div></div>';
      }).join('') + '</div>';
    if (scroll) {
      const c = $('.q.current', panel); if (c) c.scrollIntoView({ block: 'center' });
      if (!VB.motion.reduce && window.gsap) gsap.from($$('.q', panel).slice(0, 14), { x: 28, opacity: 0, duration: 0.4, stagger: 0.025, ease: 'power2.out', clearProps: 'transform,opacity' });
    }
  }

  /* ---------- three-dot action menu & playlist dialog ---------- */
  const menu = () => $('#menu');
  let menuTrigger = null;
  function closeMenu(restoreFocus) {
    const m = menu(); if (!m) return;
    const wasOpen = !m.hidden;
    if (wasOpen) { m.hidden = true; m.innerHTML = ''; }
    if (restoreFocus === true && menuTrigger && document.contains(menuTrigger)) menuTrigger.focus({ preventScroll: true });
    if (restoreFocus === true || wasOpen) menuTrigger = null;
  }
  function openMenu(btn, track, opts) {
    const m = menu(); if (!m || !track) return;
    const o = opts || {};
    const inPlaylist = !!$('#plhead');
    const items = [
      ['Play now', () => engine.playList([track], 0)],
      ['Play next', () => engine.enqueueNext(track)],
      ['Add to queue', () => engine.enqueueEnd(track)],
    ];
    if (o.queuePos != null) items.push(['Remove from queue', () => engine.removeAt(o.queuePos)]);
    items.push(
      ['Add to playlist…', () => openPlaylistDialog([track.id])],
      [isFav(track.id) ? 'Remove from favourites' : 'Add to favourites', () => toggleFav(track.id)],
    );
    if (track.albumId) items.push(['View album', () => VBRouter.go(VB.url(VB.urls.album, track.albumId))]);
    if (track.artistId) items.push(['View artist', () => VBRouter.go(VB.url(VB.urls.artist, track.artistId))]);
    items.push(['View track details', () => VBRouter.go(VB.url(VB.urls.edit, track.id))]);
    if (inPlaylist) items.push(['Remove from playlist', () => { const row = btn.closest('.trow'); if (row && VBPages.playlistAct) VBPages.playlistAct('remove', row); }]);
    m.innerHTML = '';
    items.forEach(([label, fn]) => {
      const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = label;
      b.addEventListener('click', () => { closeMenu(); fn(); }); m.appendChild(b);
    });
    m.style.visibility = 'hidden'; m.hidden = false;      // measure before it becomes visible (no flash at 0,0)
    const r = btn.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(8, Math.min(r.right - mw, innerWidth - mw - 8)) + 'px';
    const below = r.bottom + 4;
    const wanted = below + mh > innerHeight - 8 ? r.top - mh - 4 : below;   // flip above, then clamp on screen
    m.style.top = Math.max(8, Math.min(wanted, innerHeight - mh - 8)) + 'px';
    m.style.visibility = 'visible';
    menuTrigger = btn;
    // Focus after the next frame: a visibility transition (even the 0.01 ms reduced-motion one) makes the first
    // item unfocusable in the same tick, which used to leave focus on the page instead of in the menu.
    const first = m.firstChild;
    if (first) requestAnimationFrame(() => { if (!m.hidden && first.isConnected) first.focus(); });
  }
  let pendingIds = [];
  async function openPlaylistDialog(ids) {
    pendingIds = ids;
    const dlg = $('#dlg-playlist'), list = $('#plist');
    list.innerHTML = '<p class="help" style="padding:.5rem .8rem">Loading…</p>';
    if (!dlg.open) { dlg.showModal(); animateDialog(dlg); }
    try {
      const d = await VB.api(VB.urls.playlists, undefined, 'GET');
      list.innerHTML = d.playlists.length ? d.playlists.map(p => '<button type="button" data-pl="' + p.id + '" data-name="' + VB.esc(p.name) + '"><span>' + VB.esc(p.name) + '</span><small>' + p.count + '</small></button>').join('')
        : '<p class="help" style="padding:.5rem .8rem">No playlists yet — create one below.</p>';
    } catch (e) { list.innerHTML = '<p class="err" style="padding:.5rem .8rem">Could not load playlists.</p>'; }
  }
  async function addToPlaylist(id, name) {
    try {
      const r = await VB.api(VB.url(VB.urls.playlistAdd, id), { track_ids: pendingIds });
      VB.toast(r.added ? 'Added ' + r.added + ' to “' + name + '”.' : 'Already in “' + name + '”.');
      $('#dlg-playlist').close();
      if (/\/playlists\/\d+\/$/.test(location.pathname) && location.pathname.indexOf('/' + id + '/') > -1) VBRouter.go(location.href, { replace: true, quiet: true });
    } catch (e) { VB.toast('Could not add to playlist.', 'error'); }
  }

  /* ---------- playing helpers ---------- */
  function markPlaying() {
    $$('.is-playing').forEach(e => e.classList.remove('is-playing'));
    const t = engine.track; if (!t) return;
    $$('.trow[data-id="' + t.id + '"],.tcard[data-id="' + t.id + '"]').forEach(e => e.classList.add('is-playing'));
  }
  UI.markPlaying = markPlaying;

  /* Build one shelf card from a player payload (used when Recently played gains a track). */
  function buildCard(t) {
    const card = document.createElement('div');
    card.className = 'tcard'; card.dataset.id = t.id; card.setAttribute('role', 'listitem');
    const hit = document.createElement('button');
    hit.type = 'button'; hit.className = 'tcard__hit'; hit.dataset.act = 'card-play';
    hit.setAttribute('aria-label', 'Play ' + t.title + ' by ' + t.artist);
    const art = document.createElement('span'); art.className = 'card__art';
    const img = document.createElement('img');
    img.src = t.thumb; img.width = 168; img.height = 168; img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    art.appendChild(img);
    const title = document.createElement('span'); title.className = 'card__t'; title.textContent = t.title; title.title = t.title;
    const sub = document.createElement('span'); sub.className = 'card__s' + (t.artistMissing ? ' missing' : '');
    sub.textContent = t.artist; sub.title = t.artist;
    hit.append(art, title, sub);
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'iconbtn tcard__menu'; more.dataset.act = 'menu';
    more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-label', 'More actions for ' + t.title);
    more.innerHTML = '<svg class="ico ico--fill" aria-hidden="true"><use href="#i-more"/></svg>';
    card.append(hit, more);
    return card;
  }
  /* Only runs when the server has actually recorded a listen, so the shelf never shows an accidental click. */
  function onHistory(t) {
    if (!t) return;
    if (!Pages.byId.has(t.id)) { Pages.byId.set(t.id, t); Pages.tracks.push(t); }
    const shelf = $('[data-shelf="played"]'); if (!shelf) return;
    let card = $('.tcard[data-id="' + t.id + '"]', shelf);
    if (!card) card = buildCard(t);
    if (shelf.firstElementChild !== card) shelf.insertBefore(card, shelf.firstElementChild);
    const cards = $$('.tcard', shelf);
    for (let i = 10; i < cards.length; i++) cards[i].remove();
    markPlaying();
  }
  UI.buildCard = buildCard;
  function playFrom(row) {
    const c = containerFor(row), { ids, tracks } = tracksIn(c);
    const id = Number(row.dataset.id), idx = ids.indexOf(id);
    if (idx < 0 || !tracks.length) { const t = trackById(id); if (t) engine.playList([t], 0); return; }
    if (engine.track && engine.track.id === id && engine.audio.getAttribute('src')) { engine.toggle(); return; }
    engine.playList(tracks, tracks.findIndex(t => t.id === id));
  }

  function handleCtl(name) {
    switch (name) {
      case 'play': engine.track ? engine.toggle() : startFromAnywhere(); break;
      case 'prev': engine.track ? engine.prev() : startFromAnywhere(); break;
      case 'next': engine.track ? engine.next() : startFromAnywhere(); break;
      case 'shuffle': engine.toggleShuffle(); break;
      case 'repeat': engine.cycleRepeat(); break;
      case 'mute': engine.toggleMute(); break;
      case 'fav': if (engine.track) toggleFav(engine.track.id); break;
      case 'open-np': openNP(); break;
      case 'close-np': closeNP(); break;
      case 'open-lyrics': openNP('lyrics'); break;
      case 'open-queue': openNP('queue'); break;
      case 'open-fx': openNP('fx'); break;
      case 'viz-style': VB.toast('Visualizer: ' + viz.cycle()); break;
    }
  }
  function handleAct(btn) {
    const act = btn.dataset.act, row = btn.closest('[data-id]');
    switch (act) {
      case 'play': if (row) playFrom(row); break;
      case 'card-play': if (row) playFrom(row); break;
      case 'play-one': { const t = trackById(btn.dataset.id); if (t) engine.playList([t], 0); break; }
      case 'play-all': { const { tracks } = tracksIn($('#page [data-tracklist]')); engine.playList(tracks, 0, false); break; }
      case 'shuffle-all': { const { tracks } = tracksIn($('#page [data-tracklist]')); engine.shuffleAll(tracks); break; }
      case 'add-all': { const { ids } = tracksIn($('#page [data-tracklist]')); if (ids.length) openPlaylistDialog(ids); break; }
      case 'fav': toggleFav(btn.dataset.favId || (row && row.dataset.id)); break;
      case 'menu': if (row) { const m = menu(); const wasOpen = !m.hidden; closeMenu(); if (!wasOpen) openMenu(btn, trackById(row.dataset.id)); } break;
      case 'up': case 'down': case 'remove': if (row && window.VBPages && VBPages.playlistAct) VBPages.playlistAct(act, row); break;
    }
  }

  /* ---------- starting playback from an empty queue ---------- */
  async function startFromAnywhere() {
    let list = tracksIn($('#page [data-tracklist]')).tracks;
    if (!list.length) list = Pages.tracks.slice();
    if (!list.length) {
      try { list = (await VB.api(VB.urls.tracks, undefined, 'GET')).tracks; }
      catch (e) { VB.toast('Could not load your library.', 'error'); return; }
    }
    if (!list.length) { VB.toast('Your library is empty — upload some music first.'); return; }
    engine.playList(list, 0);
  }

  function animateDialog(dlg) {
    if (VB.motion.reduce || !window.gsap) return;
    gsap.fromTo(dlg, { opacity: 0, y: 26 }, { opacity: 1, y: 0, duration: 0.35, ease: 'power3.out', clearProps: 'transform,opacity' });
  }

  /* ---------- drawer navigation: hidden, summoned from the left edge ---------- */
  const nav = { el: null, edge: null, btn: null, scrim: null, open: false, pinned: false, timer: 0, sel: -1 };
  const navItems = () => $$('.nav .p3-row, .nav .navbtn', nav.el);
  const navHost = a => a.closest('li') || a;
  function selectNav(i, focus) {                       // one highlighted entry: hover, arrow keys and focus all move it
    const items = navItems(); if (!items.length) return;
    i = Math.max(0, Math.min(items.length - 1, i));
    items.forEach((a, k) => navHost(a).classList.toggle('is-sel', k === i));
    nav.sel = i;
    if (focus) items[i].focus({ preventScroll: true });
  }
  function resetNavSel() {
    const items = navItems(), cur = items.findIndex(a => a.getAttribute('aria-current') === 'page');
    items.forEach((a, k) => navHost(a).classList.toggle('is-cur', k === cur));
    selectNav(cur >= 0 ? cur : 0);
  }
  function openNav(pinned) {
    clearTimeout(nav.timer);
    if (pinned) nav.pinned = true;
    if (nav.open) { nav.scrim.hidden = !nav.pinned; return; }
    nav.open = true; resetNavSel();
    nav.el.classList.add('is-open'); document.body.classList.add('nav-open');
    nav.btn.setAttribute('aria-expanded', 'true');
    nav.scrim.hidden = !nav.pinned;
    if (!VB.motion.reduce && window.gsap) gsap.fromTo($$('.brand, .nav__foot', nav.el), { x: -34, opacity: 0 }, { x: 0, opacity: 1, duration: 0.45, stagger: 0.04, ease: 'power3.out', clearProps: 'transform,opacity' });
  }
  function closeNav(returnFocus) {
    clearTimeout(nav.timer);
    if (!nav.el || !nav.open) return;
    nav.open = false; nav.pinned = false;
    nav.el.classList.remove('is-open'); document.body.classList.remove('nav-open');
    nav.btn.setAttribute('aria-expanded', 'false'); nav.scrim.hidden = true;
    if (returnFocus && nav.el.contains(document.activeElement)) nav.btn.focus();
  }
  function scheduleClose() { if (nav.pinned) return; clearTimeout(nav.timer); nav.timer = setTimeout(() => closeNav(), 320); }
  function toggleNav() { if (!nav.el) return; if (nav.open) closeNav(true); else { openNav(true); const a = $('a', nav.el); if (a) a.focus({ preventScroll: true }); } }
  function initNav() {
    nav.el = $('#nav'); nav.edge = $('#edge'); nav.btn = $('#nav-toggle'); nav.scrim = $('#navscrim');
    const mouse = e => e.pointerType === 'mouse' || e.pointerType === 'pen';
    nav.btn.addEventListener('click', e => {
      if (nav.open) closeNav(true);
      else { openNav(true); if (e.detail === 0) { const a = $('a', nav.el); if (a) a.focus({ preventScroll: true }); } }
    });
    nav.scrim.addEventListener('click', () => closeNav());
    nav.edge.addEventListener('pointerenter', e => { if (mouse(e)) openNav(false); });
    nav.edge.addEventListener('pointerleave', e => { if (mouse(e)) scheduleClose(); });
    nav.el.addEventListener('pointerenter', e => { if (mouse(e)) clearTimeout(nav.timer); });
    nav.el.addEventListener('pointerleave', e => { if (mouse(e)) scheduleClose(); });
    // Home: single click navigates, double click opens the hidden clip. A short timer is the reliable way to tell the
    // two apart (the first click's navigation must not fire before we know a second click is coming). Keyboard
    // activation (Enter/Space) reports detail 0 and always navigates normally.
    let homeTimer = 0;
    nav.el.addEventListener('click', e => {
      const a = e.target.closest('a'); if (!a) return;
      if (!a.hasAttribute('data-nav-home') || e.detail === 0) { closeNav(); return; }
      e.preventDefault(); e.stopPropagation();
      if (homeTimer) {
        clearTimeout(homeTimer); homeTimer = 0; closeNav();
        if (window.VBEgg) VBEgg.openClip();
        return;
      }
      homeTimer = setTimeout(() => {
        homeTimer = 0;
        if (window.VBRouter) VBRouter.go(a.href); else location.assign(a.href);
        closeNav();
      }, 280);
    });
    nav.el.addEventListener('pointerover', e => { const a = e.target.closest('.p3-row, .navbtn'); if (a && mouse(e)) { const i = navItems().indexOf(a); if (i !== nav.sel) selectNav(i); } });
    nav.el.addEventListener('focusin', e => { const i = navItems().indexOf(e.target.closest('.p3-row, .navbtn')); if (i >= 0 && i !== nav.sel) selectNav(i); });
    nav.el.addEventListener('focusout', e => { if (nav.pinned && e.relatedTarget && !nav.el.contains(e.relatedTarget) && e.relatedTarget !== nav.btn) closeNav(); });
  }
  UI.closeNav = closeNav; UI.toggleNav = toggleNav; UI.openNav = openNav; UI.navIsOpen = () => nav.open; UI.selectNav = selectNav;
  UI.navKey = function (e) {   // arrows + Enter drive the menu while it is open (otherwise they keep their player meaning)
    if (!nav.open) return false;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); selectNav((nav.sel < 0 ? 0 : nav.sel) + (e.key === 'ArrowDown' ? 1 : -1), true); return true; }
    if (e.key === 'Enter') { const a = navItems()[nav.sel]; if (a && document.activeElement !== a) { e.preventDefault(); a.click(); return true; } }
    return false;
  };

  /* ---------- init ---------- */
  UI.init = function (eng, vis) {
    engine = eng; viz = vis; np = $('#np');
    const cv = $('.now__art'); coverSrc = cv ? cv.getAttribute('src') : '';
    seekEls = $$('[data-ctl="seek"]'); volEls = $$('[data-ctl="volume"]');
    if (window.VBVisuals) VBVisuals.init(engine);
    engine.on('track', onTrack); engine.on('state', onState); engine.on('time', () => updateTime());
    engine.on('volume', onVolume); engine.on('mode', onMode); engine.on('queue', () => renderQueue());
    engine.on('history', onHistory);

    // the three-dot menu is a real menu: arrows, Home/End, Escape; focus returns to its button
    const menuEl = menu();
    if (menuEl) menuEl.addEventListener('keydown', e => {
      const btns = $$('button[role="menuitem"]', menuEl); if (!btns.length) return;
      const i = btns.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length].focus();
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault(); e.stopPropagation(); btns[e.key === 'Home' ? 0 : btns.length - 1].focus();
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); closeMenu(true);
      } else if (e.key === 'Tab') closeMenu();
    });

    document.addEventListener('click', e => {
      if (!e.target.closest('#menu') && !e.target.closest('[data-act="menu"]') && !e.target.closest('[data-qmenu]')) closeMenu();
      const ctl = e.target.closest('[data-ctl]');
      if (ctl && ctl.dataset.ctl !== 'seek' && ctl.dataset.ctl !== 'volume') { handleCtl(ctl.dataset.ctl); return; }
      const act = e.target.closest('[data-act]');
      if (act) { handleAct(act); return; }
      const tab = e.target.closest('.tab'); if (tab) { setTab(tab.dataset.tab); return; }
      const row = e.target.closest('.trow,.tcard');
      if (row && !e.target.closest('a,button,input,select')) playFrom(row);
    });
    // seek + volume
    document.addEventListener('input', e => {
      const t = e.target;
      if (t.matches && t.matches('[data-ctl="seek"]')) {
        seeking = true; const f = t.value / 1000;
        $$('[data-ctl="seek"]').forEach(r => { r.value = t.value; r.style.setProperty('--p', (f * 100) + '%'); });
        setText('[data-bind="cur"]', VB.fmt(f * engine.duration));
      } else if (t.matches && t.matches('[data-ctl="volume"]')) engine.setVolume(t.value / 100);
    });
    document.addEventListener('change', e => {
      if (e.target.matches && e.target.matches('[data-ctl="seek"]')) { engine.seekFraction(e.target.value / 1000); seeking = false; }
    });
    document.addEventListener('pointerup', () => setTimeout(() => { seeking = false; }, 80));

    // queue panel: click actions, pointer drag (mouse + touch), and keyboard reorder.
    const queuePanel = $('#panel-queue');
    let queueDrag = null, suppressQueueClickUntil = 0;
    function clearQueueDrag() {
      if (!queueDrag) return;
      $$('.q', queuePanel).forEach(row => row.classList.remove('is-dragging', 'drop-before', 'drop-after'));
      queuePanel.classList.remove('queue--dragging');
      queueDrag = null;
    }
    queuePanel.addEventListener('click', e => {
      if (e.target.closest('[data-qhandle]')) return;
      const qm = e.target.closest('[data-qmenu]');
      if (qm) { const p = Number(qm.dataset.qmenu); openMenu(qm, engine.q.ordered()[p], { queuePos: p }); return; }
      if (Date.now() < suppressQueueClickUntil) { e.preventDefault(); return; }
      const rm = e.target.closest('[data-qremove]');
      if (rm) { engine.removeAt(Number(rm.dataset.qremove)); return; }
      const move = e.target.closest('[data-qmove]');
      if (move) { engine.moveQueueItem(Number(move.dataset.pos), move.dataset.qmove); return; }
      if (e.target.closest('[data-qclear]')) { engine.clearUpcoming(); return; }
      const q = e.target.closest('.q'); if (q) engine.jumpPos(Number(q.dataset.pos));
    });
    $('#panel-queue').addEventListener('keydown', e => {
      const handle = e.target.closest && e.target.closest('[data-qhandle]');
      if (handle) {
        const row = handle.closest('.q'), p = row ? Number(row.dataset.pos) : -1;
        const action = ({ ArrowUp: 'up', ArrowDown: 'down', Home: 'top', End: 'bottom' })[e.key];
        if (action) { e.preventDefault(); e.stopPropagation(); engine.moveQueueItem(p, action); return; }
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      const q = e.target.closest && e.target.closest('.q');
      if (q && e.key === 'Enter' && !e.target.closest('button')) engine.jumpPos(Number(q.dataset.pos));
    });
    queuePanel.addEventListener('pointerdown', e => {
      const handle = e.target.closest && e.target.closest('[data-qhandle]');
      if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const row = handle.closest('.q'); if (!row) return;
      queueDrag = { pointerId: e.pointerId, from: Number(row.dataset.pos), to: Number(row.dataset.pos),
        x: e.clientX, y: e.clientY, active: false, handle };
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* capture may be unavailable in older browsers */ }
    });
    queuePanel.addEventListener('pointermove', e => {
      if (!queueDrag || e.pointerId !== queueDrag.pointerId) return;
      const dx = e.clientX - queueDrag.x, dy = e.clientY - queueDrag.y;
      if (!queueDrag.active && Math.hypot(dx, dy) < 6) return;
      queueDrag.active = true; e.preventDefault();
      const source = $('.q[data-pos="' + queueDrag.from + '"]', queuePanel);
      if (source) source.classList.add('is-dragging');
      queuePanel.classList.add('queue--dragging');
      const panelRect = queuePanel.getBoundingClientRect();
      if (e.clientY < panelRect.top + 30) queuePanel.scrollTop -= 12;
      else if (e.clientY > panelRect.bottom - 30) queuePanel.scrollTop += 12;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const target = hit && hit.closest ? hit.closest('.q[data-pos]') : null;
      $$('.q', queuePanel).forEach(row => row.classList.remove('drop-before', 'drop-after'));
      if (!target) { queueDrag.to = queueDrag.from; return; }
      const targetPos = Number(target.dataset.pos), after = e.clientY > target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
      target.classList.add(after ? 'drop-after' : 'drop-before');
      const insertion = targetPos + (after ? 1 : 0);
      queueDrag.to = Math.max(0, Math.min(engine.q.order.length - 1, insertion > queueDrag.from ? insertion - 1 : insertion));
    });
    function finishQueuePointer(e) {
      if (!queueDrag || (e && e.pointerId !== queueDrag.pointerId)) return;
      const drag = queueDrag;
      clearQueueDrag();
      if (drag.active) {
        suppressQueueClickUntil = Date.now() + 450;
        if (drag.to !== drag.from) engine.reorderAt(drag.from, drag.to);
      }
    }
    queuePanel.addEventListener('pointerup', finishQueuePointer);
    queuePanel.addEventListener('pointercancel', finishQueuePointer);
    // lyrics
    const lp = $('#panel-lyrics');
    lp.addEventListener('click', e => {
      const l = e.target.closest('.ly');
      if (l && ly.synced && ly.lines[l.dataset.i] != null) { ly.manualUntil = 0; $('#resync').hidden = true; engine.seek(ly.lines[l.dataset.i].t); if (!engine.playing) engine.play(); }
    });
    ['wheel', 'touchstart'].forEach(ev => lp.addEventListener(ev, lyricsManual, { passive: true }));
    $('#resync').addEventListener('click', () => { ly.manualUntil = 0; $('#resync').hidden = true; scrollLyrics(); });

    // playlist dialog
    const dlg = $('#dlg-playlist');
    dlg.addEventListener('click', e => {
      if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
      const b = e.target.closest('[data-pl]'); if (b) addToPlaylist(b.dataset.pl, b.dataset.name);
    });
    $('#plist-new').addEventListener('submit', async e => {
      e.preventDefault();
      const name = e.target.elements.name.value.trim(); if (!name) return;
      try { const r = await VB.api(VB.urls.playlistCreate, { name }); e.target.reset(); addToPlaylist(r.id, r.name); }
      catch (err) { VB.toast('Could not create playlist.', 'error'); }
    });

    // mobile nav
    initNav();
    window.addEventListener('pagehide', () => html.classList.remove('np-open'));

    // focus trap + shortcuts
    document.addEventListener('keydown', e => {
      if (npOpen() && e.key === 'Tab') {
        const f = $$('button:not([disabled]),a[href],input,[tabindex="0"]', np).filter(x => x.offsetParent !== null);
        if (f.length) {
          const first = f[0], last = f[f.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target, tag = t.tagName;
      const typing = (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(t.type)) || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
      if (typing || $('#dlg-playlist').open) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // Inside the Sound Lab a focused slider/switch keeps its own keys (arrows, Space) instead of moving playback.
      if (e.target.closest && e.target.closest('#panel-fx') && ['range', 'checkbox', 'radio'].includes(t.type) && k !== 'Escape') return;
      const hasTrack = !!engine.track;
      if (UI.navKey(e)) return;
      switch (k) {
        case ' ': if (['BUTTON', 'A', 'SUMMARY'].includes(tag)) return; e.preventDefault(); engine.track ? engine.toggle() : startFromAnywhere(); break;
        case 'ArrowLeft': e.preventDefault(); if (e.shiftKey) engine.prev(); else if (hasTrack) engine.seek(engine.audio.currentTime - 5); break;
        case 'ArrowRight': e.preventDefault(); if (e.shiftKey) engine.next(); else if (hasTrack) engine.seek(engine.audio.currentTime + 5); break;
        case 'ArrowUp': e.preventDefault(); engine.setVolume(engine.audio.volume + 0.05); break;
        case 'ArrowDown': e.preventDefault(); engine.setVolume(engine.audio.volume - 0.05); break;
        case 'm': engine.toggleMute(); break;
        case 's': engine.toggleShuffle(); break;
        case 'r': engine.cycleRepeat(); break;
        case 'f': if (hasTrack) toggleFav(engine.track.id); break;
        case 'n': npOpen() ? closeNP() : openNP(); break;
        case 'b': toggleNav(); break;
        case '/': { const q = $('[data-live] [name="q"]'); if (q) { e.preventDefault(); q.focus(); } break; }
        case 'Escape': if (!menu().hidden) closeMenu(true); else if (npOpen()) closeNP(); else closeNav(true); break;
      }
    });
    window.addEventListener('scroll', closeMenu, { passive: true });
    window.addEventListener('resize', closeMenu);

    onVolume(); onMode(); onState(); onTrack(engine.track);
  };

  UI.flash = function (root) {
    $$('[data-flash] li', root).forEach(li => VB.toast(li.textContent, li.dataset.level === 'error' ? 'error' : 'info'));
  };
  UI.updateNav = function () {
    const hp = $('#hud-page'), cur = $('.nav a[aria-current="page"] span');
    if (hp) hp.textContent = (document.title.split(' · ')[0] || 'Velvet Blue');
    $$('.nav a[data-nav]').forEach(a => {
      const exact = a.dataset.nav === 'exact';
      const on = exact ? location.pathname === a.pathname : location.pathname.indexOf(a.pathname) === 0;
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  };
  UI.setFav = setFav; UI.trackById = trackById;
})();
