const {digest} = require('./telegram_delivery');
const {nyDate} = require('./engine_strategy');

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const number = value => (typeof value==='number' || typeof value==='string' && value.trim()!=='') &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const shares = new Intl.NumberFormat('en-US',{maximumFractionDigits:9});
const paris = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',day:'2-digit',month:'short',year:'numeric',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZoneName:'short'});
const clean = (x,limit=90) => String(x ?? '').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,' ').trim().slice(0,limit);
const usd = value => Number.isFinite(value)?dollars.format(value):'Unavailable';
const change = value => Number.isFinite(value)?(value>=0?'+':'−')+usd(Math.abs(value)):'Unavailable';
const percent = value => Number.isFinite(value)?(100*value).toFixed(2)+'%':'Unavailable';
const timeParis = stamp => Number.isFinite(Date.parse(stamp))?paris.format(new Date(stamp)):'Unavailable';
const iso = time => new Date(time).toISOString();
const gross = weights => weights ? Object.values(weights).reduce((sum,w)=>sum+w,0) : null;
const event = (kind,key,at,lines) => ({kind,key:kind+'|'+key,at,text:lines.filter(Boolean).join('\n')});
const active = ['new','accepted','pending_new','accepted_for_bidding'];
const terminal = ['filled','canceled','rejected','expired'];
const known = [...active,...terminal,'partially_filled','pending_cancel','done_for_day','stopped','suspended'];

function verifyOrder(order) {
  if (!UUID.test(order?.id || '') || !/^[A-Z][A-Z0-9.]{0,9}$/.test(order.symbol || '') ||
      !['buy','sell'].includes(order.side) || !Number.isFinite(Date.parse(order.created_at))) return null;
  const quantity=number(order.filled_qty);
  const average=number(order.filled_avg_price);
  const total=number(order.qty);
  if (quantity===null || quantity<0 || (total!==null && (total<=0 || quantity>total)) ||
      (quantity>0 && !(average>0)) || (order.status==='filled' && (!(quantity>0) || total!==null && quantity!==total)) ||
      (order.status==='partially_filled' && !(quantity>0))) return null;
  return {...order,id:order.id.toLowerCase(),quantity,average};
}

function ownership(order,context) {
  const match = rows=>rows.find(row=>String(row.broker_id || row.brokerId || '').toLowerCase()===order.id &&
    row.id===order.client_order_id && row.symbol===order.symbol && row.side===order.side &&
    number(row.qty)===number(order.qty) && number(row.qty)>0);
  const autonomous=match(context.orders || []);
  if (autonomous) return {source:'Autonomous paper',row:autonomous};
  const pilot=match((context.legacy?.paper?.orders || []).filter(row=>row.pilot===true));
  if (pilot) return {source:'Manual paper pilot',row:pilot};
  const pending=(context.orders || []).some(row=>row.id===order.client_order_id && !row.terminal) ||
    /^r[ta]-[a-f0-9]{32}$/.test(order.client_order_id || '');
  return {source:pending?'Broker observed · ownership unverified':'External paper order',pending};
}

function legacySeen(order,owner,context) {
  if (order.status==='filled' && context.legacy?.shadow?.notificationLog?.[digest('shadow|observedfill|'+order.id)])
    return true;
  if (owner.source==='Manual paper pilot' && order.status==='filled' &&
      context.legacy?.paper?.notificationLog?.[digest('paper|enginefill|'+owner.row.id)]) return true;
  const log=context.runtime?.state?.notifications;
  const raw=owner.row?.fill_qty;
  const phases=active.includes(order.status)?active:[order.status];
  return owner.source==='Autonomous paper' &&
    phases.some(phase=>[raw,order.quantity,order.filled_qty].some(q=>log?.['order:'+owner.row.id+':'+phase+':'+q]));
}

