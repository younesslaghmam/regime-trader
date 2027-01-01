const test=require('node:test');
const assert=require('node:assert/strict');
const {digest,deliver,telegramSender,dashboardLink}=require('../lib/telegram_delivery');
const {verifyOrder,ownership,tradeEvent,ledgerSales,safetyEvents,strategyEvents,timeParis}=require('../lib/telegram_events');
const {reportCalendar,reportEvents,benchmark}=require('../lib/telegram_reports');
const {runMonitoring,legacySender}=require('../lib/telegram_monitor');
const f=require('./fixtures/telegram_monitoring');

const raw=[f.broker(1),f.broker(0)], normalized=raw.map(verifyOrder);
function trade(order,context=f.context(),now=f.now) {
  return tradeEvent(verifyOrder(order),{context,now,names:{AAPL:'Apple Inc.'},sales:ledgerSales(context.orders)});
}
function reports(overrides={}) {
  const context=f.context();
  return reportEvents({snapshot:f.snapshot(),orders:normalized,rawRecent:raw,context,
    calendar:reportCalendar(f.calendar,f.now),history:f.history,env:f.env,now:f.now,
    sales:ledgerSales(context.orders),...overrides});
}
function harness(context=f.context()) {
  const keys=new Map(), messages=[], calls=[];
  const rpc=async(name,args)=>{
    calls.push(name);
    if (name==='telegram_v11_context')return context;
    if (name==='telegram_v11_finish')return 1;
    const pending=args.p_events.filter(e=>!keys.has(e.key)&&Date.parse(e.at)>=Date.parse(context.floor));
    let chars=0;
    const chosen=pending.filter(e=>{if(chars+e.size>3750)return false;chars+=e.size;return true;});
    for (const e of chosen)keys.set(e.key,e);
    return chosen.map(e=>e.key);
  };
  const io={get:async path=>{
    calls.push(path);
    if (path==='/v2/account')return {id:f.accountId};
    if (path.includes('/v2/orders?'))return raw;
    if (path.includes('/v2/calendar'))return f.calendar;
    if (path==='/v2/assets/AAPL')return {symbol:'AAPL',name:'Apple Inc.'};
    throw Error('Unexpected request');
  }};
  const send=async message=>{messages.push(message);return 'delivered';};
  const run=options=>runMonitoring({env:f.env,io,rpc,send,time:()=>f.now,loadHistory:async()=>f.history,...options});
  return {run,io,rpc,messages,calls,keys};
}

test('buy and sell show execution amounts and the sell uses ledger cost basis',()=>{
  const buy=trade(f.broker(0)).text, sell=trade(f.broker(1)).text;
  assert.match(buy,/🟢 BUY · Apple Inc\. \(AAPL\)/);
  assert.match(buy,/Executed \$20\.00 · 0\.2 shares at \$100\.00 average/);
  assert.match(sell,/🔴 SELL · Apple Inc\./);
  assert.match(sell,/Executed \$5\.50/);
  assert.match(sell,/Realized P&L · \+\$0\.50 before fees/);
  assert.match(sell,/Executable allocation · 8\.00%/);
  assert.match(sell,/portfolio · \$502\.15 equity · \$485\.50 cash/i);
  assert.match(sell,/16:22/);
  assert.ok(!sell.includes(f.ids[1]));
  const stale=f.context();
  stale.runtime.state.lastReconciled='2026-12-24T17:00:00Z';
  assert.doesNotMatch(trade(f.broker(1),stale).text,/Reconciled portfolio/);
});

test('accepted, partial, filled, expired, canceled and rejected states stay distinct',()=>{
  const zero={filled_qty:'0',filled_avg_price:null,filled_at:null};
  const submitted=trade(f.broker(0,{...zero,status:'accepted'}));
  assert.match(submitted.text,/Submitted · awaiting fill/);
  assert.doesNotMatch(submitted.text,/Executed|🟢/);
  const partial=trade(f.broker(0,{status:'partially_filled',filled_qty:'0.1',filled_at:null}));
  assert.match(partial.text,/Partially filled.*\nExecuted \$10\.00/);
  assert.notEqual(partial.key,trade(f.broker(0)).key);
  for(const status of ['rejected','expired','canceled']) {
    const message=trade(f.broker(0,{...zero,status})).text;
    assert.ok(message.includes(status[0].toUpperCase()+status.slice(1)));
    assert.doesNotMatch(message,/Executed/);
  }
  assert.equal(verifyOrder(f.broker(0,{filled_qty:'1'})),null);
  assert.equal(verifyOrder(f.broker(0,{filled_avg_price:null})),null);
});

