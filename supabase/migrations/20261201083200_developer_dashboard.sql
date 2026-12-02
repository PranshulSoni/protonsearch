-- Developer dashboard (objective 14). Only signed-in users on the developer allowlist can
-- read metrics, and only through public.dashboard(); the raw usage table stays insert-only.
create table if not exists analytics.developers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);
revoke all on analytics.developers from anon, authenticated;

-- Totals for one period.
create or replace function analytics.period_summary(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with u as (select * from public.usage_days where day between p_from and p_to),
  ev as (
    select e.key, sum(e.value::bigint) as n
    from u, jsonb_each_text(u.events) e
    group by e.key
  ),
  latest as (
    select distinct on (install_id) install_id, version from u order by install_id, day desc
  ),
  newcomers as (
    select distinct install_id from public.usage_days where first_seen between p_from and p_to
  ),
  finished as (
    select distinct x.install_id from public.usage_days x
    where x.events ? 'onboarding_complete' or x.events ? 'onboarding_skip'
  )
  select jsonb_build_object(
    'activeUsers', (select count(distinct install_id) from u),
    'totalInstalls', (select count(distinct install_id) from public.usage_days where first_seen <= p_to),
    'newInstalls', (select count(*) from newcomers),
    'activeDays', (select count(*) from u),
    'events', coalesce((select jsonb_object_agg(key, n) from ev), '{}'::jsonb),
    'avgStartupMs', (select sum(startup_ms_total)::float / nullif(sum(startups), 0) from u),
    'avgSearchMs', (select sum(search_ms_total) / nullif(sum(searches), 0) from u),
    'versions', coalesce((select jsonb_object_agg(version, n) from (select version, count(*) n from latest group by version) v), '{}'::jsonb),
    'onboardingStarted', (select count(*) from newcomers),
    'onboardingFinished', (select count(*) from newcomers n where n.install_id in (select install_id from finished))
  );
$$;

-- Everything the dashboard shows for a date range, plus the period before it.
create or replace function public.dashboard(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span int := p_to - p_from + 1;
begin
  if auth.uid() is null or not exists (select 1 from analytics.developers d where d.user_id = auth.uid()) then
    raise exception 'not a ProtonSearch developer' using errcode = '42501';
  end if;
  if span < 1 or span > 400 then
    raise exception 'choose a range of 1 to 400 days' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'current', analytics.period_summary(p_from, p_to),
    'previous', analytics.period_summary(p_from - span, p_from - 1),
    'daily', (
      select coalesce(jsonb_agg(row_to_json(t) order by t.day), '[]'::jsonb) from (
        select d.day,
          (select count(*) from public.usage_days u where u.day = d.day) as dau,
          (select count(distinct u.install_id) from public.usage_days u where u.day between d.day - 6 and d.day) as wau,
          (select count(distinct u.install_id) from public.usage_days u where u.day between d.day - 29 and d.day) as mau,
          (select count(distinct u.install_id) from public.usage_days u where u.first_seen = d.day) as new_installs,
          (select coalesce(sum((u.events ->> 'session_start')::int), 0) from public.usage_days u where u.day = d.day) as sessions,
          (select coalesce(sum((u.events ->> 'error')::int), 0) from public.usage_days u where u.day = d.day) as errors,
          (select coalesce(sum((u.events ->> 'crash')::int), 0) from public.usage_days u where u.day = d.day) as crashes,
          (select sum(u.startup_ms_total)::float / nullif(sum(u.startups), 0) from public.usage_days u where u.day = d.day) as startup_ms,
          (select sum(u.search_ms_total) / nullif(sum(u.searches), 0) from public.usage_days u where u.day = d.day) as search_ms
        from generate_series(p_from, p_to, interval '1 day') as g(day)
        cross join lateral (select g.day::date as day) d
      ) t
    ),
    'retention', (
      select coalesce(jsonb_agg(row_to_json(r) order by r.cohort), '[]'::jsonb)
      from analytics.retention r where r.cohort between p_from and p_to
    )
  );
end;
$$;

revoke all on function public.dashboard(date, date) from public, anon;
grant execute on function public.dashboard(date, date) to authenticated;
revoke all on function analytics.period_summary(date, date) from public, anon, authenticated;
