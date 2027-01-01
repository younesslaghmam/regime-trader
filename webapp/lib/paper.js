// Server-only helpers. No broker writes. Do not import from browser code.
const crypto = require('node:crypto');
const PAPER = 'https://paper-api.alpaca.markets';
const paths = new Set(['/v2/account','/v2/clock','/v2/positions','/v2/orders?status=open&limit=500']);
function secretEqual(a,b) {
  if(typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  const digest = s => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(digest(a),digest(b));
}
function dashboardAuth(header, env=process.env) {
  const pw=env.DASHBOARD_PASSWORD;
  if(!pw || pw.length<24) return false;
  return secretEqual(header,'Basic '+Buffer.from('trader:'+pw).toString('base64'));
}
function cronAuth(header,env=process.env) {
  return !!env.CRON_SECRET && env.CRON_SECRET.length>=32 && secretEqual(header,'Bearer '+env.CRON_SECRET);
}
function paperConfig(env) {
  if((env.ALPACA_BASE_URL||PAPER).replace(/\/$/,'')!==PAPER ||
     !['true','1','yes'].includes((env.ALPACA_PAPER||'true').toLowerCase()) ||
     !env.ALPACA_API_KEY || !env.ALPACA_SECRET_KEY) throw Error('Paper configuration invalid');
  return {'APCA-API-KEY-ID':env.ALPACA_API_KEY,'APCA-API-SECRET-KEY':env.ALPACA_SECRET_KEY};
}
async function request(url, options={}, fetcher=fetch) {
  const r=await fetcher(url,{...options,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!r.ok) throw Error('Upstream HTTP '+r.status);
  return r.status===204?null:await r.json();
}
async function snapshot(env=process.env,fetcher=fetch) {
  const headers=paperConfig(env);
  const get=path=>{
    if(!paths.has(path)) throw Error('Forbidden path');
    return request(PAPER+path,{method:'GET',headers},fetcher);
  };
  const [a,c,p,o]=await Promise.all([...paths].map(get));
  const num=v=>{if(v===null||v===''||!Number.isFinite(Number(v)))throw Error('Invalid number');return Number(v);};
  if(!a.id||!Array.isArray(p)||!Array.isArray(o)||typeof c.is_open!=='boolean') throw Error('Invalid paper response');
  return {account_key:crypto.createHash('sha256').update(String(a.id)).digest('hex'),
    observed_at:new Date().toISOString(),equity:num(a.equity),cash:num(a.cash),buying_power:num(a.buying_power),
    last_equity:a.last_equity!=null&&Number.isFinite(Number(a.last_equity))&&Number(a.last_equity)>0?Number(a.last_equity):null,
    order_refs:o.map(x=>({client_order_id:x.client_order_id})),
    market_open:c.is_open,next_open:c.next_open,account_status:String(a.status),blocked:a.trading_blocked!==false,
    positions:p.map(x=>({symbol:String(x.symbol),qty:num(x.qty),value:num(x.market_value),pnl:num(x.unrealized_pl)})),
    orders:o.map(x=>({symbol:String(x.symbol),side:String(x.side),status:String(x.status),qty:String(x.qty??'—'),filled:String(x.filled_qty??'—')}))};
}
function dbConfig(env) {
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(env.SUPABASE_URL||'')||!env.SUPABASE_SERVICE_KEY)
    throw Error('Database configuration missing');
  const key=env.SUPABASE_SERVICE_KEY;
  if(!key.startsWith('sb_secret_')&&!key.startsWith('eyJ')) throw Error('Use server-side secret key');
  return {base:env.SUPABASE_URL+'/rest/v1/paper_snapshots',headers:{
    apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'}};
}
function hourSlot(date) {return new Date(Math.floor(date.getTime()/3600000)*3600000).toISOString();}
async function persist(s,env=process.env,fetcher=fetch) {
  const {base,headers}=dbConfig(env);
  const slot=hourSlot(new Date(s.observed_at));
  const rows=await request(base+'?on_conflict=account_key,slot',{method:'POST',
    headers:{...headers,Prefer:'resolution=ignore-duplicates,return=representation'},
    body:JSON.stringify({account_key:s.account_key,slot,observed_at:s.observed_at,equity:s.equity,cash:s.cash,
      position_count:s.positions.length,order_count:s.orders.length,market_open:s.market_open})},fetcher);
  return {inserted:Array.isArray(rows)&&rows.length===1,slot};
}
async function history(account,env=process.env,fetcher=fetch) {
  const {base,headers}=dbConfig(env);
  const q=new URLSearchParams({account_key:'eq.'+account,select:'observed_at,equity,cash',order:'observed_at.desc',limit:'168'});
  const rows=await request(base+'?'+q,{method:'GET',headers},fetcher);
  if(!Array.isArray(rows))throw Error('Invalid history');
  return rows.reverse();
}
function reportDue(slot) {
  const d=new Date(slot);return d.getUTCDay()>=1&&d.getUTCDay()<=5&&d.getUTCHours()===22;
}
async function report(s,env=process.env,fetcher=fetch) {
  const token=env.TELEGRAM_BOT_TOKEN,chat=env.TELEGRAM_CHAT_ID;
  if(!token&&!chat)return false;
  if(!/^\d+:[A-Za-z0-9_-]+$/.test(token||'')||!/^\d+$/.test(chat||''))throw Error('Telegram config invalid');
  const body={chat_id:chat,text:['📊 Regime Trader — daily paper observation',
    'Equity: $'+s.equity.toFixed(2),'Cash: $'+s.cash.toFixed(2),
    'Change from $500: '+(s.equity-500).toFixed(2)+' USD',
    'Positions: '+s.positions.length+' | Open orders: '+s.orders.length,
    'Account: '+s.account_status+(s.blocked?' (blocked)':''),
    'Observed: '+s.observed_at,'Read-only; not official closing NAV.'].join('\n')};
  const r=await request('https://api.telegram.org/bot'+token+'/sendMessage',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},fetcher);
  if(!r?.ok)throw Error('Telegram rejected message');return true;
}
function headers(res) {
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
}
module.exports={dashboardAuth,cronAuth,paperConfig,snapshot,persist,history,hourSlot,reportDue,report,headers};
