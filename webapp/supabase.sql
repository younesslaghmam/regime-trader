-- Run once in the SQL editor of a dedicated free Supabase project.
create table if not exists public.paper_snapshots (
  account_key text not null,
  slot timestamptz not null,
  observed_at timestamptz not null,
  equity double precision not null,
  cash double precision not null,
  position_count integer not null check (position_count >= 0),
  order_count integer not null check (order_count >= 0),
  market_open boolean not null,
  primary key (account_key, slot)
);
alter table public.paper_snapshots enable row level security;
revoke all on table public.paper_snapshots from public, anon, authenticated;
grant select, insert on table public.paper_snapshots to service_role;
