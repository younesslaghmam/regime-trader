-- Additive read-only account performance history; no trade controls changed.
begin;
create table if not exists public.paper_performance (
  account_key text not null check (account_key ~ '^[a-f0-9]{64}$'),
  session_date date not null,
  observed_at timestamptz not null,
  equity double precision not null check (equity > 0),
  cash double precision not null,
  spy_close double precision not null check (spy_close > 0),
  primary key (account_key,session_date)
);
alter table public.paper_performance enable row level security;
revoke all on public.paper_performance from public,anon,authenticated,service_role;
grant select,insert on public.paper_performance to service_role;
commit;
