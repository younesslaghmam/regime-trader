const test=require('node:test');
const assert=require('node:assert/strict');
const {dashboardAuth,cronAuth,paperConfig,snapshot,persist,hourSlot,reportDue,report}=require('../lib/paper');
const dashboard=require('../api/dashboard');
const monitor=require('../api/monitor');
const env={ALPACA_API_KEY:'fake',ALPACA_SECRET_KEY:'fake',DASHBOARD_PASSWORD:'x'.repeat(24),CRON_SECRET:'c'.repeat(32),
 SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_fake'};
const json=value=>({ok:true,status:200,json:async()=>value});
test('dashboard rejects missing/short/wrong password and accepts configured Basic auth',()=>{
 assert.equal(dashboardAuth(undefined,env),false);
 assert.equal(dashboardAuth('Basic '+Buffer.from('trader:wrong').toString('base64'),env),false);
 assert.equal(dashboardAuth('Basic '+Buffer.from('trader:'+env.DASHBOARD_PASSWORD).toString('base64'),env),true);
 assert.equal(dashboardAuth('Basic '+Buffer.from('trader:x').toString('base64'),{DASHBOARD_PASSWORD:'x'}),false);
});
test('cron authentication fails closed',()=>{
 assert.equal(cronAuth('Bearer '+env.CRON_SECRET,env),true);
 assert.equal(cronAuth('Bearer '+env.CRON_SECRET,{}),false);
 assert.equal(cronAuth('Bearer bad',env),false);
});
test('reject live endpoint, live mode and missing credentials',()=>{
 assert.throws(()=>paperConfig({...env,ALPACA_BASE_URL:'https://api.alpaca.markets'}));
 assert.throws(()=>paperConfig({...env,ALPACA_PAPER:'false'}));
 assert.throws(()=>paperConfig({}));
});
test('snapshot uses only four GET requests against exact paper host and hashes account ID',async()=>{
 const seen=[];
 const mock=async(u,o)=>{
   seen.push([u,o.method,o.redirect]);
   if(u.endsWith('/v2/account'))return json({id:'private',equity:'500',cash:'500',buying_power:'500',status:'ACTIVE',trading_blocked:false});
   if(u.endsWith('/v2/clock'))return json({is_open:false});
   return json([]);
 };
 const s=await snapshot(env,mock);
 assert.equal(s.equity,500);
 assert.equal(s.market_open,false);
 assert.equal(s.account_key.length,64);
 assert.ok(!JSON.stringify(s).includes('private'));
 assert.equal(seen.length,4);
 assert.ok(seen.every(([url,method,redirect])=>url.startsWith('https://paper-api.alpaca.markets/')&&method==='GET'&&redirect==='error'));
});
test('snapshot rejects invalid equity',async()=>{
 const mock=async u=>u.endsWith('/v2/account')?json({id:'a',equity:'NaN',cash:500,buying_power:500}):u.endsWith('/v2/clock')?json({is_open:false}):json([]);
 await assert.rejects(snapshot(env,mock));
});
test('database claims observation hour and ignores duplicate',async()=>{
 const s={account_key:'a',observed_at:'2026-12-28T22:10:00Z',equity:500,cash:500,positions:[],orders:[],market_open:false};
 const result=await persist(s,env,async(url,o)=>{
  assert.ok(url.includes('on_conflict=account_key,slot'));
  assert.ok(o.headers.Prefer.includes('ignore-duplicates'));
  assert.equal(JSON.parse(o.body).slot,'2026-12-28T22:00:00.000Z');
  return json([]);
 });
 assert.equal(result.inserted,false);
 assert.equal((await persist(s,env,async()=>json([{}]))).inserted,true);
});
test('report time and UTC hour bucketing',()=>{
 assert.equal(hourSlot(new Date('2026-12-28T22:59:59Z')),'2026-12-28T22:00:00.000Z');
 assert.equal(reportDue('2026-12-28T22:00:00Z'),true);
 assert.equal(reportDue('2026-12-26T22:00:00Z'),false);
 assert.equal(reportDue('2026-12-28T21:00:00Z'),false);
});
test('optional Telegram is disabled without credentials',async()=>{
 assert.equal(await report({}, {}, async()=>{throw Error('must not fetch')}),false);
});
test('dashboard escapes upstream text and discloses read-only mode',()=>{
 const html=dashboard.page({equity:500,cash:500,positions:[{symbol:'<script>',qty:1,value:20,pnl:-1}],orders:[],market_open:false,blocked:false,account_status:'ACTIVE',observed_at:'now'},[],false);
 assert.ok(html.includes('&lt;script&gt;'));
 assert.ok(!html.includes('<script>'));
 assert.ok(html.includes('PAPER · READ ONLY'));
});
test('handlers reject unauthorized requests without fetching',async()=>{
 for(const handler of [dashboard,monitor]){
   const res={headers:{},setHeader(k,v){this.headers[k]=v},end(body){this.body=body}};
   await handler({method:'GET',headers:{}},res);
   assert.equal(res.statusCode,401);
   assert.ok(res.headers['Cache-Control'].includes('no-store'));
 }
});
