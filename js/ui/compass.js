// Population activity: every recorded neuron as a dot on a circle at its preferred direction,
// brighter and larger when firing above its baseline. Arrows show the intended velocity
// (faint) and the decoded velocity (accent). Used in Stage 3 and Stage 4.

import { BIN_S } from '../core/bci.js';
import { fitCanvas, css, alpha, FONT_MONO } from './plot.js';

function arrow(ctx, x, y, vx, vy, color, width) {
  const len = Math.hypot(vx, vy);
  if (len < 2) return;
  const ex = x + vx, ey = y + vy;
  const ux = vx / len, uy = vy / len;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(ex - ux * 6, ey - uy * 6);
  ctx.stroke();
  const hs = 6 + width * 1.5;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex - ux * hs - uy * hs * 0.6, ey - uy * hs + ux * hs * 0.6);
  ctx.lineTo(ex - ux * hs + uy * hs * 0.6, ey - uy * hs - ux * hs * 0.6);
  ctx.closePath();
  ctx.fill();
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {() => object[]} o.getPop       current population (neurons with theta, base, depth)
 * @param {(i:number) => void} [o.onPick] called when a dot is clicked; omit to disable clicking
 * @param {() => number} [o.getSelected]  index of a neuron to ring, or -1
 * @param {string} [o.caption]
 */
export function createCompass({ canvas, getPop, onPick = null, getSelected = () => -1, caption = 'brighter = firing more' }) {
  let firing = new Float64Array(0);
  let intent = [0, 0];
  let decoded = [0, 0];
  let geom = null;

  /** Feed one 20 ms bin of spike counts plus the intended and decoded velocities. */
  function onBin(counts, intendedVel, decodedVel) {
    if (firing.length !== counts.length) firing = new Float64Array(counts.length);
    for (let i = 0; i < counts.length; i++) firing[i] = 0.82 * firing[i] + 0.18 * (counts[i] / BIN_S);
    intent = intendedVel;
    decoded = decodedVel;
  }

  function draw() {
    const { ctx, w, h } = fitCanvas(canvas);
    if (w < 100 || h < 100) return;
    const cx = w / 2, cy = h / 2 - 6;
    const R = Math.min(w, h) / 2 - 44;
    const accent = css('--accent'), faint = css('--faint'), ink = css('--ink'), grid = css('--grid');

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();
    ctx.font = `11px ${FONT_MONO}`;
    ctx.fillStyle = faint;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('right', cx + R + 24, cy);
    ctx.fillText('left', cx - R - 22, cy);
    ctx.fillText('up', cx, cy - R - 14);
    ctx.fillText('down', cx, cy + R + 14);

    const pop = getPop();
    if (!pop) return;
    const dotR = pop.length > 120 ? 3.2 : 4.2;
    geom = { cx, cy, R };
    for (let i = 0; i < pop.length; i++) {
      const u = pop[i];
      const f = firing[i] ?? u.base;
      const above = Math.max(0, Math.min(1, (f - u.base) / (u.depth * 1.4 + 1e-6)));
      const px = cx + R * Math.cos(u.theta), py = cy - R * Math.sin(u.theta);
      ctx.beginPath();
      ctx.arc(px, py, dotR + above * 3, 0, Math.PI * 2);
      if (u.depth < 3) {
        // neuron lost to drift
        ctx.strokeStyle = faint;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = alpha(accent, 0.16 + 0.84 * above);
        ctx.fill();
      }
    }
    const sel = getSelected();
    if (sel >= 0 && sel < pop.length) {
      const u = pop[sel];
      ctx.strokeStyle = ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx + R * Math.cos(u.theta), cy - R * Math.sin(u.theta), dotR + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    const s = (R * 0.85) / 2;
    arrow(ctx, cx, cy, intent[0] * s, -intent[1] * s, alpha(ink, 0.55), 2);
    arrow(ctx, cx, cy, decoded[0] * s, -decoded[1] * s, accent, 3.5);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = faint;
    ctx.fillText(caption, 12, h - 8);
  }

  if (onPick) {
    canvas.style.cursor = 'pointer';
    canvas.addEventListener('click', (e) => {
      const pop = getPop();
      if (!geom || !pop) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = -1, bestD = 18;
      pop.forEach((u, i) => {
        const d = Math.hypot(x - (geom.cx + geom.R * Math.cos(u.theta)), y - (geom.cy - geom.R * Math.sin(u.theta)));
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (best >= 0) onPick(best);
    });
  }

  return { onBin, draw };
}
