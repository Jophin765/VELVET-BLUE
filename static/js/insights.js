/* Page scripts for History, Statistics, Profile and Visual management. Called by pages.js for the matching data-page.
 * All text that comes from the database is inserted with textContent / esc(), never as raw HTML. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
  const dur = ms => { const s = Math.round(ms / 1000); if (s < 60) return s + ' s'; const m = Math.floor(s / 60); if (m < 60) return m + ' min ' + String(s % 60).padStart(2, '0') + ' s'; return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'; };
  const clock = s => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0');
  const hours = ms => (ms / 3600000).toFixed(ms >= 36e5 ? 1 : 2) + ' h';
  const I = window.VBInsights = {};
  let cleanups = [];
  const later = fn => cleanups.push(fn);

  /* ------------------------------------------------------------------ HISTORY */
  function initHistory(root) {
    const form = $('[data-hist-form]', root), list = $('[data-hist-list]', root), more = $('[data-hist-more]', root), sub = $('[data-hist-sub]', root);
    let offset = 0, total = 0, loaded = false, seq = 0;
    const params = () => { const p = new URLSearchParams(new FormData(form)); p.set('tz', TZ); [...p.keys()].forEach(k => { if (!p.get(k)) p.delete(k); }); return p; };
    async function load(reset) {
      if (reset) { offset = 0; list.textContent = ''; }
      const my = ++seq, p = params(); p.set('offset', offset); p.set('limit', 100);
      let d; try { d = await (await fetch('/api/history/?' + p, { credentials: 'same-origin' })).json(); } catch (e) { list.innerHTML = '<div class="empty"><h2>History could not be loaded</h2><p>Please try again.</p></div>'; return; }
      if (my !== seq) return;
      total = d.total; offset += d.groups.reduce((a, g) => a + g.items.length, 0);
      if (!loaded) { fill(form.artist, d.artists); fill(form.genre, d.genres); loaded = true; }
      d.groups.forEach(g => {
        let sec = list.querySelector('[data-date="' + g.date + '"]');
        if (!sec) { sec = document.createElement('section'); sec.className = 'hist__day'; sec.dataset.date = g.date; sec.innerHTML = '<h2 class="stitle"></h2><span class="hist__sum"></span><div class="tlist" role="list"></div>'; $('.stitle', sec).textContent = g.label; list.appendChild(sec); sec._ms = 0; }
        sec._ms += g.ms; $('.hist__sum', sec).textContent = dur(sec._ms) + ' listened';
        g.items.forEach(it => $('.tlist', sec).appendChild(row(it)));
      });
      more.hidden = offset >= total;
      const filtered = [...params().keys()].some(k => !['tz'].includes(k));
      sub.textContent = total ? total + ' listening session' + (total === 1 ? '' : 's') + (filtered ? ' match your filters' : ' recorded') : 'Everything you have listened to in VELVET BLUE, newest first.';
      if (!total && reset) list.innerHTML = filtered
        ? '<div class="empty"><h2>Nothing matches these filters</h2><p>Try a different search or date range.</p></div>'
        : '<div class="empty"><h2>No listening history yet</h2><p>Play any song and it will appear here with how long you actually listened.</p></div>';
    }
    function fill(sel, vals) { const keep = sel.value; sel.length = 1; vals.forEach(v => { const o = document.createElement('option'); o.value = o.textContent = v; sel.appendChild(o); }); sel.value = keep; }
    function row(it) {
      const r = document.createElement('div'); r.className = 'trow hist__row' + (it.track ? '' : ' is-gone'); r.setAttribute('role', 'listitem'); r.dataset.uid = it.uid;
      const art = it.track && it.track.thumb ? '<img src="' + esc(it.track.thumb) + '" alt="" loading="lazy" width="48" height="48">' : '<span class="hist__ph" aria-hidden="true">♪</span>';
      r.innerHTML = '<span class="hist__time"></span><span class="trow__art">' + art + '</span><span class="hist__main"><button type="button" class="hist__title" data-h="play"></button><span class="hist__meta"></span></span>' +
        '<span class="hist__listen"></span><span class="hist__st"></span><button class="iconbtn" type="button" data-h="del" aria-label="Remove this record"><svg class="ico"><use href="#i-trash"/></svg></button>';
      $('.hist__time', r).textContent = it.time;
      const t = $('.hist__title', r); t.textContent = it.title; if (!it.track) { t.disabled = true; t.title = 'This song is no longer in your library'; }
      $('.hist__meta', r).textContent = [it.artist || 'Unknown artist', it.album, it.genre].filter(Boolean).join(' · ') + (it.track ? '' : ' · no longer in library');
      $('.hist__listen', r).textContent = clock(it.listened_ms / 1000) + (it.duration_s ? ' of ' + clock(it.duration_s) : '') + ' listened' + (it.duration_s ? ' · ' + it.percent + '%' : '');
      const st = $('.hist__st', r); st.textContent = it.completed ? 'Completed' : 'Partial'; st.classList.toggle('is-done', !!it.completed);
      r._item = it; return r;
    }
    const onClick = async e => {
      const b = e.target.closest('[data-h]'); if (!b) return; const r = b.closest('.hist__row');
      if (b.dataset.h === 'play' && r._item.track) { VB.engine.playList([r._item.track], 0); VB.toast && VB.toast('Playing “' + r._item.title + '”'); }
      if (b.dataset.h === 'del') {
        try { await VB.api('/api/history/' + encodeURIComponent(r._item.uid) + '/delete/', {}); } catch (err) { VB.toast('Could not remove that record', 'error'); return; }
        const day = r.closest('.hist__day'); r.remove(); total--; offset--;
        if (!$('.hist__row', day)) day.remove(); else { day._ms -= r._item.listened_ms; $('.hist__sum', day).textContent = dur(day._ms) + ' listened'; }
        if (!$('.hist__row', list)) load(true);
      }
    };
    list.addEventListener('click', onClick);
    let to = 0; const refresh = () => { clearTimeout(to); to = setTimeout(() => load(true), 250); };
    form.addEventListener('input', refresh); form.addEventListener('change', refresh); form.addEventListener('submit', e => e.preventDefault());
    $('[data-hist-reset]', root).addEventListener('click', () => { form.reset(); load(true); });
    more.addEventListener('click', () => load(false));
    $('[data-hist-clear]', root).addEventListener('click', async () => {
      const ok = await VBConfirm.ask({ title: 'Clear all listening history?', body: 'This permanently deletes every listening record and resets your statistics. Your music, playlists and favourites are not affected.', ok: 'Clear history', danger: true });
      if (!ok) return;
      try { await VB.api('/api/history/clear/', { confirm: 1 }); VB.toast('History cleared'); load(true); } catch (err) { VB.toast('Could not clear history', 'error'); }
    });
    later(() => clearTimeout(to));
    load(true);
  }

  /* ------------------------------------------------------------------ STATISTICS */
  function initStats(root) {
    let range = '7d', group = 'daily', data = null, seq = 0;
    const set = (k, v) => { const e = $('[data-s="' + k + '"]', root); if (e) e.textContent = v; };
    async function load() {
      const my = ++seq;
      let d; try { d = await (await fetch('/api/stats/?range=' + range + '&tz=' + encodeURIComponent(TZ), { credentials: 'same-origin' })).json(); } catch (e) { VB.toast('Statistics could not be loaded', 'error'); return; }
      if (my !== seq) return; data = d; render();
    }
    function render() {
      const d = data, empty = $('[data-stats-empty]', root), body = $('[data-stats-body]', root);
      empty.hidden = !d.empty; body.classList.toggle('is-empty', d.empty);
      $('[data-stats-sub]', root).textContent = d.empty ? 'Calculated from your actual listening history.' : d.start + (d.start === d.end ? '' : ' → ' + d.end) + ' · times shown in ' + d.tz;
      const t = d.totals, h = d.highlights;
      set('total', d.empty ? '0 min' : dur(t.ms)); set('sessions', t.sessions); set('played', t.songs_played); set('unique', t.unique_songs);
      set('avg', dur(t.avg_daily_ms)); set('longest', h.longest_session ? dur(h.longest_session.ms) : '–');
      chart(); hourly(); genres(); highlights(); tops();
    }
    function chart() {
      const d = data; let pts;
      if (group === 'weekly') pts = d.weekly.map(w => ({ label: w.week.slice(5), value: w.ms, title: 'Week of ' + w.week + ': ' + dur(w.ms) }));
      else if (group === 'monthly') pts = d.monthly.map(m => ({ label: m.month, value: m.ms, title: m.month + ': ' + dur(m.ms) }));
      else pts = d.daily.map(x => ({ label: x.date.slice(5), value: x.ms, title: x.date + ': ' + dur(x.ms) }));
      VBCharts.bars($('[data-chart="activity"]', root), pts, { label: 'Listening time per ' + group.replace('ly', ''), maxLabels: 10 });
    }
    function hourly() {
      const hs = data.hourly, sum = hs.reduce((a, b) => a + b, 0), enough = data.totals.sessions >= 3 && sum > 0;
      VBCharts.bars($('[data-chart="hourly"]', root), hs.map((v, i) => ({ label: String(i).padStart(2, '0'), value: v, title: String(i).padStart(2, '0') + ':00 – ' + String(i).padStart(2, '0') + ':59 · ' + dur(v) })), { maxLabels: 12, label: 'Listening time by hour' });
      $('[data-hourly-note]', root).textContent = enough ? '' : 'Hour-of-day patterns appear once you have a few sessions in this period.';
    }
    function genres() {
      const host = $('[data-chart="donut"]', root), legend = $('[data-legend]', root); legend.textContent = '';
      const g = data.genres;
      if (!g.length) { host.textContent = ''; legend.innerHTML = '<li class="legend__none">No genre data in this period.</li>'; VBCharts.donut(host, [], {}); return; }
      const dn = VBCharts.donut(host, g.map(x => ({ label: x.genre, value: x.ms, pct: x.pct })), { onSelect: i => $$('li', legend).forEach((li, k) => li.classList.toggle('is-sel', k === i)) });
      g.forEach((x, i) => {
        const li = document.createElement('li'); li.innerHTML = '<button type="button"><i></i><span class="legend__n"></span><span class="legend__p"></span><span class="legend__t"></span></button>';
        $('i', li).style.background = dn.items[i].color; $('.legend__n', li).textContent = x.genre; $('.legend__p', li).textContent = x.pct + '%'; $('.legend__t', li).textContent = dur(x.ms) + ' · ' + x.plays + ' play' + (x.plays === 1 ? '' : 's') + (x.includes ? ' · ' + x.includes.length + ' genres' : '');
        const b = $('button', li); b.addEventListener('mouseenter', () => dn.select(i)); b.addEventListener('focus', () => dn.select(i)); b.addEventListener('mouseleave', () => dn.select(-1)); b.addEventListener('blur', () => dn.select(-1));
        legend.appendChild(li);
      });
    }
    function highlights() {
      const h = data.highlights, t = data.totals, dl = $('[data-highlights]', root); dl.textContent = '';
      const add = (k, v, s) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; if (s) { const sp = document.createElement('small'); sp.textContent = s; dd.appendChild(sp); } dl.append(dt, dd); };
      add('Most-played song', h.top_song ? h.top_song.title : '–', h.top_song ? h.top_song.artist + ' · ' + h.top_song.plays + ' plays' : '');
      add('Favourite artist', h.top_artist ? h.top_artist.artist : '–', h.top_artist ? dur(h.top_artist.ms) : '');
      add('Favourite genre', h.top_genre ? h.top_genre.genre : '–', h.top_genre ? h.top_genre.pct + '% of listening' : '');
      add('Longest session', h.longest_session ? dur(h.longest_session.ms) : '–', h.longest_session ? h.longest_session.title : '');
      add('Lifetime listening', hours(t.lifetime_ms), 'all time');
      add('Longest streak', h.longest_streak_days + ' day' + (h.longest_streak_days === 1 ? '' : 's'), h.current_streak_days ? 'current: ' + h.current_streak_days : 'consecutive days with listening');
    }
    function tops() {
      [['songs', data.top_songs, x => [x.title, (x.artist || 'Unknown artist') + ' · ' + x.plays + ' play' + (x.plays === 1 ? '' : 's') + ' · ' + dur(x.ms)]], ['artists', data.top_artists, x => [x.artist, x.plays + ' play' + (x.plays === 1 ? '' : 's') + ' · ' + dur(x.ms)]]].forEach(([k, arr, f]) => {
        const ol = $('[data-top="' + k + '"]', root); ol.textContent = '';
        if (!arr.length) { const li = document.createElement('li'); li.className = 'top__none'; li.textContent = 'Nothing yet'; ol.appendChild(li); return; }
        arr.forEach(x => { const [a, b] = f(x), li = document.createElement('li'); li.innerHTML = '<b></b><small></small>'; $('b', li).textContent = a; $('small', li).textContent = b; ol.appendChild(li); });
      });
    }
    $$('[data-range]', root).forEach(b => b.addEventListener('click', () => { range = b.dataset.range; $$('[data-range]', root).forEach(x => x.setAttribute('aria-selected', String(x === b))); load(); }));
    $$('[data-group]', root).forEach(b => b.addEventListener('click', () => { group = b.dataset.group; $$('[data-group]', root).forEach(x => x.setAttribute('aria-selected', String(x === b))); if (data) chart(); }));
    load();
  }


  /* ------------------------------------------------------------------ PROFILE */
  function initProfile(root) {
    const form = $('[data-prof-form]', root), file = $('[data-prof-file]', root), info = $('[data-prof-info]', root), prev = $('[data-prof-preview]', root);
    const bio = $('#p-bio', root), count = $('[data-bio-count]', root);
    const lt = $('[data-lifetime]', root); if (lt) lt.textContent = hours(+lt.dataset.lifetime);
    // the menu footer lives outside the swapped page, so mirror the saved name/avatar into it right away
    const nm = $('[data-prof-name]', root), av = $('[data-prof-avatar]', root), nn = document.querySelector('[data-nav-name]'), na = document.querySelector('[data-nav-avatar]');
    if (nm && nn) nn.textContent = nm.textContent; if (av && na) na.src = av.src;
    bio.addEventListener('input', () => { count.textContent = bio.value.length + '/' + bio.maxLength; });
    let blobUrl = '';
    const reset = () => { if (blobUrl) URL.revokeObjectURL(blobUrl); blobUrl = ''; prev.hidden = true; prev.removeAttribute('src'); info.textContent = ''; info.classList.remove('is-bad'); };
    const bad = t => { info.textContent = t; info.classList.add('is-bad'); file.value = ''; };
    file.addEventListener('change', () => {
      reset(); const f = file.files && file.files[0]; if (!f) return;
      if (!/\.(jpe?g|png|webp)$/i.test(f.name) || !/^image\/(jpeg|png|webp)$/.test(f.type || 'image/jpeg')) { bad('Please choose a JPG, PNG or WebP image.'); return; }
      if (f.size > 5 * 1048576) { bad('That image is larger than 5 MB.'); return; }
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); if (Math.min(img.width, img.height) < 64) { bad('That image is too small (minimum 64 × 64).'); return; } crop(img, f); };
      img.onerror = () => { URL.revokeObjectURL(url); bad('That file could not be read as an image.'); };
      img.src = url;
    });
    function crop(img, f) {
      const d = document.createElement('dialog'); d.className = 'vbdlg crop';
      d.innerHTML = '<form method="dialog"><h2>Position your picture</h2><p>Drag to move, use the slider to zoom.</p><div class="crop__stage"><canvas width="320" height="320" tabindex="0" aria-label="Drag to position the picture"></canvas></div>' +
        '<input type="range" min="1" max="4" step="0.01" value="1" aria-label="Zoom"><div class="btn-row"><button class="btn btn--ghost" value="cancel" data-c="no">Cancel</button><button class="btn" value="ok" data-c="ok">Use this crop</button></div></form>';
      document.body.appendChild(d);
      const cv = $('canvas', d), g = cv.getContext('2d'), z = $('input', d), S = 320;
      let zoom = 1, ox = 0, oy = 0, drag = null;
      const base = () => S / Math.min(img.width, img.height);
      const clamp = () => { const w = img.width * base() * zoom, h = img.height * base() * zoom; ox = Math.min(0, Math.max(S - w, ox)); oy = Math.min(0, Math.max(S - h, oy)); };
      const draw = () => { clamp(); g.clearRect(0, 0, S, S); g.drawImage(img, ox, oy, img.width * base() * zoom, img.height * base() * zoom); g.save(); g.fillStyle = 'rgba(2,6,23,.62)'; g.beginPath(); g.rect(0, 0, S, S); g.arc(S / 2, S / 2, S / 2 - 6, 0, 7, true); g.fill('evenodd'); g.restore(); g.strokeStyle = '#19d3ff'; g.lineWidth = 2; g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 6, 0, 7); g.stroke(); };
      ox = (S - img.width * base()) / 2; oy = (S - img.height * base()) / 2; draw();
      cv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, ox, oy }; cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', e => { if (!drag) return; ox = drag.ox + (e.clientX - drag.x) * (S / cv.getBoundingClientRect().width); oy = drag.oy + (e.clientY - drag.y) * (S / cv.getBoundingClientRect().height); draw(); });
      cv.addEventListener('pointerup', () => { drag = null; });
      z.addEventListener('input', () => { const c = (S / 2 - ox) / (img.width * base() * zoom), r = (S / 2 - oy) / (img.height * base() * zoom); zoom = +z.value; ox = S / 2 - c * img.width * base() * zoom; oy = S / 2 - r * img.height * base() * zoom; draw(); });
      let ok = false;
      $('[data-c="ok"]', d).addEventListener('click', e => { e.preventDefault(); ok = true; d.close(); });
      $('[data-c="no"]', d).addEventListener('click', e => { e.preventDefault(); d.close(); });
      d.addEventListener('close', () => {
        d.remove();
        if (!ok) { file.value = ''; return; }
        const out = document.createElement('canvas'); out.width = out.height = 512; const k = 512 / S, og = out.getContext('2d');
        og.drawImage(img, ox * k, oy * k, img.width * base() * zoom * k, img.height * base() * zoom * k);
        out.toBlob(b => {
          if (!b) { info.textContent = 'Your browser could not prepare the cropped picture; the original will be centre-cropped instead.'; return; }
          try { const dt = new DataTransfer(); dt.items.add(new File([b], 'avatar.png', { type: 'image/png' })); file.files = dt.files; } catch (e) { /* keep the original file */ }
          blobUrl = URL.createObjectURL(b); prev.src = blobUrl; prev.hidden = false; info.textContent = 'New picture ready: press Save profile to apply it.';
        }, 'image/png');
      });
      d.showModal();
    }
    later(reset);
  }

  /* ------------------------------------------------------------------ VISUALS LIBRARY */
  function initVisuals(root) {
    const host = $('[data-vis]', root); if (!host) return;
    const max = (+host.dataset.maxMb || 200) * 1048576;
    const refresh = () => VBRouter.go(location.href, { push: false });
    async function post(url, fd) {
      const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRFToken': VB.csrf(), 'Accept': 'application/json' }, body: fd });
      let d = {}; try { d = await r.json(); } catch (e) { /* ignore */ }
      return { ok: r.ok && d.ok, status: r.status, d };
    }
    const fd = o => { const f = new FormData(); Object.keys(o).forEach(k => f.append(k, o[k])); return f; };
    host.addEventListener('click', async e => {
      const b = e.target.closest('button[data-v]'); if (!b) return;
      const row = b.closest('.vis__row'), title = row.dataset.title, k = b.dataset.v;
      if (k === 'preview') { const v = $('video', row); if (v.paused) { v.play().catch(() => {}); b.textContent = 'Stop'; } else { v.pause(); v.currentTime = 0; b.textContent = 'Preview'; } return; }
      if (k === 'remove') {
        const ok = await VBConfirm.ask({ title: 'Remove this video from “' + title + '”?', body: 'The song goes back to its normal artwork. The video file is NOT deleted: it stays in your visuals library.', ok: 'Remove from song' });
        if (!ok) return; const r = await post('/library/visuals/track/' + row.dataset.track + '/remove/', fd({}));
        if (!r.ok) { VB.toast((r.d && r.d.error) || 'Could not remove the video', 'error'); return; } VB.toast('Removed from “' + title + '”; the file was kept'); refresh();
      }
      if (k === 'assign') {
        const sel = $('[data-v="pick"]', row); if (!sel.value) { VB.toast('Choose a song first', 'error'); return; }
        const r = await post('/library/visuals/' + row.dataset.asset + '/assign/', fd({ track_id: sel.value }));
        if (!r.ok) { VB.toast((r.d && r.d.error) || 'Could not assign the video', 'error'); return; } VB.toast('Video assigned'); refresh();
      }
      if (k === 'delete') await del(row, false);
    });
    async function del(row, detach) {
      const title = row.dataset.title, shared = row.dataset.shared === '1';
      const details = ['The video file will be erased from storage and cannot be recovered.', 'Your music, playlists and history are not affected.'];
      if (shared) details.push('Other songs use this same file; you will be asked what to do about them.');
      const ok = detach ? true : await VBConfirm.ask({ title: 'Permanently delete this video file?', body: '“' + title + '”', details, ok: 'Delete permanently', danger: true });
      if (!ok) return;
      const r = await post('/library/visuals/' + row.dataset.asset + '/delete/', fd(Object.assign({ confirm: 1 }, row.dataset.track ? { track_id: row.dataset.track } : {}, detach ? { detach: 1 } : {})));
      if (r.status === 409) {
        const again = await VBConfirm.ask({ title: 'Other songs use this video', body: 'It is also assigned to: ' + (r.d.songs || []).join(', ') + '. Deleting the file removes the video from all of them (their music is not touched).', ok: 'Delete and unplug from all', danger: true });
        if (again) await del(row, true); return;
      }
      if (!r.ok) { VB.toast((r.d && r.d.error) || 'Could not delete the file', 'error'); return; }
      VB.toast('Video file deleted'); refresh();
    }
    host.addEventListener('change', async e => {
      const inp = e.target.closest('input[data-v="replace"]'); if (!inp || !inp.files[0]) return;
      const f = inp.files[0], row = inp.closest('.vis__row');
      if (!/\.(mp4|webm)$/i.test(f.name)) { VB.toast('Please choose an MP4 or WebM video.', 'error'); inp.value = ''; return; }
      if (f.size > max) { VB.toast('That file is larger than ' + (max / 1048576) + ' MB.', 'error'); inp.value = ''; return; }
      const url = URL.createObjectURL(f);
      const ok = await VBConfirm.ask({ title: 'Replace the video for “' + row.dataset.title + '”?', body: 'New file: ' + f.name + ' (' + (f.size / 1048576).toFixed(1) + ' MB). The current video is kept in your library; nothing is deleted.', ok: 'Replace' });
      URL.revokeObjectURL(url); if (!ok) { inp.value = ''; return; }
      const r = await post('/library/visuals/track/' + row.dataset.track + '/replace/', fd({ video: f }));
      inp.value = ''; if (!r.ok) { VB.toast((r.d && r.d.error) || 'Could not replace the video', 'error'); return; } VB.toast('Video replaced; the old file was kept'); refresh();
    });
  }

  /* ------------------------------------------------------------------ confirm-before-submit for destructive forms (data-dlg) */
  function stopTrack(id) {
    const e = VB.engine; if (!e || !e.q) return;
    try { e.audio.pause(); const arr = e.q.ordered(); for (let p = arr.length - 1; p >= 0; p--) if (arr[p] && arr[p].id === id) e.removeAt(p); } catch (err) { /* queue already gone */ }
  }
  if (!I._dlg) {
    I._dlg = true;
    document.addEventListener('submit', async e => {
      const f = e.target; if (!(f instanceof HTMLFormElement) || !f.hasAttribute('data-dlg') || f._ok) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const d = f.dataset;
      const res = await VBConfirm.ask({ title: d.dlgTitle, body: d.dlgBody, ok: d.dlgOk, danger: d.dlgDanger !== undefined, checkbox: d.dlgCheck ? { label: d.dlgCheck } : null });
      if (!res) return;
      const h = f.querySelector('[data-dlg-hidden]'); if (h) h.value = res.checked ? '1' : '0';
      if (d.trackId) stopTrack(+d.trackId);             // never delete a song out from under the player
      f._ok = true; f.requestSubmit();
    }, true);
  }

  I.init = function (root, id) {
    cleanups.forEach(f => { try { f(); } catch (e) { /* ignore */ } }); cleanups = [];
    if (id === 'history') initHistory(root);
    if (id === 'stats') initStats(root);
    if (id === 'profile') initProfile(root);
    if (id === 'visuals') initVisuals(root);
    if (I.extra) I.extra(root, id, { $, $$, esc, dur, later });
  };
})();
