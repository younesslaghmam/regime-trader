const test=require('node:test');
const assert=require('node:assert/strict');
const {recordPerformance,performanceHistory,compare}=require('../lib/performance');
const {panel}=require('../lib/performance_panel');
const env={ALPACA_API_KEY:'fake',ALPACA_SECRET_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_fake'};
const key='a'.repeat(64);
const sample=(overrides={})=>({account_key:key,observed_at:'2026-12-28T22:00:00Z',equity:500,cash:500,market_open:false,...overrides});
function mock({calendar=[{date:'2026-12-28',close:'16:00'}],prior=[],barDate='2026-12-28T05:00:00Z',close=600,insert=[{}]}={}){
 const calls=[];
 const fetcher=async(url,o)=>{
  calls.push([url,o]);assert.equal(o.redirect,'error');
  let body;
  if(url.startsWith('https://paper-api.alpaca.markets/v2/calendar?'))body=calendar;
  else if(url.startsWith('https://data.alpaca.markets/v2/stocks/bars?'))body={bars:{SPY:[{t:barDate,c:close}]}};
  else if(url.startsWith('https://example.supabase.co/rest/v1/paper_performance?'))body=o.method==='POST'?insert:prior;
  else throw Error('Unexpected endpoint');
  return {ok:true,status:200,json:async()=>body};
 };
 return {fetcher,calls};
}
test('performance skips weekend, pre-start date and open market without calls',async()=>{
 for(const s of [sample({observed_at:'2026-12-27T22:00:00Z'}),sample({market_open:true}),sample({observed_at:'2026-12-24T22:00:00Z'})]){
  assert.equal((await recordPerformance(s,env,async()=>{throw Error('unexpected network')})).stored,false);
 }
});
test('post-close paired observation uses only broker GETs and deduplicated database insert',async()=>{
 const m=mock();
 assert.equal((await recordPerformance(sample(),env,m.fetcher)).stored,true);
 assert.equal(m.calls.length,4);
 assert.ok(m.calls.slice(0,3).every(([,o])=>o.method==='GET'));
 assert.match(m.calls[2][0],/feed=iex/);
 const [url,o]=m.calls[3];assert.match(url,/on_conflict=account_key,session_date/);
 assert.equal(o.method,'POST');assert.match(o.headers.Prefer,/ignore-duplicates/);
 assert.deepEqual(JSON.parse(o.body),{account_key:key,session_date:'2026-12-28',observed_at:'2026-12-28T22:00:00Z',equity:500,cash:500,spy_close:600});
});
test('existing session is not rewritten or fetched again',async()=>{
 const m=mock({prior:[{session_date:'2026-12-28'}]});
 assert.equal((await recordPerformance(sample(),env,m.fetcher)).stored,false);
 assert.equal(m.calls.length,2);
});
test('holiday and late observation are not backfilled',async()=>{
 const m=mock({calendar:[]});assert.equal((await recordPerformance(sample(),env,m.fetcher)).stored,false);
 const late=mock();assert.equal((await recordPerformance(sample({observed_at:'2026-12-29T00:00:00Z'}),env,late.fetcher)).stored,false);
 assert.equal(late.calls.length,1);
});
test('early close supported using calendar, not hardcoded closing hour',async()=>{
 const m=mock({calendar:[{date:'2026-12-28',close:'13:00'}]});
 assert.equal((await recordPerformance(sample({observed_at:'2026-12-28T19:00:00Z'}),env,m.fetcher)).stored,true);
});
test('wrong-date benchmark or live broker config cannot produce a record',async()=>{
 const m=mock({barDate:'2026-12-24T05:00:00Z'});
 await assert.rejects(recordPerformance(sample(),env,m.fetcher),/Same-session/);
 assert.ok(m.calls.every(([,o])=>o.method==='GET'));
 await assert.rejects(recordPerformance(sample(),{...env,ALPACA_BASE_URL:'https://api.alpaca.markets'},async()=>{throw Error('unexpected network')}),/Paper configuration/);
});
test('comparison uses first paired baseline, not hardcoded 500',()=>{
 const rows=[{session_date:'2026-12-28',equity:490,spy_close:600},{session_date:'2026-12-29',equity:499.8,spy_close:606}];
 const x=compare(rows);
 assert.ok(Math.abs(x.accountReturn-.02)<1e-10);
 assert.ok(Math.abs(x.spyReturn-.01)<1e-10);
 assert.ok(Math.abs(x.spread-.01)<1e-10);
 assert.deepEqual(x.points[0],{date:'2026-12-28',account:100,spy:100});
 assert.match(panel(rows),/\+1\.00 pp/);
 assert.match(panel(rows),/not a strategy-only return/);
 assert.match(panel([]),/Waiting for at least two/);
 assert.throws(()=>compare(rows.slice().reverse()));
});
test('history retains original baseline and isolates account',async()=>{
 const first={session_date:'2026-12-28',equity:500,spy_close:600};
 const last={session_date:'2026-12-29',equity:501,spy_close:605};
 const rows=await performanceHistory(key,env,async(url,o)=>{
  const q=new URL(url).searchParams;
  assert.equal(q.get('account_key'),'eq.'+key);
  assert.equal(o.method,'GET');
  return {ok:true,status:200,json:async()=>q.get('order')==='session_date.asc'?[first]:[last,first]};
 });
 assert.deepEqual(rows,[first,last]);
});
