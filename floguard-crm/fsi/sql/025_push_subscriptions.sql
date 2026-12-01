-- 025: Web Push subscriptions for new-lead alerts (server/lib/push.js, api/push.js).
--
-- One row per browser/device that tapped "Turn on lead alerts" in CRM settings.
-- Rows are written only by the service role (Vercel API); RLS is on with no policies so the
-- anon/authenticated keys can never read endpoints or keys.
-- Rows the push service reports gone (404/410) are deleted by push.js.
-- Additive and idempotent.

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_sub    text,
  username    text,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz,
  failures    integer not null default 0
);

alter table public.push_subscriptions enable row level security;
