-- Shared Webgrid leaderboard for Spikes to Cursor.
-- Paste into the Supabase SQL Editor and press Run, once.
-- Anyone with the site can read scores and add a score; nobody can edit or delete
-- them from the site. Delete rows (e.g. practice runs) in the Table Editor.

create table if not exists public.scores (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name       text not null check (char_length(name) between 1 and 24),
  bps        real not null check (bps >= 0 and bps <= 25),
  hits       int  not null check (hits between 0 and 120),
  misses     int  not null check (misses between 0 and 120),
  grid       int  not null check (grid in (6, 8, 12)),
  mode       text not null check (mode in ('bci', 'mouse')),
  setup      text check (char_length(setup) <= 80)
);

alter table public.scores enable row level security;

drop policy if exists "Anyone can read scores" on public.scores;
create policy "Anyone can read scores" on public.scores
  for select to anon using (true);

drop policy if exists "Anyone can add a score" on public.scores;
create policy "Anyone can add a score" on public.scores
  for insert to anon with check (true);

grant select, insert on public.scores to anon;

create index if not exists scores_created_at_idx on public.scores (created_at desc);

-- Difficulty-adjusted score and the BCI setup it was earned with (added in the second version).
alter table public.scores add column if not exists score      real check (score >= 0 and score <= 200);
alter table public.scores add column if not exists decoder    text check (decoder in ('pv', 'linear', 'kalman'));
alter table public.scores add column if not exists neurons    int  check (neurons between 16 and 192);
alter table public.scores add column if not exists stale_days int  check (stale_days between 0 and 30);
