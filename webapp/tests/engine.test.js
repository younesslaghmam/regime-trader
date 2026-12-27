const test=require('node:test');
const assert=require('node:assert/strict');
const {UNIVERSE,regime,target,nyDate}=require('../lib/engine_strategy');
const {transport,hashAccount,clientId}=require('../lib/engine_transport');
const {empty,riskCheck,matchesOwned,applyOrder,makeOrder,runEngine}=require('../lib/engine');
const {enginePanel}=require('../lib/engine_panel');
const account={id:'synthetic-paper',status:'ACTIVE',trading_blocked:false,equity:'500',cash:'500',buying_power:'500'};
const key=hashAccount(account.id);
const creds={ALPACA_API_KEY:'fake',ALPACA_SECRET_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_fake'};
const env={...creds,ENGINE_MODE:'paper',ENGINE_ACCOUNT_KEY:key,ENGINE_PAPER_ACK:'I_ACCEPT_PAPER_ONLY',ENGINE_PILOT_ACK:'I_ACCEPT_ONE_PAPER_ROUND_TRIP'};
function series(drift=.001){return Array.from({length:253},(_,i)=>100*Math.exp(i*drift+.005*Math.sin(i)));}
function history(){return {prices:{SPY:series(),...Object.fromEntries(UNIVERSE.map((s,i)=>[s,series(.001+i*.00001)]))},
 sessions:Array.from({length:253},(_,i)=>new Date(Date.parse('2026-12-24T12:00:00Z')-(252-i)*86400000).toISOString().slice(0,10)),signalDate:'2026-12-24'};}
function plan(now){return {signalDate:'2026-12-24',tradeDate:nyDate(now),regime:'bull',eligible:63,
 weights:{AAPL:.08},symbols:['AAPL'],done:[],complete:false};}
function fake(initial={},options={}){
 let state=structuredClone(initial),posts=0,cancels=0,saves=[];
 const now=new Date();
 const base=async path=>{
   if(path==='/v2/account')return {...account};
   if(path==='/v2/clock')return {is_open:true,next_close:new Date(Date.now()+3600000).toISOString()};
   if(path==='/v2/positions'||path.startsWith('/v2/orders?'))return [];
   if(path.startsWith('/v2/assets/'))return {status:'active',tradable:true,fractionable:true};
   if(path.startsWith('/v2/orders:'))return options.remote??null;
   throw Error('Unexpected '+path);
 };
 const io={
  get:options.get||base,
  control:async()=>({stopped:options.stopped===true}),
  cancel:async()=>{cancels++;if(options.cancelFail)throw Error('uncertain');},
  data:async()=>({quotes:{AAPL:{bp:99.99,ap:100,t:new Date().toISOString()}}}),
  rpc:async(name,args)=>{
   if(name==='engine_claim')return options.busy?null:{state:structuredClone(state),armed:options.armed!==false};
   if(name==='engine_save'){state=structuredClone(args.p_state);saves.push(state);return true;}
   if(name==='engine_release')return true;
   if(name==='engine_can_pilot_submit')return !options.denied&&!(options.stopAfterIntent&&args.p_intent);
   if(name==='engine_can_cancel')return !options.cancelDenied;
   throw Error('bad RPC');
  },
  submit:async order=>{
   posts++;
   assert.equal(state.orders.at(-1).phase,'submitting','intent must be saved before POST');
   assert.equal(state.orders.at(-1).id,order.client_order_id);
   if(options.fail)throw Error('timeout after POST');
   return {id:options.brokerId||'broker1',client_order_id:order.client_order_id,symbol:order.symbol,side:order.side,
     qty:order.qty,filled_qty:'0',filled_avg_price:null,status:'accepted'};
  }
 };
 return {io,now,get state(){return state;},get posts(){return posts;},get cancels(){return cancels;},saves};
}
test('trend rules and bounded V2.2-derived allocation',()=>{
 assert.equal(regime(series()),'bull');
 assert.equal(regime(series(-.001)),'bear');
 const a=series();a[252]*=.8;assert.equal(regime(a),'crash');
 const t=target(history().prices);
 assert.equal(t.regime,'bull');assert.equal(Object.keys(t.weights).length,10);
 assert.ok(Object.values(t.weights).every(w=>w>0&&w<=.1));
 assert.ok(Object.values(t.weights).reduce((a,b)=>a+b,0)<=.800000001);
});
test('missing anchor or insufficient universe rejected',()=>{
 assert.throws(()=>target({SPY:series()}));
 assert.throws(()=>target({SPY:[1,2]}));
});
test('persistent drawdown halt survives equity recovery',()=>{
 const s=empty(),now=new Date('2026-12-28T15:00:00Z');
 riskCheck(s,account,now);
 riskCheck(s,{...account,equity:'445'},new Date('2026-12-29T15:00:00Z'));
 assert.equal(s.halted,true);
 riskCheck(s,account,new Date('2026-12-30T15:00:00Z'));
 assert.equal(s.halted,true);
});
test('client ID deterministic and account scoped',()=>{
 assert.equal(clientId(key,'2026-12-24','AAPL','buy'),clientId(key,'2026-12-24','AAPL','buy'));
 assert.notEqual(clientId(key,'2026-12-24','AAPL','buy'),clientId(key,'2026-12-24','AAPL','sell'));
 assert.match(clientId(key,'2026-12-24','AAPL','buy'),/^rt-[a-f0-9]{32}$/);
});
test('limit order uses fresh quote and enforces cash buffer',()=>{
 const now=new Date();
 const args={sym:'AAPL',weight:.08,account,quote:{bp:99.99,ap:100,t:now.toISOString()},accountKey:key,signalDate:'2026-12-24',now,gross:0};
 const o=makeOrder(args);
 assert.equal(o.type,'limit');assert.equal(o.extended_hours,false);
 assert.ok(Number(o.qty)*Number(o.limit_price)<=40);
 assert.throws(()=>makeOrder({...args,account:{...account,cash:'10'}}));
 assert.throws(()=>makeOrder({...args,quote:{...args.quote,t:'2020-01-01T00:00:00Z'}}));
});
test('cumulative partial fill is not double counted; terminal incomplete latches',()=>{
 const s=empty(),intent={id:'test',symbol:'AAPL',side:'buy',qty:'1',phase:'submitting',filledQty:0};
 s.orders=[intent];
 const r={id:'b',client_order_id:'test',symbol:'AAPL',side:'buy',qty:'1',filled_qty:'.4',status:'partially_filled'};
 applyOrder(s,intent,r);applyOrder(s,intent,r);
 assert.equal(matchesOwned(s,{AAPL:{qty:.4}}),true);
 assert.equal(matchesOwned(s,{AAPL:{qty:.8}}),false);
 applyOrder(s,intent,{...r,status:'canceled'});
 assert.equal(s.halted,true);
});
test('shadow computes target and never submits',async()=>{
 const f=fake();
 const result=await runEngine({io:f.io,env:creds,now:new Date('2026-12-28T15:00:00Z'),history:async()=>history()});
 assert.equal(result.ok,true);assert.equal(f.state.status,'shadow_ready');
 assert.equal(f.posts,0);assert.equal(f.state.orders.length,0);
 assert.equal(f.state.plan.regime,'bull');
});
test('busy lease skips all broker writes',async()=>{
 const f=fake({}, {busy:true});
 assert.equal((await runEngine({io:f.io,env,now:f.now})).skipped,'lease held');
 assert.equal(f.posts,0);
});
test('unarmed paper account cannot submit',async()=>{
 const f=fake({}, {armed:false});
 await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
 assert.equal(f.state.status,'disarmed');assert.equal(f.posts,0);
});
test('persist intent before POST and reconcile without a duplicate',async()=>{
 const now=new Date(),s={...empty(),started:now.toISOString(),plan:plan(now)};
 const f=fake(s);
 await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
 assert.equal(f.posts,1);assert.equal(f.state.orders[0].phase,'accepted');
 const i=f.state.orders[0];
 const g=fake(f.state,{remote:{id:'broker1',client_order_id:i.id,symbol:i.symbol,side:i.side,qty:i.qty,filled_qty:i.qty,filled_avg_price:'100',status:'filled'}});
 await runEngine({io:g.io,env,now:g.now});
 assert.equal(g.posts,0);assert.equal(g.state.orders[0].phase,'filled');
});
test('ambiguous submission never auto-retries',async()=>{
 const now=new Date(),s={...empty(),started:now.toISOString(),plan:plan(now)};
 const f=fake(s,{fail:true});
 await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
 assert.equal(f.posts,1);assert.equal(f.state.halted,true);
 assert.equal(f.state.orders[0].phase,'submitting');
 const g=fake(f.state);
 await runEngine({io:g.io,env,now:g.now});
 assert.equal(g.posts,0);assert.equal(g.state.halted,true);
});
test('transport refuses real endpoint and disarmed submission',()=>{
 assert.throws(()=>transport({...creds,ALPACA_BASE_URL:'https://api.alpaca.markets'}));
 const io=transport(creds,async()=>{throw Error('no network expected');});
 assert.throws(()=>io.submit({}, {armed:true,account:key}),/not armed/);
 assert.throws(()=>io.get('/v2/orders/anything'),/not permitted/);
});
test('dashboard panel escapes broker content and labels stop limits',()=>{
 const html=enginePanel([{mode:'shadow',armed:false,state:{status:'<script>',orders:[],risk:{},plan:{weights:{}}}}]);
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('<script>'));
 assert.ok(html.includes('does not liquidate'));
});

