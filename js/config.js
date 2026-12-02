// Shared class leaderboard (optional).
// Fill in your Supabase project URL and publishable key to let every student's laptop post to
// one live board. Leave them empty and scores are kept in each browser only.
// The publishable key is meant to be public; the database's row-level security rules
// (supabase/leaderboard.sql) only allow reading scores and adding new ones.
export const LEADERBOARD = {
  url: 'https://uxfdjvxtnmucghaixcgz.supabase.co',
  key: 'sb_publishable_WKgFcxejPRGk6Pc8JByuAw_qA7XASyt',
  table: 'scores',
  windowHours: 12, // the shared board shows scores from the last 12 hours
};
