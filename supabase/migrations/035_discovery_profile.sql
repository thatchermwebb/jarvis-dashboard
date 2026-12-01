-- Intro-call discovery worksheet stored per client (Connection / Situation /
-- Problem / Solution). A single JSON blob keyed by field id; nullable so
-- existing clients are unaffected.
alter table clients
  add column if not exists discovery_profile jsonb;
