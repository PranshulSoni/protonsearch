-- The inbox's database, as applied to the Supabase project (see README.md).
-- Plugins people sent for the Store. Only the `inbox` function reads or writes these.
create table public.submissions (
  id uuid primary key default gen_random_uuid(),
  plugin text not null check (plugin ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  version text not null check (length(version) <= 40),
  name text not null check (length(name) between 1 and 60),
  -- SHA-256 of the sender's key: who may update the plugin, without knowing who they are.
  sender text not null check (length(sender) = 64),
  -- A salted hash of the address it came from, against floods. Cleared once it is decided.
  net text,
  bytes integer not null check (bytes > 0),
  state text not null default 'waiting' check (state in ('waiting', 'live', 'refused', 'replaced')),
  reason text not null default '' check (length(reason) <= 500),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index submissions_sender on public.submissions (sender, created_at desc);
create index submissions_state on public.submissions (state, created_at);
create index submissions_net on public.submissions (net, created_at);
create index submissions_plugin on public.submissions (plugin, state);

create table public.reviewers (key text primary key check (length(key) = 64));

alter table public.submissions enable row level security;
alter table public.reviewers enable row level security;
revoke all on public.submissions, public.reviewers from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit) values ('plugins', 'plugins', false, 14680064);
