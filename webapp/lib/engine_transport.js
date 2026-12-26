// Restricted transport: only fixed paper host, fixed data host, and fixed DB RPCs.
// Never log provider error bodies or URLs carrying credentials.
const crypto=require('node:crypto');
const {paperConfig}=require('./paper');
const PAPER='https://paper-api.alpaca.markets';
const DATA='https://data.alpaca.markets';
const exact=new Set(['/v2/account','/v2/clock','/v2/positions']);
const symbol=/^[A-Z]{1,6}$/;
function safeGet(path){
 return exact.has(path)||/^\/v2\/calendar\?/.test(path)||
 /^\/v2\/orders\?(status=open&limit=500|status=all&limit=50&direction=desc)$/.test(path)||
 /^\/v2\/orders:by_client_order_id\?client_order_id=rt-[a-f0-9]{32}$/.test(path)||
 /^\/v2\/assets\/[A-Z]{1,6}$/.test(path);
}
function transport(env=process.env,fetcher=fetch,deadline=Date.now()+48000){
 const brokerHeaders=paperConfig(env);
 async function req(url,options={},allow404=false){
  const remaining=deadline-Date.now();
  if(remaining<1500)throw Error('Invocation time budget exhausted');
  const r=await fetcher(url,{...options,cache:'no-store',redirect:'error',
   signal:AbortSignal.timeout(Math.min(8000,remaining-500))});
  if(allow404&&r.status===404)return null;
  if(!r.ok)throw Error('Provider HTTP '+r.status);
  return await r.json();
 }
 const get=path=>{
  if(!safeGet(path))throw Error('Broker path not permitted');
  return req(PAPER+path,{method:'GET',headers:brokerHeaders},path.startsWith('/v2/orders:'));
 };
 const data=path=>{
  if(!/^\/v2\/stocks\/(bars|quotes\/latest)\?/.test(path))throw Error('Data path not permitted');
  return req(DATA+path,{method:'GET',headers:brokerHeaders});
 };
 function submit(order,gate){
  if(env.ENGINE_MODE!=='paper'||env.ENGINE_PAPER_ACK!=='I_ACCEPT_PAPER_ONLY'||
      gate?.armed!==true||gate.account!==env.ENGINE_ACCOUNT_KEY||
      !/^[a-f0-9]{64}$/.test(gate.account||''))throw Error('Paper submission not armed');
  if(!symbol.test(order.symbol)||!['buy','sell'].includes(order.side)||
      !/^rt-[a-f0-9]{32}$/.test(order.client_order_id)||
      !/^\d+(\.\d{1,9})?$/.test(order.qty)||Number(order.qty)<=0||
      !/^\d+\.\d{2}$/.test(order.limit_price)||Number(order.limit_price)<1||
      order.type!=='limit'||order.time_in_force!=='day'||order.extended_hours!==false)
      throw Error('Invalid bounded fractional order');
  return req(PAPER+'/v2/orders',{method:'POST',headers:{...brokerHeaders,'Content-Type':'application/json'},
      body:JSON.stringify(order)});
 }
 const db=env.SUPABASE_URL,key=env.SUPABASE_SERVICE_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db||'')||
    !(key?.startsWith('sb_secret_')||key?.startsWith('eyJ')))throw Error('Database config invalid');
 const dbHeaders={apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'};
 const rpc=(name,body)=>{
  if(!['engine_claim','engine_save','engine_release'].includes(name))throw Error('RPC not allowed');
  return req(db+'/rest/v1/rpc/'+name,{method:'POST',headers:dbHeaders,body:JSON.stringify(body)});
 };
 const state=async account=>{
  if(!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account hash');
  return req(db+'/rest/v1/paper_engine_state?'+new URLSearchParams({account_key:'eq.'+account,
    select:'mode,state,armed,updated_at'}),{method:'GET',headers:dbHeaders});
 };
 return {get,data,submit,rpc,state};
}
const hashAccount=id=>crypto.createHash('sha256').update(String(id)).digest('hex');
const clientId=(account,signal,symbol,side)=>'rt-'+crypto.createHash('sha256')
 .update([account,signal,symbol,side].join('|')).digest('hex').slice(0,32);
module.exports={transport,safeGet,hashAccount,clientId};
