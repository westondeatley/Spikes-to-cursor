// Webgrid difficulty bonus.
// Raw bits per second stays the headline (it is comparable with Neuralink's figures).
// The leaderboard score multiplies it by how much harder the chosen setup makes the task,
// so a player who takes on fewer neurons or an older calibration isn't penalized for it.
//
// Both factors were fit to the simulated closed-loop player (tests/closedloop.test.mjs,
// Kalman filter, 8 x 8 grid, 4 seeds), relative to 96 neurons and a fresh calibration:
//   neurons:  16 -> 1.55x harder, 48 -> 1.17x, 192 -> 0.82x     ~ (96 / N)^0.25
//   drift:     7 d -> 1.06x, 14 d -> 1.37x, 21 d -> 2.58x, 30 d -> 4.61x
//                                                            ~ 1 + 3.6 (d / 30)^2.5

export const REF_NEURONS = 96;

export function neuronFactor(neurons) {
  return Math.pow(REF_NEURONS / Math.max(1, neurons), 0.25);
}

export function driftFactor(staleDays) {
  const d = Math.max(0, Math.min(30, staleDays));
  return 1 + 3.6 * Math.pow(d / 30, 2.5);
}

/** Difficulty multiplier for a round. Mouse (direct control) rounds are always 1. */
export function difficulty({ mode, neurons, staleDays }) {
  if (mode === 'mouse') return 1;
  return Math.round(neuronFactor(neurons) * driftFactor(staleDays) * 100) / 100;
}

/** Leaderboard score: bits per second times the difficulty multiplier. */
export function score(bps, mult) {
  return Math.round(bps * mult * 100) / 100;
}