function fillTime(order) {
  const brokerTime={filled:order.filled_at,rejected:order.failed_at,expired:order.expired_at,canceled:order.canceled_at}[order.status];
  return {at:Number.isFinite(Date.parse(brokerTime))?brokerTime:order.created_at,
    actualTime:Number.isFinite(Date.parse(brokerTime))};
}

function ledgerSales(orders) {
  const positions=new Map(),sales=new Map();
  for (const o of orders) {
    const quantity=number(o.fill_qty), price=number(o.fill_price);
    if (!(quantity>0) || !(price>0)) continue;
    const book=positions.get(o.symbol) || {quantity:0,cost:0};
    positions.set(o.symbol,book);
    if (o.side==='buy') {
      book.quantity+=quantity;
      book.cost+=quantity*price;
    } else if (book.quantity>0 && book.quantity+1e-9>=quantity) {
      const cost=quantity*book.cost/book.quantity;
      sales.set(o.id,quantity*price-cost);
      book.quantity-=quantity;
      book.cost-=cost;
    }
  }
  return sales;
}

function tradeEvent(order,{context,now,names={},sales=new Map()}) {
  const owner=ownership(order,context);
  if (legacySeen(order,owner,context)) return null;
  const {at,actualTime}=fillTime(order);
  if (owner.pending && now-Date.parse(order.created_at)<20*60_000) return null;
  const stage=active.includes(order.status)?'submitted':order.status;
  if (!known.includes(order.status) || (stage==='submitted' && order.quantity>0)) return null;
  const status={
    submitted:'Submitted · awaiting fill',partially_filled:'Partially filled',filled:'Filled',
    rejected:'Rejected',expired:'Expired',canceled:'Canceled',pending_cancel:'Cancellation pending',
    done_for_day:'Done for day',stopped:'Stopped at broker',suspended:'Suspended at broker'
  }[stage];
  const full=stage==='filled';
  const symbol=order.symbol, name=clean(names[symbol]);
  const state=context.runtime?.state || {};
  const decision=(context.decisions || []).find(d=>d.trade_day===owner.row?.trade_day && d.strategy?.daily?.signalDate===owner.row?.signal_date);
  const regime=decision?.strategy?.daily?.regime;
  const fresh=Date.parse(state.lastReconciled)>=Date.parse(order.updated_at || at) &&
    now-Date.parse(state.lastReconciled)>=0 && now-Date.parse(state.lastReconciled)<=10*60_000 &&
    Number.isFinite(state.actual?.cash) && state.actual.cash===state.summary?.cash && state.actual?.equity===state.summary?.equity;
  const profit=sales.get(owner.row?.id);
  const trade=event('trade',order.id+'|'+stage+'|'+order.quantity,at,[
    (full?(order.side==='buy'?'🟢':'🔴'):stage==='partially_filled'?'◐':'▫️')+
      ' '+order.side.toUpperCase()+' · '+(name && name!==symbol?name+' ('+symbol+')':symbol),
    status+' · '+owner.source,
    order.quantity>0?'Executed '+usd(order.quantity*order.average)+' · '+shares.format(order.quantity)+
      ' shares at '+usd(order.average)+' average':'',
    regime?'Signal regime · '+clean(regime):'',
    number(owner.row?.target_weight)!==null?'Executable allocation · '+percent(number(owner.row.target_weight)):'',
    order.side==='sell' && order.quantity>0 && number(owner.row?.fill_qty ?? owner.row?.filledQty)===order.quantity && Number.isFinite(profit)
      ?'Realized P&L · '+change(profit)+' before fees':'',
    fresh && owner.source==='Autonomous paper'?'Reconciled portfolio · '+usd(state.actual.equity)+' equity · '+usd(state.actual.cash)+' cash':'',
    (actualTime?'Broker time · ':stage==='submitted'?'Order created · ':'Observed · ')+
      timeParis(actualTime || stage==='submitted'?at:order.updated_at || at)+' (Paris)'
  ]);
  return {...trade,brokerId:order.id};
}

