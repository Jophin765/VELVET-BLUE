/* Per-page behaviour: entrance animations, live search, playlist sorting, uploads, settings preview. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const P = window.VBPages = {};
  let io = null;

  function reveal(root) {
    if (io) { io.disconnect(); io = null; }
    if (window.ScrollTrigger) ScrollTrigger.getAll().forEach(t => t.kill());
    if (VB.motion.reduce || !window.gsap) return;
    const f = VB.motion.factor, vh = window.innerHeight;
    const inView = [], below = [];
    $$('[data-reveal],[data-reveal-item]', root).forEach(el => (el.getBoundingClientRect().top < vh * 0.95 ? inView : below).push(el));
    if (inView.length) gsap.from(inView, { y: 34 * f, opacity: 0, duration: 0.7, stagger: 0.07, ease: 'power3.out', clearProps: 'transform,opacity' });
    if (window.ScrollTrigger) below.forEach(el => gsap.from(el, { y: 40 * f, opacity: 0, duration: 0.7, ease: 'power3.out', clearProps: 'transform,opacity', scrollTrigger: { trigger: el, start: 'top 92%', once: true } }));
    const rows = $$('.trow', root);
    if (rows.length) gsap.from(rows.slice(0, 14), { x: -30 * f, opacity: 0, duration: 0.5, stagger: 0.035, delay: 0.15, ease: 'power2.out', clearProps: 'transform,opacity' });
    const rest = rows.slice(14);
    if (rest.length && 'IntersectionObserver' in window) {
      rest.forEach(r => r.classList.add('pre'));
      io = new IntersectionObserver(es => es.forEach(en => {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        gsap.to(en.target, { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out', onComplete: () => { en.target.classList.remove('pre'); gsap.set(en.target, { clearProps: 'transform,opacity' }); } });
      }), { rootMargin: '0px 0px 8% 0px' });
      rest.forEach(r => io.observe(r));
    }
    if (window.ScrollTrigger && VB.motion.factor >= 1) {
      $$('.feature__art,.dhead__art', root).forEach(el => gsap.to(el, { y: -30 * f, ease: 'none', scrollTrigger: { trigger: el, scrub: 0.6, start: 'top bottom', end: 'bottom top' } }));
      setTimeout(() => ScrollTrigger.refresh(), 500);
    }
  }

  function heroEntrance(root) {
    const t = $('.dh__title', root);
    if (!t || VB.motion.reduce || !window.gsap) return;
    const f = VB.motion.factor;
    gsap.timeline({ defaults: { ease: 'power4.out' } })
      .from($$('.dh__geo i', root), { opacity: 0, scaleY: 0.2, transformOrigin: '50% 0', duration: 0.9, stagger: 0.1, clearProps: 'transform,opacity' }, 0)
      .from($$('.w', t), { yPercent: 115, duration: 0.9, stagger: 0.09, clearProps: 'transform' }, 0.1)
      .from($$('.dh__echo', t), { opacity: 0, x: -10, y: -8, duration: 1, clearProps: 'transform,opacity' }, 0.55)
      .fromTo($('.dh__row--blue', t), { textShadow: '0 0 0 rgba(25,211,255,0), 4px 4px 0 #0b2e7a' }, { textShadow: '0 0 30px rgba(25,211,255,.7), 4px 4px 0 #0b2e7a', duration: 1.1, ease: 'sine.out', clearProps: 'textShadow' }, 0.4)
      .from($$('[data-dh-fade]', root), { opacity: 0, y: 16 * f, duration: 0.7, stagger: 0.1, clearProps: 'transform,opacity' }, 0.8);
  }

  function initLive(root) {
    $$('[data-live]', root).forEach(form => {
      const q = form.querySelector('[name="q"]'); let t;
      const submit = () => {
        const p = new URLSearchParams();
        new FormData(form).forEach((v, k) => { if (String(v).trim() !== '' && !(k === 'sort' && v === 'recent')) p.set(k, v); });
        VBRouter.go(location.pathname + (p.toString() ? '?' + p.toString() : ''), { replace: true, quiet: true, keepFocus: true });
      };
      if (q) q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(submit, 300); });
      form.addEventListener('change', e => { if (e.target.name === 'artist') { const al = form.querySelector('[name="album"]'); if (al) al.value = ''; } submit(); });
      form.addEventListener('submit', e => { e.preventDefault(); submit(); });
    });
  }

  function initPlaylist(root) {
    const list = $('[data-sortable]', root);
    P.playlistAct = null;
    if (!list) return;
    const urlReorder = list.dataset.urlReorder, urlRemove = list.dataset.urlRemove;
    let dragging = null;
    const renumber = () => $$('.trow', list).forEach((r, i) => { const n = $('.n', r); if (n) n.textContent = i + 1; });
    const commit = async () => {
      renumber();
      try { await VB.api(urlReorder, { order: $$('.trow', list).map(r => Number(r.dataset.id)) }); VB.toast('Order saved.'); }
      catch (e) { VB.toast('Could not save the new order.', 'error'); }
    };
    list.addEventListener('dragstart', e => {
      const row = e.target.closest && e.target.closest('.trow'); if (!row) return;
      dragging = row; e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', row.dataset.id); } catch (err) { /* ignore */ }
      row.style.opacity = '0.5';
    });
    list.addEventListener('dragover', e => {
      if (!dragging) return; e.preventDefault();
      const over = e.target.closest('.trow'); if (!over || over === dragging) return;
      const r = over.getBoundingClientRect();
      list.insertBefore(dragging, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    list.addEventListener('dragend', () => { if (!dragging) return; dragging.style.opacity = ''; dragging = null; commit(); });
    P.playlistAct = async (act, row) => {
      if (act === 'up' && row.previousElementSibling) { list.insertBefore(row, row.previousElementSibling); await commit(); const b = $('[data-act="up"]', row); if (b) b.focus(); }
      else if (act === 'down' && row.nextElementSibling) { list.insertBefore(row.nextElementSibling, row); await commit(); const b = $('[data-act="down"]', row); if (b) b.focus(); }
      else if (act === 'remove') {
        try { await VB.api(urlRemove, { track_id: Number(row.dataset.id) }); VBRouter.go(location.href, { replace: true, quiet: true }); VB.toast('Removed from playlist.'); }
        catch (e) { VB.toast('Could not remove the track.', 'error'); }
      }
    };
  }

  function initUpload(root) {
    const drop = $('#drop', root), input = $('#files', root), ul = $('#ulist', root);
    if (!drop) return;
    const max = Number(drop.dataset.maxMb || 100) * 1048576;
    const AUDIO = ['mp3', 'wav', 'flac', 'm4a', 'ogg'], LYR = ['lrc', 'txt'];
    const ext = n => (n.split('.').pop() || '').toLowerCase();
    const stem = n => n.replace(/\.[^.]+$/, '').toLowerCase();
    const queue = []; let busy = false;
    const addItem = name => {
      const li = document.createElement('li');
      li.innerHTML = '<span></span><small>Waiting…</small><div class="bar2"><i></i></div>';
      li.firstChild.textContent = name; ul.appendChild(li); return li;
    };
    const fail = (li, msg) => { li.className = 'fail'; li.querySelector('small').textContent = msg; };
    const handle = files => {
      files = Array.from(files);
      const lrc = new Map(); files.filter(f => LYR.includes(ext(f.name))).forEach(f => lrc.set(stem(f.name), f));
      const used = new Set();
      files.filter(f => AUDIO.includes(ext(f.name))).forEach(f => {
        const l = lrc.get(stem(f.name)); if (l) used.add(l);
        queue.push({ file: f, lyrics: l || null, li: addItem(f.name) });
      });
      files.filter(f => !AUDIO.includes(ext(f.name)) && !used.has(f)).forEach(f =>
        fail(addItem(f.name), LYR.includes(ext(f.name)) ? 'No matching audio file selected.' : 'Unsupported file type.'));
      run();
    };
    const send = it => new Promise((resolve, reject) => {
      const fd = new FormData(); fd.append('audio', it.file); if (it.lyrics) fd.append('lyrics', it.lyrics);
      const x = new XMLHttpRequest(); x.open('POST', VB.urls.upload);
      x.setRequestHeader('X-CSRFToken', VB.csrf()); x.setRequestHeader('Accept', 'application/json');
      const bar = it.li.querySelector('.bar2 i');
      x.upload.onprogress = e => { if (e.lengthComputable) { bar.style.width = (e.loaded / e.total * 100) + '%'; it.li.querySelector('small').textContent = Math.round(e.loaded / e.total * 100) + '%'; } };
      x.onload = () => {
        let d = null; try { d = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
        if (x.status < 300 && d && d.ok) resolve(d); else reject(new Error((d && d.error) || 'Upload failed.'));
      };
      x.onerror = () => reject(new Error('Network error.'));
      x.send(fd);
    });
    const run = async () => {
      if (busy) return; busy = true; let ok = 0, n = 0;
      while (queue.length) {
        const it = queue.shift(); n++;
        if (it.file.size > max) { fail(it.li, 'Larger than the ' + (max / 1048576) + ' MB limit.'); continue; }
        try { const r = await send(it); it.li.className = 'ok'; it.li.querySelector('small').textContent = 'Added: ' + r.track.title + ' — ' + r.track.artist; it.li.querySelector('.bar2 i').style.width = '100%'; ok++; }
        catch (e) { fail(it.li, e.message); }
      }
      busy = false;
      if (n) VB.toast('Uploaded ' + ok + ' of ' + n + ' file' + (n > 1 ? 's' : '') + '.', ok ? 'info' : 'error');
    };
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => handle(e.dataTransfer.files));
    input.addEventListener('change', () => { handle(input.files); input.value = ''; });
  }

  function initTrackEdit(root) {
    const ed = $('[data-vv-editor]', root); if (!ed) return;
    const input = $('[data-vv-input]', ed), info = $('[data-vv-info]', ed), prev = $('[data-vv-new]', ed);
    const max = (+ed.dataset.maxMb || 200) * 1048576; let url = '';
    const clear = () => { if (url) { URL.revokeObjectURL(url); url = ''; } prev.removeAttribute('src'); prev.hidden = true; prev.load(); };
    const say = (txt, bad) => { info.textContent = txt; info.classList.toggle('is-bad', !!bad); };
    const clock = d => Math.floor(d / 60) + ':' + String(Math.round(d % 60)).padStart(2, '0');
    input.addEventListener('change', () => {
      clear(); say('');
      const f = input.files && input.files[0]; if (!f) return;
      if (!/\.(mp4|webm)$/i.test(f.name)) { say('Please choose an MP4 or WebM video.', true); return; }
      if (f.size > max) { say('This file is ' + (f.size / 1048576).toFixed(0) + ' MB; the limit is ' + (max / 1048576) + ' MB.', true); return; }
      url = URL.createObjectURL(f); prev.muted = true; prev.src = url; prev.hidden = false;
      prev.addEventListener('loadedmetadata', () => {
        const w = prev.videoWidth, h = prev.videoHeight, mb = (f.size / 1048576).toFixed(1) + ' MB';
        say(f.name + ' · ' + clock(prev.duration) + ' · ' + w + '×' + h + ' · ' + mb + (h <= w ? ' — this is not a portrait video; the server will refuse it.' : ''), h <= w);
      }, { once: true });
      prev.addEventListener('error', () => say('Your browser cannot preview this file. It will be checked again when you save.', true), { once: true });
    });
    P._cleanup = clear;
  }

  function initSettings(root) {
    const f = $('form', root); if (!f) return;
    const vol = f.elements.default_volume;
    const paintVol = () => { if (vol) vol.style.setProperty('--p', vol.value + '%'); };
    paintVol(); if (vol) vol.addEventListener('input', paintVol);
    f.addEventListener('change', () => {
      const d = document.documentElement.dataset, v = n => f.elements[n] && f.elements[n].value;
      d.theme = v('theme'); d.intensity = v('animation_intensity'); d.motion = v('reduced_motion');
      Object.assign(VB.settings, { theme: d.theme, intensity: d.intensity, reduced: d.motion });
      VB.applyMotion(); if (window.VBParticles) VBParticles.refresh(); if (window.VBBackground) VBBackground.refresh();
    });
  }

  P.init = function (root) {
    if (P._cleanup) { try { P._cleanup(); } catch (e) { /* ignore */ } P._cleanup = null; }
    VB.pages.load();
    VBUI.flash(root);
    VBUI.updateNav();
    VBUI.markPlaying();
    initLive(root);
    const id = root.dataset.page;
    P.playlistAct = null;
    if (id === 'playlist') initPlaylist(root);
    if (id === 'upload') initUpload(root);
    if (id === 'track-edit') initTrackEdit(root);
    if (id === 'settings') initSettings(root);
    if (window.VBInsights) VBInsights.init(root, id);
    VB.introDone.then(() => { reveal(root); heroEntrance(root); });
  };
})();
