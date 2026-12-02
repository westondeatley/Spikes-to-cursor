// Live electrode check: chunked filtering must equal filtering the whole signal at once,
// and the selected neuron's spikes must stand out after filtering. Run: node tests/electrode.test.mjs
import assert from 'node:assert/strict';
import { streamingFilter, makeElectrode } from '../js/core/electrode.js';
import { designBandpass, sosFilter, madSigma } from '../js/core/dsp.js';
import { FS } from '../js/core/recording.js';
import { makeRng } from '../js/core/rng.js';

const sos = designBandpass({ low: 300, high: 6000, fs: FS, order: 2 });
const rng = makeRng(1);
const x = Float32Array.from({ length: 4000 }, () => rng.normal() * 50);
const whole = sosFilter(sos, x);
const f = streamingFilter(sos);
const parts = [];
for (let i = 0; i < 4000; i += 400) parts.push(...f(x.subarray(i, i + 400)));
const maxErr = Math.max(...parts.map((v, i) => Math.abs(v - whole[i])));
assert.ok(maxErr < 1e-3, `chunked filter matches (max err ${maxErr})`);

for (const index of [0, 5, 40]) {
  const el = makeElectrode({ index });
  const filt = [];
  const truth = [];
  const t0 = performance.now();
  for (let b = 0; b < 250; b++) { // 5 s
    const offs = rng.uniform() < 0.4 ? [Math.floor(rng.uniform() * 400)] : [];
    offs.forEach((o) => truth.push(b * 400 + o + el.template.zero));
    filt.push(...el.chunk(offs).filtered);
  }
  const ms = performance.now() - t0;
  const sig = madSigma(Float32Array.from(filt.slice(2000)));
  const hits = truth.filter((t) => t > 2000 && Math.min(...filt.slice(t - 6, t + 6)) < -4.5 * sig).length;
  const n = truth.filter((t) => t > 2000).length;
  console.log(`neuron ${index}: trough ${Math.min(...el.template.wave).toFixed(0)} uV, noise σ ${sig.toFixed(1)} uV, detected ${hits}/${n}, ${ms.toFixed(0)} ms for 5 s`);
  assert.ok(hits / n > 0.9, 'spikes detectable after filtering');
}
console.log('ALL CHECKS PASSED');
