-- Apply as the database owner after emergency.sql and pilot.sql, while stopped.
begin;

create table public.auto_v1_control (
  account_key text primary key check (account_key ~ '^[a-f0-9]{64}$'),
  singleton boolean not null default true unique check (singleton),
  initialized_at timestamptz,
  initial_cash numeric check (initial_cash > 0),
  stage text not null default 'shadow' check (stage in ('shadow','canary','full')),
  armed_until timestamptz,
  gross numeric not null default .8 check (gross between .1 and 1),
  weight numeric not null default .10 check (weight between .01 and .10),
  holdings integer not null default 8 check (holdings between 1 and 10),
  reserve numeric not null default .05 check (reserve between .02 and .5),
  min_order numeric not null default 5 check (min_order between 1 and 25),
  max_order numeric not null default 50 check (max_order between min_order and 100),
  turnover numeric not null default .8 check (turnover between .02 and 2),
  daily_loss numeric not null default .03 check (daily_loss between .005 and .03),
  drawdown numeric not null default .10 check (drawdown between .01 and .10),
  check ((initialized_at is null) = (initial_cash is null))
);
create table public.auto_v1_runtime (
  account_key text primary key references public.auto_v1_control,
  state jsonb not null default '{}',
  halted_at timestamptz,
  halt_reason text,
  lease_owner uuid,
  lease_until timestamptz
);
create table public.auto_v1_orders (
  id text primary key check (id ~ '^ra-[a-f0-9]{32}$'),
  account_key text not null references public.auto_v1_control,
  stage text not null check (stage in ('canary','full')),
  strategy text not null check (strategy = 'cloud-shadow-v2.2-auto-v1'),
  signal_date date not null,
  trade_day date not null check (trade_day > signal_date),
  symbol text not null check (symbol ~ '^[A-Z]{1,6}$'),
  side text not null check (side in ('buy','sell')),
  qty numeric not null check (qty > 0 and scale(qty) <= 9),
  price numeric not null check (price >= 1 and scale(price) <= 2),
  phase text not null default 'submitting',
  terminal boolean not null default false,
  broker_id text unique,
  fill_qty numeric not null default 0 check (fill_qty between 0 and qty),
  fill_price numeric check (fill_price > 0),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  evidence jsonb not null,
  unique (account_key, signal_date, symbol)
);
create unique index auto_v1_one_in_flight on public.auto_v1_orders(account_key) where not terminal;
create table public.auto_v1_operator_log (
  id bigint generated always as identity primary key,
  account_key text not null references public.auto_v1_control,
  at timestamptz not null default clock_timestamp(),
  action text not null,
  reason text not null
);
create table public.auto_v1_decisions (
  account_key text not null references public.auto_v1_control,
  trade_day date not null,
  observed_at timestamptz not null default clock_timestamp(),
  strategy jsonb not null,
  plan jsonb not null,
  primary key (account_key,trade_day)
);
create table public.auto_v1_daily_marks (
  account_key text not null references public.auto_v1_control,
  trade_day date not null,
  observed_at timestamptz not null default clock_timestamp(),
  mark jsonb not null,
  primary key (account_key,trade_day)
);
alter table public.auto_v1_daily_marks enable row level security;
revoke all on public.auto_v1_daily_marks from public,anon,authenticated,service_role;
grant select on public.auto_v1_daily_marks to service_role;
create table public.auto_v1_order_events (
  sequence bigint generated always as identity primary key,
  intent_id text not null references public.auto_v1_orders,
  observed_at timestamptz not null default clock_timestamp(),
  broker_id text,
  phase text not null,
  fill_qty numeric not null,
  fill_price numeric
);
alter table public.auto_v1_decisions enable row level security;
alter table public.auto_v1_order_events enable row level security;
revoke all on public.auto_v1_decisions,public.auto_v1_order_events from public,anon,authenticated,service_role;
grant select on public.auto_v1_decisions,public.auto_v1_order_events to service_role;
create function public.auto_v1_record_order_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or (old.phase,old.fill_qty,old.fill_price,old.broker_id)
       is distinct from (new.phase,new.fill_qty,new.fill_price,new.broker_id) then
    insert into public.auto_v1_order_events(intent_id,broker_id,phase,fill_qty,fill_price)
      values(new.id,new.broker_id,new.phase,new.fill_qty,new.fill_price);
  end if;
  return new;
