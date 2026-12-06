/* Subtle atmospheric particles. Reads preferences from <html> data attributes (works on every page). */
(function () {
  'use strict';
  const canvas = document.getElementById('particles');
  if (!canvas || !canvas.getContext) return;
  const g = canvas.getContext('2d');
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let parts = [], raf = 0, w = 0, h = 0, running = false, dpr = 1;

  function enabled() {
    const d = document.documentElement.dataset;
    return d.intensity !== 'off' && !(d.motion === 'on' || (d.motion === 'system' && mq.matches));
  }
  function target() {
    const base = { low: 12, normal: 26, high: 44 }[document.documentElement.dataset.intensity] || 26;
    return Math.round(Math.min(base, (w * h) / (dpr * dpr) / 26000));
  }
  function spawn(anywhere) {
    return { x: Math.random() * w, y: anywhere ? Math.random() * h : h + 10, r: (0.6 + Math.random() * 1.8) * dpr,
      vy: (0.12 + Math.random() * 0.5) * dpr, vx: (Math.random() - 0.5) * 0.25 * dpr, a: 0.15 + Math.random() * 0.5,
      ph: Math.random() * 6.28, d: Math.random() < 0.35 };
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.width = Math.round(window.innerWidth * dpr); h = canvas.height = Math.round(window.innerHeight * dpr);
    const n = target(); parts = parts.slice(0, n); while (parts.length < n) parts.push(spawn(true));
  }
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      p.y -= p.vy; p.x += p.vx + Math.sin(ts / 1500 + p.ph) * 0.15 * dpr;
      if (p.y < -10) parts[i] = spawn(false);
      g.globalAlpha = p.a * (0.6 + 0.4 * Math.sin(ts / 700 + p.ph));
      g.fillStyle = p.d ? '#ffffff' : '#19d3ff';
      if (p.d) { g.save(); g.translate(p.x, p.y); g.rotate(Math.PI / 4); g.fillRect(-p.r, -p.r, p.r * 2, p.r * 2); g.restore(); }
      else { g.beginPath(); g.arc(p.x, p.y, p.r, 0, 6.283); g.fill(); }
    }
    g.globalAlpha = 1;
  }
  function start() { if (running) return; running = true; resize(); raf = requestAnimationFrame(frame); }
  function stop() { running = false; cancelAnimationFrame(raf); g.clearRect(0, 0, w, h); }
  function refresh() { if (enabled()) { canvas.style.display = ''; start(); resize(); } else { stop(); canvas.style.display = 'none'; } }
  window.addEventListener('resize', () => { if (running) resize(); });
  window.VBParticles = { refresh, pause() { stop(); }, resume() { refresh(); } };
  refresh();
})();