test('independent emergency stop blocks new paper intents',async()=>{
 const now=new Date(),f=fake({...empty(),started:now.toISOString(),plan:plan(now)},{stopped:true});
 await runEngine({io:f.io,env,now:f.now});
 assert.equal(f.posts,0);assert.equal(f.state.halted,true);
 assert.match(f.state.reason,/Emergency stop/);
 assert.equal(f.state.orders.length,0);
});
test('stop raised after durable intent prevents POST',async()=>{
 const now=new Date(),f=fake({...empty(),started:now.toISOString(),plan:plan(now)},{stopAfterIntent:true});
 await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
 assert.equal(f.posts,0);assert.equal(f.state.halted,true);
 assert.equal(f.state.orders[0].phase,'not_submitted');
});
function pendingFixture(){
 const id=clientId(key,'2026-12-24','AAPL','buy');
 const brokerId='12345678-1234-1234-1234-123456789abc';
 const order={id,symbol:'AAPL',side:'buy',qty:'1',phase:'accepted',filledQty:0,brokerId};
 return {state:{...empty(),orders:[order]},remote:{id:brokerId,client_order_id:id,symbol:'AAPL',side:'buy',qty:'1',filled_qty:'.2',status:'partially_filled'}};
}
test('emergency stop reconciles and requests cancellation of its verified open intent once',async()=>{
 const {state,remote}=pendingFixture(),f=fake(state,{remote,stopped:true});
 await runEngine({io:f.io,env,now:f.now});
 assert.equal(f.cancels,1);assert.equal(f.posts,0);assert.equal(f.state.halted,true);
 assert.equal(f.state.orders[0].filledQty,.2);
 assert.equal(f.state.orders[0].cancelOutcome,'requested_not_confirmed');
 const g=fake(f.state,{remote,stopped:true});
 await runEngine({io:g.io,env,now:g.now});
 assert.equal(g.cancels,0);assert.equal(g.posts,0);
});
test('uncertain cancellation is not treated as canceled or automatically resent',async()=>{
 const {state,remote}=pendingFixture(),f=fake(state,{remote,stopped:true,cancelFail:true});
 await runEngine({io:f.io,env,now:f.now});
 assert.equal(f.cancels,1);assert.equal(f.state.orders[0].phase,'partially_filled');
 assert.equal(f.state.orders[0].cancelOutcome,'uncertain_verify_broker');
 const g=fake(f.state,{remote,stopped:true});
 await runEngine({io:g.io,env,now:g.now});
 assert.equal(g.cancels,0);
});
test('cancellation denied without database authorization',async()=>{
 const {state,remote}=pendingFixture(),f=fake(state,{remote,stopped:true,cancelDenied:true});
 await runEngine({io:f.io,env,now:f.now});
 assert.equal(f.cancels,0);assert.equal(f.state.orders[0].cancelOutcome,'authorization_denied');
});
test('shadow transport cannot cancel even if passed an authorized flag',()=>{
 const io=transport(creds,async()=>{throw Error('no network expected');});
 assert.throws(()=>io.cancel('12345678-1234-1234-1234-123456789abc',{authorized:true,account:key}),/not authorized/);
});
test('authorized paper cancellation sends DELETE only to exact paper host and accepts 204',async()=>{
 const brokerId='12345678-1234-1234-1234-123456789abc';
 let count=0;
 const io=transport(env,async(url,o)=>{count++;assert.equal(url,'https://paper-api.alpaca.markets/v2/orders/'+brokerId);assert.equal(o.method,'DELETE');assert.equal(o.redirect,'error');return {ok:true,status:204};});
 assert.throws(()=>io.cancel(brokerId,{authorized:false,account:key}));
 await io.cancel(brokerId,{authorized:true,account:key});
 assert.equal(count,1);
});

