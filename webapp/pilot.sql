-- Controlled paper pilot. Apply while stopped. No order is authorized by migration.
begin;
update public.paper_engine_control set stopped=true,reason='Manual pilot not approved',updated_at=clock_timestamp() where id=1;
update public.paper_engine_state set armed=false where mode='paper';

-- Retire the inherited autonomous submission gate, including older deployments.
create or replace function public.engine_can_submit(p_account text,p_owner text,p_intent text)
returns boolean language sql security definer set search_path='' as $$ select false $$;
revoke all on function public.engine_can_submit(text,text,text) from public,anon,authenticated;
grant execute on function public.engine_can_submit(text,text,text) to service_role;

create or replace function public.engine_can_pilot_submit(p_account text,p_owner text,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $$
declare orders jsonb; o jsonb; b jsonb; n integer; q numeric; p numeric;
begin
 select e.state->'orders' into orders
 from public.paper_engine_state e
 join public.paper_engine_control c on c.id=1 and c.stopped=false
 where e.account_key=p_account and e.mode='paper' and e.armed=true
   and e.lease_owner=p_owner and e.lease_until>clock_timestamp()
   and coalesce(e.state->>'halted','false')='false';
 if not found or jsonb_typeof(orders) is distinct from 'array' then return false; end if;
 n:=jsonb_array_length(orders);
 if p_intent is null then return n in (0,1); end if;
 if n not in (1,2) then return false; end if;
 o:=orders->(n-1);
 if o->>'id' is distinct from p_intent or o->>'phase' is distinct from 'submitting'
    or o->>'pilot' is distinct from 'true' or o->>'symbol' is distinct from 'AAPL'
    or coalesce(o->>'qty','') !~ '^[0-9]+(\.[0-9]{1,9})?$'
    or coalesce(o->>'limitPrice','') !~ '^[0-9]+\.[0-9]{2}$' then return false; end if;
 q:=(o->>'qty')::numeric; p:=(o->>'limitPrice')::numeric;
 if q<=0 or q>=1 or p<1 then return false; end if;
 if n=1 then return o->>'side'='buy' and q*p<=10; end if;
 b:=orders->0;
 if b->>'pilot' is distinct from 'true' or b->>'side' is distinct from 'buy'
    or b->>'symbol' is distinct from 'AAPL' or b->>'phase' is distinct from 'filled'
    or coalesce(b->>'brokerId','')='' or coalesce(b->>'filledQty','') !~ '^[0-9]+(\.[0-9]+)?$' then return false; end if;
 return o->>'side'='sell' and abs(q-(b->>'filledQty')::numeric)<=0.000000001;
end $$;
revoke all on function public.engine_can_pilot_submit(text,text,text) from public,anon,authenticated;
grant execute on function public.engine_can_pilot_submit(text,text,text) to service_role;
commit;
