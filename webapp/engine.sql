-- Additive migration. Run in the SAME dedicated Supabase project.
-- Existing paper_snapshots is unchanged. No execution is armed by this SQL.
create table if not exists public.paper_engine_state (
  account_key text not null,
  mode text not null check (mode in ('shadow','paper')),
  state jsonb not null default '{}'::jsonb,
  armed boolean not null default false,
  lease_owner text,
  lease_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (account_key,mode)
);
alter table public.paper_engine_state enable row level security;
revoke all on public.paper_engine_state from public, anon, authenticated, service_role;
grant select on public.paper_engine_state to service_role;

-- All mutations are fenced by the database's clock and a per-invocation token.
create or replace function public.engine_claim(p_account text,p_mode text,p_owner text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if p_account !~ '^[a-f0-9]{64}$' or p_mode not in ('shadow','paper')
     or p_owner is null or length(p_owner) < 20 then raise exception 'invalid claim'; end if;
  insert into public.paper_engine_state(account_key,mode)
    values(p_account,p_mode) on conflict do nothing;
  update public.paper_engine_state e
     set lease_owner=p_owner,lease_until=clock_timestamp()+interval '180 seconds'
   where e.account_key=p_account and e.mode=p_mode
     and (e.lease_until is null or e.lease_until<clock_timestamp())
   returning jsonb_build_object('state',e.state,'armed',e.armed) into result;
  return result;
end $$;

create or replace function public.engine_save(p_account text,p_mode text,p_owner text,p_state jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.paper_engine_state e
     set state=p_state,updated_at=clock_timestamp()
   where e.account_key=p_account and e.mode=p_mode and e.lease_owner=p_owner
     and e.lease_until>clock_timestamp();
  return found;
end $$;

create or replace function public.engine_release(p_account text,p_mode text,p_owner text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.paper_engine_state e set lease_owner=null,lease_until=null
   where e.account_key=p_account and e.mode=p_mode and e.lease_owner=p_owner;
  return found;
end $$;

revoke all on function public.engine_claim(text,text,text) from public,anon,authenticated;
revoke all on function public.engine_save(text,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.engine_release(text,text,text) from public,anon,authenticated;
grant execute on function public.engine_claim(text,text,text) to service_role;
grant execute on function public.engine_save(text,text,text,jsonb) to service_role;
grant execute on function public.engine_release(text,text,text) to service_role;