test('shadow upgrades legacy monthly plan then reassesses next day without reselecting',async()=>{
 const h=history(),now=new Date('2026-12-28T15:00:00Z');
 const legacy={...empty(),plan:{...plan(now),complete:true},lastRebalance:'2026-12-24',checkedDay:'2026-12-28',status:'shadow_ready'};
 const f=fake(legacy);
 let calls=0;
 const hist=async()=>{calls++;return h};
 await runEngine({io:f.io,env:creds,now,history:hist});
 assert.equal(f.state.dailyRisk.signalDate,'2026-12-24');assert.equal(calls,1);
 await runEngine({io:f.io,env:creds,now,history:hist});
 assert.equal(calls,1);
 const next={...h,sessions:[...h.sessions,'2026-12-28'],signalDate:'2026-12-28',prices:{...h.prices,SPY:series()}};
 next.prices.SPY[252]*=.8;
 await runEngine({io:f.io,env:creds,now:new Date('2026-12-29T15:00:00Z'),history:async()=>next});
 assert.equal(f.state.dailyRisk.regime,'crash');
 assert.equal(f.state.dailyRisk.gross,0);
 assert.deepEqual(f.state.plan.weights,legacy.plan.weights);
 assert.equal(f.state.lastRebalance,'2026-12-24');
 assert.equal(f.posts,0);assert.equal(f.cancels,0);
});
test('daily review data error retains previous advisory target and retries',async()=>{
 const now=new Date('2026-12-28T15:00:00Z'),f=fake();
 await runEngine({io:f.io,env:creds,now,history:async()=>history()});
 const previous=structuredClone(f.state.dailyRisk);
 const nextDay=new Date('2026-12-29T15:00:00Z');
 const invalid={...history(),sessions:[...history().sessions,'2026-12-28'],signalDate:'2026-12-28',prices:{SPY:series()}};
 assert.equal((await runEngine({io:f.io,env:creds,now:nextDay,history:async()=>invalid})).ok,false);
 assert.equal(f.state.status,'data_error');assert.deepEqual(f.state.dailyRisk,previous);
 const valid={...invalid,prices:history().prices};
 assert.equal((await runEngine({io:f.io,env:creds,now:nextDay,history:async()=>valid})).ok,true);
 assert.equal(f.state.dailyRisk.signalDate,'2026-12-28');assert.equal(f.posts,0);
});
test('regular 21-session shadow rebalance resets prior zero advisory target',async()=>{
 const now=new Date('2026-12-28T15:00:00Z'),f=fake();
 await runEngine({io:f.io,env:creds,now,history:async()=>history()});
 const s=f.state;s.dailyRisk.weights={};s.dailyRisk.gross=0;
 const g=fake(s);
 const sessions=[...history().sessions,...Array.from({length:21},(_,i)=>new Date(Date.parse('2026-12-25T12:00:00Z')+i*86400000).toISOString().slice(0,10))];
 await runEngine({io:g.io,env:creds,now:new Date('2027-01-15T15:00:00Z'),history:async()=>({...history(),sessions,signalDate:sessions.at(-1)})});
 assert.equal(g.state.lastRebalance,sessions.at(-1));
 assert.equal(g.state.dailyRisk.baselineSignal,sessions.at(-1));assert.ok(g.state.dailyRisk.gross>0);
 assert.equal(g.posts,0);
});