const OPERATING_NOTE='Existing orders need review. Positions remain held.';
function authorization(context,env,now) {
  const expiry=context.approval?.armed_until;
  const remaining=Date.parse(expiry)-now;
  let status='Disarmed';
  if (!context.approval || typeof context.stop?.stopped!=='boolean') status='Unavailable';
  else if (context.stop.stopped) status='Emergency stop active';
  else if (context.runtime?.halted_at) status='Risk halt active';
  else if (Number.isFinite(remaining) && remaining<=0) status='Expired';
  else if (env.AUTO_PAPER_MODE!=='execute' || env.ENGINE_MODE!=='shadow' || env.AUTO_PAPER_ACK!=='I_ACCEPT_AUTONOMOUS_PAPER_V1')
    status='Monitoring only';
  else if (remaining>0 && ['canary','full'].includes(context.approval.stage))
    status='Armed ('+context.approval.stage+')';
  return {status,expiry,remaining,text:status+(Number.isFinite(remaining)?' · '+timeParis(expiry)+' (Paris)':'')};
}

function riskLabel(reason) {
  if (/loss|drawdown/i.test(reason)) return 'Daily loss or drawdown limit breached';
  if (/position|holding/i.test(reason)) return 'Unexpected position or holding mismatch';
  if (/external|unexpected open/i.test(reason)) return 'Unexpected broker order';
  if (/binding|account mismatch/i.test(reason)) return 'Paper account identity mismatch';
  if (/reconcil|uncertain|reservation|fill|order/i.test(reason)) return 'Order or account reconciliation requires review';
  return 'Risk limit or broker prerequisite requires review';
}
function safetyEvents(context,{env,now,session,brokerAvailable,orders=[],isHourly=false}) {
  const results=[];
  const state=context.runtime?.state || {};
  const current=(timestamp)=>Number.isFinite(Date.parse(timestamp))?
    iso(Math.max(Date.parse(timestamp),Date.parse(context.cutover))):null;
  const notify=(key,at,lines)=>{if(at)results.push(event('risk',key,at,lines));};
  if (context.stop?.stopped) notify('stop|'+context.stop.updated_at,current(context.stop.updated_at),
    ['🛑 Emergency stop active','New orders blocked. '+OPERATING_NOTE]);
  if (context.runtime?.halted_at) notify('halt|'+context.runtime.halted_at,current(context.runtime.halted_at),
    ['🚨 Persistent risk halt',riskLabel(context.runtime.halt_reason || ''),'New orders blocked. '+OPERATING_NOTE]);
  if (state.status==='data_unavailable' || context.legacy?.shadow?.status==='data_error') {
    const issue=state.status==='data_unavailable'?'Autonomous market data or prerequisite unavailable':'Shadow market data unavailable';
    const since=state.status==='data_unavailable'?state.lastTick:context.legacy.shadow.errorSince;
    if (Number.isFinite(Date.parse(since))) {
      const keyDay=nyDate(new Date(since));
      notify('data|'+issue+'|'+keyDay,current(keyDay+'T12:00:00Z'),
        ['⚠️ '+issue,'Orders require fresh data and valid risk checks. '+OPERATING_NOTE]);
    }
  }
  if (state.rebalance?.skipped?.some(item=>/stale|wide|quote missing/i.test(item.reason || ''))) {
    const plan=state.rebalance;
    notify('quote|'+plan.signalDate,current(plan.startedAt),[
      '⚠️ Market quote check blocked part of the rebalance',
      'A quote was stale, missing, invalid or too wide. Affected orders require fresh quotes. Positions remain held.'
    ]);
  }
  if (isHourly && session && now>=session.from+45*60_000 && now<=session.close+90*60_000 &&
      env.AUTO_PAPER_MODE==='execute' && !(Date.parse(state.lastTick)>=now-45*60_000)) {
    notify('schedule|'+session.day,iso(session.from),['⚠️ Autonomous engine heartbeat missing',
      'No recent scheduled engine tick. Verify Vercel and the broker. '+OPERATING_NOTE]);
  }
  if (isHourly && !brokerAvailable) {
    const day=nyDate(now);
    notify('broker|'+day,current(day+'T00:00:00Z'),['⚠️ Paper account observation unavailable',
      'Verify broker connectivity and reconciliation. '+OPERATING_NOTE]);
  }
  const auth=authorization(context,env,now);
  if (Number.isFinite(auth.remaining) && auth.remaining<=24*3_600_000) {
    const expired=auth.remaining<=0;
    results.push(event('authorization',auth.expiry+'|'+(expired?'expired':'soon'),current(auth.expiry),[
      expired?'🔒 Autonomous authorization expired':'⏳ Autonomous authorization expires within 24 hours',
      timeParis(auth.expiry)+' (Paris)',expired?'New orders blocked. '+OPERATING_NOTE:
      'New orders will be blocked at expiry. Existing orders can remain open and positions stay held.'
    ]));
  }
  for (const order of orders) {
    const owner=ownership(order,context);
    if (!known.includes(order.status) || owner.source==='External paper order' ||
        owner.pending && now-Date.parse(order.created_at)>=20*60_000) {
      const alert=event('risk','broker-order|'+order.id,fillTime(order).at,['⚠️ Broker order requires review',
        order.symbol+' · '+(!known.includes(order.status)?'Unrecognized broker status':owner.source),
        'Verify the order in the paper account. '+OPERATING_NOTE]);
      results.push({...alert,brokerId:order.id});
    }
  }
  return results;
}

