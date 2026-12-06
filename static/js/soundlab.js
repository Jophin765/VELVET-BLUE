/* VELVET SOUND LAB — optional master effects with a complete bypass.
 *
 * The single <audio> element stays the only sound source. With effects off the graph is EXACTLY the original one:
 *     <audio> -> MediaElementSource -> AnalyserNode -> destination
 *
 * Effects on inserts one chain between the source and the analyser:
 *     source -> pre(1) -> lowshelf(Bass) ->┬ dry(1) ─────────────────────────────┬-> post(1) -> AnalyserNode
 *                                          └ delay -> convolver -> damp -> wet ┘
 *
 * Deliberate limits: no automatic gain or compression of normal playback. The only dynamics stage is a safety
 * limiter at the very end of the chain (threshold -1 dBFS, ratio 20:1) that does nothing at all until the boosted
 * signal would actually clip the output; it is disconnected with the rest of the chain when effects are bypassed.
 * Bypass disconnects both edges of the chain and restores the direct source -> analyser edge, so a bypassed session
 * does no extra audio work. Nodes are created only the first time an effect is enabled.
 *
 * Slowed + Reverb uses the element's playbackRate (speed and pitch fall together). There is no pitch shifter.
 */
(function () {
  'use strict';
  const SLOW_RATE = 0.85;
  const DEFAULTS = { on: false, bass: 0, wet: 0, size: 0.5, slow: false };
  const KEY = 'vb.fx.' + (VB.user ? VB.user.id : 'anon');
  const L = window.VBSoundLab = {};

  const state = Object.assign({}, DEFAULTS);
  let el = null, ac = null, src = null, an = null, nodes = null;
  let wired = false;                 // chain connected: source -> ... -> post -> analyser
  let ir = null, irSize = 0, irTimer = 0, saveTimer = 0;
  let snap = null;                   // control values to restore when Slowed + Reverb is switched off

  const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v) || 0));
  function audioEl() { return el || (el = document.getElementById('vb-audio')); }

  /* ---------- preferences ---------- */
  function loadPrefs() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!s) return;
      state.on = !!s.on;
      state.bass = clamp(s.bass, 0, 9);
      state.wet = clamp(s.wet, 0, 1);
      state.size = clamp(s.size, 0, 1);
      state.slow = !!s.slow;
    } catch (e) { /* corrupt or blocked storage: keep the defaults */ }
  }
  function savePrefs() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ }
  }
  function saveSoon() {                       // a drag writes once it settles, and on page hide at the latest
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = 0; savePrefs(); }, 250);
  }

  /* ---------- nodes (created lazily, reused for the whole session) ---------- */
  function ensureNodes() {
    if (nodes || !ac) return nodes;
    const g = ac;
    const pre = g.createGain(); pre.gain.value = 1;
    const bass = g.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 110; bass.gain.value = 0;
    const dry = g.createGain(); dry.gain.value = 1;
    const delay = g.createDelay(0.2); delay.delayTime.value = 0.03;
    const conv = g.createConvolver(); conv.normalize = true;
    const damp = g.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 7200;
    const wet = g.createGain(); wet.gain.value = 0;
    const post = g.createGain(); post.gain.value = 1;
    // Safety limiter: inert below -1 dBFS, so a modest boost is untouched; above it, peaks are held just under
    // full scale instead of clipping. Only in the effects path (never in the bypassed normal playback path).
    const limiter = g.createDynamicsCompressor();
    limiter.threshold.value = -1; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.25;
    // Chromium's compressor adds ~0.57 dB of fixed makeup gain; this trim cancels it exactly, so a signal below the
    // threshold leaves the effects chain at its original level (verified: 0.30 in -> 0.30 out) and peaks end up
    // under full scale instead of over it. The desktop app always runs Chromium/WebView2.
    const trim = g.createGain(); trim.gain.value = 0.9375;
    pre.connect(bass);
    bass.connect(dry); dry.connect(post);
    bass.connect(delay); delay.connect(conv); conv.connect(damp); damp.connect(wet); wet.connect(post);
    post.connect(limiter); limiter.connect(trim);
    nodes = { pre, bass, dry, delay, conv, damp, wet, post, limiter, trim, convOn: true };
    return nodes;
  }

  /* ---------- reverb impulse: short, warm, synthesised once per size ---------- */
  function irSeconds() { return 0.7 + state.size * 2.3; }        // 0.7 - 3.0 s
  function makeIR(seconds) {
    const rate = ac.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = ac.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const fade = Math.min(1, i / (rate * 0.008));             // no click at sample 0
        last = last * 0.7 + (Math.random() * 2 - 1) * 0.3;       // slight low-pass: warmer tail, less hiss
        d[i] = last * Math.pow(1 - t, 2.2) * fade;
      }
    }
    return buf;
  }
  function buildIR() {
    if (!ac || !nodes) return;
    const secs = irSeconds();
    if (ir && Math.abs(secs - irSize) < 0.06) { if (nodes.conv.buffer !== ir) nodes.conv.buffer = ir; return; }
    ir = makeIR(secs); irSize = secs;
    nodes.conv.buffer = ir;
  }
  function queueIR() {                       // dragging the size slider must not rebuild the IR on every event
    if (irTimer) clearTimeout(irTimer);
    irTimer = setTimeout(() => { irTimer = 0; buildIR(); }, 180);
  }

  /* ---------- applying state ---------- */
  function setRate(a) {
    if (!a) return;
    const rate = state.slow ? SLOW_RATE : 1;
    if (Math.abs((a.playbackRate || 1) - rate) > 1e-3) a.playbackRate = rate;
    const preserve = !state.slow;
    if ('preservesPitch' in a) a.preservesPitch = preserve;
    else if ('mozPreservesPitch' in a) a.mozPreservesPitch = preserve;
  }

  /* A new source resets the element to defaultPlaybackRate (1) inside the media element load algorithm, so the
   * rate and pitch behaviour have to be re-applied after every load — the panel's own events never fire then. */
  function watchRate() {
    const a = audioEl();
    if (!a || a.dataset.fxRateBound) return;
    a.dataset.fxRateBound = '1';
    ['loadstart', 'loadedmetadata', 'play'].forEach(ev => a.addEventListener(ev, () => setRate(a)));
  }

  function apply() {
    setRate(audioEl());
    if (!ac || !src || !an) { syncUI(); return; }       // the graph appears on the first playback
    if (!state.on) {
      // Only the chain's output edge and the source are switched, so the internal wiring stays valid for the next
      // enable: post -> limiter -> trim is never broken, and nothing reaches the analyser while bypassed.
      if (wired) { nodes.trim.disconnect(); src.disconnect(); src.connect(an); wired = false; }
      if (nodes) {
        nodes.bass.gain.value = state.bass;                 // keep the chain at the current values while disconnected
        nodes.wet.gain.value = state.wet * 0.7;
        if (nodes.convOn) { nodes.conv.disconnect(); nodes.convOn = false; }   // no convolution while bypassed
      }
      syncUI(); return;
    }
    const n = ensureNodes();
    n.bass.gain.value = state.bass;
    n.wet.gain.value = state.wet * 0.7;
    n.damp.frequency.value = 9000 - state.size * 3400;
    n.delay.delayTime.value = 0.006 + state.size * 0.042;
    const wetOn = state.wet > 0.01;
    if (wetOn && !n.convOn) { n.conv.connect(n.damp); n.convOn = true; }
    else if (!wetOn && n.convOn) { n.conv.disconnect(); n.convOn = false; }
    if (wetOn) { if (!ir) buildIR(); else queueIR(); }
    if (!wired) { src.disconnect(); src.connect(n.pre); n.trim.connect(an); wired = true; }
    syncUI();
  }

  /* ---------- public API ---------- */
  /* Called once by the visualiser when it builds the shared graph. Returns true when it connected the chain
   * itself (effects on); false means the caller wires source -> analyser, the untouched normal path. */
  L.attach = function (context, source, analyser) {
    ac = context; src = source; an = analyser;
    setRate(audioEl());
    if (!state.on) { syncUI(); return false; }
    const n = ensureNodes();
    n.bass.gain.value = state.bass;
    n.wet.gain.value = state.wet * 0.7;
    n.damp.frequency.value = 9000 - state.size * 3400;
    n.delay.delayTime.value = 0.006 + state.size * 0.042;
    if (state.wet > 0.01) {
      buildIR();
      if (!n.convOn) { n.conv.connect(n.damp); n.convOn = true; }
    }
    src.connect(n.pre);
    n.trim.connect(an);
    wired = true;
    syncUI();
    return true;
  };
  L.refresh = function () { syncUI(); };
  L.state = () => Object.assign({}, state);
  L.debug = () => ({ wired, chain: !!nodes, convOn: !!(nodes && nodes.convOn), ir: irSize,
    rate: (audioEl() || {}).playbackRate, bass: nodes ? nodes.bass.gain.value : null,
    wet: nodes ? nodes.wet.gain.value : null, context: ac ? ac.state : null,
    reduction: nodes ? +nodes.limiter.reduction.toFixed(2) : null });

  /* ---------- panel ---------- */
  const ui = {};
  function cacheUI() {
    ui.on = document.getElementById('fx-on');
    ui.bass = document.getElementById('fx-bass');
    ui.bassOut = document.getElementById('fx-bass-out');
    ui.wet = document.getElementById('fx-wet');
    ui.wetOut = document.getElementById('fx-wet-out');
    ui.size = document.getElementById('fx-size');
    ui.sizeOut = document.getElementById('fx-size-out');
    ui.slow = document.getElementById('fx-slow');
    ui.state = document.getElementById('fx-state');
    ui.reset = document.getElementById('fx-reset');
  }
  function fill(range, pct) { if (range) range.style.setProperty('--p', pct + '%'); }
  function syncUI() {
    if (!ui.on) return;
    const bass = Math.round(state.bass * 2) / 2;
    ui.on.checked = state.on;
    ui.bass.value = String(bass);
    ui.bassOut.textContent = (bass > 0 ? '+' : '') + String(bass).replace('.0', '') + ' dB';
    fill(ui.bass, (bass / 9) * 100);
    const wet = Math.round(state.wet * 100);
    ui.wet.value = String(wet); ui.wetOut.textContent = wet + '%'; fill(ui.wet, wet);
    const size = Math.round(state.size * 100);
    ui.size.value = String(size); ui.sizeOut.textContent = size + '%'; fill(ui.size, size);
    ui.slow.checked = state.slow;
    ui.state.textContent = !state.on
      ? 'Bypassed — normal playback, exactly as without the Sound Lab.'
      : (wired ? 'Active — processed through the Sound Lab chain.' : 'Ready — the chain starts with playback.');
    ui.state.dataset.on = state.on ? '1' : '0';
  }

  function setSlow(on) {
    on = !!on;
    if (on && !state.slow) {
      snap = { bass: state.bass, wet: state.wet, size: state.size };
      state.bass = Math.max(state.bass, 4);
      state.wet = Math.max(state.wet, 0.55);
      state.size = Math.max(state.size, 0.8);
    } else if (!on && state.slow && snap) {
      state.bass = snap.bass; state.wet = snap.wet; state.size = snap.size; snap = null;
    }
    state.slow = on;
    apply(); savePrefs();
  }

  function reset() {
    Object.assign(state, DEFAULTS); snap = null;
    if (irTimer) { clearTimeout(irTimer); irTimer = 0; }
    try { if (nodes) nodes.conv.buffer = null; } catch (e) { /* older engines keep the old buffer */ }
    ir = null; irSize = 0;                                  // free the impulse response with the reset
    apply(); savePrefs();
    VB.toast('Sound Lab reset — effects bypassed.');
  }

  function bindUI() {
    cacheUI();
    if (!ui.on || ui.on.dataset.fxBound) { syncUI(); return; }
    ui.on.dataset.fxBound = '1';
    ui.on.addEventListener('change', () => { state.on = ui.on.checked; apply(); savePrefs(); });
    ui.bass.addEventListener('input', () => { state.bass = clamp(ui.bass.value, 0, 9); apply(); saveSoon(); });
    ui.bass.addEventListener('change', savePrefs);
    ui.wet.addEventListener('input', () => { state.wet = clamp(ui.wet.value / 100, 0, 1); apply(); saveSoon(); });
    ui.wet.addEventListener('change', savePrefs);
    ui.size.addEventListener('input', () => { state.size = clamp(ui.size.value / 100, 0, 1); apply(); saveSoon(); });
    ui.size.addEventListener('change', savePrefs);
    ui.slow.addEventListener('change', () => setSlow(ui.slow.checked));
    ui.reset.addEventListener('click', reset);
    syncUI();
  }

  loadPrefs();
  bindUI();
  window.addEventListener('pagehide', savePrefs);   // a drag that was never released still lands
  watchRate();                 // every track load re-applies the rate, not just the panel events
  setRate(audioEl());          // restore slowed playback before the first track starts
})();
