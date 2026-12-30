const test = require('node:test');
const assert = require('node:assert/strict');
const {runAutonomous,validateRemote,reconcileAccount,idFor,budgetFor} = require('../lib/autonomous');
const {signal,portfolio,boundedOrder,sessionWindow,DEFAULT_LIMITS,VERSION} = require('../lib/autonomous_plan');
const {UNIVERSE,target,completedHistory} = require('../lib/engine_strategy');
const {review} = require('../lib/daily_risk');
const {hashAccount,transport} = require('../lib/engine_transport');
const api = require('../api/autonomous');

const accountId = 'synthetic-paper-account', key = hashAccount(accountId);
const env = {ENGINE_MODE:'shadow',AUTO_PAPER_MODE:'execute',AUTO_PAPER_ACK:'I_ACCEPT_AUTONOMOUS_PAPER_V1',
  AUTO_PAPER_ACCOUNT_KEY:key};
const fixture = (date,crash=false) => {
  const end = Date.parse(date+'T12:00:00Z');
  const sessions = Array.from({length:253},(_,i)=>new Date(end-(252-i)*86_400_000).toISOString().slice(0,10));
  const prices = Object.fromEntries([...UNIVERSE,'SPY'].map((s,j)=>[s,Array.from({length:253},(_,i)=>
     100+i*.2+Math.sin(i*1.1+j/6)*(1+j*.018))]));
  if (crash) prices.SPY[252] *= .8;
  return {sessions,signalDate:date,prices};
};

function harness(options={}) {
  const h = {account:{id:accountId,equity:'500',cash:'500',last_equity:'500',buying_power:'2000',
    non_marginable_buying_power:'500',currency:'USD',status:'ACTIVE',account_blocked:false,trading_blocked:false},
    state:{},orders:[],raw:[],open:[],recent:[],broker:new Map(),posts:0,stopped:false,halt:null,
    now:new Date('2026-03-10T14:00:00Z'),history:fixture('2026-03-09'),close:'16:00',
    initialized:'2026-03-08T15:00:00Z',stage:'full',armed:'2026-04-01T22:00:00Z',...options};
  const io = {
    async rpc(name,args) {
      switch (name) {
      case 'auto_v1_claim':
        if (h.lease) return null;
        h.lease=args.p_owner;
        return structuredClone({state:h.state,orders:h.orders,halt_reason:h.halt,halted_at:h.halt?h.now.toISOString():null,
          control:{...DEFAULT_LIMITS,initialized_at:h.initialized,initial_cash:500,stage:h.stage,armed_until:h.armed}});
      case 'auto_v1_save':
        if (h.dbDown || h.lease!==args.p_owner) return false;
        h.state=structuredClone(args.p_state);
        h.halt ||= args.p_halt;
        return true;
      case 'auto_v1_observe': {
        if (h.observeDown) throw Error('mock database unavailable');
        const o=h.orders.find(o=>o.id===args.p_id);
        Object.assign(o,{broker_id:args.p_broker,phase:args.p_phase,fill_qty:args.p_fill,fill_price:args.p_average,
          terminal:['filled','expired','rejected','canceled'].includes(args.p_phase)});
        return true;
      }
      case 'auto_v1_release': h.lease=null; return true;
      default: throw Error('unexpected RPC '+name);
      }
    },
    async control(){ return {stopped:h.stopped}; },
    async get(path){
      const day=h.now.toISOString().slice(0,10);
      if (path==='/v2/account') return h.account;
      if (path==='/v2/clock') return {is_open:h.marketOpen ?? true,timestamp:h.now.toISOString(),
        next_close:day+'T'+(h.close==='13:00'?'17:00':'20:00')+':00Z'};
      if (path==='/v2/positions') return h.raw;
      if (path.includes('status=open')) return h.open;
      if (path.includes('status=all')) return h.recent;
      if (path.includes('/v2/assets/')) return {symbol:path.split('/').at(-1),class:'us_equity',
        status:'active',tradable:true,fractionable:h.fractionable ?? true};
      if (path.includes('/v2/calendar?')) return h.holiday?[]:[{date:day,open:'09:30',close:h.close}];
      if (path.includes('by_client_order_id')) return h.broker.get(path.split('=').at(-1)) || null;
      throw Error('unexpected path '+path);
    },
    async data(path){
      const sym=new URLSearchParams(path.split('?')[1]).get('symbols');
      return {quotes:{[sym]:{bp:100,ap:h.wide?102:100.1,t:new Date(h.now.getTime()-(h.stale?90_000:0)).toISOString()}}};
    },
    async submitAutonomous(order) {
      if (h.denied) return {denied:true};
      const durable = {id:order.client_order_id,signal_date:h.state.strategy.daily.signalDate,
        trade_day:h.state.rebalance.tradeDay,created_at:h.now.toISOString(),symbol:order.symbol,
        qty:order.qty,price:order.limit_price,side:order.side,fill_qty:0,phase:'submitting',terminal:false};
      h.orders.push(durable);
      if(h.crashBefore) throw Error('crash between DB and broker');
      h.posts++;
      const remote = {id:'broker-'+h.posts,...order,status:'accepted',filled_qty:'0',filled_avg_price:null,
        created_at:h.now.toISOString()};
      h.broker.set(durable.id,remote);
      h.recent.unshift(remote);
      h.open=[remote];
      if(h.timeout) throw Error('timeout after acceptance');
      return {remote};
    }
  };
  h.run = (overrides={}) => runAutonomous({io,env:{...env,...overrides},time:()=>h.now,
    history:async()=>h.history,send:h.send});
  h.fill = (status,fraction=1) => {
    const o=h.orders.at(-1), remote=h.broker.get(o.id);
    const qty=+(Number(o.qty)*fraction).toFixed(9), previous=Number(remote.filled_qty);
    const price=Number(o.price);
    Object.assign(remote,{status,filled_qty:String(qty),filled_avg_price:qty?o.price:null});
    h.open=['filled','canceled','expired','rejected'].includes(status)?[]:[remote];
    const delta=(qty-previous)*(o.side==='buy'?1:-1);
    const current=h.raw.find(p=>p.symbol===o.symbol);
    const shares=+(Number(current?.qty || 0)+delta).toFixed(9);
    h.raw=h.raw.filter(p=>p.symbol!==o.symbol);
    if(shares>0) h.raw.push({symbol:o.symbol,side:'long',qty:String(shares),market_value:String(shares*100)});
    h.account.cash=(Number(h.account.cash)-delta*price).toFixed(6);
    h.account.non_marginable_buying_power=h.account.cash;
  };
  return h;
}

