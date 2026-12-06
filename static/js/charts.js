/* Tiny dependency-free SVG charts for the Statistics page (donut + bar chart). Colours are shared so a genre has the same
 * colour in the donut, the legend and the tooltip. Everything is drawn from the numbers passed in: no sample data here. */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#19d3ff', '#3a6bff', '#8f6bff', '#ff6f9c', '#3ce2c0', '#f2c14e', '#7aa2ff'];
  const OTHER = '#6b7a99';
  const el = (n, a, kids) => { const e = document.createElementNS(NS, n); Object.keys(a || {}).forEach(k => e.setAttribute(k, a[k])); (kids || []).forEach(c => e.appendChild(c)); return e; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = ms => { const m = Math.round(ms / 60000); return m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : (m < 1 && ms > 0 ? Math.max(1, Math.round(ms / 1000)) + ' s' : m + ' min'); };

  /** items: [{label, value(ms), pct, sub}] -> returns {select(i)}; onSelect(i|-1) */
  function donut(host, items, o) {
    o = o || {}; host.textContent = '';
    const total = items.reduce((a, b) => a + b.value, 0);
    const R = 90, r = 58, C = 100;
    const svg = el('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': 'Listening time by genre' });
    const center = el('text', { x: C, y: C - 2, 'text-anchor': 'middle', class: 'donut__pct' });
    const sub = el('text', { x: C, y: C + 20, 'text-anchor': 'middle', class: 'donut__sub' });
    const paths = [];
    let a0 = -Math.PI / 2, sel = -1;
    const pt = (rad, a) => [C + rad * Math.cos(a), C + rad * Math.sin(a)];
    items.forEach((it, i) => {
      const color = it.color || (it.label === 'Other' ? OTHER : PALETTE[i % PALETTE.length]); it.color = color;
      const frac = total ? it.value / total : 0, a1 = a0 + Math.min(frac, 0.99999) * Math.PI * 2, big = frac > 0.5 ? 1 : 0;
      const [x0, y0] = pt(R, a0), [x1, y1] = pt(R, a1), [x2, y2] = pt(r, a1), [x3, y3] = pt(r, a0);
      const p = el('path', { d: 'M' + x0 + ' ' + y0 + ' A' + R + ' ' + R + ' 0 ' + big + ' 1 ' + x1 + ' ' + y1 + ' L' + x2 + ' ' + y2 + ' A' + r + ' ' + r + ' 0 ' + big + ' 0 ' + x3 + ' ' + y3 + ' Z',
        fill: color, class: 'donut__seg', tabindex: 0, role: 'button', 'aria-label': it.label + ', ' + it.pct + ' percent, ' + fmt(it.value) });
      p.addEventListener('mouseenter', () => select(i)); p.addEventListener('focus', () => select(i)); p.addEventListener('click', () => select(i));
      p.addEventListener('mouseleave', () => select(-1)); p.addEventListener('blur', () => select(-1));
      svg.appendChild(p); paths.push(p); a0 = a1;
    });
    svg.appendChild(center); svg.appendChild(sub); host.appendChild(svg);
    function select(i) {
      sel = i;
      paths.forEach((p, k) => p.classList.toggle('is-sel', k === i));
      if (i >= 0) { center.textContent = items[i].pct + '%'; sub.textContent = items[i].label.length > 16 ? items[i].label.slice(0, 15) + '…' : items[i].label; }
      else { center.textContent = total ? '100%' : '—'; sub.textContent = total ? fmt(total) : 'no data'; }
      if (o.onSelect) o.onSelect(i);
    }
    select(-1);
    return { select, items };
  }

  /** points: [{label, value, title}] ; options {max label count, unit fn} */
  function bars(host, points, o) {
    o = o || {}; host.textContent = '';
    const W = 640, H = 190, padL = 38, padB = 24, padT = 8;
    const max = Math.max(1, ...points.map(p => p.value));
    const svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.label || 'Listening activity', preserveAspectRatio: 'none' });
    const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true;
    [0, 0.5, 1].forEach(f => {
      const y = padT + (H - padT - padB) * (1 - f);
      svg.appendChild(el('line', { x1: padL, x2: W, y1: y, y2: y, class: 'grid' }));
      const t = el('text', { x: padL - 6, y: y + 3, 'text-anchor': 'end', class: 'axis' }); t.textContent = (o.axis || fmt)(max * f); svg.appendChild(t);
    });
    const n = points.length, slot = (W - padL) / Math.max(1, n), bw = Math.max(2, Math.min(34, slot * 0.7));
    const every = Math.ceil(n / (o.maxLabels || 12));
    points.forEach((p, i) => {
      const h = p.value / max * (H - padT - padB), x = padL + slot * i + (slot - bw) / 2, y = H - padB - h;
      const rect = el('rect', { x, y: p.value ? y : H - padB - 1, width: bw, height: p.value ? Math.max(2, h) : 1, class: 'bar' + (p.value ? '' : ' bar--zero'), tabindex: 0, 'aria-label': p.title });
      const show = () => { tip.hidden = false; tip.textContent = p.title; tip.style.left = Math.min(80, Math.max(2, (x + bw / 2) / W * 100)) + '%'; };
      rect.addEventListener('mouseenter', show); rect.addEventListener('focus', show);
      rect.addEventListener('mouseleave', () => { tip.hidden = true; }); rect.addEventListener('blur', () => { tip.hidden = true; });
      svg.appendChild(rect);
      if (i % every === 0) { const t = el('text', { x: x + bw / 2, y: H - 7, 'text-anchor': 'middle', class: 'axis' }); t.textContent = p.label; svg.appendChild(t); }
    });
    host.appendChild(svg); host.appendChild(tip);
  }
  window.VBCharts = { donut, bars, fmt, PALETTE, OTHER, esc };
})();
