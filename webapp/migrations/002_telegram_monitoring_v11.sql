-- Additive. This migration neither locks nor changes trading tables or approvals.
begin;
create table public.telegram_v11_scope (
  account_key text primary key check (account_key ~ '^[a-f0-9]{64}$'),
  cutover_at timestamptz not null default clock_timestamp(),
  replay_floor timestamptz not null default '-infinity'
);
create table public.telegram_v11_delivery (
  account_key text not null references public.telegram_v11_scope,
  event_key text not null check (event_key ~ '^[a-f0-9]{64}$'),
  event_at timestamptz not null,
  kind text not null check (kind in ('trade','risk','authorization','strategy','daily','weekly')),
  broker_id uuid,
  attempt uuid not null,
  attempted_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  outcome text not null default 'attempted'
    check (outcome in ('attempted','delivered','definitively_failed','uncertain')),
  primary key (account_key,event_key)
);
create index telegram_v11_delivery_event_time on public.telegram_v11_delivery(account_key,event_at);
alter table public.telegram_v11_scope enable row level security;
alter table public.telegram_v11_delivery enable row level security;
revoke all on public.telegram_v11_scope,public.telegram_v11_delivery from public,anon,authenticated,service_role;

-- Scope is serialized independently of the trading lease. Retiring a row also
-- advances a durable cutoff, so deleting keys cannot make old events eligible.
create function public.telegram_v11_claim(p_account text,p_attempt uuid,p_events jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare scope public.telegram_v11_scope; now_at timestamptz:=clock_timestamp();
  floor_at timestamptz; e jsonb; stamp timestamptz; total integer:=0; chars integer;
  keys jsonb:='[]';
begin
  if p_attempt is null or jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>128
    then return '[]'; end if;
  select * into scope from public.telegram_v11_scope where account_key=p_account for update;
  if not found or scope.cutover_at>now_at then return '[]'; end if;
  floor_at:=greatest(scope.cutover_at,scope.replay_floor,now_at-interval '21 days');
  update public.telegram_v11_scope set replay_floor=floor_at where account_key=p_account and replay_floor<floor_at;
  update public.telegram_v11_delivery set outcome='uncertain',finished_at=now_at
    where account_key=p_account and outcome='attempted' and attempted_at<now_at-interval '2 minutes';
  delete from public.telegram_v11_delivery where account_key=p_account and event_at<floor_at;

  for e in select value from jsonb_array_elements(p_events) loop
    stamp:=(e->>'at')::timestamptz;
    chars:=(e->>'size')::integer;
    if not coalesce(stamp>=floor_at and stamp<=now_at+interval '24 hours' and chars between 1 and 3750,false)
      then continue; end if;
    if exists(select 1 from public.telegram_v11_delivery where account_key=p_account and event_key=e->>'key')
      then continue; end if;
    if total+chars>3750 then continue; end if;
    insert into public.telegram_v11_delivery(account_key,event_key,event_at,kind,broker_id,attempt)
      values(p_account,e->>'key',stamp,e->>'kind',(e->>'brokerId')::uuid,p_attempt);
    keys:=keys||jsonb_build_array(e->>'key');
    total:=total+chars;
  end loop;
  return keys;
end $$;

create function public.telegram_v11_finish(p_account text,p_attempt uuid,p_outcome text)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if p_outcome not in ('delivered','definitively_failed','uncertain') or p_outcome is null then return 0; end if;
  update public.telegram_v11_delivery set outcome=p_outcome,finished_at=clock_timestamp()
    where account_key=p_account and attempt=p_attempt and outcome='attempted';
  get diagnostics n = row_count;
  return n;
end $$;

-- Read-only projection. Metadata is minimized and broker credentials never enter SQL.
create function public.telegram_v11_context(p_account text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'cutover',scope.cutover_at,'floor',greatest(scope.cutover_at,scope.replay_floor,statement_timestamp()-interval '21 days'),
    'approval',(select jsonb_build_object('stage',c.stage,'armed_until',c.armed_until,
      'initialized_at',c.initialized_at,'initial_cash',c.initial_cash)
      from public.auto_v1_control c where c.account_key=p_account),
    'runtime',(select jsonb_build_object('state',r.state,'halted_at',r.halted_at,'halt_reason',r.halt_reason)
      from public.auto_v1_runtime r where r.account_key=p_account),
    'stop',(select jsonb_build_object('stopped',s.stopped,'updated_at',s.updated_at)
      from public.paper_engine_control s where s.id=1),
    'legacy',coalesce((select jsonb_object_agg(e.mode,e.state)
      from public.paper_engine_state e where e.account_key=p_account),'{}'),
    'orders',coalesce((select jsonb_agg(to_jsonb(o)-'evidence' ||
      jsonb_build_object('target_weight',o.evidence->'target_weight',
        'bid',o.evidence->'snapshot'->'bid','ask',o.evidence->'snapshot'->'ask') order by o.created_at,o.id)
      from public.auto_v1_orders o where o.account_key=p_account),'[]'),
    'decisions',coalesce((select jsonb_agg(to_jsonb(d) order by d.trade_day)
      from public.auto_v1_decisions d where d.account_key=p_account and d.trade_day>=current_date-15),'[]'),
    'marks',coalesce((select jsonb_agg(to_jsonb(m) order by m.trade_day)
      from public.auto_v1_daily_marks m where m.account_key=p_account and m.trade_day>=current_date-15),'[]'),
    'incidents',coalesce((select jsonb_agg(jsonb_build_object('at',d.event_at,'kind',d.kind))
      from public.telegram_v11_delivery d where d.account_key=p_account and d.event_at>=statement_timestamp()-interval '8 days'
        and d.kind='risk'),'[]'),
    'delivery_issue',exists(select 1 from public.telegram_v11_delivery d where d.account_key=p_account
      and d.attempted_at>=statement_timestamp()-interval '24 hours'
      and (d.outcome in ('uncertain','definitively_failed') or
        (d.outcome='attempted' and d.attempted_at<statement_timestamp()-interval '2 minutes'))))
  from public.telegram_v11_scope scope
  where scope.account_key=p_account and scope.cutover_at<=statement_timestamp();
$$;

revoke all on function public.telegram_v11_claim(text,uuid,jsonb),public.telegram_v11_finish(text,uuid,text),
  public.telegram_v11_context(text) from public,anon,authenticated,service_role;
grant execute on function public.telegram_v11_claim(text,uuid,jsonb),public.telegram_v11_finish(text,uuid,text),
  public.telegram_v11_context(text) to service_role;
commit;
