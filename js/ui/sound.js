// Tiny 8-bit style sound effects, synthesized with the Web Audio API (no audio files).
// Browsers only allow audio after a user gesture, so the context is created on first use
// from a click or key press (Start round, or a selection).

const PREF_KEY = 'stc-sound';
let ctx = null;
let enabled = true;
try {
  enabled = localStorage.getItem(PREF_KEY) !== 'off';
} catch {
  /* storage unavailable: default on */
}

function audio() {
  if (!enabled) return null;
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** One square-wave note, optionally sliding to a second pitch, with a short decay. */
function note(ac, { freq, to = freq, start = 0, dur = 0.08, type = 'square', vol = 0.12 }) {
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (to !== freq) osc.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

export const sound = {
  get enabled() {
    return enabled;
  },
  setEnabled(on) {
    enabled = on;
    try {
      localStorage.setItem(PREF_KEY, on ? 'on' : 'off');
    } catch {
      /* ignore */
    }
  },
  /** Call from a click handler so later sounds are allowed to play. */
  unlock() {
    audio();
  },
  /** Correct selection: quick rising two-note chirp (E6 then B6). */
  hit() {
    const ac = audio();
    if (!ac) return;
    note(ac, { freq: 1318.5, dur: 0.06 });
    note(ac, { freq: 1975.5, start: 0.06, dur: 0.1 });
  },
  /** Wrong selection: low descending buzz. */
  miss() {
    const ac = audio();
    if (!ac) return;
    note(ac, { freq: 196, to: 98, dur: 0.22, type: 'sawtooth', vol: 0.1 });
  },
  /** Countdown tick, and a higher tick for "go". */
  tick(go = false) {
    const ac = audio();
    if (!ac) return;
    note(ac, { freq: go ? 1046.5 : 523.25, dur: go ? 0.16 : 0.07, vol: 0.08 });
  },
  /** End of round: short three-note fanfare. */
  done() {
    const ac = audio();
    if (!ac) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => note(ac, { freq: f, start: i * 0.09, dur: i === 3 ? 0.22 : 0.09, vol: 0.09 }));
  },
};