end $$;
create trigger auto_v1_record_order_event after insert or update on public.auto_v1_orders
for each row execute function public.auto_v1_record_order_event();
revoke all on function public.auto_v1_record_order_event() from public,anon,authenticated,service_role;
alter table public.auto_v1_control enable row level security;
alter table public.auto_v1_runtime enable row level security;
alter table public.auto_v1_orders enable row level security;
alter table public.auto_v1_operator_log enable row level security;
revoke all on public.auto_v1_control, public.auto_v1_runtime, public.auto_v1_orders,
  public.auto_v1_operator_log from public, anon, authenticated, service_role;
grant select on public.auto_v1_control, public.auto_v1_runtime, public.auto_v1_orders to service_role;

create function public.auto_v1_claim(p_account text,p_owner uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.auto_v1_runtime; c public.auto_v1_control;
begin
  select * into c from public.auto_v1_control where account_key=p_account;
  if not found or p_owner is null then return null; end if;
  insert into public.auto_v1_runtime(account_key) values(p_account) on conflict do nothing;
  update public.auto_v1_runtime set lease_owner=p_owner,lease_until=clock_timestamp()+interval '90 seconds'
    where account_key=p_account and (lease_until is null or lease_until < clock_timestamp()) returning * into r;
  if not found then return null; end if;
  return jsonb_build_object('state',r.state,'halted_at',r.halted_at,'halt_reason',r.halt_reason,
    'control',to_jsonb(c),'orders',coalesce((select jsonb_agg(to_jsonb(o) order by o.created_at,o.id)
      from public.auto_v1_orders o where o.account_key=p_account),'[]'::jsonb));
end $$;

create function public.auto_v1_save(p_account text,p_owner uuid,p_state jsonb,p_halt text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.auto_v1_runtime set state=p_state,
    halted_at=coalesce(halted_at,case when p_halt is not null then clock_timestamp() end),
    halt_reason=coalesce(halt_reason,p_halt)
    where account_key=p_account and lease_owner=p_owner and lease_until>clock_timestamp();
  if not found then return false; end if;
  if p_state->'strategy'->>'version'='cloud-shadow-v2.2-auto-v1'
      and p_state->'rebalance'->>'tradeDay'=((clock_timestamp() at time zone 'America/New_York')::date)::text then
    insert into public.auto_v1_decisions(account_key,trade_day,strategy,plan)
      values(p_account,(p_state->'rebalance'->>'tradeDay')::date,p_state->'strategy',p_state->'rebalance')
      on conflict do nothing;
  end if;
  if p_state->'dailyMark'->>'day'=((clock_timestamp() at time zone 'America/New_York')::date)::text
      and (p_state->'dailyMark'->>'close')::timestamptz<=clock_timestamp()-interval '30 minutes'
      and (p_state->'dailyMark'->>'close')::timestamptz>=clock_timestamp()-interval '150 minutes' then
    insert into public.auto_v1_daily_marks(account_key,trade_day,mark)
      values(p_account,(p_state->'dailyMark'->>'day')::date,p_state->'dailyMark')
      on conflict do nothing;
  end if;
  return true;
end $$;

create function public.auto_v1_release(p_account text,p_owner uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.auto_v1_runtime set lease_owner=null,lease_until=null
    where account_key=p_account and lease_owner=p_owner;
  return found;
end $$;

-- Record a one-use authorization and the exact broker payload in the same transaction.
-- Every committed reservation is treated as potentially submitted, including timeouts.
create function public.auto_v1_authorize(p_account text,p_owner uuid,p_order jsonb,p_snapshot jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.auto_v1_control; r public.auto_v1_runtime;
  t timestamptz; observed timestamptz; window_end timestamptz; today date; signal_day date;
  order_symbol text:=p_order->>'symbol'; side text:=p_order->>'side'; intent text:=p_order->>'client_order_id';
  q numeric; px numeric; amount numeric; equity numeric; spent numeric; total integer;
  available numeric; cash numeric; gross numeric; held numeric; held_qty numeric; target_weight numeric;
  remaining_qty numeric; expected_cash numeric; valid_until timestamptz;
  bid numeric; ask numeric; quote_at timestamptz;
begin
  perform 1 from public.paper_engine_control where id=1 and stopped=false for share;
  if not found then return null; end if;
  -- Taking the same locks in the operator path fences approval changes.
  select * into c from public.auto_v1_control where account_key=p_account for share;
  if not found then return null; end if;
  select * into r from public.auto_v1_runtime where account_key=p_account for update;
  if not found then return null; end if;
  t:=clock_timestamp();
  today:=(t at time zone 'America/New_York')::date;
  if not coalesce(r.lease_owner=p_owner and r.lease_until>t+interval '5 seconds' and r.halted_at is null
      and c.stage in ('canary','full') and c.initialized_at is not null and c.armed_until>t+interval '5 seconds'
      and r.state->>'mode'='execute' and r.state->'strategy'->>'version'='cloud-shadow-v2.2-auto-v1'
      and r.state->'rebalance'->>'tradeDay'=today::text and r.state->'rebalance'->>'status'='active'
      and p_snapshot->>'account'=p_account and p_snapshot->>'session'=today::text,false)
    then return null; end if;
  -- Lock any existing manual paper row as well. A pilot operator must never arm it
  -- during autonomous operation. Pilot history is read only.
  perform 1 from public.paper_engine_state e where e.account_key=p_account and e.mode='paper' for share;
  if exists(select 1 from public.paper_engine_state e where e.account_key=p_account and e.mode='paper' and
      (e.armed or exists(select 1 from jsonb_array_elements(coalesce(e.state->'orders','[]'::jsonb)) o
        where o->>'phase' not in ('filled','canceled','expired','rejected','replaced','not_submitted'))))
    then return null; end if;

  observed:=(p_snapshot->>'observedAt')::timestamptz;
  window_end:=(p_snapshot->>'until')::timestamptz;
  signal_day:=(r.state->'strategy'->'daily'->>'signalDate')::date;
  if not coalesce(observed between t-interval '12 seconds' and t+interval '1 second'
      and t >= (p_snapshot->>'from')::timestamptz and window_end>t+interval '5 seconds'
      and (window_end at time zone 'America/New_York')::date=today
      and signal_day<today and signal_day>=today-7
      and r.state->'rebalance'->>'signalDate'=signal_day::text
      and p_snapshot->'openCount'='0'::jsonb
      and order_symbol = any(string_to_array('AAPL MSFT NVDA AMZN GOOGL META TSLA ORCL CSCO INTC IBM ADBE CRM AMD QCOM TXN HPQ T VZ JPM BAC WFC C GS MS V MA AXP JNJ UNH PFE MRK ABBV ABT TMO LLY CVS BMY PG KO PEP WMT COST MCD NKE SBUX TGT HD LOW DIS GE CAT BA HON UPS MMM XOM CVX SLB GM F KHC MO',' '))
      and side in ('buy','sell') and intent ~ '^ra-[a-f0-9]{32}$'
      and p_order->>'type'='limit' and p_order->>'time_in_force'='day' and p_order->'extended_hours'='false'::jsonb
      and p_order->>'qty' ~ '^[0-9]{1,9}(\.[0-9]{1,9})?$'
      and p_order->>'limit_price' ~ '^[0-9]{1,9}\.[0-9]{2}$',false) then return null; end if;

  q:=(p_order->>'qty')::numeric; px:=(p_order->>'limit_price')::numeric; amount:=q*px;
  bid:=(p_snapshot->>'bid')::numeric; ask:=(p_snapshot->>'ask')::numeric;
  quote_at:=(p_snapshot->>'quoteAt')::timestamptz;
  if not coalesce(bid>=1 and ask>=bid and ask<=bid*1.01
      and quote_at between t-interval '60 seconds' and t+interval '1 second'
      and px=case when side='buy' then ceil(ask*100)/100 else floor(bid*100)/100 end,false)
    then return null; end if;
  equity:=(p_snapshot->>'equity')::numeric; available:=(p_snapshot->>'available')::numeric;
  cash:=(p_snapshot->>'cash')::numeric; gross:=(p_snapshot->>'gross')::numeric;
  held:=(p_snapshot->>'heldValue')::numeric; held_qty:=(p_snapshot->>'heldQty')::numeric;
  target_weight:=coalesce((r.state->'rebalance'->'executable'->>order_symbol)::numeric,0);
  select coalesce(sum(case when o.side='buy' then -1 else 1 end*o.fill_qty*o.fill_price),0)+c.initial_cash,
    coalesce(sum(case when o.symbol=order_symbol then (case when o.side='buy' then 1 else -1 end)*o.fill_qty else 0 end),0)
    into expected_cash,remaining_qty from public.auto_v1_orders o where o.account_key=p_account;
  if not coalesce(q>0 and px>=1 and amount between c.min_order and c.max_order
      and equity>0 and equity<=1000 and cash between 0 and equity+.1 and available between 0 and cash
      and abs(cash-expected_cash)<=.10 and held between 0 and gross and abs(held_qty-remaining_qty)<=.000000001
      and target_weight between 0 and c.weight and target_weight<=c.gross
      and equity>(p_snapshot->>'lastEquity')::numeric*(1-c.daily_loss)
      and equity>(r.state->>'peak')::numeric*(1-c.drawdown),false) then return null; end if;
  if exists(select 1 from public.auto_v1_orders o where o.account_key=p_account and
      (not o.terminal or o.created_at>t-interval '10 minutes' or o.id=intent or
       (o.signal_date=signal_day and o.symbol=order_symbol))) then return null; end if;
  select coalesce(sum(o.qty*o.price),0),count(*) into spent,total
    from public.auto_v1_orders o where o.account_key=p_account and o.trade_day=today;
  if spent+amount>equity*c.turnover or total>=20 then return null; end if;
  if c.stage='canary' then
    select coalesce(sum(o.qty*o.price),0),count(*) into spent,total
      from public.auto_v1_orders o where o.account_key=p_account and o.stage='canary';
    if spent+amount>30 or total>=3 or amount>10 then return null; end if;
  end if;
  if side='buy' then
    if not coalesce(amount*1.005<=available and amount*1.005<=cash-equity*c.reserve
        and gross+amount<=equity*c.gross and held+amount<=equity*target_weight
        and (held_qty>0 or (p_snapshot->>'holdingCount')::integer between 0 and c.holdings-1)
        and not exists(select 1 from jsonb_each_text(p_snapshot->'positions') p
          where p.value::numeric>equity*coalesce((r.state->'rebalance'->'executable'->>p.key)::numeric,0)+c.min_order),
        false) then return null; end if;
  elsif not coalesce(q<=held_qty and amount<=greatest(0,held-target_weight*equity)+.01,false)
    then return null;
  end if;
  valid_until:=least(t+interval '5 seconds',window_end,c.armed_until,r.lease_until);
  insert into public.auto_v1_orders(id,account_key,stage,strategy,signal_date,trade_day,symbol,side,qty,price,evidence)
  values(intent,p_account,c.stage,'cloud-shadow-v2.2-auto-v1',signal_day,today,order_symbol,side,q,px,
    jsonb_build_object('snapshot',p_snapshot,'order',p_order,'target_weight',target_weight,'owner',p_owner,'valid_until',valid_until));
  return jsonb_build_object('order',p_order,'valid_until',valid_until);
end $$;

create function public.auto_v1_observe(p_account text,p_owner uuid,p_id text,p_broker text,
  p_phase text,p_fill numeric,p_average numeric)
returns boolean language plpgsql security definer set search_path='' as $$
declare recorded public.auto_v1_orders; risk text;
begin
  perform 1 from public.auto_v1_runtime where account_key=p_account and lease_owner=p_owner
    and lease_until>clock_timestamp() for update;
  if not found or p_broker is null or length(p_broker) not between 1 and 80 or
    p_phase not in ('new','accepted','pending_new','accepted_for_bidding','partially_filled','pending_cancel',
      'done_for_day','suspended','stopped','filled','canceled','rejected','expired') then return false; end if;
  update public.auto_v1_orders o set broker_id=p_broker,phase=p_phase,fill_qty=p_fill,fill_price=p_average,
    terminal=p_phase in ('filled','canceled','rejected','expired'),updated_at=clock_timestamp()
    where o.account_key=p_account and o.id=p_id and not o.terminal and (o.broker_id is null or o.broker_id=p_broker)
      and p_fill between o.fill_qty and o.qty and ((p_fill=0 and p_average is null) or (p_fill>0 and p_average>0))
      and (p_phase<>'filled' or p_fill=o.qty)
    returning * into recorded;
  if not found then return false; end if;
  if recorded.fill_qty>0 and
      (recorded.side='buy' and recorded.fill_price>recorded.price+.00000001
       or recorded.side='sell' and recorded.fill_price<recorded.price-.00000001) then
    risk:='Observed fill violates approved limit price';
  elsif recorded.terminal and recorded.phase<>'filled' then
    risk:='Order ended without full fill';
  end if;
  if risk is not null then
    update public.auto_v1_runtime set halted_at=coalesce(halted_at,clock_timestamp()),
      halt_reason=coalesce(halt_reason,risk) where account_key=p_account;
  end if;
  return true;
end $$;

-- Owner-only administration. Service-role credentials cannot arm or clear a halt.
create function public.auto_v1_operate(p_account text,p_action text,p_reason text,
  p_cash numeric default null,p_until timestamptz default null,p_intent text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare c public.auto_v1_control; r public.auto_v1_runtime; t timestamptz:=clock_timestamp();
begin
  if length(trim(coalesce(p_reason,''))) < 12 then return false; end if;
  perform 1 from public.paper_engine_control where id=1 and stopped=true for share;
  if not found then return false; end if;
  select * into c from public.auto_v1_control where account_key=p_account for update;
  if not found then return false; end if;
  select * into r from public.auto_v1_runtime where account_key=p_account for update;
  if r.lease_until>t then return false; end if;
  if p_action='disarm' then
    update public.auto_v1_control set armed_until=null where account_key=p_account;
  elsif p_action='initialize' and c.initialized_at is null and c.armed_until is null and p_cash between 1 and 1000 then
    update public.auto_v1_control set initialized_at=t,initial_cash=p_cash where account_key=p_account;
  elsif p_action='confirm_not_submitted' and c.armed_until is null and r.halted_at is not null then
    update public.auto_v1_orders set phase='not_submitted',terminal=true,updated_at=t
      where account_key=p_account and id=p_intent and phase='submitting' and broker_id is null and fill_qty=0;
    if not found then return false; end if;
  elsif p_action='clear_halt' and c.armed_until is null and r.halted_at is not null and
      not exists(select 1 from public.auto_v1_orders where account_key=p_account and not terminal) then
    update public.auto_v1_runtime set halted_at=null,halt_reason=null where account_key=p_account;
  elsif p_action in ('canary','full') and c.initialized_at is not null and r.halted_at is null
      and (r.state->>'lastReconciled')::timestamptz between greatest(c.initialized_at,t-interval '30 minutes') and t
      and not exists(select 1 from public.auto_v1_orders where account_key=p_account and not terminal)
      and not exists(select 1 from public.paper_engine_state e where e.account_key=p_account and e.mode='paper'
        and (e.armed or exists(select 1 from jsonb_array_elements(coalesce(e.state->'orders','[]'::jsonb)) o
          where o->>'phase' not in ('filled','canceled','expired','rejected','replaced','not_submitted'))))
      and p_until>t and p_until<=t+(case when p_action='canary' then interval '8 hours' else interval '7 days' end)
      and (p_action='canary' and c.stage<>'full' or p_action='full' and exists(
        select 1 from public.auto_v1_orders where account_key=p_account and stage='canary' and phase='filled'
          and updated_at<=(r.state->>'lastReconciled')::timestamptz)) then
    update public.auto_v1_control set stage=p_action,armed_until=p_until where account_key=p_account;
  else
    return false;
  end if;
  insert into public.auto_v1_operator_log(account_key,action,reason)
    values(p_account,p_action,concat(p_reason,case when p_intent is not null then ' ['||p_intent||']' end));
  return true;
end $$;

-- A stop transition revokes outstanding approval. A later stop release alone
-- cannot reuse approval from before the emergency.
create function public.auto_v1_disarm_on_stop()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.stopped and not old.stopped then
    with revoked as (
      update public.auto_v1_control set armed_until=null where armed_until is not null returning account_key
    )
    insert into public.auto_v1_operator_log(account_key,action,reason)
      select account_key,'stop_disarm','Shared emergency stop activated' from revoked;
  end if;
  return new;
end $$;
create trigger auto_v1_disarm_on_stop after update of stopped on public.paper_engine_control
for each row execute function public.auto_v1_disarm_on_stop();
revoke all on function public.auto_v1_disarm_on_stop() from public,anon,authenticated,service_role;

create function public.auto_v1_exclude_pilot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.mode='paper' and new.armed then
    perform 1 from public.auto_v1_control where account_key=new.account_key for share;
    if exists(select 1 from public.auto_v1_control where account_key=new.account_key and armed_until>clock_timestamp())
      then raise exception 'Autonomous approval excludes manual pilot arming'; end if;
  end if;
  return new;
end $$;
create trigger auto_v1_exclude_pilot before insert or update of armed on public.paper_engine_state
for each row execute function public.auto_v1_exclude_pilot();
revoke all on function public.auto_v1_exclude_pilot() from public,anon,authenticated,service_role;

revoke all on function public.auto_v1_claim(text,uuid),public.auto_v1_save(text,uuid,jsonb,text),
  public.auto_v1_release(text,uuid),public.auto_v1_authorize(text,uuid,jsonb,jsonb),
  public.auto_v1_observe(text,uuid,text,text,text,numeric,numeric),
  public.auto_v1_operate(text,text,text,numeric,timestamptz,text) from public,anon,authenticated,service_role;
grant execute on function public.auto_v1_claim(text,uuid),public.auto_v1_save(text,uuid,jsonb,text),
  public.auto_v1_release(text,uuid),public.auto_v1_authorize(text,uuid,jsonb,jsonb),
  public.auto_v1_observe(text,uuid,text,text,text,numeric,numeric) to service_role;
commit;
