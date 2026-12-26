-- Additive emergency-control migration. Leaves shadow monitoring enabled.
-- The paper submission gate is CLOSED by default. Run in Supabase SQL Editor.
begin;
create table if not exists public.paper_engine_control (
  id integer primary key check (id=1),
  stopped boolean not null default true,
  reason text not null default 'Paper execution not approved',
  updated_at timestamptz not null default now()
);
insert into public.paper_engine_control(id) values(1) on conflict do nothing;
alter table public.paper_engine_control enable row level security;
revoke all on public.paper_engine_control from public,anon,authenticated,service_role;
grant select on public.paper_engine_control to service_role;

-- A missing stop record, expired lease or disarmed account denies submission.
-- Final check also verifies the exact durable intent exists before a POST.
create or replace function public.engine_can_submit(p_account text,p_owner text,p_intent text)
returns boolean language sql security definer set search_path = '' as $$
 select exists(
  select 1 from public.paper_engine_state e
  join public.paper_engine_control c on c.id=1 and c.stopped=false
  where e.account_key=p_account and e.mode='paper' and e.armed=true
    and e.lease_owner=p_owner and e.lease_until>clock_timestamp()
    and coalesce(e.state->>'halted','false')='false'
    and (p_intent is null or exists(
      select 1 from jsonb_array_elements(coalesce(e.state->'orders','[]'::jsonb)) o
      where o->>'id'=p_intent and o->>'phase'='submitting'
    ))
 );
$$;

-- Cancellation is restricted to a verified owned intent and a durable stop.
-- A disarmed engine may cancel its own pending orders; it cannot buy or sell.
create or replace function public.engine_can_cancel(p_account text,p_owner text,p_intent text,p_broker text)
returns boolean language sql security definer set search_path = '' as $$
 select exists(
  select 1 from public.paper_engine_state e
  join public.paper_engine_control c on c.id=1
  where e.account_key=p_account and e.mode='paper'
    and e.lease_owner=p_owner and e.lease_until>clock_timestamp()
    and (c.stopped=true or e.state->>'halted'='true')
    and exists(
      select 1 from jsonb_array_elements(coalesce(e.state->'orders','[]'::jsonb)) o
      where o->>'id'=p_intent and o->>'brokerId'=p_broker
        and o->>'phase' in ('new','accepted','pending_new','accepted_for_bidding','partially_filled','done_for_day','stopped','suspended')
        and o->>'cancelRequestedAt' is not null
    )
 );
$$;
revoke all on function public.engine_can_submit(text,text,text) from public,anon,authenticated;
revoke all on function public.engine_can_cancel(text,text,text,text) from public,anon,authenticated;
grant execute on function public.engine_can_submit(text,text,text) to service_role;
grant execute on function public.engine_can_cancel(text,text,text,text) to service_role;
commit;
