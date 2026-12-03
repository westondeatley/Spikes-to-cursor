// Stage 4: Webgrid challenge.
// A grid selection task (6 x 6, 8 x 8 or 12 x 12) scored in bits per second. In BCI mode the cursor is moved by
// the decoder: mouse motion -> intended velocity -> simulated spikes -> decoded velocity.
// The leaderboard score is bits per second times a difficulty bonus (js/core/scoring.js).
// The real pointer is hidden, so the player steers by watching the decoded cursor (closed loop).

import { bci, BIN_S, initBci, step, resetDecoder, setDecoder, setNeurons, setDay } from '../core/bci.js';
import { bitsPerSecond } from '../core/decoding.js';
import { fitCanvas, autoRedraw, css, alpha } from '../ui/plot.js';
import { bindSegmented, bindRange, bindSwitch } from '../ui/controls.js';
import { sound } from '../ui/sound.js';
import { difficulty, score } from '../core/scoring.js';
import { createSignalsPanel } from '../ui/signals-panel.js';
import { createCompass } from '../ui/compass.js';
import { createLeaderboard, cleanName } from '../core/leaderboard.js';

const ROUND_S = 30;
const MAX_SPEED = 3; // same cap as Stage 3: beyond this, neurons saturate
const COUNTDOWN_S = 3;
const POLL_MS = 4000; // how often the shared board refreshes
const DEFAULT_GRID = 12;
const DECODER_SHORT = { pv: 'Pop. vector', linear: 'Linear', kalman: 'Kalman' };

let signals = null;
let compass = null;
let idleAcc = 0;
let lastTick = 0; // last countdown number a tick was played for

const game = {
  phase: 'idle', // idle | countdown | play | done
  grid: DEFAULT_GRID,
  mode: 'bci',
  pos: [0, 0],
  intent: [0, 0],
  pending: [0, 0], // pointer movement (px) not yet turned into velocity
  acc: 0,
  target: 0,
  hits: 0,
  misses: 0,
  tPhase: 0, // seconds into the current phase
  flash: null, // { cell, good, t }
  locked: false,
  lastId: null,
  trail: [],
};

let canvas, overlay, overlayBig, overlaySmall, nameInput, startBtn;
let nameForm, lateName;
let pending = null; // a finished round waiting for the player to type a name
let geom = null;
let active = false;
let raf = 0;
let lastT = 0;

// ---------- leaderboard ----------
// Shared across the class when js/config.js has a Supabase project, otherwise per browser.
const lb = createLeaderboard();
let rows = [];
let pollTimer = 0;
let boardTab = 'bci'; // which leaderboard is shown
let scrollToId = null; // after a round, scroll the board to the player's new row
let tabSeg = null;
let controls = {};

const staleDays = () => bci.day - bci.calibDay;
const currentMult = () => difficulty({ mode: game.mode, neurons: bci.neurons, staleDays: staleDays() });
const rowScore = (r) => Number(r.score ?? r.bps); // older entries have no score: use bits/s

// Score color: red at 0, amber around 5, green at 10 and above (Neuralink's record is 11.3 bits/s).
// Saturation and lightness come from theme tokens so it reads in light and dark mode.
const SCORE_TOP = 10;
function scoreColor(v) {
  const t = Math.max(0, Math.min(1, v / SCORE_TOP));
  return `hsl(${Math.round(4 + 126 * t)} var(--score-s) var(--score-l))`;
}

/** Scores for the selected board (BCI or mouse), all grid sizes, best first. */
function boardRows() {
  return rows
    .filter((r) => (r.mode ?? 'bci') === boardTab)
    .sort((a, b) => rowScore(b) - rowScore(a));
}

function setupText(r) {
  if (r.setup) return r.setup;
  // entries saved by earlier versions of the app
  return r.mode === 'mouse' ? `Mouse · ${r.grid}×${r.grid}` : `${r.decoderShort ?? ''} · ${r.neurons ?? ''} neurons · ${r.grid}×${r.grid}`;
}

