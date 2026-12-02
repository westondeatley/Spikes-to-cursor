// Stage 0: bandwidth.
// A live electrode array (threads x 16 electrodes) plus a calculator comparing
// what different data formats cost to transmit against the radio budget.

import { fitCanvas, autoRedraw, css, alpha, FONT_MONO, FONT_SANS } from '../ui/plot.js';
import { bindRange, logScale, fmt } from '../ui/controls.js';
import { makeRng } from '../core/rng.js';

const ELECTRODES_PER_THREAD = 16; // N1 implant: 64 threads x 16 electrodes = 1,024 channels
const s = { ch: 1024, fsK: 20, bits: 10, radio: 1e6, rate: 20, bin: 20 };

let arrayCanvas, barsCanvas, redrawBars;
let running = false;
let raf = 0;
let lastT = 0;
let simT = 0;
let intensity = new Float32Array(0);
let baseRate = new Float32Array(0);
const rng = makeRng(42);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Data rate of each way of packaging the neural activity, in bits/s. */
export function formats(p = s) {
  const idBits = Math.ceil(Math.log2(Math.max(2, p.ch)));
  const tsBits = 10; // timestamp within a 50 ms frame at 20 kHz: 1,000 slots
  return [
    { name: 'Raw voltage', detail: 'every sample from every electrode', bps: p.ch * p.fsK * 1000 * p.bits },
    { name: 'Spike waveforms', detail: 'a 1.6 ms snippet of each spike', bps: p.ch * p.rate * (idBits + tsBits + 32 * p.bits) },
    { name: 'Spike events', detail: 'which electrode fired, and when', bps: p.ch * p.rate * (idBits + tsBits) },
    { name: 'Binned counts', detail: `spikes per electrode every ${p.bin} ms`, note: "Neuralink's format", bps: p.ch * (1000 / p.bin) * 4 },
  ];
}

function resizeArray() {
  const n = s.ch;
  intensity = new Float32Array(n);
  baseRate = new Float32Array(n);
  // Log-normal firing rates: most channels quiet, a few very active, as in cortex.
  for (let i = 0; i < n; i++) baseRate[i] = Math.exp(rng.normal() * 0.8);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += baseRate[i] / n;
  for (let i = 0; i < n; i++) baseRate[i] /= mean;
}

function updateReadouts() {
  const raw = formats()[0].bps;
  document.getElementById('bw-raw').textContent = fmt.bps(raw);
  document.getElementById('bw-radio').textContent = fmt.bps(s.radio);
  const ratio = raw / s.radio;
  document.getElementById('bw-ratio').textContent = ratio >= 1 ? `${fmt.int(ratio)}×` : 'none';
  const threads = Math.ceil(s.ch / ELECTRODES_PER_THREAD);
  document.getElementById('array-meta').textContent = `${threads} thread${threads > 1 ? 's' : ''} × ${ELECTRODES_PER_THREAD} electrodes`;
}

function drawArray(dt = 0) {
  const { ctx, w, h } = fitCanvas(arrayCanvas);
  const rows = ELECTRODES_PER_THREAD;
  const cols = Math.ceil(s.ch / rows);
  const padX = 14, padY = 14;
  const cw = (w - 2 * padX) / cols;
  const chh = (h - 2 * padY - 16) / rows;
  const gap = Math.min(2, cw * 0.18);
  const base = css('--grid');
  const hot = css('--accent');
  const decay = Math.exp(-dt / 0.045);

  for (let i = 0; i < s.ch; i++) {
    const c = Math.floor(i / rows);
    const r = i % rows;
    if (dt > 0) {
      // A slow traveling wave across threads modulates firing, like a cortical wave.
      const wave = 1 + 0.8 * Math.sin(2 * Math.PI * (0.35 * simT - c / Math.max(8, cols / 2)));
      intensity[i] *= decay;
      if (rng.uniform() < s.rate * baseRate[i] * wave * dt) intensity[i] = 1;
    }
    const x = padX + c * cw;
    const y = padY + r * chh;
    ctx.fillStyle = base;
    ctx.fillRect(x, y, cw - gap, chh - gap);
    if (intensity[i] > 0.02) {
      ctx.fillStyle = alpha(hot, intensity[i]);
      ctx.fillRect(x, y, cw - gap, chh - gap);
    }
  }
  ctx.font = `11px ${FONT_MONO}`;
  ctx.fillStyle = css('--faint');
  ctx.textBaseline = 'bottom';
  ctx.textAlign = 'left';
  ctx.fillText('← threads →', padX, h - 4);
  ctx.textAlign = 'right';
  ctx.fillText(`${fmt.int(s.ch)} channels`, w - padX, h - 4);
}

/**
 * Unit chart: one square = what the radio can carry in one second.
 * A format that needs 205 squares needs 205 radios; one that needs 0.4 of a square fits.
 */
