-- The metrics live in analytics.dashboard_data (not exposed); public.dashboard only checks
-- that the caller is a signed-in developer and the range is sane.
create or replace function analytics.dashboard_data(p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'current', analytics.period_summary(p_from, p_to),
    'previous', analytics.period_summary(p_from - (p_to - p_from + 1), p_from - 1),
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
$$;
revoke all on function analytics.dashboard_data(date, date) from public, anon, authenticated;

create or replace function public.dashboard(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (select 1 from analytics.developers d where d.user_id = auth.uid()) then
    raise exception 'not a ProtonSearch developer' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 400 then
    raise exception 'choose a range of 1 to 400 days' using errcode = '22023';
  end if;
  return analytics.dashboard_data(p_from, p_to);
end;
$$;
revoke all on function public.dashboard(date, date) from public, anon;
grant execute on function public.dashboard(date, date) to authenticated;
