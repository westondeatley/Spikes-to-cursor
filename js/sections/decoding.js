// Stage 3: decoding intent.
// Your mouse movement is the "intended" velocity. Simulated motor-cortex neurons fire
// accordingly, and the chosen decoder moves its own cursor from spike counts alone.

import { bci, bciEvents, BIN_S, DECODER_NAMES, initBci, setNeurons, setDay, setDecoder, calibrate, step, resetDecoder } from '../core/bci.js';
import { correlation } from '../core/decoding.js';
import { fitCanvas, autoRedraw, css, alpha, FONT_MONO, FONT_SANS } from '../ui/plot.js';
import { bindRange, bindSegmented } from '../ui/controls.js';
import { createSignalsPanel } from '../ui/signals-panel.js';
import { createCompass } from '../ui/compass.js';

const MAX_SPEED = 3; // workspace units per second
const HIST_BINS = 200; // 4 s of history for the live match score
const TRAIL = 45;

const view = {
  mouse: null,
  lastMouse: null,
  intent: [0, 0],
  dec: [0, 0],
  decVel: [0, 0],
  histI: [[], []],
  histD: [[], []],
  trailI: [],
  trailD: [],
  acc: 0,
};

let workCv, compassCv;
let running = false;
let raf = 0;
let lastT = 0;
let lastReadout = 0;
let nControl, dayControl, decoderSeg;
let geom = null;
let signals = null;
let compass = null;

// ---------- coordinates ----------
function workspaceGeom(w, h) {
  const pad = 18;
  const side = Math.min(w, h) - 2 * pad;
  return { x0: (w - side) / 2, y0: (h - side) / 2, side };
}
const toPx = (g, p) => [g.x0 + ((p[0] + 1) / 2) * g.side, g.y0 + ((1 - p[1]) / 2) * g.side];
function toWork(e) {
  if (!geom) return null;
  const r = workCv.getBoundingClientRect();
  const x = ((e.clientX - r.left - geom.x0) / geom.side) * 2 - 1;
  const y = 1 - ((e.clientY - r.top - geom.y0) / geom.side) * 2;
  return [Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y))];
}

// ---------- simulation: one 20 ms bin ----------
function binStep() {
  let raw = [0, 0];
  if (view.mouse && view.lastMouse) raw = [(view.mouse[0] - view.lastMouse[0]) / BIN_S, (view.mouse[1] - view.lastMouse[1]) / BIN_S];
  view.lastMouse = view.mouse ? view.mouse.slice() : null;
  // Smooth the mouse velocity a little: the hand moves smoothly even when mouse events are jumpy.
  view.intent = [0.6 * view.intent[0] + 0.4 * raw[0], 0.6 * view.intent[1] + 0.4 * raw[1]];
  const sp = Math.hypot(...view.intent);
  if (sp > MAX_SPEED) view.intent = view.intent.map((v) => (v * MAX_SPEED) / sp);

  const vd = step(view.intent);
  view.decVel = vd;
  view.dec = [Math.max(-1, Math.min(1, view.dec[0] + vd[0] * BIN_S)), Math.max(-1, Math.min(1, view.dec[1] + vd[1] * BIN_S))];

  const z = bci.lastCounts;
  signals.onBin(z);
  compass.onBin(z, view.intent, vd);

  for (let d = 0; d < 2; d++) {
    view.histI[d].push(view.intent[d]);
    view.histD[d].push(vd[d]);
    if (view.histI[d].length > HIST_BINS) {
      view.histI[d].shift();
      view.histD[d].shift();
    }
  }
  if (view.mouse) view.trailI.push(view.mouse.slice());
  view.trailD.push(view.dec.slice());
  if (view.trailI.length > TRAIL) view.trailI.shift();
  if (view.trailD.length > TRAIL) view.trailD.shift();
}