test('armed scheduled paper ticks cannot open orders; manual ack still required',async()=>{
 const f=fake();
 await runEngine({io:f.io,env,now:f.now});
 assert.equal(f.state.status,'pilot_waiting');assert.equal(f.posts,0);
 await runEngine({io:f.io,env:{...env,ENGINE_PILOT_ACK:undefined},now:f.now,pilotAction:'buy'});
 assert.equal(f.state.status,'disarmed');assert.equal(f.posts,0);
});
test('pilot buy and separately approved sell reconcile one bounded round trip',async()=>{
 const f=fake();await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
 assert.equal(f.posts,1);const buy=f.state.orders[0];
 assert.equal(buy.pilot,true);assert.equal(buy.symbol,'AAPL');assert.equal(buy.side,'buy');
 assert.ok(Number(buy.qty)*Number(buy.limitPrice)<=10);
 const filled={id:'broker1',client_order_id:buy.id,symbol:buy.symbol,side:'buy',qty:buy.qty,filled_qty:buy.qty,filled_avg_price:'100',status:'filled'};
 const g=fake(f.state,{remote:filled});
 await runEngine({io:g.io,env,now:g.now,pilotAction:'buy'});
 assert.equal(g.posts,0);assert.equal(g.state.orders[0].phase,'filled');
 const qty=Number(buy.qty),pos=[{symbol:'AAPL',side:'long',qty:buy.qty,market_value:String(qty*100)}];
 const get=async path=>{
  if(path==='/v2/account')return {...account,cash:String(500-qty*100),buying_power:String(500-qty*100)};
  if(path==='/v2/positions')return pos;
  if(path==='/v2/clock')return {is_open:true,next_close:new Date(Date.now()+3600000).toISOString()};
  if(path.startsWith('/v2/orders?'))return [];
  if(path.startsWith('/v2/assets/'))return {status:'active',tradable:true,fractionable:true};
  throw Error('Unexpected '+path);
 };
 const h=fake(g.state,{get,brokerId:'broker2'});
 await runEngine({io:h.io,env,now:h.now});
 assert.equal(h.state.status,'pilot_buy_reconciled');assert.equal(h.posts,0);
 await runEngine({io:h.io,env,now:h.now,pilotAction:'buy'});
 assert.equal(h.posts,0);
 await runEngine({io:h.io,env,now:h.now,pilotAction:'sell'});
 assert.equal(h.posts,1);const sell=h.state.orders[1];
 assert.equal(sell.side,'sell');assert.equal(sell.qty,buy.qty);
 const j=fake(h.state,{remote:{id:'broker2',client_order_id:sell.id,symbol:'AAPL',side:'sell',qty:sell.qty,filled_qty:sell.qty,filled_avg_price:'100',status:'filled'}});
 await runEngine({io:j.io,env,now:j.now});
 assert.equal(j.posts,0);
 await runEngine({io:j.io,env,now:j.now});
 assert.equal(j.state.status,'pilot_complete');
 await runEngine({io:j.io,env,now:j.now,pilotAction:'buy'});
 assert.equal(j.posts,0);assert.equal(j.state.orders.length,2);
});
test('manual buy is refused on closed market or non-dedicated account',async()=>{
 for(const option of ['closed','funded']){
  const f=fake({}, {get:async path=>{
   if(path==='/v2/account')return option==='funded'?{...account,equity:'501',cash:'501'}:account;
   if(path==='/v2/clock')return {is_open:option!=='closed',next_close:new Date(Date.now()+3600000).toISOString()};
   if(path==='/v2/positions'||path.startsWith('/v2/orders?'))return [];
   throw Error('unexpected network');
  }});
  await runEngine({io:f.io,env,now:f.now,pilotAction:'buy'});
  assert.equal(f.posts,0);assert.equal(f.state.orders.length,0);
 }
});
test('out-of-limit pilot fill latches for review',()=>{
 const s=empty(),intent={id:'test',symbol:'AAPL',side:'buy',qty:'.1',limitPrice:'100.00',pilot:true,phase:'submitting',filledQty:0};
 s.orders=[intent];applyOrder(s,intent,{id:'b',client_order_id:'test',symbol:'AAPL',side:'buy',qty:'.1',filled_qty:'.1',filled_avg_price:'101',status:'filled'});
 assert.equal(s.halted,true);assert.match(s.reason,/violates approved bounds/);
});
