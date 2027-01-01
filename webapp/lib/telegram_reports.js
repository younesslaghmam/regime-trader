const {nyDate,dateShift} = require('./engine_strategy');
const {sessionTimes} = require('./autonomous_plan');
const {reconcileAccount} = require('./autonomous');
const {number,usd,change,percent,clean,gross,event,ownership,fillTime,authorization}=require('./telegram_events');

function weekStart(day) {
  const d=new Date(day+'T12:00:00Z').getUTCDay();
  return dateShift(day,-(d+6)%7);
}
function reportCalendar(rows,now) {
  if (!Array.isArray(rows) || rows.some((row,i)=>!sessionTimes(row) || (i>0 && rows[i-1].date>=row.date)))
    throw Error('Monitoring calendar unavailable');
  const day=nyDate(now), week=weekStart(day), end=dateShift(week,6);
  const weekly=rows.filter(row=>row.date>=week && row.date<=end);
  const row=rows.find(row=>row.date===day);
  return {day,week,weekly,
    session:row?{day,...sessionTimes(row)}:null,
    previous:rows.filter(row=>row.date<day).at(-1)?.date,
    opening:rows.filter(row=>row.date<week).at(-1)?.date,
    final:weekly.at(-1)?.date};
}
const iso = value => new Date(value).toISOString();
const sum = values => values.reduce((total,x)=>total+x,0);
const formatEngine = value => clean(value || 'Unavailable').replaceAll('_',' ');

function reconciledSnapshot(snapshot,orders,context,now) {
  if (!snapshot || now-Date.parse(snapshot.observed_at)<0 || now-Date.parse(snapshot.observed_at)>10*60_000 ||
      !context.approval?.initialized_at || context.orders.some(o=>!o.terminal) || !Array.isArray(orders)) return null;
  try {
    const holdings=Object.fromEntries(snapshot.positions.map(p=>[p.symbol,{qty:p.qty,value:p.value}]));
    reconcileAccount({orders:context.orders,control:context.approval,funds:{cash:snapshot.cash},
      holdings,open:snapshot.order_refs,recent:orders,checkpoint:context.runtime?.state?.lastReconciled});
    if (snapshot.orders.length || snapshot.positions.length!==Object.keys(holdings).length ||
        snapshot.equity<=0 || snapshot.cash<0 || snapshot.positions.some(p=>!(p.qty>0) || p.value<0)) return null;
    return snapshot;
  } catch { return null; }
}

function benchmark(history,from,to) {
  const open=history.find(r=>r.session_date===from),close=history.find(r=>r.session_date===to);
  if (!open || !close || from===to || ![open.equity,close.equity,open.spy_close,close.spy_close].every(x=>number(x)>0))
    return 'SPY comparison · matching observations unavailable';
  return 'Matched '+from+' → '+to+' · Paper '+percent(close.equity/open.equity-1)+
    ' · SPY '+percent(close.spy_close/open.spy_close-1);
}

function holdingsLine(snapshot) {
  if (!snapshot) return 'Positions · reconciled holdings unavailable';
  if (!snapshot.positions.length) return 'Positions · Cash';
  const lines=snapshot.positions.slice(0,10).map(p=>clean(p.symbol)+' '+usd(p.value)+' ('+change(p.pnl)+' unrealized)');
  return 'Positions · '+lines.join(', ')+(snapshot.positions.length>10?' · more on dashboard':'');
}
function fillsFor(day,orders,context) {
  const trades=new Map();
  for (const o of context.orders) {
    if (o.trade_day===day && o.phase==='filled' && number(o.fill_qty)>0 && number(o.fill_price)>0)
      trades.set(String(o.broker_id).toLowerCase(),{symbol:o.symbol,side:o.side,amount:o.fill_qty*o.fill_price,source:'Autonomous paper'});
  }
  for (const order of orders) {
    const {at,actualTime}=fillTime(order);
    if (order.status==='filled' && actualTime && nyDate(new Date(at))===day)
      trades.set(order.id,{symbol:order.symbol,side:order.side,amount:order.quantity*order.average,
        source:ownership(order,context).source});
  }
  return [...trades.values()];
}