test('reuses unchanged cloud target and daily overlay for identical price inputs',()=>{
  const now=new Date('2026-03-10T14:00:00Z'), input=fixture('2026-03-09');
  const actual=signal(input,null,now);
  assert.deepEqual(actual.plan,{...target(input.prices),signalDate:input.signalDate});
  assert.deepEqual(actual.daily,review({plan:actual.plan,prices:input.prices,signalDate:input.signalDate,now}));
  const next=fixture('2026-03-10',true);
  const updated=signal(next,actual,new Date('2026-03-11T14:00:00Z'));
  assert.equal(updated.daily.regime,'crash');
  assert.deepEqual(updated.daily.weights,{});
  assert.deepEqual(updated.plan,actual.plan);
  assert.throws(()=>signal({...input,prices:{...input.prices,SPY:[1]}},null,now));
  assert.throws(()=>signal({...input,signalDate:'2026-03-10'},null,now));
});

test('rejects invalid completed bar before classification',async()=>{
  const input=fixture('2026-03-09');
  const io={get:async()=>input.sessions.map(date=>({date})),
    data:async()=>({bars:{SPY:[{c:25,t:'2026-03-10T16:00:00Z'}]}})};
  await assert.rejects(completedHistory(io,new Date('2026-03-10T14:00:00Z'),{strict:true}),/timestamp/);
});