function renderBoard() {
  const tbody = document.querySelector('#wg-board tbody');
  const list = boardRows();
  const top = list; // every score; the board scrolls inside a fixed-height box
  tbody.replaceChildren(
    ...top.map((r, i) => {
      const tr = document.createElement('tr');
      if (lb.isMine(r.id)) tr.className = 'board-latest';
      for (const [text, cls] of [[i + 1, 'rank'], [r.name, 'name'], [rowScore(r).toFixed(2), 'num score-cell'], [Number(r.bps).toFixed(2), 'num'], [r.hits, 'num'], [r.misses, 'num'], [setupText(r), 'setup']]) {
        const td = document.createElement('td');
        td.className = cls;
        td.textContent = text;
        if (cls.includes('score-cell')) td.style.color = scoreColor(rowScore(r));
        tr.append(td);
      }
      // Hide a row on this screen only, e.g. an inappropriate name on the projector.
      const td = document.createElement('td');
      td.className = 'hide-cell';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hide-btn';
      btn.textContent = '×';
      btn.title = 'Hide this entry on this screen';
      btn.setAttribute('aria-label', `Hide ${r.name} on this screen`);
      btn.addEventListener('click', () => {
        lb.hide(r.id);
        rows = rows.filter((x) => x.id !== r.id);
        renderBoard();
      });
      td.append(btn);
      tr.append(td);
      return tr;
    })
  );
  document.getElementById('wg-empty').hidden = top.length > 0;
  document.getElementById('wg-board').hidden = top.length === 0;
  // Bring the player's just-saved row into view inside the board (without scrolling the page).
  if (scrollToId) {
    const i = top.findIndex((r) => r.id === scrollToId);
    const wrap = document.querySelector('#sec-webgrid .board-wrap');
    const tr = i >= 0 ? tbody.children[i] : null;
    if (tr && wrap) wrap.scrollTop = Math.max(0, tr.offsetTop - wrap.clientHeight / 2 + tr.offsetHeight / 2);
    scrollToId = null;
  }
  const meta = document.getElementById('wg-board-meta');
  const count = list.length ? ` · ${list.length} score${list.length === 1 ? '' : 's'}` : '';
  document.getElementById('wg-empty').textContent = boardTab === 'bci' ? 'No BCI scores yet.' : 'No mouse scores yet.';
  if (!lb.shared) meta.textContent = `saved in this browser${count}`;
  else if (lb.online) meta.textContent = `shared with the class · live${count}`;
  else meta.textContent = 'class board unreachable · showing last update';
  meta.classList.toggle('meta-live', lb.shared && lb.online);
  const clearBtn = document.getElementById('wg-clear');
  clearBtn.textContent = lb.shared ? 'Start fresh on this screen' : 'Clear leaderboard';
  document.getElementById('wg-showall').hidden = !(lb.shared && lb.since() > 0);
}

async function refreshBoard() {
  rows = await lb.list();
  renderBoard();
}

function startPolling() {
  stopPolling();
  if (!lb.shared) return;
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && game.phase !== 'play') refreshBoard();
  }, POLL_MS);
}
function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = 0;
}

// ---------- geometry ----------
function gridGeom(w, h) {
  const pad = 16;
  const side = Math.min(w, h) - 2 * pad;
  return { x0: (w - side) / 2, y0: (h - side) / 2, side };
}
function cellAt(p) {
  const G = game.grid;
  const c = Math.min(G - 1, Math.max(0, Math.floor(((p[0] + 1) / 2) * G)));
  const r = Math.min(G - 1, Math.max(0, Math.floor(((1 - p[1]) / 2) * G)));
  return r * G + c;
}
function newTarget() {
  const n = game.grid * game.grid;
  let t;
  do t = Math.floor(Math.random() * n);
  while (t === game.target && n > 1);
  game.target = t;
}

// ---------- input ----------
function onMove(e) {
  if (game.phase !== 'play' && game.phase !== 'countdown') return;
  game.pending[0] += e.movementX || 0;
  game.pending[1] += e.movementY || 0;
}
function select() {
  if (game.phase !== 'play') return;
  const cell = cellAt(game.pos);
  const good = cell === game.target;
  if (good) {
    game.hits++;
    newTarget();
    sound.hit();
    flashPanel('flash-hit');
  } else {
    game.misses++;
    sound.miss();
    flashPanel('flash-miss');
  }
  game.flash = { cell, good, t: performance.now() };
}

/** Flash the game panel green after a correct selection, red after a wrong one. */
function flashPanel(cls) {
  const panel = canvas.closest('.panel');
  panel.classList.remove('flash-hit', 'flash-miss');
  void panel.offsetWidth; // restart the animation if selections come quickly
  panel.classList.add(cls);
}