function reportEvents({snapshot,orders,rawRecent,context,calendar,history,env,now,sales}) {
  const {session,day,previous,week,opening,weekly,final}=calendar;
  if (!session || snapshot?.market_open!==false || now<session.close+30*60_000 ||
      now>session.close+150*60_000) return [];
  const s=reconciledSnapshot(snapshot,rawRecent,context,now);
  const state=context.runtime?.state || {}, plan=state.rebalance;
  const freshPlan=plan?.tradeDay===day && state.evaluatedDay===day;
  const auth=authorization(context,env,now);
  const actual=s?sum(s.positions.map(p=>p.value)):null;
  const lastEquity=number(snapshot.last_equity) ??
    (state.summary?.day===day && s && Math.abs(state.summary.equity-s.equity)<.01 ? number(state.summary.lastEquity):null);
  const initial=number(context.approval?.initial_cash);
  const previousRow=history.find(row=>row.session_date===previous);
  const baseline=lastEquity ?? number(previousRow?.equity);
  const dailyPnl=s && baseline>0?s.equity-baseline:null;
  const cumulative=s && initial>0?s.equity-initial:null;
  const unresolved=context.orders.filter(o=>!o.terminal);
  const attention=[...snapshot.orders.map(o=>clean(o.side)+' '+clean(o.symbol)+' '+formatEngine(o.status)),
    ...unresolved.map(o=>clean(o.side)+' '+clean(o.symbol)+' '+formatEngine(o.phase))];
  const orderDetail=[...new Set(attention)].slice(0,5).join(' · ');
  const trades=fillsFor(day,orders || [],context);
  const sold=context.orders.filter(o=>o.trade_day===day && o.side==='sell' && number(o.fill_qty)>0);
  const realized=s && sold.every(o=>sales.has(o.id))?sum(sold.map(o=>sales.get(o.id))):null;
  const activeRisk=context.runtime?.halted_at || context.stop?.stopped;
  const financial=s?[
    'Equity '+usd(s.equity)+' · Cash '+usd(s.cash)+' · Invested '+usd(actual),
    'Daily '+change(dailyPnl)+' ('+percent(dailyPnl===null?null:dailyPnl/baseline)+') · Since initialization '+
      change(cumulative)+' ('+percent(cumulative===null?null:cumulative/initial)+')',
    'Exposure '+percent(actual/s.equity)+' actual · '+percent(freshPlan?gross(plan.executable):null)+' executable target',
    holdingsLine(s),
    'Realized today '+change(realized)+' before fees · Unrealized '+change(sum(s.positions.map(p=>p.pnl)))
  ]:['Reconciled financial data unavailable · Check holdings and cash on the dashboard.'];
  const tradeLine=trades.slice(0,10).map(t=>t.side.toUpperCase()+' '+clean(t.symbol)+' '+usd(t.amount)+
    (t.source==='Autonomous paper'?'':' ('+t.source+')')).join(' · ');
  const daily=event('daily',day,iso(session.close),['📊 Daily paper portfolio · '+day,...financial,
    'Signal regime · '+(freshPlan?clean(state.strategy?.daily?.regime) || 'Unavailable':'Unavailable for this session'),
    'Completed trades · '+(tradeLine || 'None observed')+(trades.length>10?' · more on dashboard':''),
    'Open at broker '+snapshot.orders.length+' · Unresolved autonomous '+unresolved.length+
      (orderDetail?' · '+orderDetail:''),
    'Engine · '+formatEngine(state.status)+' | Authorization · '+auth.text,
    activeRisk?'⚠️ Stop or halt active. New orders blocked. Positions remain held.':'',
    context.delivery_issue?'⚠️ A recent Telegram delivery failed or could not be confirmed. See notification records.':'',
    s?benchmark(history,previous,day):'SPY comparison · reconciled data unavailable'
  ]);
  if (day!==final) return [daily];

  const days=new Set(weekly.map(row=>row.date)), first=history.find(row=>row.session_date===opening);
  const marks=context.marks.filter(row=>days.has(row.trade_day));
  const weekOrders=context.orders.filter(o=>days.has(o.trade_day) && number(o.fill_qty)>0);
  const otherFills=(orders || []).filter(o=>o.status==='filled' && fillTime(o).actualTime &&
    days.has(nyDate(new Date(fillTime(o).at))) && ownership(o,context).source!=='Autonomous paper');
  const traded=sum(weekOrders.map(o=>o.fill_qty*o.fill_price));
  const slippage=weekOrders.filter(o=>number(o.bid)>0 && number(o.ask)>=number(o.bid));
  const cost=sum(slippage.map(o=>o.fill_qty*(o.fill_price-(Number(o.bid)+Number(o.ask))/2)*(o.side==='buy'?1:-1)));
  const relevant=context.decisions.filter(row=>days.has(row.trade_day) || row.trade_day===opening);
  const regimes=relevant.map(row=>row.strategy?.daily?.regime).filter(Boolean).filter((r,i,all)=>i===0 || r!==all[i-1]);
  const seen=marks.map(row=>number(row.mark?.drawdown)).filter(Number.isFinite);
  const incidentCount=context.incidents.filter(row=>days.has(nyDate(new Date(row.at)))).length;
  const weeklyReport=event('weekly',week,iso(session.close),[
    '📈 Weekly paper performance · '+week+' → '+day,
    'Opening '+usd(number(first?.equity))+' · Closing '+usd(s?.equity),
    'Weekly return '+percent(s && number(first?.equity)>0?s.equity/first.equity-1:null)+
      ' · Since initialization '+percent(cumulative===null?null:cumulative/initial),
    'Session marks '+marks.length+'/'+days.size+' · Maximum observed account drawdown '+percent(seen.length?Math.min(...seen):null),
    'Autonomous orders with fills · '+weekOrders.filter(o=>o.side==='buy').length+' buys / '+
      weekOrders.filter(o=>o.side==='sell').length+' sells · Traded '+usd(traded),
    otherFills.length?'Other completed paper orders observed · '+otherFills.length:'',
    'Turnover '+percent(number(first?.equity)>0?traded/first.equity:null)+
      ' · Slippage vs quote midpoint '+(slippage.length?change(cost)+' ('+slippage.length+'/'+weekOrders.length+' orders)':'Unavailable'),
    holdingsLine(s),
    'Recorded regimes · '+(regimes.map(r=>clean(r)).join(' → ') || 'Unavailable'),
    'Risk alerts recorded '+incidentCount+' · Authorization · '+auth.text,
    s?benchmark(history,opening,day):'SPY comparison · reconciled data unavailable'
  ]);
  return [daily,weeklyReport];
}

module.exports={weekStart,reportCalendar,reconciledSnapshot,benchmark,reportEvents};