// ---------- drawing ----------
function drawWorkspace() {
  const { ctx, w, h } = fitCanvas(workCv);
  if (w < 60 || h < 60) return; // hidden or not laid out yet
  const g = (geom = workspaceGeom(w, h));
  const grid = css('--grid'), faint = css('--faint'), ink = css('--ink'), accent = css('--accent');

  ctx.fillStyle = css('--well');
  ctx.fillRect(g.x0, g.y0, g.side, g.side);
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  for (let k = 1; k < 4; k++) {
    const p = g.x0 + (g.side * k) / 4, q = g.y0 + (g.side * k) / 4;
    ctx.beginPath();
    ctx.moveTo(Math.round(p) + 0.5, g.y0);
    ctx.lineTo(Math.round(p) + 0.5, g.y0 + g.side);
    ctx.moveTo(g.x0, Math.round(q) + 0.5);
    ctx.lineTo(g.x0 + g.side, Math.round(q) + 0.5);
    ctx.stroke();
  }
  // practice targets, like the calibration task
  ctx.strokeStyle = alpha(faint, 0.6);
  for (let k = 0; k < 8; k++) {
    const [px, py] = toPx(g, [0.7 * Math.cos((k * Math.PI) / 4), 0.7 * Math.sin((k * Math.PI) / 4)]);
    ctx.beginPath();
    ctx.arc(px, py, g.side * 0.035, 0, Math.PI * 2);
    ctx.stroke();
  }

  const trail = (pts, color, width) => {
    if (pts.length < 2) return;
    ctx.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) {
      const a = toPx(g, pts[i - 1]), b = toPx(g, pts[i]);
      ctx.strokeStyle = alpha(color, (i / pts.length) * 0.6);
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
  };
  trail(view.trailI, ink, 1.5);
  trail(view.trailD, accent, 3);

  if (view.mouse) {
    const [mx, my] = toPx(g, view.mouse);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(mx, my, 11, 0, Math.PI * 2);
    ctx.stroke();
  }
  const [dx, dy] = toPx(g, view.dec);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(dx, dy, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = css('--panel');
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = `12px ${FONT_MONO}`;
  ctx.fillStyle = faint;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(DECODER_NAMES[bci.decoder], g.x0 + 10, g.y0 + 10);
  if (!view.mouse) {
    ctx.textAlign = 'center';
    ctx.font = `500 15px ${FONT_SANS}`;
    ctx.fillStyle = css('--muted');
    ctx.fillText('Move your mouse in here', g.x0 + g.side / 2, g.y0 + g.side / 2 + 26);
  }
}

function updateReadouts(now) {
  if (now - lastReadout < 250) return;
  lastReadout = now;
  const live = document.getElementById('dec-live');
  let varI = 0;
  for (let d = 0; d < 2; d++) {
    const a = view.histI[d];
    const m = a.reduce((s, v) => s + v, 0) / (a.length || 1);
    varI += a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length || 1);
  }
  if (view.histI[0].length < 50 || varI < 0.02) {
    live.textContent = 'move the mouse';
    live.classList.add('readout-hint');
  } else {
    const r = (correlation(view.histI[0], view.histD[0]) + correlation(view.histI[1], view.histD[1])) / 2;
    live.textContent = `r = ${r.toFixed(2)}`;
    live.classList.remove('readout-hint');
  }
}

function updateStatic() {
  const r2 = bci.scores?.[bci.decoder] ?? 0;
  document.getElementById('dec-r2').textContent = r2 > 0 ? `${Math.round(r2 * 100)}%` : 'below 0';
  const stale = bci.day - bci.calibDay;
  const hint = document.getElementById('dec-calib');
  hint.textContent =
    stale > 0
      ? `The neurons have drifted for ${stale} day${stale > 1 ? 's' : ''} since the decoder was fit. Recalibrate to refit it to today's neurons.`
      : 'Freshly calibrated: the decoder was just fit to today\'s neurons with 60 s of practice reaches.';
  hint.classList.toggle('hint-warn', stale > 0);
  // Each decoder's held-out R², shown on its button so they can be compared at a glance.
  for (const key of Object.keys(DECODER_NAMES)) {
    const v = bci.scores?.[key];
    const el = document.getElementById(`dec-score-${key}`);
    if (el) el.textContent = v === undefined ? '–' : v > 0 ? `${Math.round(v * 100)}%` : '<0';
  }
}