// ---------- simulation ----------
function pxToUnits(px) {
  return geom ? (px * 2) / geom.side : 0;
}
function advance(dt) {
  if (game.mode === 'mouse') {
    // Direct control: the cursor moves exactly with the mouse.
    game.pos[0] += pxToUnits(game.pending[0]);
    game.pos[1] -= pxToUnits(game.pending[1]);
    game.pending = [0, 0];
  } else {
    game.acc += dt;
    while (game.acc >= BIN_S) {
      game.acc -= BIN_S;
      const raw = [pxToUnits(game.pending[0]) / BIN_S, -pxToUnits(game.pending[1]) / BIN_S];
      game.pending = [0, 0];
      game.intent = [0.55 * game.intent[0] + 0.45 * raw[0], 0.55 * game.intent[1] + 0.45 * raw[1]];
      const sp = Math.hypot(...game.intent);
      if (sp > MAX_SPEED) game.intent = game.intent.map((v) => (v * MAX_SPEED) / sp);
      const v = step(game.intent);
      signals.onBin(bci.lastCounts);
      compass.onBin(bci.lastCounts, game.intent, v);
      game.pos[0] += v[0] * BIN_S;
      game.pos[1] += v[1] * BIN_S;
      game.trail.push(game.pos.slice());
      if (game.trail.length > 30) game.trail.shift();
    }
  }
  game.pos = game.pos.map((v) => Math.max(-1, Math.min(1, v)));
}

// ---------- rounds ----------
/** Save a round that was waiting for a name, with whatever name was given (or the default). */
function savePending(rawName) {
  if (!pending) return;
  const round = pending;
  pending = null;
  nameForm.hidden = true;
  const name = cleanName(rawName, round.entry.name);
  round.entry.name = name;
  if (rawName && rawName.trim()) nameInput.value = name; // remember it for the next round
  saveRound(round);
}

function setOverlay(big, small, color = '') {
  overlayBig.style.color = color;
  overlay.hidden = !big;
  overlayBig.textContent = big || '';
  overlaySmall.textContent = small || '';
}

function startRound() {
  if (game.phase === 'countdown' || game.phase === 'play') return;
  if (pending) savePending(lateName.value); // don't lose a score that was never named
  sound.unlock(); // browsers only allow audio after a click
  lastTick = 0;
  initBci();
  resetDecoder();
  Object.assign(game, { phase: 'countdown', tPhase: 0, hits: 0, misses: 0, pos: [0, 0], intent: [0, 0], pending: [0, 0], acc: 0, flash: null, trail: [] });
  newTarget();
  startBtn.disabled = true;
  canvas.classList.add('playing');
  game.locked = false;
  try {
    const p = canvas.requestPointerLock?.();
    p?.catch?.(() => {});
  } catch {
    /* pointer lock unavailable: movement still works while the pointer is over the grid */
  }
  updateReadouts();
}

function finishRound(aborted) {
  game.phase = aborted ? 'idle' : 'done';
  startBtn.disabled = false;
  startBtn.textContent = 'Play again';
  canvas.classList.remove('playing');
  if (document.pointerLockElement === canvas) document.exitPointerLock?.();
  if (aborted) {
    setOverlay('Round stopped', 'The pointer left the game. Press Start to try again.');
    return;
  }
  const bps = Math.round(bitsPerSecond(game.grid * game.grid, game.hits, game.misses, ROUND_S) * 100) / 100;
  const mult = currentMult();
  const pts = score(bps, mult);
  const typed = nameInput.value.trim();
  const bciRound = game.mode === 'bci';
  const entry = {
    name: cleanName(typed, `Player ${rows.length + 1}`),
    bps,
    hits: game.hits,
    misses: game.misses,
    grid: game.grid,
    mode: game.mode,
    score: pts,
    decoder: bciRound ? bci.decoder : null,
    neurons: bciRound ? bci.neurons : null,
    stale_days: bciRound ? staleDays() : null,
    setup: bciRound ? `${DECODER_SHORT[bci.decoder]} · ${bci.neurons} neurons · ${staleDays()} d since calibration · ${game.grid}×${game.grid}` : `Mouse · ${game.grid}×${game.grid}`,
  };
  const big = bciRound ? `${pts.toFixed(2)} points` : `${bps.toFixed(2)} bits/s`;
  const detail = bciRound ? `${bps.toFixed(2)} bits/s × ${mult.toFixed(2)} difficulty · ${game.hits} hits, ${game.misses} misses.` : `${game.hits} hits, ${game.misses} misses.`;
  const color = scoreColor(bciRound ? pts : bps);
  showTab(game.mode);
  const round = { entry, big, detail, color, bciRound };
  if (!typed) {
    // No name yet: ask for one on the results screen before saving.
    pending = round;
    setOverlay(big, `${detail} Add your name to save this score to the leaderboard.`, color);
    lateName.value = '';
    nameForm.hidden = false;
    lateName.focus();
    return;
  }
  saveRound(round);
}