test('cross-engine callers claim a verified broker event once and include the dashboard link',async()=>{
  const h=harness();
  await Promise.all([h.run({}),h.run({hourly:true,snapshot:f.snapshot()})]);
  assert.equal(h.messages.filter(m=>m.includes('SELL · Apple Inc.')).length,1);
  assert.equal(h.messages.filter(m=>m.includes('BUY · Apple Inc.')).length,1);
  assert.ok(h.messages.some(m=>m.includes(f.env.TELEGRAM_DASHBOARD_URL)));
  assert.equal(h.calls.some(p=>/authorize|cancel|submit/.test(p)),false);
  assert.equal([...h.keys.values()].filter(e=>e.brokerId===f.ids[1]).length,1);
});

test('pilot, external and delayed broker-observed fallback preserve visibility',()=>{
  const ctx=f.context(), external=verifyOrder(f.broker(2));
  assert.match(trade(external,ctx).text,/External paper order/);
  ctx.legacy.paper={orders:[{pilot:true,id:external.client_order_id,brokerId:external.id,symbol:'AAPL',
    side:'buy',qty:'.2'}]};
  assert.equal(ownership(external,ctx).source,'Manual paper pilot');
  assert.match(trade(external,ctx).text,/Manual paper pilot/);
  const pending=f.broker(1);
  ctx.orders[1].broker_id=null;
  ctx.orders[1].terminal=false;
  assert.equal(trade(pending,ctx,new Date('2026-12-24T15:24:00Z')),null);
  const fallback=trade(pending,ctx,f.now);
  assert.match(fallback.text,/ownership unverified/);
  assert.equal(fallback.key,trade(pending).key);
});

test('legacy attempted fills and pre-cutover history do not replay',async()=>{
  const ctx=f.context();
  ctx.legacy.shadow={notificationLog:{[digest('shadow|observedfill|'+f.ids[0])]:{status:'attempted'}}};
  ctx.runtime.state.notifications={['order:'+ctx.orders[1].id+':filled:0.05']:'attempted'};
  assert.equal(trade(f.broker(0),ctx),null);
  assert.equal(trade(f.broker(1),ctx),null);
  const clean=f.context();
  clean.floor='2026-12-24T15:30:00Z';
  const h=harness(clean);
  await h.run({});
  assert.equal(h.messages.some(m=>m.includes('SELL ·')||m.includes('BUY ·')),false);
});

test('daily report reconciles actual equity, holdings, trades and comparable SPY observations',()=>{
  const [daily,weekly]=reports();
  assert.match(daily.text,/Equity \$502\.15 · Cash \$485\.50 · Invested \$16\.65/);
  assert.match(daily.text,/Daily \+\$1\.05 \(0\.21%\)/);
  assert.match(daily.text,/3\.32% actual · 8\.00% executable target/);
  assert.match(daily.text,/SELL AAPL \$5\.50/);
  assert.match(daily.text,/Realized today \+\$0\.50 before fees · Unrealized \+\$1\.65/);
  assert.match(daily.text,/Matched 2026-12-23 → 2026-12-24.*SPY 0\.33%/);
  assert.match(weekly.text,/Opening \$500\.00 · Closing \$502\.15/);
  assert.match(weekly.text,/Session marks 2\/4/);
  assert.match(weekly.text,/1 buys \/ 1 sells · Traded \$25\.50/);
  assert.match(weekly.text,/Turnover 5\.10%/);
  assert.match(weekly.text,/bull → neutral/);
});

test('missing marks, stale or mismatched financial data are labeled and no costs are invented',()=>{
  const stale={...f.snapshot(),observed_at:'2026-12-24T17:00:00Z'};
  const [daily]=reports({snapshot:stale,history:[]});
  assert.match(daily.text,/Reconciled financial data unavailable/);
  assert.doesNotMatch(daily.text,/\$502\.15/);
  const wrongCash=reports({snapshot:{...f.snapshot(),cash:450}})[0];
  assert.match(wrongCash.text,/Reconciled financial data unavailable/);
  assert.match(benchmark(f.history,'2026-12-17',f.day),/unavailable/);
  const [withoutBroker]=reports({rawRecent:null});
  assert.match(withoutBroker.text,/Reconciled financial data unavailable/);
});

test('market holidays, shortened weeks and DST use exchange time and Paris time independently',()=>{
  assert.equal(reportCalendar(f.calendar,new Date('2026-12-25T22:00Z')).session,null);
  assert.equal(reports({calendar:reportCalendar(f.calendar,new Date('2026-12-25T22:00Z'))}).length,0);
  assert.equal(reportCalendar(f.calendar,f.now).final,'2026-12-24');
  const spring=f.market('2026-03-16');
  const cal=reportCalendar([spring],new Date('2026-03-16T20:30Z'));
  assert.equal(new Date(cal.session.close).toISOString(),'2026-03-16T20:00:00.000Z');
  assert.match(timeParis('2026-03-16T14:00:00Z'),/15:00/);
  assert.match(timeParis('2026-04-06T14:00:00Z'),/16:00/);
});

