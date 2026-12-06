/* Web Audio analyser + canvas visualiser. Audio graph is created only on the first user-initiated play. */
(function () {
  'use strict';
  const STYLES = ['bars', 'wave', 'mirror'];

  class Visualizer {
    constructor(canvas, audio) {
      this.c = canvas; this.audio = audio;
      this.g = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      this.style = STYLES.includes(VB.settings.viz) ? VB.settings.viz : 'bars';
      this.ac = null; this.an = null; this.running = false; this.raf = 0; this.t = 0; this.last = 0;
      this.color = '#19d3ff'; this.gain = 1; this.wsm = null; this.gradKey = ''; this.grad = null; this.energy = 0; this.idle = false; this.quiet = 0; this.w = 0; this.h = 0; this.dpr = 1; this.smooth = null;
      if (canvas && window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(canvas);
    }
    ensure() {                       // runs inside a user gesture (play click / key press) or on a play event
      try {
        if (!this.ac) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) { this.failed = true; return; }
          // createMediaElementSource() may only be called ONCE per <audio>; calling it again throws and used to leave the
          // analyser dead after a re-init. Reuse whatever graph already exists on the element.
          const shared = this.audio.__vbGraph;
          if (shared) { this.ac = shared.ac; this.an = shared.an; }
          else {
            this.ac = new AC();
            const src = this.ac.createMediaElementSource(this.audio);
            this.an = this.ac.createAnalyser();
            this.an.fftSize = 2048; this.an.smoothingTimeConstant = 0.72;
            // The Sound Lab may insert its optional chain here. It returns false when bypassed, in which case this
            // stays the untouched original path: source -> analyser -> destination.
            const fx = window.VBSoundLab ? VBSoundLab.attach(this.ac, src, this.an) : false;
            if (!fx) src.connect(this.an);
            this.an.connect(this.ac.destination);
            this.audio.__vbGraph = { ac: this.ac, an: this.an, src };
            this.ac.addEventListener('statechange', () => { if (this.ac.state === 'running') this.wake(); });
            // Audio routed through a suspended context is SILENT, so resume it on any play / gesture / tab return.
            const kick = () => { if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {}); };
            this.audio.addEventListener('play', kick); this.audio.addEventListener('playing', kick);
            document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
            ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, kick, { passive: true }));
          }
          this.freq = new Uint8Array(this.an.frequencyBinCount);
          this.wave = new Uint8Array(this.an.fftSize);
        }
        if (this.ac.state === 'suspended') this.ac.resume().catch(() => {});
        this.wake();
      } catch (e) { console.warn('Audio analysis unavailable:', e); this.an = null; this.failed = true; }
    }
    setColor(c) { this.color = c || '#19d3ff'; }
    cycle() {
      this.style = STYLES[(STYLES.indexOf(this.style) + 1) % STYLES.length];
      this.wake();
      return this.style;
    }
    resize() {
      if (!this.c) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.wake();
      const r = this.c.getBoundingClientRect();
      this.w = Math.max(1, Math.round(r.width * this.dpr)); this.h = Math.max(1, Math.round(r.height * this.dpr));
      if (this.c.width !== this.w) this.c.width = this.w;
      if (this.c.height !== this.h) this.c.height = this.h;
    }
    start() {
      if (this.running || !this.g) return;
      cancelAnimationFrame(this.raf); this.running = true; this.idle = false; this.quiet = 0; this.resize();
      this._loop = ts => {
        if (!this.running) return;
        const gap = VB.motion.reduce ? 120 : 0;       // calm, low-rate meter in reduced-motion mode
        if (gap && ts - this.last < gap) { this.raf = requestAnimationFrame(this._loop); return; }
        this.last = ts; this.draw();
        // Nothing playing and the bars have settled: stop rendering until playback resumes (zero CPU while idle).
        if (this.audio.paused && this.energy < 0.02) { if (++this.quiet > 24) { this.idle = true; return; } } else this.quiet = 0;
        this.raf = requestAnimationFrame(this._loop);
      };
      this.raf = requestAnimationFrame(this._loop);
    }
    wake() { if (this.running && this.idle) { this.idle = false; this.quiet = 0; this.raf = requestAnimationFrame(this._loop); } }
    stop() { this.running = false; cancelAnimationFrame(this.raf); }

    _levels(n) {                    // n values 0..1 taken from the REAL analyser (all zeros when nothing is playing)
      const out = new Float32Array(n);
      if (this.an) {
        this.an.getByteFrequencyData(this.freq);
        const bins = this.freq.length * 0.72;
        for (let i = 0; i < n; i++) {
          const a = Math.floor(Math.pow(i / n, 1.6) * bins), b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 1.6) * bins));
          let m = 0; for (let k = a; k < b; k++) m = Math.max(m, this.freq[k]);
          out[i] = m / 255;
        }
      }
      if (!this.smooth || this.smooth.length !== n) this.smooth = new Float32Array(n);
      for (let i = 0; i < n; i++) { this.smooth[i] += (out[i] - this.smooth[i]) * 0.45; out[i] = this.smooth[i]; }
      return out;
    }

    _gradient(g, W) {               // cached: rebuilt only when the canvas width changes
      if (this.gradKey !== W) {
        const gr = g.createLinearGradient(0, 0, W, 0);
        gr.addColorStop(0, '#2a5bff'); gr.addColorStop(0.55, '#19d3ff'); gr.addColorStop(1, '#8f6bff');
        this.grad = gr; this.gradKey = W;
      }
      return this.grad;
    }
    _wave(g, W, H) {
      this.an.getByteTimeDomainData(this.wave);
      const n = 120, src = this.wave, per = Math.floor(src.length / n);
      if (!this.wsm || this.wsm.length !== n) this.wsm = new Float32Array(n);
      let peak = 0.02;
      for (let i = 0; i < n; i++) {                 // average each slice (removes the jitter), then ease towards it
        let sum = 0; for (let k = 0; k < per; k++) sum += src[i * per + k] - 128;
        const v = sum / per / 128; this.wsm[i] += (v - this.wsm[i]) * 0.55;
        peak = Math.max(peak, Math.abs(this.wsm[i]));
      }
      // gentle auto-gain so quiet and loud tracks both fill the box instead of drawing a flat hairline
      this.gain += (Math.min(5, Math.max(1, 0.8 / peak)) - this.gain) * 0.06;
      this.energy = Math.min(1, peak * 2);
      const pts = [];
      for (let i = 0; i < n; i++) pts.push([(i / (n - 1)) * W, H / 2 + Math.max(-1, Math.min(1, this.wsm[i] * this.gain)) * H * 0.42]);
      const path = () => {
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < n - 1; i++) { const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2; g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my); }
        g.lineTo(pts[n - 1][0], pts[n - 1][1]);
      };
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.globalAlpha = VB.motion.reduce ? 0 : 0.22; g.lineWidth = 9 * this.dpr; path(); g.stroke();   // soft glow without shadowBlur (cheap on the GPU)
      g.globalAlpha = 1; g.lineWidth = 3 * this.dpr; path(); g.stroke();
    }
    draw() {
      const g = this.g, W = this.w, H = this.h;
      if (!W || !H) { this.resize(); return; }
      g.clearRect(0, 0, W, H);
      const grad = this._gradient(g, W);
      g.fillStyle = grad; g.strokeStyle = grad;
      this.energy = 0;
      if (!this.an) {                // no analyser yet (nothing played) or unsupported: a flat baseline, never fake motion
        g.globalAlpha = 0.5; g.fillRect(0, H - 3 * this.dpr, W, 3 * this.dpr); g.globalAlpha = 1;
        if (this.failed) { g.fillStyle = '#8ea3c4'; g.font = (12 * this.dpr) + 'px sans-serif'; g.fillText('Audio analysis is not available in this browser', 6 * this.dpr, H - 12 * this.dpr); }
        return;
      }
      if (this.style === 'wave') { this._wave(g, W, H); return; }
      const n = this.style === 'mirror' ? 40 : 56, lv = this._levels(n);
      const bw = W / n, gapPx = bw * 0.3, skew = H * 0.18;
      for (let i = 0; i < n; i++) {
        this.energy = Math.max(this.energy, lv[i]);
        const v = Math.max(0.02, lv[i]), x = i * bw + gapPx / 2, w = bw - gapPx;
        if (this.style === 'mirror') { const h = v * H * 0.5; this._par(g, x, H / 2 - h, w, h, skew * 0.4); this._par(g, x, H / 2, w, h, skew * 0.4); }
        else { const h = v * H * 0.95; this._par(g, x, H - h, w, h, skew); }
      }
    }
    _par(g, x, y, w, h, sk) {       // skewed bar (parallelogram) for the angular look
      const s = Math.min(sk, h * 0.6);
      g.beginPath(); g.moveTo(x + s, y); g.lineTo(x + w + s, y); g.lineTo(x + w, y + h); g.lineTo(x, y + h); g.closePath(); g.fill();
    }
  }
  window.VBVisualizer = Visualizer;
})();
