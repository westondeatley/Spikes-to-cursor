// Live voltage on one electrode, generated 20 ms at a time.
// Used by Stage 3 to show what the decoder's spike counts look like as a real signal:
// the selected neuron's spikes (the same spikes the decoder counts) are stamped onto
// local field potential, 60 Hz line noise, thermal noise and distant "background" neurons,
// then band-pass filtered causally, exactly as in Stage 1.

import { makeRng } from './rng.js';
import { FS, spikeTemplate } from './recording.js';
import { designBandpass } from './dsp.js';
import { poisson } from './decoding.js';

/** A filter that keeps its internal state between chunks, so a stream can be filtered piece by piece. */
export function streamingFilter(sos) {
  const state = sos.map(() => [0, 0]);
  return function process(x) {
    const y = Float32Array.from(x);
    sos.forEach((s, k) => {
      let [z1, z2] = state[k];
      for (let i = 0; i < y.length; i++) {
        const xi = y[i];
        const yi = s.b0 * xi + z1;
        z1 = s.b1 * xi - s.a1 * yi + z2;
        z2 = s.b2 * xi - s.a2 * yi;
        y[i] = yi;
      }
      state[k] = [z1, z2];
    });
    return y;
  };
}

/** Give each simulated neuron a plausible, repeatable waveform (different neurons look different). */
export function neuronWaveform(index) {
  const f = (index * 0.618034) % 1; // golden-ratio spread: neighbours get different shapes
  const g = (index * 0.414214) % 1;
  return spikeTemplate({
    amp: 75 + 85 * f,
    w1: 0.09 + 0.08 * g,
    hump: 0.15 + 0.45 * (1 - f),
    d: 0.3 + 0.25 * g,
    w2: 0.2 + 0.2 * f,
  });
}

/**
 * Create a generator for one electrode.
 * Call chunk(spikeOffsets) once per bin with the sample offsets (0..binSamples-1) of the
 * selected neuron's spikes in that bin. Returns { raw, filtered } for that bin.
 */
export function makeElectrode({ index = 0, binSamples = 400, seed = 9 } = {}) {
  const rng = makeRng(seed + index * 31);
  const tpl = neuronWaveform(index);
  const filter = streamingFilter(designBandpass({ low: 300, high: 6000, fs: FS, order: 2 }));
  const bg = Array.from({ length: 6 }, () =>
    spikeTemplate({ amp: rng.range(8, 22), w1: rng.range(0.08, 0.2), hump: rng.range(0.1, 0.6), d: rng.range(0.25, 0.6), w2: rng.range(0.15, 0.45) })
  );
  const lfp = [
    { f: 2.2, a: 120 },
    { f: 6.4, a: 85 },
    { f: 10.7, a: 55 },
    { f: 22.5, a: 22 },
  ].map((c) => ({ ...c, ph: rng.range(0, 6.28) }));
  const tail = tpl.wave.length + tpl.zero;
  let carry = new Float32Array(binSamples + tail);
  let n = 0; // samples generated so far (sets the phase of the slow waves)

  function stamp(buf, at, t, gain = 1) {
    // `at` is where the waveform's trough lands; the waveform starts `zero` samples earlier.
    const start = at - t.zero;
    for (let i = 0; i < t.wave.length; i++) {
      const j = start + i;
      if (j >= 0 && j < buf.length) buf[j] += gain * t.wave[i];
    }
  }

  return {
    template: tpl,
    chunk(spikeOffsets = []) {
      const buf = carry;
      carry = new Float32Array(binSamples + tail);
      // Delay every spike by one template lead so its whole waveform lands in this or later chunks.
      for (const o of spikeOffsets) stamp(buf, o + tpl.zero, tpl, 1 + 0.06 * rng.normal());
      // Distant neurons: ~180 small spikes per second in total.
      const nBg = poisson(rng, (180 * binSamples) / FS);
      for (let k = 0; k < nBg; k++) {
        const t = bg[Math.floor(rng.uniform() * bg.length)];
        stamp(buf, Math.floor(rng.uniform() * binSamples) + t.zero, t, rng.range(0.8, 1.2));
      }
      const raw = new Float32Array(binSamples);
      for (let i = 0; i < binSamples; i++) {
        const t = (n + i) / FS;
        let v = 0;
        for (const c of lfp) v += c.a * Math.sin(2 * Math.PI * c.f * t + c.ph);
        v += 45 * Math.sin(2 * Math.PI * 60 * t + 0.4); // 60 Hz line noise
        v += 5.5 * rng.normal(); // thermal noise
        raw[i] = v + buf[i];
      }
      // Anything stamped past the end of this bin carries into the next one.
      carry.set(buf.subarray(binSamples), 0);
      n += binSamples;
      return { raw, filtered: filter(raw) };
    },
  };
}
