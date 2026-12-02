// Live neural signals panel, used in Stage 3 (decoding) and Stage 4 (Webgrid).
//   Top:    a spike raster, one row per neuron, sorted by preferred direction.
//           Moving in one direction lights up the band of neurons tuned to it.
//   Bottom (optional): one selected neuron's electrode, raw and band-pass filtered, built from
//           the same spikes the decoder is counting. Pass scope: null for a raster-only panel.
// Each call to createSignalsPanel() makes an independent panel with its own state.

import { BIN_S } from '../core/bci.js';
import { FS } from '../core/recording.js';
import { madSigma } from '../core/dsp.js';
import { makeElectrode } from '../core/electrode.js';
import { makeRng } from '../core/rng.js';
import { fitCanvas, css, alpha, drawTrace, label, FONT_MONO, FONT_SANS } from './plot.js';

const RASTER_S = 2; // seconds of raster history
const SCOPE_S = 0.5; // seconds of voltage shown
const BIN_SAMPLES = Math.round(BIN_S * FS); // 400 samples per 20 ms bin
const SCOPE_N = Math.round(SCOPE_S * FS);
const RASTER_LEFT = 52;

const norm = (th) => ((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
const deg = (th) => Math.round((norm(th) * 180) / Math.PI) % 360;
const DIRS = ['right', 'up-right', 'up', 'up-left', 'left', 'down-left', 'down', 'down-right'];
const dirName = (th) => DIRS[Math.round(deg(th) / 45) % 8];

export function createSignalsPanel({ raster, scope = null, meta = null, seed = 77 }) {
  const rng = makeRng(seed);
  const s = {
    pop: null,
    order: [], // neuron indices sorted by preferred direction
    rowOf: new Int32Array(0),
    events: [], // { i, t } spike times
    simT: 0,
    selected: -1,
    electrode: null,
    raw: new Float32Array(SCOPE_N),
    filt: new Float32Array(SCOPE_N),
    write: 0,
    sigma: 6,
    binsSinceSigma: 0,
    idleText: '',
    smooth: new Float32Array(0), // each neuron's recent firing rate (spikes/s), smoothed over ~100 ms
    heat: [], // { t, m } per bin: how far each neuron is above its baseline, 0..1
  };
  let rasterGeom = null;
  const listeners = [];

  function pushVoltage({ raw, filtered }) {
    for (let k = 0; k < raw.length; k++) {
      s.raw[s.write] = raw[k];
      s.filt[s.write] = filtered[k];
      s.write = (s.write + 1) % SCOPE_N;
    }
  }

  function updateMeta() {
    if (!meta || s.selected < 0) return;
    const u = s.pop[s.selected];
    meta.textContent = `Neuron ${s.selected + 1} · prefers ${dirName(u.theta)} (${deg(u.theta)}°)${u.depth < 3 ? ' · signal lost' : ''}`;
  }

  function select(i) {
    if (!s.pop || i < 0 || i >= s.pop.length) return;
    s.selected = i;
    if (scope) {
      s.electrode = makeElectrode({ index: i, binSamples: BIN_SAMPLES });
      s.raw.fill(0);
      s.filt.fill(0);
      // Run 0.5 s at baseline so the trace doesn't open with the filter's start-up transient.
      for (let b = 0; b < SCOPE_N / BIN_SAMPLES; b++) pushVoltage(s.electrode.chunk([]));
      s.binsSinceSigma = 99;
    }
    updateMeta();
    listeners.forEach((f) => f(i));
  }

  /** Call whenever the recorded population changes (neuron count or day). */
  function setPopulation(pop) {
    const sizeChanged = !s.pop || s.pop.length !== pop.length;
    s.pop = pop;
    s.order = pop.map((_, i) => i).sort((a, b) => norm(pop[a].theta) - norm(pop[b].theta));
    s.rowOf = new Int32Array(pop.length);
    s.order.forEach((i, r) => (s.rowOf[i] = r));
    if (sizeChanged) {
      s.events = [];
      s.heat = [];
      s.smooth = Float32Array.from(pop, (u) => u.base);
      // Start on the most strongly tuned neuron that prefers rightward movement.
      let best = 0, bestScore = -Infinity;
      pop.forEach((u, i) => {
        const score = u.depth * Math.cos(u.theta);
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      });
      select(best);
    } else {
      updateMeta();
    }
  }

  /** Record one 20 ms bin of spike counts (the same counts the decoder just used). */
  function onBin(counts) {
    if (!s.pop || counts.length !== s.pop.length) return;
    s.idleText = '';
    const t0 = s.simT;
    const selOffsets = [];
    for (let i = 0; i < counts.length; i++) {
      for (let k = 0; k < counts[i]; k++) {
        const off = Math.floor(rng.uniform() * BIN_SAMPLES);
        s.events.push({ i, t: t0 + off / FS });
        if (i === s.selected) selOffsets.push(off);
      }
    }
    // Modulation above baseline, normalized by tuning depth: this is what makes the
    // band of neurons tuned to the current direction stand out.
    const m = new Float32Array(counts.length);
    for (let i = 0; i < counts.length; i++) {
      const u = s.pop[i];
      s.smooth[i] = 0.82 * s.smooth[i] + 0.18 * (counts[i] / BIN_S);
      // Only strong modulation counts, so the band of best-tuned neurons stands out.
      const rel = (s.smooth[i] - u.base) / (u.depth * 1.5 + 1e-6);
      m[i] = Math.max(0, Math.min(1, (rel - 0.3) / 0.55));
    }
    s.heat.push({ t: t0, m });
    s.simT += BIN_S;
    const cutoff = s.simT - RASTER_S;
    let drop = 0;
    while (drop < s.events.length && s.events[drop].t < cutoff) drop++;
    if (drop) s.events.splice(0, drop);
    while (s.heat.length && s.heat[0].t < cutoff - BIN_S) s.heat.shift();
    if (s.electrode) {
      pushVoltage(s.electrode.chunk(selOffsets));
      if (++s.binsSinceSigma > 25) {
        s.sigma = madSigma(s.filt, 2) || s.sigma;
        s.binsSinceSigma = 0;
      }
    }
  }

  /** Show a message over the raster when the neurons aren't driving anything. */
  function setIdle(text) {
    s.idleText = text;
  }

  // ---------- drawing ----------
  function drawRaster() {
    const { ctx, w, h } = fitCanvas(raster);
    if (w < 80 || h < 60 || !s.pop) return;
    const left = RASTER_LEFT, right = 12, top = 10, bottom = 24;
    const pw = w - left - right, ph = h - top - bottom;
    const n = s.pop.length;
    const rowH = ph / n;
    rasterGeom = { top, rowH, n };
    const faint = css('--faint'), grid = css('--grid'), accent = css('--accent'), trace = css('--trace');

    // direction labels where the preferred direction passes 0°, 90°, 180° and 270°
    ctx.font = `11px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const [d, name] of [[0, 'right'], [90, 'up'], [180, 'left'], [270, 'down']]) {
      let r = s.order.findIndex((i) => deg(s.pop[i].theta) >= d);
      if (r < 0) r = n;
      const y = top + r * rowH;
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, Math.round(y) + 0.5);
      ctx.lineTo(left + pw, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = faint;
      ctx.fillText(name, left - 8, Math.min(top + ph - 6, y + 9));
    }

    if (scope && s.selected >= 0) {
      const y = top + s.rowOf[s.selected] * rowH;
      ctx.strokeStyle = alpha(css('--ink'), 0.5);
      ctx.lineWidth = 1;
      ctx.strokeRect(left + 0.5, Math.round(y - 1) + 0.5, pw - 1, Math.max(3, Math.round(rowH + 2)));
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(left - 2, y + rowH / 2);
      ctx.lineTo(left - 7, y + rowH / 2 - 4);
      ctx.lineTo(left - 7, y + rowH / 2 + 4);
      ctx.closePath();
      ctx.fill();
    }

    const t1 = s.simT, t0 = t1 - RASTER_S;
    const tickH = Math.max(1.5, rowH * 0.85);
    const xOf = (t) => left + ((t - t0) / RASTER_S) * pw;

    // Background shading: rows light up while that neuron fires above its baseline.
    // Alpha is quantized into a few levels so each level is one batched fill.
    const LEVELS = 6;
    const paths = Array.from({ length: LEVELS }, () => new Path2D());
    const colW = (BIN_S / RASTER_S) * pw + 0.6;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, pw, ph);
    ctx.clip();
    for (const col of s.heat) {
      const x = xOf(col.t);
      for (let i = 0; i < col.m.length; i++) {
        const lv = Math.floor(col.m[i] * LEVELS);
        if (lv <= 0) continue;
        paths[Math.min(LEVELS, lv) - 1].rect(x, top + s.rowOf[i] * rowH, colW, rowH + 0.4);
      }
    }
    paths.forEach((path, k) => {
      ctx.fillStyle = alpha(accent, (0.1 + 0.55 * ((k + 1) / LEVELS)).toFixed(3));
      ctx.fill(path);
    });
    ctx.restore();

    ctx.lineWidth = 1;
    ctx.strokeStyle = alpha(trace, 0.38);
    ctx.beginPath();
    for (const e of s.events) {
      if (scope && e.i === s.selected) continue;
      const x = xOf(e.t);
      const y = top + s.rowOf[e.i] * rowH + (rowH - tickH) / 2;
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + tickH);
    }
    ctx.stroke();
    ctx.strokeStyle = css('--ink');
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const e of s.events) {
      if (!scope || e.i !== s.selected) continue;
      const x = xOf(e.t);
      const y = top + s.rowOf[e.i] * rowH - 1;
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + rowH + 2);
    }
    ctx.stroke();

    ctx.fillStyle = faint;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    // Drop the left caption when the panel is too narrow for both.
    const leftText = scope ? 'rows sorted by preferred direction' : `${n} neurons`;
    if (ctx.measureText(leftText).width + ctx.measureText('last 2 s').width + 16 < pw) ctx.fillText(leftText, left, h - 4);
    ctx.textAlign = 'right';
    ctx.fillText('last 2 s', left + pw, h - 4);

    if (s.idleText) {
      ctx.fillStyle = alpha(css('--panel'), 0.82);
      ctx.fillRect(left, top, pw, ph);
      ctx.fillStyle = css('--muted');
      ctx.font = `500 14px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(s.idleText, left + pw / 2, top + ph / 2);
    }
  }

  function drawScope() {
    if (!scope) return;
    const { ctx, w, h } = fitCanvas(scope);
    if (w < 80 || h < 60 || s.selected < 0) return;
    const padL = 12, padR = 12, gap = 10, top = 8, bottom = 8;
    const pw = w - padL - padR;
    const laneH = (h - top - bottom - gap) / 2;
    // unroll the ring buffers so the newest sample is on the right
    const raw = new Float32Array(SCOPE_N), filt = new Float32Array(SCOPE_N);
    for (let k = 0; k < SCOPE_N; k++) {
      const j = (s.write + k) % SCOPE_N;
      raw[k] = s.raw[j];
      filt[k] = s.filt[j];
    }
    const muted = css('--muted'), faint = css('--faint'), accent = css('--accent'), bg = alpha(css('--panel'), 0.88);

    const lane = (x, y0, range, color, title, bar) => {
      const mid = y0 + laneH / 2;
      const scale = laneH / 2 / range;
      ctx.save();
      ctx.beginPath();
      ctx.rect(padL, y0, pw, laneH);
      ctx.clip();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.1;
      drawTrace(ctx, x, 0, SCOPE_N, padL, pw, (v) => mid - v * scale);
      ctx.restore();
      label(ctx, title, padL + 2, y0 + 2, { color: faint, bg });
      return { mid, scale };
    };
    lane(raw, top, 420, alpha(css('--trace'), 0.9), 'raw voltage · ±420 µV');
    const f = lane(filt, top + laneH + gap, 150, accent, 'filtered 300 Hz–6 kHz · ±150 µV');
    // time scale: 50 ms bar in the top-right corner
    const barW = (pw / (SCOPE_S * 1000)) * 50;
    ctx.strokeStyle = muted;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padL + pw - barW, top + 8);
    ctx.lineTo(padL + pw, top + 8);
    ctx.stroke();
    label(ctx, '50 ms', padL + pw - barW - 6, top + 8, { color: muted, bg, align: 'right', baseline: 'middle' });

    // detection threshold, as in Stage 2
    const ty = Math.round(f.mid + 4.5 * s.sigma * f.scale) + 0.5;
    ctx.strokeStyle = alpha(css('--ink'), 0.55);
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, ty);
    ctx.lineTo(padL + pw, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    label(ctx, 'threshold', padL + pw - 2, ty + 3, { color: muted, bg, align: 'right' });
  }

  function draw() {
    drawRaster();
    drawScope();
  }

  // Click a row to watch that neuron's electrode.
  if (scope) raster.addEventListener('click', (e) => {
    if (!rasterGeom || !s.pop) return;
    const r = raster.getBoundingClientRect();
    const row = Math.floor((e.clientY - r.top - rasterGeom.top) / rasterGeom.rowH);
    if (row >= 0 && row < rasterGeom.n) select(s.order[row]);
  });

  return {
    setPopulation,
    select,
    onBin,
    setIdle,
    draw,
    selectedIndex: () => s.selected,
    onSelect: (f) => listeners.push(f),
  };
}
