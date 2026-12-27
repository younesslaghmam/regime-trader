const test=require('node:test');
const assert=require('node:assert/strict');
const {review,basketVol}=require('../lib/daily_risk');
const {candidates,notifyState}=require('../lib/engine_alerts');
const plan={signalDate:'2026-12-24',regime:'bull',weights:Object.fromEntries(['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','ORCL'].map(s=>[s,.08]))};
const series=(drift=.001,noise=.0001)=>Array.from({length:253},(_,i)=>100*Math.exp(i*drift+noise*Math.sin(i)));
const prices=(spy=series(),stock=series())=>({SPY:spy,...Object.fromEntries(Object.keys(plan.weights).map(s=>[s,stock]))});
const at=(signalDate='2026-12-28')=>({signalDate,now:new Date(signalDate+'T23:00:00Z')});
const run=(p,prior=null,options={})=>review({plan,prior,prices:p,...at(),...options});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+' != '+b);
test('bear regime proportionally reduces existing basket to 30%, no new names',()=>{
 const d=run(prices(series(-.001)));
 assert.equal(d.regime,'bear');near(d.gross,.3);near(d.baseGross,.64);
 assert.ok(d.reduced&&d.regimeChanged);
 assert.deepEqual(Object.keys(d.weights),Object.keys(plan.weights));
 for(const w of Object.values(d.weights))near(w,.3/8);
});
test('high actual target-basket volatility cuts gross below the regime cap',()=>{
 const d=run(prices(series(),series(.001,.08)));
 assert.equal(d.regime,'bull');assert.ok(d.volatility>.09/.64);near(d.gross,.09/d.volatility);
 near(basketVol(plan.weights,prices(series(),series(.001,.08))),d.volatility);
});
test('crash cuts advisory exposure to zero even with missing stock bars',()=>{
 const spy=series();spy[252]*=.8;
 const d=run({SPY:spy});
 assert.equal(d.regime,'crash');assert.equal(d.gross,0);assert.deepEqual(d.weights,{});
});
test('recovery cannot add risk until a new monthly baseline',()=>{
 const d=run(prices(series(-.001))),recovery=run(prices(),d,at('2026-12-29'));
 near(recovery.gross,.3);assert.equal(recovery.regime,'bull');assert.equal(recovery.reduced,false);
 const spy=series();spy[252]*=.8;
 const crash=run({SPY:spy},recovery,at('2026-12-30'));
 const stillCash=run(prices(),crash,at('2026-12-31'));
 assert.equal(stillCash.gross,0);
 const fresh=run(prices(),stillCash,{...at('2027-01-27'),plan:{...plan,signalDate:'2027-01-27'}});
 near(fresh.gross,.64);
});
test('missing selected bars, invalid weights and backward signal fail closed',()=>{
 assert.throws(()=>run({SPY:series()}),/Missing target basket/);
 assert.throws(()=>run(prices(),null,{...at('2026-12-23')}),/Invalid monthly plan/);
 const first=run(prices());
 assert.throws(()=>run(prices(),{...first,weights:{AAPL:.1}}),/Invalid persisted/);
 assert.throws(()=>run(prices(),{...first,signalDate:'2026-12-29'}),/Invalid persisted/);
});
test('daily risk notifications are deduplicated and never label reductions as fills',async()=>{
 const state={status:'shadow_ready',plan,dailyRisk:run(prices(series(-.001))),orders:[]};
 const events=candidates(state,'shadow');
 assert.equal(events.length,2);
 assert.match(events[0].text,/30\.00%/);
 assert.match(events[1].text,/No actual orders or liquidation/);
 let sends=0;
 const send=async()=>{sends++};
 await notifyState({state,mode:'shadow',save:async()=>{},send});
 await notifyState({state,mode:'shadow',save:async()=>{},send});
 assert.equal(sends,1);
 assert.ok(!candidates(state,'paper').some(e=>e.text.includes('daily risk review')));
 assert.ok(!candidates({...state,status:'data_error',errorSince:'t'},'shadow').some(e=>e.text.includes('daily risk review')));
});