test('hourly fallback reports authorization expiry outside sessions and broker outages',async()=>{
  const ctx=f.context();
  ctx.approval.armed_until='2026-12-25T02:00:00Z';
  const h=harness(ctx);
  h.io.get=async()=>{throw Error('broker unavailable');};
  await h.run({hourly:true,snapshot:null});
  assert.match(h.messages.join('\n'),/expires within 24 hours/);
  await h.run({hourly:true,snapshot:null,time:()=>new Date('2026-12-25T04:00:00Z')});
  assert.match(h.messages.join('\n'),/authorization expired/);
  assert.match(h.messages.join('\n'),/Positions remain held/);
});

test('risks surface without repeating unchanged strategy, and schedule failures have context',()=>{
  const ctx=f.context();
  ctx.runtime.halted_at='2026-12-24T16:05:00Z';
  ctx.runtime.halt_reason='Daily loss or peak drawdown limit breached';
  ctx.stop={stopped:true,updated_at:'2026-12-24T16:05:00Z'};
  ctx.runtime.state.status='data_unavailable';
  ctx.runtime.state.lastTick='2026-12-24T16:00:00Z';
  const cal=reportCalendar(f.calendar,f.now);
  const alerts=safetyEvents(ctx,{env:f.env,now:f.now,session:cal.session,brokerAvailable:true,isHourly:true});
  assert.match(alerts.map(x=>x.text).join('\n'),/Emergency stop active[\s\S]*drawdown limit breached[\s\S]*market data[\s\S]*heartbeat missing/);
  const strategy=strategyEvents(ctx);
  assert.ok(strategy.some(x=>x.text.includes('bull → neutral')));
  ctx.decisions[0]=structuredClone(ctx.decisions[1]);
  assert.equal(strategyEvents(ctx).some(x=>x.key.startsWith('strategy|decision')),false);
});

test('delivery differentiates success, definitive Telegram rejection and ambiguous responses',async()=>{
  const env={TELEGRAM_BOT_TOKEN:'123:synthetic',TELEGRAM_CHAT_ID:'123'};
  const responses=[
    [Response.json({ok:true,result:{message_id:7}}),'delivered'],
    [Response.json({ok:false,error_code:400},{status:400}),'definitively_failed'],
    [Response.json({ok:false,error_code:429},{status:429}),'definitively_failed'],
    [Response.json({ok:false,error_code:500},{status:500}),'uncertain'],
    [Response.json({ok:true}),'uncertain'],
    [new Error('synthetic timeout'),'uncertain']
  ];
  for (const [response,expected] of responses) {
    const send=telegramSender(env,async(url,request)=>{
      const body=JSON.parse(request.body);
      assert.equal(body.parse_mode,undefined);
      assert.equal(body.text,'Text < & >');
      if(response instanceof Error)throw response;
      return response;
    });
    assert.equal(await send('Text < & >'),expected);
  }
  assert.equal(dashboardLink('https://user:token@paper.example.com'),null);
  assert.equal(dashboardLink('https://paper.example.com/?key=secret'),null);
});

test('a failed claim prevents delivery, an uncertain delivery is not retried, and the message is bounded',async()=>{
  const h=harness();
  const events=[{key:'one',kind:'trade',at:f.now.toISOString(),text:'x'.repeat(1750)},
    {key:'two',kind:'daily',at:f.now.toISOString(),text:'y'.repeat(1750)}];
  let attempts=0;
  const send=async body=>{attempts++;assert.ok(body.length<3900);return 'uncertain';};
  const args={account:f.account,events,send,link:f.env.TELEGRAM_DASHBOARD_URL};
  await assert.rejects(deliver({...args,rpc:async()=>{throw Error('claim failed');}}));
  assert.equal(attempts,0);
  assert.equal((await deliver({...args,rpc:h.rpc})).outcome,'uncertain');
  await deliver({...args,rpc:h.rpc});
  assert.equal(attempts,1);
});

test('opt-in and mute suppress legacy notification paths without changing engine options',()=>{
  const legacy=()=>42;
  assert.equal(legacySender(legacy,{}),42);
  assert.equal(legacySender(legacy,f.env),undefined);
  assert.equal(legacySender(legacy,{TELEGRAM_MONITORING_V11:'mute'}),undefined);
});