function drawBars() {
  const { ctx, w, h } = fitCanvas(barsCanvas);
  if (w < 120 || h < 80) return;
  const rows = formats();
  const narrow = w < 560;
  const padX = 14, top = 34, bottom = 10, rowGap = 12;
  const labelW = narrow ? 150 : 230;
  const gridX = padX + labelW;
  const gridW = w - gridX - padX;
  const labelH = 72;
  const ink = css('--ink'), muted = css('--muted'), faint = css('--faint');
  const good = css('--good'), bad = css('--bad'), well = css('--grid');
  const units = rows.map((r) => r.bps / s.radio);

  // Largest square size that lets every row fit in the panel.
  let sz = 2, cols = 1, capped = false;
  for (let size = 18; size >= 2; size -= 0.5) {
    const step = size + Math.max(1, size * 0.22);
    const c = Math.max(1, Math.floor(gridW / step));
    const height = units.reduce((acc, u) => acc + Math.max(labelH, Math.ceil(Math.max(1, u) / c) * step), 0) + rowGap * (rows.length - 1);
    sz = size;
    cols = c;
    if (height <= h - top - bottom) break;
    if (size === 2) capped = true;
  }
  const step = sz + Math.max(1, sz * 0.22);

  // legend
  ctx.font = `12px ${FONT_SANS}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(padX + 0.75, 12.75, 12, 12);
  ctx.fillStyle = muted;
  ctx.fillText(`= what the radio can send each second (${fmt.bps(s.radio)})`, padX + 20, 19);

  let y = top;
  rows.forEach((r, i) => {
    const u = units[i];
    const fits = u <= 1;
    const nRows = Math.ceil(Math.max(1, u) / cols);
    const blockH = Math.max(labelH, nRows * step);

    // label column
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = ink;
    ctx.font = `600 ${narrow ? 13 : 14}px ${FONT_SANS}`;
    ctx.fillText(r.name, padX, y);
    if (r.note) {
      const nw = ctx.measureText(r.name).width;
      ctx.font = `600 11px ${FONT_SANS}`;
      const tw = ctx.measureText(r.note).width;
      ctx.fillStyle = css('--accent-soft');
      ctx.fillRect(padX + nw + 8, y - 1, tw + 10, 17);
      ctx.fillStyle = css('--accent');
      ctx.fillText(r.note, padX + nw + 13, y + 2);
    }
    ctx.font = `12px ${FONT_SANS}`;
    ctx.fillStyle = muted;
    ctx.fillText(r.detail, padX, y + 19);
    ctx.font = `500 12px ${FONT_MONO}`;
    ctx.fillStyle = faint;
    ctx.fillText(fmt.bps(r.bps), padX, y + 37);
    ctx.font = `600 12.5px ${FONT_SANS}`;
    ctx.fillStyle = fits ? good : bad;
    const verdict = fits ? `fits · ${Math.max(1, Math.round(u * 100))}% of the radio` : `${u >= 10 ? fmt.int(u) : u.toFixed(1)}× too much`;
    ctx.fillText(verdict, padX, y + 54);

    // squares
    const whole = Math.floor(u);
    const frac = u - whole;
    const maxSquares = capped ? Math.floor(((h - y - bottom) / step)) * cols : Infinity;
    const drawn = Math.min(Math.ceil(u), maxSquares);
    for (let k = 0; k < Math.max(1, drawn); k++) {
      const cx = gridX + (k % cols) * step;
      const cy = y + Math.floor(k / cols) * step;
      const fill = k < whole ? 1 : frac;
      ctx.fillStyle = well;
      ctx.fillRect(cx, cy, sz, sz);
      if (fill > 0) {
        ctx.fillStyle = fits ? good : bad;
        ctx.fillRect(cx, cy + sz * (1 - fill), sz, sz * fill);
      }
    }
    // outline the first square: the one radio the implant actually has
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(gridX + 0.75, y + 0.75, sz - 1.5, sz - 1.5);
    if (drawn < Math.ceil(u)) {
      ctx.fillStyle = bad;
      ctx.font = `600 12px ${FONT_MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`+${fmt.int(Math.ceil(u) - drawn)} more`, w - padX, y + blockH);
    }
    if (fits) {
      ctx.fillStyle = faint;
      ctx.font = `12px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('fits inside one radio', gridX + sz + 10, y + sz / 2);
    }
    y += blockH + rowGap;
  });
}

function loop(t) {
  if (!running) return;
  const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 0;
  lastT = t;
  simT += dt;
  drawArray(dt);
  raf = requestAnimationFrame(loop);
}

function refresh() {
  updateReadouts();
  redrawBars();
}

export default {
  mount() {
    arrayCanvas = document.getElementById('array-canvas');
    barsCanvas = document.getElementById('bw-bars');
    resizeArray();
    autoRedraw(arrayCanvas, () => drawArray(0));
    redrawBars = autoRedraw(barsCanvas, drawBars);

    bindRange('bw-ch', {
      initial: s.ch,
      format: fmt.int,
      onInput: (v) => {
        s.ch = v;
        resizeArray();
        drawArray(0);
        refresh();
      },
    });
    bindRange('bw-fs', { initial: s.fsK, format: (v) => `${v} kHz`, onInput: (v) => ((s.fsK = v), refresh()) });
    bindRange('bw-bits', { initial: s.bits, format: (v) => `${v} bits`, onInput: (v) => ((s.bits = v), refresh()) });
    bindRange('bw-radio-in', {
      ...logScale(1e5, 1e7),
      initial: s.radio,
      format: fmt.bps,
      onInput: (v) => ((s.radio = v), refresh()),
    });
    bindRange('bw-rate', { initial: s.rate, format: (v) => `${v} Hz`, onInput: (v) => ((s.rate = v), refresh()) });
    bindRange('bw-bin', { initial: s.bin, format: (v) => `${v} ms`, onInput: (v) => ((s.bin = v), refresh()) });
    updateReadouts();
    // Warm the array up so the first frame already shows activity.
    for (let i = 0; i < 20; i++) {
      simT += 0.016;
      for (let k = 0; k < s.ch; k++) if (rng.uniform() < s.rate * baseRate[k] * 0.016) intensity[k] = rng.uniform() * 0.8;
    }
  },
  activate() {
    if (reducedMotion) return drawArray(0);
    running = true;
    lastT = 0;
    raf = requestAnimationFrame(loop);
  },
  deactivate() {
    running = false;
    cancelAnimationFrame(raf);
  },
};
