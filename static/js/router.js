/* Lightweight client-side navigation so the audio element (and queue) survive page changes. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const A = 'polygon(-30% 0,-30% 0,-50% 100%,-50% 100%)', B = 'polygon(-30% 0,130% 0,110% 100%,-50% 100%)', C = 'polygon(130% 0,130% 0,110% 100%,110% 100%)';
  let token = 0;

  const T = (target, from, to) => new Promise(res => {
    const done = () => res(); to.onComplete = done;
    if (!window.gsap) { res(); return; }
    from ? gsap.fromTo(target, from, to) : gsap.to(target, to);
    setTimeout(res, 1200);               // never let a throttled background tab block navigation
  });
  function wipeIn(quiet) {
    if (VB.motion.reduce || quiet) return Promise.resolve();
    const page = $('#page'), wipe = $('#wipe');
    if (VB.motion.factor < 1) return T(page, null, { opacity: 0, duration: 0.18 });
    wipe.style.visibility = 'visible';
    return T(wipe, { clipPath: A }, { clipPath: B, duration: 0.34, ease: 'power2.in' });
  }
  function wipeOut(quiet) {
    const page = $('#page'), wipe = $('#wipe');
    if (VB.motion.reduce) return Promise.resolve();
    if (quiet) return T(page, { opacity: 0.35 }, { opacity: 1, duration: 0.25, clearProps: 'opacity' });
    if (VB.motion.factor < 1) return T(page, null, { opacity: 1, duration: 0.2, clearProps: 'opacity' });
    return T(wipe, null, { clipPath: C, duration: 0.4, ease: 'power2.out' }).then(() => { wipe.style.visibility = 'hidden'; });
  }
  function progress(on) {
    const bar = $('#loadbar'); if (!bar || !window.gsap) return;
    if (on) gsap.to(bar, { scaleX: 0.75, duration: 0.9, ease: 'power1.out' });
    else gsap.to(bar, { scaleX: 1, duration: 0.15, onComplete: () => gsap.set(bar, { scaleX: 0 }) });
  }

  async function go(url, opts) {
    const o = Object.assign({ push: true, replace: false, method: 'GET', body: null, keepFocus: false, quiet: false }, opts || {});
    const my = ++token;
    let focusName = null;
    if (o.keepFocus) { const a = document.activeElement; if (a && a.closest && a.closest('[data-live]')) focusName = a.name; }
    progress(true);
    const outP = wipeIn(o.quiet);
    let res, text;
    try {
      res = await fetch(url, { method: o.method, body: o.body, credentials: 'same-origin', headers: { 'X-VB-Pjax': '1', 'X-CSRFToken': VB.csrf() }, redirect: 'follow' });
      if (!(res.headers.get('content-type') || '').includes('text/html')) { location.assign(url); return; }
      text = await res.text();
    } catch (e) { progress(false); wipeOut(o.quiet); VB.toast('Network error — please try again.', 'error'); return; }
    if (my !== token) return;
    // Parse through an inert <template>, not DOMParser: DOMParser documents were retained by Chromium (≈1,500 nodes
    // leaked per navigation). Template content is inert (no scripts, no media) and is freed normally.
    const tpl = document.createElement('template');
    tpl.innerHTML = text;
    const frag = tpl.content;
    const next = frag.getElementById('page');
    if (!next || !frag.getElementById('nav')) { location.assign(res.url || url); return; }   // different shell (e.g. login)
    const titleEl = frag.querySelector('title');
    const htmlAttr = n => { const m = new RegExp('<html\\b[^>]*\\bdata-' + n + '="([^"]*)"', 'i').exec(text); return m ? m[1] : null; };
    if (res.status >= 500) { progress(false); wipeOut(o.quiet); VB.toast('Something went wrong on the server.', 'error'); return; }
    await outP;
    if (my !== token) return;

    const page = $('#page');
    document.title = titleEl ? titleEl.textContent : document.title;
    page.innerHTML = next.innerHTML; page.dataset.page = next.dataset.page;
    const b = frag.getElementById('vb-boot');
    if (b) { try { Object.assign(VB.settings, JSON.parse(b.textContent).settings || {}); } catch (e) { /* keep old */ } }
    const h = document.documentElement;
    ['theme', 'intensity', 'motion'].forEach(k => { const v = htmlAttr(k); if (v) h.dataset[k] = v; });
    VB.applyMotion(); if (window.VBParticles) VBParticles.refresh(); if (window.VBBackground) VBBackground.refresh();
    const finalUrl = res.url || url;
    if (o.replace) history.replaceState({}, '', finalUrl); else if (o.push) history.pushState({}, '', finalUrl);
    if (!o.quiet) window.scrollTo(0, 0);
    VBUI.closeNav();
    VBPages.init(page);
    if (focusName) {
      const el = page.querySelector('[data-live] [name="' + focusName + '"]');
      if (el) { el.focus(); try { const n = el.value.length; el.setSelectionRange(n, n); } catch (e) { /* not a text field */ } }
    } else if (!o.quiet) page.focus({ preventScroll: true });
    progress(false); wipeOut(o.quiet);
  }

  function init() {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    document.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
      if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-no-pjax')) return;
      const u = new URL(a.href, location.href);
      if (u.origin !== location.origin || /^\/(admin|accounts)\//.test(u.pathname)) return;
      if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
      e.preventDefault();
      if (VBUI.isNPOpen()) VBUI.closeNP();
      go(u.href);
    });
    document.addEventListener('submit', e => {
      const f = e.target;
      if (e.defaultPrevented || !(f instanceof HTMLFormElement) || f.hasAttribute('data-no-pjax')) return;
      if (f.dataset.confirm && !window.confirm(f.dataset.confirm)) { e.preventDefault(); return; }
      const action = new URL(f.getAttribute('action') || location.href, location.href);
      if (action.origin !== location.origin || /^\/(admin|accounts)\//.test(action.pathname)) return;
      e.preventDefault();
      if ((f.method || 'get').toLowerCase() === 'get') { action.search = new URLSearchParams(new FormData(f)).toString(); go(action.href); }
      else go(action.href, { method: 'POST', body: new FormData(f) });
    });
    window.addEventListener('popstate', () => go(location.href, { push: false }));
  }
  window.VBRouter = { go, init };
})();
