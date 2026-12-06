/* Bootstrap: one engine, one visualiser, one router for the whole session. */
(function () {
  'use strict';
  if (window.gsap && window.ScrollTrigger) gsap.registerPlugin(ScrollTrigger);
  const audio = document.getElementById('vb-audio');
  const engine = VB.engine = new VBEngine(audio);
  const viz = VB.viz = new VBVisualizer(document.getElementById('viz'), audio);
  engine.hooks.beforePlay = () => viz.ensure();
  if (window.VBTracker) VBTracker.init(engine);

  /* ---- optional, short opening (once per session; skippable; never delays playback) ---- */
  const root = document.documentElement, intro = document.getElementById('intro');
  if (root.dataset.intro === '1' && intro) {
    VB.introDone = new Promise(resolve => {
      let done = false;
      const finish = () => { if (done) return; done = true; delete root.dataset.intro; intro.remove(); resolve(); };
      if (VB.motion.reduce || !window.gsap) { finish(); return; }
      intro.querySelectorAll('[data-split]').forEach(row => {
        const txt = row.textContent; row.textContent = '';
        Array.from(txt).forEach(c => { const s = document.createElement('span'); s.className = 'ch'; s.textContent = c; row.appendChild(s); });
      });
      const rows = intro.querySelectorAll('.intro__w');
      const tl = gsap.timeline({ onComplete: finish, defaults: { ease: 'power3.out' } });
      tl.fromTo('.intro__light', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.9 }, 0)
        .from(rows[0].querySelectorAll('.ch'), { yPercent: 115, duration: 0.6, stagger: 0.045 }, 0.35)
        .from(rows[1].querySelectorAll('.ch'), { yPercent: 115, duration: 0.6, stagger: 0.05 }, 0.55)
        .fromTo('.intro__sweep', { left: '-30%', opacity: 0 }, { left: '112%', opacity: 1, duration: 0.7, ease: 'power2.inOut' }, 1.05)
        .to('.intro__sweep', { opacity: 0, duration: 0.2 }, 1.6)
        .to(intro, { opacity: 0, duration: 0.45, ease: 'power1.inOut' }, 1.95);
      const skip = () => tl.timeScale(6);
      intro.addEventListener('click', skip); document.addEventListener('keydown', skip, { once: true });
    });
  }

  VBUI.init(engine, viz);
  VBPages.init(document.getElementById('page'));
  VBRouter.init();
  engine.restore();
})();
