/* Shared helpers and global VB namespace. */
(function () {
  'use strict';
  const bootEl = document.getElementById('vb-boot');
  const boot = bootEl ? JSON.parse(bootEl.textContent) : {};
  const VB = window.VB = {
    boot, settings: boot.settings || {}, urls: boot.urls || {}, user: boot.user || null,
    motion: { reduce: false, factor: 1 }, introDone: Promise.resolve(),
    fmt: VBPure.formatTime,
  };
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  VB.applyMotion = function () {
    const s = VB.settings;
    const reduce = s.reduced === 'on' || (s.reduced === 'system' && mq.matches) || s.intensity === 'off';
    VB.motion.reduce = reduce;
    VB.motion.factor = reduce ? 0 : ({ low: 0.55, normal: 1, high: 1.4 })[s.intensity] || 1;
  };
  VB.applyMotion();
  if (mq.addEventListener) mq.addEventListener('change', () => { VB.applyMotion(); });

  VB.csrf = () => { const m = document.querySelector('meta[name="csrf-token"]'); return m ? m.content : ''; };
  VB.url = (tpl, id) => (tpl || '').replace('{id}', id);
  VB.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  VB.api = async function (url, body, method) {
    const res = await fetch(url, {
      method: method || 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': VB.csrf(), 'Accept': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON */ }
    if (!res.ok) { const err = new Error((data && data.error) || ('HTTP ' + res.status)); err.data = data; throw err; }
    return data;
  };

  VB.toast = function (msg, level, ms) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (level === 'error' ? ' error' : '');
    el.textContent = msg;
    box.appendChild(el);
    if (window.gsap && !VB.motion.reduce) window.gsap.from(el, { x: 40, opacity: 0, duration: 0.35, ease: 'power3.out' });
    setTimeout(() => {
      const done = () => el.remove();
      if (window.gsap && !VB.motion.reduce) window.gsap.to(el, { opacity: 0, x: 30, duration: 0.3, onComplete: done }); else done();
    }, ms || 3600);
  };

  VB.bus = (() => {
    const h = {};
    return { on(e, f) { (h[e] = h[e] || []).push(f); }, emit(e, d) { (h[e] || []).forEach(f => { try { f(d); } catch (err) { console.error(err); } }); } };
  })();
})();
