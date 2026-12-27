const test=require('node:test');
const assert=require('node:assert/strict');
const {pilotTarget,validPilotOrder,ACK,CONFIRM}=require('../lib/paper_pilot');
const {transport}=require('../lib/engine_transport');
const handler=require('../api/pilot');
const key='a'.repeat(64),env={ALPACA_API_KEY:'fake',ALPACA_SECRET_KEY:'fake',SUPABASE_URL:'https://example.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_fake',ENGINE_MODE:'paper',ENGINE_ACCOUNT_KEY:key,ENGINE_PAPER_ACK:'I_ACCEPT_PAPER_ONLY',ENGINE_PILOT_ACK:ACK};
const buy={symbol:'AAPL',side:'buy',qty:'0.1',limit_price:'100.00',type:'limit',time_in_force:'day',extended_hours:false,client_order_id:'rt-'+'a'.repeat(32)};
test('pilot order bounds reject arbitrary symbols, larger purchases and excess sells',()=>{
 assert.equal(validPilotOrder(buy,'buy'),true);
 assert.equal(validPilotOrder({...buy,symbol:'SPY'},'buy'),false);
 assert.equal(validPilotOrder({...buy,qty:'0.101'},'buy'),false);
 assert.equal(validPilotOrder({...buy,side:'sell'},'sell',{qty:.09}),false);
 assert.equal(validPilotOrder({...buy,side:'sell'},'sell',{qty:.1}),true);
});
test('pilot sell needs verified full pilot buy and exact owned quantity',()=>{
 const account={equity:500,cash:490};
 const order={pilot:true,symbol:'AAPL',side:'buy',phase:'filled',brokerId:'b',filledQty:.1};
 const positions={AAPL:{qty:.1,value:10}};
 assert.equal(pilotTarget({state:{orders:[order]},positions,account,action:'sell'}).weight,0);
 assert.equal(pilotTarget({state:{orders:[{...order,phase:'partially_filled'}]},positions,account,action:'sell'}),null);
 assert.equal(pilotTarget({state:{orders:[order]},positions:{AAPL:{qty:.2}},account,action:'sell'}),null);
 assert.equal(pilotTarget({state:{orders:[order]},positions:{},account:{equity:500,cash:500},action:'buy'}),null);
});
test('paper transport permits only an explicitly acknowledged bounded pilot',async()=>{
 let count=0;
 const fetcher=async(u,o)=>{count++;assert.equal(u,'https://paper-api.alpaca.markets/v2/orders');assert.equal(o.method,'POST');assert.equal(o.redirect,'error');assert.deepEqual(JSON.parse(o.body),buy);return {ok:true,status:200,json:async()=>({id:'fake'})};};
 const io=transport(env,fetcher),gate={armed:true,account:key,pilot:true,side:'buy'};
 assert.throws(()=>io.submit(buy,{...gate,pilot:false}),/Manual pilot/);
 assert.throws(()=>io.submit({...buy,qty:'0.2'},gate),/Manual pilot/);
 assert.throws(()=>transport({...env,ENGINE_PILOT_ACK:undefined},fetcher).submit(buy,gate),/Manual pilot/);
 assert.throws(()=>io.submit(buy,{...gate,side:'sell'}),/Manual pilot/);
 await io.submit(buy,gate);assert.equal(count,1);
});
test('pilot approval parser only accepts explicit exact side-specific confirmation',()=>{
 assert.equal(handler.parseApproval({action:'buy',confirmation:CONFIRM.buy}),'buy');
 assert.equal(handler.parseApproval(JSON.stringify({action:'sell',confirmation:CONFIRM.sell})),'sell');
 for(const bad of [{action:'buy',confirmation:CONFIRM.sell},{action:'buy',confirmation:CONFIRM.buy,qty:1},{action:'observe',confirmation:'yes'},null,'bad'])assert.equal(handler.parseApproval(bad),null);
});
test('read-only pilot preflight shows stop, disarming and account state; endpoints fail closed',async()=>{
 const p=handler.preflight({account_key:key,equity:500,cash:500,positions:[],orders:[],market_open:false},[],{stopped:true},{ENGINE_MODE:'shadow'});
 assert.equal(p.dedicatedEmptyAccount,true);assert.equal(p.stopActive,true);assert.equal(p.armed,false);assert.equal(p.pilotAcknowledged,false);
 for(const method of ['GET','POST','DELETE']){
  const res={setHeader(){},end(s){this.body=s}};
  await handler({method,headers:{}},res);
  assert.equal(res.statusCode,method==='DELETE'?405:401);
 }
});
