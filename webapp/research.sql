begin;
create table if not exists public.virtual_research_daily (
 version text not null,
 session_date date not null,
 observed_at timestamptz not null,
 session_index integer not null check (session_index >= 0),
 audit jsonb not null,
 book jsonb not null,
 primary key(version,session_date),
 unique(version,session_index)
);
alter table public.virtual_research_daily enable row level security;
revoke all on public.virtual_research_daily from public,anon,authenticated,service_role;
grant select,insert on public.virtual_research_daily to service_role;
commit;
