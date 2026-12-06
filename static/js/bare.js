/* Intro / welcome screen and auth pages (no player shell on these). */
(function () {
  'use strict';
  const d = document.documentElement.dataset;
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const reduce = d.intensity === 'off' || d.motion === 'on' || (d.motion === 'system' && mq.matches) || !window.gsap;
  const welcome = document.querySelector('[data-welcome]');
  const auth = document.querySelector('[data-auth]');

  if (auth && !reduce) gsap.from(auth, { y: 40, opacity: 0, duration: 0.8, ease: 'power3.out', clearProps: 'transform,opacity' });
  if (!welcome) return;

  const next = welcome.dataset.next;
  document.querySelectorAll('[data-split]').forEach(row => {
    const txt = row.textContent; row.textContent = '';
    Array.from(txt).forEach(ch => { const s = document.createElement('span'); s.className = 'ch'; s.textContent = ch; row.appendChild(s); });
  });
  let leaving = false;
  function leave() {
    if (leaving) return; leaving = true;
    if (reduce) { location.href = next; return; }
    const w = document.createElement('div');
    w.style.cssText = 'position:fixed;inset:0;z-index:99;background:linear-gradient(100deg,#1457d6,#19d3ff);clip-path:polygon(-30% 0,-30% 0,-50% 100%,-50% 100%)';
    document.body.appendChild(w);
    gsap.to(w, { clipPath: 'polygon(-30% 0,130% 0,110% 100%,-50% 100%)', duration: 0.5, ease: 'power2.in', onComplete: () => { location.href = next; } });
    setTimeout(() => { location.href = next; }, 1500);
  }
  document.getElementById('enter').addEventListener('click', e => { e.preventDefault(); leave(); });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return;
    leave();
  });

  if (reduce) return;
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  tl.from('.welcome__band', { xPercent: -140, opacity: 0, duration: 1.2, stagger: 0.12 }, 0)
    .from('.welcome__title .row:first-child .ch', { yPercent: 115, rotate: 8, duration: 0.8, stagger: 0.05 }, 0.3)
    .from('.welcome__title .row:last-child .ch', { yPercent: 115, rotate: -8, duration: 0.8, stagger: 0.06 }, 0.55)
    .from('.welcome__tag', { opacity: 0, letterSpacing: '1.2em', duration: 1.1 }, 1.0)
    .from('.welcome__cta', { opacity: 0, y: 24, duration: 0.7 }, 1.35)
    .from('.welcome__hint', { opacity: 0, duration: 0.6 }, 1.6);
  gsap.to('.welcome__band', { y: 24, duration: 5, ease: 'sine.inOut', yoyo: true, repeat: -1, stagger: 0.6 });
  gsap.to('.welcome__title .row:last-child', { textShadow: '0 0 90px rgba(25,211,255,.95)', duration: 2.2, ease: 'sine.inOut', yoyo: true, repeat: -1 });
})();