test('portfolio caps, deterministic rank, and small portfolio skips',()=>{
  const weights=Object.fromEntries(UNIVERSE.slice(0,8).map(s=>[s,.09]));
  const limits={...DEFAULT_LIMITS,holdings:3,weight:.08,gross:.2};
  const plan=portfolio(weights,500,limits);
  assert.deepEqual(Object.keys(plan.executable),UNIVERSE.slice(0,3));
  assert.ok(Math.abs(Object.values(plan.executable).reduce((a,b)=>a+b)-.2)<1e-10);
  assert.equal(plan.differences.length,8);
  assert.deepEqual(portfolio(weights,50,DEFAULT_LIMITS).executable,{});
});

test('fractional orders respect cash reserve, non-marginable cash, quote and position bounds',()=>{
  const now=new Date('2026-03-10T14:00:00Z');
  const args={candidate:{symbol:'AAPL',side:'buy'},asset:{symbol:'AAPL',class:'us_equity',status:'active',
    tradable:true,fractionable:true},quote:{bp:100,ap:100.101,t:now.toISOString()},now,holdings:{},weights:{AAPL:.1},
    funds:{equity:500,cash:35,available:35},limits:DEFAULT_LIMITS,budget:100,id:idFor(key,'2026-03-09','AAPL')};
  const result=boundedOrder(args);
  assert.equal(result.order.limit_price,'100.11');
  assert.match(result.order.qty,/^0\.\d{9}$/);
  assert.ok(result.order.qty*100.11*1.005<=10);
  assert.ok(!boundedOrder({...args,funds:{...args.funds,available:4}}).order);
  assert.ok(!boundedOrder({...args,quote:{...args.quote,ap:102}}).order);
  assert.ok(!boundedOrder({...args,budget:4}).order);
  assert.ok(!boundedOrder({...args,holdings:{AAPL:{qty:.51,value:51}}}).order);
});

test('exchange-local execution window handles DST, early close and stale clock',()=>{
  for(const [date,close,at,brokerClose] of [['2026-03-06','16:00','15:00','21:00'],
    ['2026-03-09','16:00','14:00','20:00'],['2026-11-27','13:00','16:00','18:00']]){
    const now=new Date(date+'T'+at+':00Z'), c={is_open:true,timestamp:now.toISOString(),
      next_close:date+'T'+brokerClose+':00Z'};
    const session={date,open:'09:30',close};
    assert.ok(sessionWindow(c,session,now));
    assert.equal(sessionWindow({...c,timestamp:new Date(now-60_000).toISOString()},session,now),null);
    const late=new Date(Date.parse(c.next_close)-20*60_000);
    assert.equal(sessionWindow({...c,timestamp:late.toISOString()},session,late),null);
  }
});

test('activation is separate from initialization, shadow, disarming and the pilot acknowledgement',async()=>{
  for(const [h,override,expected] of [
    [harness({initialized:null,stopped:true}),{},'uninitialized'],
    [harness({stopped:true}),{},'stopped'],
    [harness({armed:null}),{},'disarmed'],
    [harness(),{AUTO_PAPER_ACK:'',ENGINE_PILOT_ACK:'I_ACCEPT_MANUAL_PILOT'},'disarmed'],
    [harness(),{AUTO_PAPER_MODE:'shadow'},'shadow'],
    [harness({marketOpen:false}),{},'outside_execution_window'],
    [harness({holiday:true}),{},'market_holiday'],
    [harness({denied:true}),{},'authorization_denied']]) {
    assert.equal((await h.run(override)).status,expected);
    assert.equal(h.posts,0);
    assert.equal(h.halt,null);
  }
});

test('risk and data failures prevent orders',async()=>{
  const bad=harness();
  bad.account.id='wrong-account'; await bad.run();
  assert.match(bad.halt,/binding/);
  const depleted=harness();
  depleted.account.last_equity='530'; await depleted.run();
  assert.match(depleted.halt,/loss/);
  for (const options of [{wide:true},{stale:true},{fractionable:false},
    {history:{...fixture('2026-03-09'),prices:{}}},{dbDown:true}]) {
    const h=harness(options);
    await h.run();
    assert.equal(h.posts,0);
  }
});

