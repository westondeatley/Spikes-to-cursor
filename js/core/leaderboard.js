// Webgrid leaderboard storage.
// Shared mode: scores go to a Supabase table through its REST API, so a whole class can
// post from their own laptops and see one live board. Local mode (no config, or the
// database can't be reached): scores are kept in this browser's localStorage.

import { LEADERBOARD } from '../config.js';

const LOCAL_KEY = 'stc-leaderboard';
const MINE_KEY = 'stc-my-scores';
const HIDDEN_KEY = 'stc-hidden-scores';
const SINCE_KEY = 'stc-board-since';

function readJSON(store, key, fallback) {
  try {
    const v = JSON.parse(store.getItem(key) ?? 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(store, key, value) {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: keep going without it */
  }
}

/** Trim a player name to something safe to show on a projector. */
export function cleanName(raw, fallback) {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return name || fallback;
}

export function createLeaderboard(config = LEADERBOARD) {
  const shared = Boolean(config.url && config.key);
  const base = shared ? `${config.url.replace(/\/+$/, '')}/rest/v1/${config.table}` : '';
  // Publishable keys (sb_publishable_...) go in the apikey header only. Older anon keys
  // are JWTs and are also sent as a bearer token.
  const headers = shared ? { apikey: config.key, 'Content-Type': 'application/json' } : {};
  if (shared && config.key.startsWith('eyJ')) headers.Authorization = `Bearer ${config.key}`;

  const mine = new Set(readJSON(sessionStorage, MINE_KEY, []));
  const hidden = new Set(readJSON(localStorage, HIDDEN_KEY, []));
  let since = readJSON(localStorage, SINCE_KEY, 0); // presenter's "start fresh" time, this browser only
  let online = shared;
  let lastShared = null; // last scores fetched from the class board, kept on screen if a refresh fails

  function windowStart() {
    const win = Date.now() - config.windowHours * 3600 * 1000;
    return new Date(Math.max(win, since)).toISOString();
  }

  async function fetchShared() {
    const url = `${base}?select=*&created_at=gte.${encodeURIComponent(windowStart())}&order=bps.desc&limit=500`;
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Leaderboard read failed (${res.status})`);
    return (await res.json()).map((r) => ({ ...r, id: String(r.id) }));
  }

  function localRows() {
    const rows = readJSON(localStorage, LOCAL_KEY, []);
    return Array.isArray(rows) ? rows : [];
  }

  return {
    shared,
    get online() {
      return online;
    },
    isMine: (id) => mine.has(String(id)),
    isHidden: (id) => hidden.has(String(id)),
    since: () => since,

    /** All visible scores, best first. Falls back to this browser's scores if the database is unreachable. */
    async list() {
      let rows;
      if (shared) {
        try {
          rows = await fetchShared();
          lastShared = rows;
          online = true;
        } catch {
          online = false;
          // Keep showing what we last loaded, plus anything saved here while offline.
          const local = localRows();
          rows = lastShared ? [...lastShared, ...local.filter((r) => !lastShared.some((x) => x.id === r.id))] : local;
        }
      } else {
        rows = localRows();
      }
      return rows.filter((r) => !hidden.has(String(r.id))).sort((a, b) => b.bps - a.bps);
    },

    /** Save a finished round. Returns { entry, savedTo: 'class' | 'browser' }. */
    async submit(entry) {
      if (shared) {
        try {
          const res = await fetch(base, {
            method: 'POST',
            headers: { ...headers, Prefer: 'return=representation' },
            body: JSON.stringify(entry),
          });
          let ok = res.ok;
          let body = ok ? await res.json() : null;
          if (res.status === 400) {
            // The table may predate the score columns (see supabase/leaderboard.sql):
            // retry with only the original fields so the round still counts.
            const { score, decoder, neurons, stale_days, ...legacy } = entry;
            void score, decoder, neurons, stale_days;
            const retry = await fetch(base, { method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(legacy) });
            ok = retry.ok;
            body = ok ? await retry.json() : null;
            if (ok) body = body.map((r) => ({ ...r, score: entry.score }));
          }
          if (!ok) throw new Error(`Leaderboard write failed (${res.status})`);
          const [row] = body;
          const saved = { ...row, id: String(row.id) };
          mine.add(saved.id);
          writeJSON(sessionStorage, MINE_KEY, [...mine]);
          online = true;
          return { entry: saved, savedTo: 'class' };
        } catch {
          online = false;
        }
      }
      const saved = { ...entry, id: `local-${Date.now()}`, created_at: new Date().toISOString() };
      writeJSON(localStorage, LOCAL_KEY, [...localRows(), saved]);
      mine.add(saved.id);
      writeJSON(sessionStorage, MINE_KEY, [...mine]);
      return { entry: saved, savedTo: 'browser' };
    },

    /** Hide one entry on this screen only (for an inappropriate name on the projector). */
    hide(id) {
      hidden.add(String(id));
      writeJSON(localStorage, HIDDEN_KEY, [...hidden]);
    },

    /** Local board: delete everything. Shared board: show only scores from now on, on this screen. */
    clear() {
      if (shared) {
        since = Date.now();
        writeJSON(localStorage, SINCE_KEY, since);
      } else {
        writeJSON(localStorage, LOCAL_KEY, []);
      }
    },

    /** Undo "start fresh" on the shared board. */
    showAll() {
      since = 0;
      writeJSON(localStorage, SINCE_KEY, 0);
    },
  };
}
