-- One row per install per day, sent by ProtonSearch when the user turned on
-- "Share anonymous usage stats". Counts and timings only (see apps/desktop/src-tauri/src/usage.rs).
create table public.usage_days (
  install_id text not null check (install_id ~ '^[0-9a-f]{32}$'),
  day date not null check (day between date '2026-01-01' and current_date + 1),
  first_seen date not null,
  version text not null check (length(version) <= 40),
  events jsonb not null default '{}'::jsonb check (jsonb_typeof(events) = 'object' and pg_column_size(events) < 8192),
  startup_ms_total bigint not null default 0 check (startup_ms_total >= 0),
  startups integer not null default 0 check (startups >= 0),
  search_ms_total double precision not null default 0 check (search_ms_total >= 0),
  searches integer not null default 0 check (searches >= 0),
  received_at timestamptz not null default now(),
  primary key (install_id, day)
);

alter table public.usage_days enable row level security;

-- The app's publishable key may only add rows; it can never read, change or delete them.
revoke all on public.usage_days from anon, authenticated;
grant insert on public.usage_days to anon;
create policy "app inserts usage rows" on public.usage_days for insert to anon with check (true);

-- Dashboard queries (PS-09-08..14). A schema the Data API does not expose.
create schema if not exists analytics;
revoke all on schema analytics from anon, authenticated;

create view analytics.daily_active as
  select day, count(*) as dau from public.usage_days group by day;

create view analytics.active_users as
  select d.day,
         (select count(distinct install_id) from public.usage_days u where u.day between d.day - 6 and d.day) as wau,
         (select count(distinct install_id) from public.usage_days u where u.day between d.day - 29 and d.day) as mau
  from (select distinct day from public.usage_days) d;

create view analytics.installs as
  select first_seen as day, count(distinct install_id) as new_installs
  from public.usage_days group by first_seen;

create view analytics.retention as
  select c.first_seen as cohort,
         count(distinct c.install_id) as installs,
         count(distinct c.install_id) filter (where exists (select 1 from public.usage_days r where r.install_id = c.install_id and r.day = c.first_seen + 1)) as day_1,
         count(distinct c.install_id) filter (where exists (select 1 from public.usage_days r where r.install_id = c.install_id and r.day between c.first_seen + 7 and c.first_seen + 13)) as week_1,
         count(distinct c.install_id) filter (where exists (select 1 from public.usage_days r where r.install_id = c.install_id and r.day between c.first_seen + 28 and c.first_seen + 55)) as month_1
  from public.usage_days c group by c.first_seen;

create view analytics.versions as
  select day, version, count(*) as installs from public.usage_days group by day, version;

create view analytics.events as
  select u.day, e.key as event, sum(e.value::bigint) as count
  from public.usage_days u, jsonb_each_text(u.events) e group by u.day, e.key;

create view analytics.performance as
  select day,
         sum(startup_ms_total)::double precision / nullif(sum(startups), 0) as avg_startup_ms,
         sum(search_ms_total) / nullif(sum(searches), 0) as avg_search_ms
  from public.usage_days group by day;
