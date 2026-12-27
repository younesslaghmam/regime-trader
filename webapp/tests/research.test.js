const test=require('node:test');
const assert=require('node:assert/strict');
const {VERSION,UNIVERSE,NAMES,signals,initial,step}=require('../lib/research_model');
const {sessionIndex,collect}=require('../lib/research_store');
const {panel}=require('../lib/research_panel');
const handler=require('../api/research');
const priceSeries=()=>Object.fromEntries([...UNIVERSE,'SPY'].map((s,i)=>[s,Array.from({length:253},(_,j)=>100+j*(.08+i*.001)+Math.sin(j*.7+i)*.3)]));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' != '+b);
test('frozen strategy allocations match adaptive gross and enforce cap',()=>{
 const d=signals(priceSeries()),t=d.targets;
 assert.equal(d.regime,'bull');
 assert.equal(d.eligible.length,UNIVERSE.length);
 assert.equal(Object.keys(t[NAMES[0]]).length,10);
 assert.ok(Object.values(t[NAMES[0]]).every(w=>w<=.1));
 near(Object.values(t[NAMES[0]]).reduce((a,b)=>a+b,0),t[NAMES[3]].SPY);
 near(t[NAMES[1]].SPY,.8);near(t[NAMES[2]].SPY,.5);near(t.buy_hold.SPY,1);
});
test('ten independent books signal first and execute only at following close with fees',()=>{
 const prices=priceSeries(),a=step(null,prices,0);
 assert.equal(a.book.length,10);
 assert.ok(a.book.every(p=>p.equity===500&&p.cash===500&&!p.executed&&p.pending!==null));
 const b=step(a.book,prices,1);
 for(const cost of [10,25]){
  const p=b.book.find(p=>p.name==='buy_hold'&&p.bps===cost);
  near(p.equity,500/(1+cost/10000));near(p.cash,0);near(p.fees,500-p.equity);
  assert.equal(p.pending,null);assert.equal(p.executed,true);
 }
 assert.equal(b.decision,null);
 assert.ok(b.book.every(p=>p.cash>=0&&p.exposure<=1+1e-10));
});
test('daily drawdown breach queues next-close liquidation; buy and hold does not halt',()=>{
 const a=step(null,priceSeries(),0),b=step(a.book,priceSeries(),1);
 const drop=Object.fromEntries([...UNIVERSE,'SPY'].map(s=>[s,[100,70]]));
 const c=step(b.book,drop,2);
 const p=c.book.find(p=>p.name===NAMES[2]&&p.bps===10);
 assert.equal(p.halted,true);assert.deepEqual(p.pending,{});assert.ok(p.exposure>0);
 const d=step(c.book,Object.fromEntries([...UNIVERSE,'SPY'].map(s=>[s,[70,60]])),3);
 const q=d.book.find(p=>p.name===NAMES[2]&&p.bps===10);
 assert.equal(q.halted,true);near(q.exposure,0);assert.ok(q.equity<p.equity);
 assert.ok(d.book.filter(p=>p.name==='buy_hold').every(p=>!p.halted&&p.exposure>.99));
});
test('cadence counts 21 completed sessions and never rebalances buy hold',()=>{
 const a=step(null,priceSeries(),0),b=step(a.book,priceSeries(),1);
 assert.equal(step(b.book,priceSeries(),20).decision,null);
 const c=step(b.book,priceSeries(),21);
 assert.ok(c.decision);assert.ok(c.book.filter(p=>p.name==='buy_hold').every(p=>p.pending===null));
});
test('missing held or pending prices fail rather than invent returns',()=>{
 const a=step(null,priceSeries(),0),b=step(a.book,priceSeries(),1);
 assert.throws(()=>step(a.book,{},1),/Invalid execution target/);
 assert.throws(()=>step(b.book,{SPY:[100,101]},2),/Missing held price/);
});
test('session sequence rejects late start and gaps, deduplicates same date',()=>{
 const dates=['2026-12-24','2026-12-28','2026-12-29','2026-12-30'];
 assert.equal(sessionIndex(dates,dates[1],null),0);
 assert.equal(sessionIndex(dates,dates[2],{session_date:dates[1],session_index:0}),1);
 assert.equal(sessionIndex(dates,dates[2],{session_date:dates[2],session_index:1}),null);
 assert.throws(()=>sessionIndex(dates,dates[2],null),/Missed first/);
 assert.throws(()=>sessionIndex(dates,dates[3],{session_date:dates[1],session_index:0}),/gap/);
});
const env={ALPACA_API_KEY:'fake',ALPACA_SECRET_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_fake'};
const at=()=>new Date('2026-12-28T22:00:00Z');
test('collector records first timely signal with read-only Alpaca and append-only database',async()=>{
 const days=[];for(let i=0;days.length<253;i++){const d=new Date(Date.parse('2026-12-28T12:00:00Z')-i*86400000);if(d.getUTCDay()!==0&&d.getUTCDay()!==6)days.unshift(d.toISOString().slice(0,10));}
 const prices=priceSeries(),calls=[];
 const fetcher=async(url,o)=>{
  calls.push([url,o]);assert.equal(o.redirect,'error');let result;
  if(url.startsWith('https://paper-api.alpaca.markets/v2/calendar?'))result=days.map(date=>({date,close:'16:00'}));
  else if(url.startsWith('https://data.alpaca.markets/v2/stocks/bars?'))result={bars:Object.fromEntries(Object.entries(prices).map(([s,a])=>[s,days.map((d,i)=>({t:d+'T05:00:00Z',c:a[i]}))]))};
  else if(url.startsWith('https://example.supabase.co/rest/v1/virtual_research_daily?'))result=o.method==='GET'?[]:[{}];
  else throw Error('Forbidden endpoint');
  return {ok:true,status:200,json:async()=>result};
 };
 const r=await collect(env,fetcher,at);assert.equal(r.stored,true);
 assert.equal(calls.length,4);assert.ok(calls.slice(0,3).every(([,o])=>o.method==='GET'));
 assert.match(calls[2][0],/adjustment=all/);
 const [url,o]=calls[3];assert.match(url,/on_conflict=version,session_date/);assert.match(o.headers.Prefer,/ignore-duplicates/);
 const row=JSON.parse(o.body);assert.equal(row.version,VERSION);assert.equal(row.session_index,0);
 assert.equal(row.audit.dates.length,253);assert.ok(row.book.every(p=>p.equity===500&&p.pending!==null));
});
test('collector skips weekend and rejects live endpoint before fetching',async()=>{
 const reject=async()=>{throw Error('must not fetch')};
 assert.equal((await collect(env,reject,()=>new Date('2026-12-27T22:00:00Z'))).stored,false);
 await assert.rejects(collect({...env,ALPACA_BASE_URL:'https://api.alpaca.markets'},reject,at),/Paper configuration/);
});
test('research endpoint rejects unauthenticated calls and panel identifies simulation',async()=>{
 const res={setHeader(){},end(s){this.body=s}};
 await handler({method:'GET',headers:{}},res);assert.equal(res.statusCode,401);
 assert.match(panel(null),/Waiting for the first/);
 assert.match(panel({session_date:'2026-12-28',session_index:0,book:initial()}),/no broker orders/);
 assert.match(panel(null,true),/unavailable/);
});