function loop(t) {
  if (!running) return;
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
  lastT = t;
  view.acc += dt;
  while (view.acc >= BIN_S) {
    view.acc -= BIN_S;
    binStep();
  }
  drawWorkspace();
  compass.draw();
  signals.draw();
  updateReadouts(t);
  raf = requestAnimationFrame(loop);
}

function recenter() {
  view.dec = [0, 0];
  view.trailD = [];
  resetDecoder();
}

export default {
  mount() {
    initBci();
    workCv = document.getElementById('dec-work');
    compassCv = document.getElementById('dec-compass');
    autoRedraw(workCv, drawWorkspace);
    signals = createSignalsPanel({
      raster: document.getElementById('dec-raster'),
      scope: document.getElementById('dec-scope'),
      meta: document.getElementById('dec-neuron-meta'),
    });
    signals.setPopulation(bci.today);
    autoRedraw(document.getElementById('dec-raster'), signals.draw);
    autoRedraw(document.getElementById('dec-scope'), signals.draw);
    compass = createCompass({
      canvas: compassCv,
      getPop: () => bci.today,
      getSelected: () => signals.selectedIndex(),
      onPick: (i) => signals.select(i),
      caption: 'brighter = firing more · click a dot',
    });
    autoRedraw(compassCv, () => compass.draw());

    // Mouse position in the workspace is the intended movement.
    workCv.addEventListener('pointermove', (e) => (view.mouse = toWork(e)));
    workCv.addEventListener('pointerleave', () => {
      view.mouse = null;
      view.lastMouse = null;
    });
    workCv.addEventListener('dblclick', recenter);

    decoderSeg = bindSegmented(document.getElementById('dec-decoder'), {
      initial: bci.decoder,
      onChange: (v) => {
        setDecoder(v);
        recenter();
      },
    });
    let nTimer = 0;
    nControl = bindRange('dec-n', {
      initial: bci.neurons,
      format: (v) => `${v}`,
      onInput: (v) => {
        clearTimeout(nTimer);
        nTimer = setTimeout(() => {
          const stale = bci.day - bci.calibDay;
          setNeurons(v); // refits the decoders on a fresh calibration
          if (stale > 0) setDay(bci.calibDay + stale); // keep the chosen calibration age
          recenter();
        }, 200);
      },
    });
    let dTimer = 0;
    // Days since the decoder was last fit. The neurons drift from that point on.
    dayControl = bindRange('dec-day', {
      initial: bci.day - bci.calibDay,
      format: (v) => (v === 0 ? 'fresh' : `${v} day${v === 1 ? '' : 's'}`),
      onInput: (v) => {
        clearTimeout(dTimer);
        dTimer = setTimeout(() => setDay(bci.calibDay + v), 60);
      },
    });
    // Recalibrating refits the decoder to today's (drifted) neurons, so the count resets to 0.
    document.getElementById('dec-recal').addEventListener('click', () => {
      calibrate();
      dayControl.set(0);
      recenter();
    });
    document.getElementById('dec-recenter').addEventListener('click', recenter);

    for (const ev of ['calibrated', 'scored', 'day', 'decoder']) bciEvents.addEventListener(ev, () => running && updateStatic());
    for (const ev of ['calibrated', 'day']) bciEvents.addEventListener(ev, () => signals.setPopulation(bci.today));
  },
  activate() {
    nControl.set(bci.neurons);
    dayControl.set(bci.day - bci.calibDay);
    decoderSeg.select(bci.decoder);
    recenter();
    updateStatic();
    running = true;
    lastT = 0;
    raf = requestAnimationFrame(loop);
  },
  deactivate() {
    running = false;
    cancelAnimationFrame(raf);
  },
};