/** Save a finished round and show its rank. */
function saveRound({ entry, big, detail, color, bciRound }) {
  const name = entry.name;
  setOverlay(big, `${name}: ${detail} Saving…`, color);
  lb.submit(entry).then(async ({ entry: saved, savedTo }) => {
    scrollToId = saved.id;
    await refreshBoard();
    const list = boardRows();
    const rank = list.findIndex((r) => r.id === saved.id) + 1;
    const board = bciRound ? 'BCI board' : 'mouse board';
    const where = savedTo === 'class' ? `on the class ${board}` : lb.shared ? 'on this computer (the class board could not be reached)' : `on the ${board}`;
    const rankText = rank > 0 ? `Rank ${rank} of ${list.length} ${where}.` : `Saved ${where}.`;
    if (game.phase === 'done') setOverlay(big, `${name}: ${detail} ${rankText}`, color);
  });
}

// Outside a round, the neurons keep firing at their baseline rates (no intended movement).
function idleActivity(dt) {
  if (game.mode === 'mouse') {
    signals.setIdle('Mouse mode: the neurons are not used');
    return;
  }
  idleAcc += dt;
  while (idleAcc >= BIN_S) {
    idleAcc -= BIN_S;
    const v = step([0, 0]);
    signals.onBin(bci.lastCounts);
    compass.onBin(bci.lastCounts, [0, 0], v);
  }
}

function tick(t) {
  if (!active) return;
  const dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
  lastT = t;
  if (game.phase === 'countdown') {
    game.tPhase += dt;
    game.pending = [0, 0];
    const left = Math.ceil(COUNTDOWN_S - game.tPhase);
    if (left !== lastTick && left > 0) {
      lastTick = left;
      sound.tick();
    }
    setOverlay(String(Math.max(1, left)), game.mode === 'bci' ? 'Steer the dot by watching it, not your hand.' : 'Mouse mode: direct control.');
    if (game.tPhase >= COUNTDOWN_S) {
      sound.tick(true);
      game.phase = 'play';
      game.tPhase = 0;
      setOverlay(null);
    }
  } else if (game.phase === 'play') {
    game.tPhase += dt;
    advance(dt);
    if (game.tPhase >= ROUND_S) {
      sound.done();
      finishRound(false);
    }
  }
  if (game.phase !== 'play') idleActivity(dt);
  draw();
  signals.draw();
  compass.draw();
  updateReadouts();
  raf = requestAnimationFrame(tick);
}