test('duplicate tick, partial fill, final fill and crash regime sell before buying',async()=>{
  const h=harness();
  const both=await Promise.all([h.run(),h.run()]);
  assert.ok(both.some(result=>/lease held/.test(result.status)));
  assert.equal(h.posts,1);
  h.fill('partially_filled',.5);
  await h.run();
  assert.equal(h.orders[0].phase,'partially_filled');
  assert.equal(h.posts,1);
  h.fill('filled');
  await h.run();
  assert.ok(h.state.lastReconciled);
  assert.equal(h.posts,1);
  h.now=new Date('2026-03-11T14:00:00Z');
  h.history=fixture('2026-03-10',true);
  await h.run();
  assert.equal(h.posts,2);
  assert.equal(h.orders[1].side,'sell');
  assert.equal(h.orders[1].symbol,h.orders[0].symbol);
  assert.ok(+h.orders[1].qty<=+h.orders[0].qty);
  h.fill('filled');
  await h.run();
  assert.equal(h.posts,2);
  assert.equal(h.halt,null);
});

test('crash, ambiguous broker response and database failure never resubmit a reservation',async()=>{
  for (const options of [{crashBefore:true},{timeout:true},{observeDown:true}]) {
    const h=harness(options);
    await h.run();
    assert.match(h.halt,/uncertain/);
    const count=h.posts;
    h.observeDown=false;
    h.stopped=true;
    await h.run();
    assert.equal(h.posts,count);
    assert.equal(h.orders.length,1);
    assert.equal(h.orders[0].phase,options.crashBefore?'submitting':'accepted');
  }
});

test('rejected, canceled, expired and unknown orders block new exposure',async()=>{
  for (const phase of ['rejected','canceled','expired','replaced']) {
    const h=harness();
    await h.run();
    h.fill(phase,0);
    await h.run();
    assert.ok(h.halt);
    assert.equal(h.posts,1);
  }
});

test('external orders, cash discrepancy and unexpected holdings require reconciliation',async()=>{
  const h=harness();
  h.recent=[{client_order_id:'unowned',created_at:h.now.toISOString()}];
  await h.run();
  assert.ok(h.halt);
  const mismatch=harness();
  mismatch.raw=[{symbol:'AAPL',side:'long',qty:'1',market_value:'100'}];
  await mismatch.run();
  assert.ok(mismatch.halt);
  assert.throws(()=>reconcileAccount({orders:[],control:{initial_cash:500,initialized_at:h.initialized},
    funds:{cash:499},holdings:{},open:[],recent:[]}),/cash/);
});

test('Telegram failure is isolated and does not retry broker submission',async()=>{
  let sends=0;
  const h=harness({send:async()=>{sends++;throw Error('mock Telegram unavailable');}});
  await h.run();
  assert.equal(sends,1);
  assert.equal(h.state.notificationWarning,'Delivery uncertain');
  assert.equal(h.posts,1);
  await h.run();
  assert.equal(h.posts,1);
});

test('cumulative turnover is based on reserved quantities and canary lifetime cap',()=>{
  const orders=Array.from({length:3},()=>({stage:'canary',trade_day:'2026-03-10',qty:'0.08',price:'100'}));
  assert.equal(budgetFor(orders,'canary','2026-03-11',500,DEFAULT_LIMITS),0);
  assert.equal(budgetFor(orders,'full','2026-03-10',500,{...DEFAULT_LIMITS,turnover:.05}),1);
});

