// Restricted transport: only fixed paper host, fixed data host, and fixed DB RPCs.
// Never log provider error bodies or URLs carrying credentials.
const crypto=require('node:crypto');
const {paperConfig}=require('./paper');
const {ACK:PILOT_ACK,validPilotOrder}=require('./paper_pilot');
const PAPER='https://paper-api.alpaca.markets';
const DATA='https://data.alpaca.markets';
const exact=new Set(['/v2/account','/v2/clock','/v2/positions']);
const symbol=/^[A-Z]{1,6}$/;
function safeGet(path){
 return exact.has(path)||/^\/v2\/calendar\?/.test(path)||
 /^\/v2\/orders\?(status=open&limit=500|status=all&limit=50&direction=desc)$/.test(path)||
 /^\/v2\/orders:by_client_order_id\?client_order_id=r[ta]-[a-f0-9]{32}$/.test(path)||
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
  return r.status===204?null:await r.json();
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
  if(env.ENGINE_PILOT_ACK!==PILOT_ACK||gate.pilot!==true||!validPilotOrder(order,gate.side,{qty:gate.positionQty}))throw Error('Manual pilot bounds or acknowledgement missing');
  return req(PAPER+'/v2/orders',{method:'POST',headers:{...brokerHeaders,'Content-Type':'application/json'},
      body:JSON.stringify(order)});
 }
 function cancel(brokerId,gate){
  if(env.ENGINE_MODE!=='paper'||env.ENGINE_PAPER_ACK!=='I_ACCEPT_PAPER_ONLY'||
      gate?.authorized!==true||gate.account!==env.ENGINE_ACCOUNT_KEY||
      !/^[a-f0-9]{64}$/.test(gate.account||'')||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(brokerId))
      throw Error('Paper cancellation not authorized');
  return req(PAPER+'/v2/orders/'+brokerId,{method:'DELETE',headers:brokerHeaders});
 }
 async function submitAutonomous(order,args,snapshot){
  if(env.ENGINE_MODE!=='shadow'||env.AUTO_PAPER_MODE!=='execute'||
      env.AUTO_PAPER_ACK!=='I_ACCEPT_AUTONOMOUS_PAPER_V1'||env.AUTO_PAPER_ACCOUNT_KEY!==args.p_account||
      !/^[a-f0-9]{64}$/.test(args.p_account||'')||
      !symbol.test(order.symbol)||!['buy','sell'].includes(order.side)||
      !/^ra-[a-f0-9]{32}$/.test(order.client_order_id)||
      !/^\d+(\.\d{1,9})?$/.test(order.qty)||Number(order.qty)<=0||
      !/^\d+\.\d{2}$/.test(order.limit_price)||Number(order.limit_price)<1||
      order.type!=='limit'||order.time_in_force!=='day'||order.extended_hours!==false)
    throw Error('Autonomous transport prerequisites missing');
  const approval=await rpc('auto_v1_authorize',{...args,p_order:order,p_snapshot:snapshot});
  if(approval===null)return {denied:true};
  const expiry=Date.parse(approval?.valid_until);
  if(!Number.isFinite(expiry)||Date.now()>=expiry||expiry>Date.now()+6000||
     Object.keys(approval.order||{}).length!==Object.keys(order).length||
     !Object.entries(order).every(([key,value])=>approval.order[key]===value))
    throw Error('Autonomous reservation cannot be used');
  const remote=await req(PAPER+'/v2/orders',{method:'POST',
    headers:{...brokerHeaders,'Content-Type':'application/json'},body:JSON.stringify(order)});
  return {remote};
 }
 const db=env.SUPABASE_URL,key=env.SUPABASE_SERVICE_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(db||'')||
    !(key?.startsWith('sb_secret_')||key?.startsWith('eyJ')))throw Error('Database config invalid');
 const dbHeaders={apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'};
 const rpc=(name,body)=>{
  if(!['engine_claim','engine_save','engine_release','engine_can_pilot_submit','engine_can_cancel','auto_v1_claim','auto_v1_save','auto_v1_release','auto_v1_authorize','auto_v1_observe'].includes(name))throw Error('RPC not allowed');
  return req(db+'/rest/v1/rpc/'+name,{method:'POST',headers:dbHeaders,body:JSON.stringify(body)});
 };
 const state=async account=>{
  if(!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account hash');
  return req(db+'/rest/v1/paper_engine_state?'+new URLSearchParams({account_key:'eq.'+account,
    select:'mode,state,armed,updated_at'}),{method:'GET',headers:dbHeaders});
 };
 const control=async()=>{
  const rows=await req(db+'/rest/v1/paper_engine_control?id=eq.1&select=stopped,reason,updated_at',{method:'GET',headers:dbHeaders});
  if(!Array.isArray(rows)||rows.length!==1||typeof rows[0].stopped!=='boolean')throw Error('Emergency control unavailable');
  return rows[0];
 };
 const autonomousView=async account=>{
  if(!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account hash');
  return Promise.all([
   ['runtime','state,halted_at,halt_reason',''],
   ['control','stage,armed_until,initialized_at',''],
   ['orders','symbol,side,phase,terminal,qty,price,fill_qty,fill_price,trade_day,updated_at,evidence','&order=created_at.desc&limit=12'],
   ['daily_marks','trade_day,mark','&order=trade_day.desc&limit=90']
  ].map(([table,select,query])=>req(db+'/rest/v1/auto_v1_'+table+'?'+new URLSearchParams({
     account_key:'eq.'+account,select})+query,{method:'GET',headers:dbHeaders})));
 };
 return {get,data,submit,cancel,rpc,state,control,submitAutonomous,autonomousView};
}
const hashAccount=id=>crypto.createHash('sha256').update(String(id)).digest('hex');
const clientId=(account,signal,symbol,side)=>'rt-'+crypto.createHash('sha256')
 .update([account,signal,symbol,side].join('|')).digest('hex').slice(0,32);
module.exports={transport,safeGet,hashAccount,clientId};
