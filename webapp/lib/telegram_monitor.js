const {transport,hashAccount}=require('./engine_transport');
const {performanceHistory}=require('./performance');
const {nyDate,dateShift}=require('./engine_strategy');
const {enabled,dashboardLink,telegramSender,deliver}=require('./telegram_delivery');
const {number,verifyOrder,ownership,tradeEvent,ledgerSales,safetyEvents,strategyEvents,event}=require('./telegram_events');
const {reportCalendar,reportEvents}=require('./telegram_reports');

function store(env,fetcher,deadline) {
  const url=env.SUPABASE_URL, key=env.SUPABASE_SERVICE_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url || '') ||
      !(key?.startsWith('sb_secret_') || key?.startsWith('eyJ'))) throw Error('Monitoring database unavailable');
  return async (name,args)=>{
    const remaining=deadline-Date.now();
    if (remaining<600) throw Error('Notification time budget exhausted');
    const response=await fetcher(url+'/rest/v1/rpc/'+name,{method:'POST',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(Math.min(4500,remaining)),headers:{apikey:key,
        ...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'},
      body:JSON.stringify(args)});
    if (!response.ok) throw Error('Notification database request failed');
    return response.json();
  };
}

async function runMonitoring({env=process.env,fetcher=fetch,deadline=Date.now()+10_000,time=()=>new Date(),
  hourly=false,snapshot=null,rpc,io,loadHistory,send}) {
  if (!enabled(env) || !/^[a-f0-9]{64}$/.test(env.AUTO_PAPER_ACCOUNT_KEY || '') || deadline-Date.now()<3000)
    return {attempted:0};
  send ??= telegramSender(env,fetcher,()=>deadline-700);
  if (!send) return {attempted:0};
  const account=env.AUTO_PAPER_ACCOUNT_KEY, now=time();
  const day=nyDate(now);
  rpc ??= store(env,fetcher,deadline);
  const context=await rpc('telegram_v11_context',{p_account:account});
  if (!context) return {attempted:0};
  const readDeadline=Math.min(deadline-2500,Date.now()+6500);
  const timedFetch=(url,options)=>fetcher(url,{...options,signal:AbortSignal.timeout(Math.max(1,
    Math.min(6500,readDeadline-Date.now())))});
  let bound=false,mismatch=false,recent=null,calendar=null,history=[];
  try {
    io ??= transport(env,timedFetch,readDeadline);
    if (snapshot) bound=snapshot.account_key===account;
    else {
      const current=await io.get('/v2/account');
      bound=!!current?.id && hashAccount(current.id)===account;
    }
    mismatch=!bound;
  } catch {}
  if (bound) {
    const calendarQuery=new URLSearchParams({start:dateShift(day,-14),end:dateShift(day,7)});
    const reads=await Promise.allSettled([io.get('/v2/orders?status=all&limit=50&direction=desc'),
      hourly?io.get('/v2/calendar?'+calendarQuery):null,
      hourly && snapshot?.market_open===false?
        (loadHistory || (()=>performanceHistory(account,env,timedFetch)))():null]);
    if (reads[0].status==='fulfilled' && Array.isArray(reads[0].value)) recent=reads[0].value;
    if (reads[1].status==='fulfilled' && reads[1].value) {
      try {calendar=reportCalendar(reads[1].value,now);} catch {}
    }
    if (reads[2].status==='fulfilled' && Array.isArray(reads[2].value)) history=reads[2].value;
  }
  const normalized=(recent || []).map(verifyOrder).filter(Boolean);
  const ops=safetyEvents(context,{env,now,session:calendar?.session,brokerAvailable:bound && !!recent,
    orders:normalized,isHourly:hourly});
  if (mismatch || (recent && normalized.length!==recent.length)) {
    const at=new Date(Math.max(Date.parse(context.cutover),Date.parse(day+'T00:00:00Z'))).toISOString();
    ops.push(event('risk',(mismatch?'account-binding|':'order-evidence|')+day,at,[
      mismatch?'🚨 Paper account binding mismatch':'⚠️ Broker order evidence incomplete',
      'Verify the paper account and reconciliation. Existing orders need review. Positions remain held.'
    ]));
  }
  if (bound && hourly && snapshot && context.approval?.initialized_at && context.orders.every(o=>o.terminal)) {
    const expected=new Map();
    for (const o of context.orders)
      expected.set(o.symbol,(expected.get(o.symbol) || 0)+(o.side==='buy'?1:-1)*number(o.fill_qty));
    const actual=new Map(snapshot.positions.map(p=>[p.symbol,p.qty]));
    if ([...new Set([...expected.keys(),...actual.keys()])].some(s=>
      Math.abs((expected.get(s) || 0)-(actual.get(s) || 0))>1e-9)) {
      const at=new Date(Math.max(Date.parse(context.cutover),Date.parse(day+'T00:00:00Z'))).toISOString();
      ops.push(event('risk','positions|'+day,at,['⚠️ Positions differ from the autonomous fill ledger',
        'Verify the broker holdings and latest reconciliation. Positions remain held.']));
    }
  }
  const pilot=(context.legacy?.paper?.orders || []).filter(o=>o.pilot===true)
    .map(o=>({...o,fill_qty:o.filledQty,fill_price:o.filledAvgPrice}));
  const sales=new Map([...ledgerSales(context.orders),...ledgerSales(pilot)]);
  const reports=calendar && bound?reportEvents({snapshot,orders:normalized,rawRecent:recent,
    context,calendar,history,env,now,sales}):[];
  // A verified autonomous identity wins. The hourly monitor is the fallback
  // for external or unresolved ownership, including disabled engine schedules.
  const relevant=normalized.filter(o=>hourly || ownership(o,context).source==='Autonomous paper');
  const earliest=Date.parse(context.floor);
  const names={};
  if (relevant.some(o=>Date.parse(o.created_at)>=earliest) && readDeadline-Date.now()>=2200) {
    const symbols=[...new Set(relevant.filter(o=>Date.parse(o.created_at)>=earliest).map(o=>o.symbol))]
      .filter(s=>/^[A-Z]{1,6}$/.test(s)).slice(0,8);
    await Promise.allSettled(symbols.map(async s=>{
      const asset=await io.get('/v2/assets/'+s);
      if (asset?.symbol===s) names[s]=asset.name;
    }));
  }
  const trades=relevant.map(o=>tradeEvent(o,{context,now,names,sales})).filter(Boolean);
  return deliver({rpc,account,events:[...ops,...reports,...trades,...strategyEvents(context)],
    send,link:dashboardLink(env.TELEGRAM_DASHBOARD_URL)});
}

async function monitorSafely(options) {
  try {return await runMonitoring(options);}
  catch {
    console.error('Telegram monitoring unavailable. Check notification configuration and delivery records.');
    return {attempted:0,error:true};
  }
}
function legacySender(factory,env=process.env) {
  return ['on','mute'].includes(env.TELEGRAM_MONITORING_V11)?undefined:factory(env);
}

module.exports={runMonitoring,monitorSafely,legacySender};