test('transport requires autonomous gate and exact payload and never uses a live URL',async()=>{
  const order={symbol:'AAPL',side:'buy',qty:'0.09',limit_price:'100.00',type:'limit',
    time_in_force:'day',extended_hours:false,client_order_id:idFor(key,'2026-03-09','AAPL')};
  let posts=0, deny=true, mutate=false;
  const fetcher=async(url,request)=>{
    if(url.endsWith('/rpc/auto_v1_authorize'))
      return Response.json(deny?null:{order:{...order,qty:mutate?'1':order.qty},valid_until:new Date(Date.now()+4000)});
    assert.equal(url,'https://paper-api.alpaca.markets/v2/orders');
    assert.equal(request.method,'POST');
    posts++;
    return Response.json({status:'accepted'});
  };
  const config={...env,ALPACA_API_KEY:'synthetic',ALPACA_SECRET_KEY:'synthetic',
    SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_synthetic'};
  const args={p_account:key,p_owner:'mock-worker'};
  const io=transport(config,fetcher);
  assert.deepEqual(await io.submitAutonomous(order,args,{}),{denied:true});
  deny=false; mutate=true;
  await assert.rejects(io.submitAutonomous(order,args,{}),/reservation/);
  mutate=false;
  assert.equal((await io.submitAutonomous(order,args,{})).remote.status,'accepted');
  assert.equal(posts,1);
  assert.throws(()=>transport({...config,ALPACA_BASE_URL:'https://api.alpaca.markets'},fetcher),/configuration/);
  await assert.rejects(transport({...config,AUTO_PAPER_ACK:''},fetcher).submitAutonomous(order,args,{}),/prerequisites/);
});

test('autonomous endpoint rejects non-GET and unauthenticated requests before I/O',async()=>{
  for(const [method,expected] of [['POST',405],['GET',401]]) {
    const res={setHeader(){},end(body){this.body=body;}};
    await api({method,headers:{}},res);
    assert.equal(res.statusCode,expected);
    assert.equal(JSON.parse(res.body).ok,false);
  }
});

test('reconciliation rejects mismatched IDs, regressing fills and inaccurate terminal fills',()=>{
  const order={id:'mock',symbol:'AAPL',side:'buy',qty:1,price:100,fill_qty:.5};
  const broker={id:'broker',client_order_id:'mock',symbol:'AAPL',side:'buy',qty:'1',type:'limit',limit_price:'100',
    time_in_force:'day',extended_hours:false,status:'partially_filled',filled_qty:'.6',filled_avg_price:'99'};
  assert.throws(()=>validateRemote(order,{...broker,filled_qty:'0.4'}));
  assert.throws(()=>validateRemote(order,{...broker,client_order_id:'wrong'}));
  assert.throws(()=>validateRemote(order,{...broker,status:'filled',filled_qty:'0.8'}));
  assert.equal(validateRemote(order,{...broker,filled_qty:'0.6'}).fill,.6);
});

test('after reset, an unresolved reduction still blocks a buy, even when its asset is untradeable',async()=>{
  const h=harness();
  await h.run();
  const first=h.orders[0];
  h.fill('filled');
  await h.run();
  h.now=new Date('2026-03-11T14:00:00Z');
  h.history=fixture('2026-03-10');
  // Simulate a later monthly decision with a different basket on the next signal.
  h.state.strategy.plan.signalDate='2025-12-01';
  const excluded=first.symbol;
  h.history.prices[excluded]=Array(253).fill(100);
  h.fractionable=false;
  await h.run();
  assert.equal(h.posts,1);
  assert.ok(h.state.proposed.some(p=>p.side==='sell'&&p.symbol===excluded));
  assert.ok(h.state.proposed.some(p=>p.side==='buy'));
  assert.ok(h.state.rebalance.skipped.some(p=>p.symbol===excluded&&p.reason==='asset unavailable'));
  h.fractionable=true;
  await h.run();
  assert.equal(h.posts,2);
  assert.equal(h.orders.at(-1).side,'sell');
});

test('post-close observations and risk statistics require completed reconciled sessions',async()=>{
  const {observations}=require('../lib/autonomous_performance');
  const h=harness({marketOpen:false,now:new Date('2026-03-10T20:45:00Z')});
  await h.run();
  assert.equal(h.state.dailyMark.day,'2026-03-10');
  assert.equal(h.posts,0);
  const small=observations([{mark:h.state.dailyMark}]);
  assert.equal(small.sharpe,null);
  assert.equal(small.volatility,null);
  const rows=Array.from({length:60},(_,i)=>({mark:{...h.state.dailyMark,
    dailyReturn:i%2===0?.002:-.001,regime:i<15?'bear':'bull'}}));
  const stats=observations(rows);
  assert.ok(stats.sharpe>0&&stats.sortino>0&&stats.volatility>0);
  assert.equal(stats.byRegime.bear.count,15);
});