function strategyEvents(context) {
  const state=context.runtime?.state || {}, rows=context.decisions || [];
  const results=[];
  const latest=rows.at(-1), previous=rows.at(-2);
  if (latest) {
    const prev=previous?.plan.executable, next=latest.plan.executable;
    const symbols=[...new Set([...Object.keys(prev || {}),...Object.keys(next || {})])];
    const changed=symbols.some(s=>Math.abs((prev?.[s] || 0)-(next?.[s] || 0))>=.005);
    const material=Math.abs((gross(next) ?? 0)-(gross(prev) ?? 0))>=.02;
    const theoreticalChanged=previous && Math.abs(gross(latest.plan.theoretical)-gross(previous.plan.theoretical))>=.02;
    const regime=latest.strategy?.daily?.regime, prior=previous?.strategy?.daily?.regime;
    if (changed || material || theoreticalChanged || regime!==prior) results.push(event('strategy','decision|'+latest.trade_day,latest.observed_at,[
      '🧭 '+(!previous?'Initial executable target':regime!==prior?'Regime change':'Executable target updated'),
      prior && regime!==prior?clean(prior)+' → '+clean(regime):'Regime · '+clean(regime),
      'Theoretical exposure '+percent(gross(latest.plan.theoretical))+' · Executable '+percent(gross(next))+
        (material && previous?' (was '+percent(gross(prev))+')':''),
      next?'Executable target · '+(Object.entries(next).map(([s,w])=>clean(s)+' '+percent(w)).join(', ') || 'Cash'):'',
      'Last observed exposure · '+percent(number(state.actual?.gross))
    ]));
  }
  const p=state.rebalance;
  if (p?.completedAt) results.push(event('strategy','complete|'+p.signalDate,p.completedAt,[
    '✅ Rebalance complete · '+clean(p.signalDate),'Last observed exposure '+percent(number(state.actual?.gross))+
      ' · Executable target '+percent(gross(p.executable))]));
  return results;
}

module.exports={number,usd,change,percent,timeParis,clean,gross,event,verifyOrder,ownership,fillTime,
  tradeEvent,ledgerSales,safetyEvents,strategyEvents,authorization,terminal};