// ---------- drawing ----------
function draw() {
  const { ctx, w, h } = fitCanvas(canvas);
  if (w < 60 || h < 60) return;
  const g = (geom = gridGeom(w, h));
  const G = game.grid;
  const cs = g.side / G;
  const accent = css('--accent'), grid = css('--rule'), ink = css('--ink');

  ctx.fillStyle = css('--well');
  ctx.fillRect(g.x0, g.y0, g.side, g.side);

  const playing = game.phase === 'play' || game.phase === 'countdown';
  if (playing || game.phase === 'done') {
    const tr = Math.floor(game.target / G), tc = game.target % G;
    ctx.fillStyle = accent;
    ctx.fillRect(g.x0 + tc * cs + 2, g.y0 + tr * cs + 2, cs - 4, cs - 4);
  }
  if (game.flash) {
    const age = (performance.now() - game.flash.t) / 350;
    if (age < 1) {
      const fr = Math.floor(game.flash.cell / G), fc = game.flash.cell % G;
      ctx.fillStyle = alpha(css(game.flash.good ? '--good' : '--bad'), 0.55 * (1 - age));
      ctx.fillRect(g.x0 + fc * cs, g.y0 + fr * cs, cs, cs);
    } else game.flash = null;
  }

  ctx.strokeStyle = grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 0; k <= G; k++) {
    const x = Math.round(g.x0 + k * cs) + 0.5;
    const y = Math.round(g.y0 + k * cs) + 0.5;
    ctx.moveTo(x, g.y0);
    ctx.lineTo(x, g.y0 + g.side);
    ctx.moveTo(g.x0, y);
    ctx.lineTo(g.x0 + g.side, y);
  }
  ctx.stroke();

  if (game.phase === 'play') {
    const hc = cellAt(game.pos);
    const hr = Math.floor(hc / G), hcc = hc % G;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(g.x0 + hcc * cs + 1, g.y0 + hr * cs + 1, cs - 2, cs - 2);
  }

  const toPx = (p) => [g.x0 + ((p[0] + 1) / 2) * g.side, g.y0 + ((1 - p[1]) / 2) * g.side];
  if (game.mode === 'bci' && game.trail.length > 1) {
    for (let i = 1; i < game.trail.length; i++) {
      const a = toPx(game.trail[i - 1]), b = toPx(game.trail[i]);
      ctx.strokeStyle = alpha(ink, (i / game.trail.length) * 0.35);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
  }
  const [cx, cy] = toPx(game.pos);
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(6, Math.min(10, cs * 0.18)), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = css('--panel');
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (game.phase === 'play') {
    const frac = 1 - game.tPhase / ROUND_S;
    ctx.fillStyle = css('--grid');
    ctx.fillRect(g.x0, g.y0 - 8, g.side, 4);
    ctx.fillStyle = frac < 0.2 ? css('--bad') : accent;
    ctx.fillRect(g.x0, g.y0 - 8, g.side * frac, 4);
  }
}

function updateReadouts() {
  const elapsed = game.phase === 'play' ? game.tPhase : game.phase === 'done' ? ROUND_S : 0;
  const left = game.phase === 'play' ? ROUND_S - game.tPhase : game.phase === 'done' ? 0 : ROUND_S;
  document.getElementById('wg-time').textContent = `${Math.max(0, left).toFixed(1)} s`;
  document.getElementById('wg-hits').textContent = `${game.hits} / ${game.misses}`;
  const bps = elapsed > 1 ? bitsPerSecond(game.grid * game.grid, game.hits, game.misses, elapsed) : 0;
  const mult = currentMult();
  document.getElementById('wg-bps').textContent = bps.toFixed(2);
  const live = score(bps, mult);
  const scoreEl = document.getElementById('wg-score');
  scoreEl.textContent = live.toFixed(2);
  scoreEl.style.color = elapsed > 1 ? scoreColor(live) : '';
  document.getElementById('wg-mult-label').textContent = `× ${mult.toFixed(2)}`;
}

function updateUsing() {
  document.getElementById('wg-bci-settings').hidden = game.mode === 'mouse';
  const mult = currentMult();
  document.getElementById('wg-using').textContent =
    mult === 1 ? 'Difficulty × 1.00 at 96 neurons and a fresh calibration.' : `Difficulty × ${mult.toFixed(2)}: your bits per second are multiplied by this for the leaderboard.`;
  document.getElementById('wg-meta').textContent = `${game.grid} × ${game.grid} · ${Math.log2(game.grid * game.grid - 1).toFixed(2)} bits per hit`;
  updateReadouts();
}

/** Show the BCI or mouse leaderboard. */
function showTab(tab) {
  boardTab = tab;
  tabSeg?.select(tab);
  renderBoard();
}

/** Bring the sliders and decoder buttons in line with the shared BCI state (Stage 3 can change it). */
function syncControls() {
  controls.decoder.select(bci.decoder);
  controls.neurons.set(bci.neurons);
  controls.stale.set(staleDays());
}

export default {
  mount() {
    canvas = document.getElementById('wg-canvas');
    overlay = document.getElementById('wg-overlay');
    overlayBig = document.getElementById('wg-overlay-big');
    overlaySmall = document.getElementById('wg-overlay-small');
    nameInput = document.getElementById('wg-name');
    startBtn = document.getElementById('wg-start');
    nameForm = document.getElementById('wg-name-form');
    lateName = document.getElementById('wg-name-late');
    nameForm.addEventListener('submit', (e) => {
      e.preventDefault();
      savePending(lateName.value);
    });
    document.getElementById('wg-name-skip').addEventListener('click', () => savePending(''));
    // Keep Space / Enter in the name box from reaching the game's selection keys.
    lateName.addEventListener('keydown', (e) => e.stopPropagation());
    autoRedraw(canvas, draw);
    signals = createSignalsPanel({ raster: document.getElementById('wg-raster'), seed: 91 });
    autoRedraw(document.getElementById('wg-raster'), () => signals.draw());
    const compassCv = document.getElementById('wg-compass');
    compass = createCompass({ canvas: compassCv, getPop: () => bci.today });
    autoRedraw(compassCv, () => compass.draw());
    refreshBoard();

    bindSegmented(document.getElementById('wg-mode'), {
      initial: game.mode,
      onChange: (v) => {
        game.mode = v;
        updateUsing();
        showTab(v);
      },
    });
    tabSeg = bindSegmented(document.getElementById('wg-board-tab'), { initial: boardTab, onChange: showTab });
    bindSegmented(document.getElementById('wg-grid'), {
      initial: game.grid,
      onChange: (v) => {
        game.grid = +v;
        if (game.phase !== 'play' && game.phase !== 'countdown') game.phase = 'idle';
        updateUsing();
        draw();
      },
    });

    // Decoder, neurons and calibration age. These change the shared BCI, so Stage 3 follows.
    initBci();
    controls.decoder = bindSegmented(document.getElementById('wg-decoder'), {
      initial: bci.decoder,
      onChange: (v) => {
        setDecoder(v);
        updateUsing();
      },
    });
    let nTimer = 0;
    controls.neurons = bindRange('wg-n', {
      initial: bci.neurons,
      format: (v) => `${v}`,
      onInput: (v) => {
        clearTimeout(nTimer);
        nTimer = setTimeout(() => {
          const stale = staleDays();
          setNeurons(v); // refits the decoders on a fresh calibration
          if (stale > 0) setDay(bci.calibDay + stale); // keep the chosen calibration age
          signals.setPopulation(bci.today);
          updateUsing();
        }, 200);
      },
    });
    controls.stale = bindRange('wg-stale', {
      initial: staleDays(),
      format: (v) => (v === 0 ? 'fresh' : `${v} day${v === 1 ? '' : 's'}`),
      onInput: (v) => {
        setDay(bci.calibDay + v);
        signals.setPopulation(bci.today);
        updateUsing();
      },
    });
    startBtn.addEventListener('click', startRound);
    bindSwitch('wg-sound', { initial: sound.enabled, onChange: (on) => sound.setEnabled(on) });
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') startRound();
    });

    canvas.addEventListener('pointermove', (e) => !game.locked && onMove(e));
    document.addEventListener('mousemove', (e) => game.locked && onMove(e));
    canvas.addEventListener('mousedown', (e) => {
      if (game.phase === 'play') {
        e.preventDefault();
        select();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (!active || game.phase !== 'play') return;
      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        select();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      const nowLocked = document.pointerLockElement === canvas;
      // Pressing Esc releases the lock: stop the round rather than leave the pointer stranded.
      if (game.locked && !nowLocked && (game.phase === 'play' || game.phase === 'countdown')) finishRound(true);
      game.locked = nowLocked;
    });

    const confirm = document.getElementById('wg-confirm');
    const clearBtn = document.getElementById('wg-clear');
    clearBtn.addEventListener('click', () => {
      document.getElementById('wg-confirm-text').textContent = lb.shared
        ? 'Show only scores posted from now on, on this screen?'
        : 'Delete all scores saved in this browser?';
      document.getElementById('wg-confirm-yes').textContent = lb.shared ? 'Start fresh' : 'Delete';
      confirm.hidden = false;
      clearBtn.hidden = true;
    });
    document.getElementById('wg-confirm-no').addEventListener('click', () => {
      confirm.hidden = true;
      clearBtn.hidden = false;
    });
    document.getElementById('wg-confirm-yes').addEventListener('click', () => {
      lb.clear();
      confirm.hidden = true;
      clearBtn.hidden = false;
      refreshBoard();
    });
    document.getElementById('wg-showall').addEventListener('click', () => {
      lb.showAll();
      refreshBoard();
    });
  },
  activate() {
    initBci();
    signals.setPopulation(bci.today);
    syncControls();
    active = true;
    updateUsing();
    showTab(game.mode);
    refreshBoard();
    startPolling();
    lastT = 0;
    raf = requestAnimationFrame(tick);
  },
  deactivate() {
    active = false;
    stopPolling();
    cancelAnimationFrame(raf);
    if (game.phase === 'play' || game.phase === 'countdown') finishRound(true);
  },
};
