// Dashboard-only, account-scoped GET projections. No trading mutation or notification send.
const allowedRanges={day:24,week:168,month:720,all:1000};
async function dashboardHistory(account,range='week',env=process.env,fetcher=fetch) {
  const key=env.SUPABASE_SERVICE_KEY,url=env.SUPABASE_URL;
  if(!/^[a-f0-9]{64}$/.test(account||'') || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url||'') ||
    !(key?.startsWith('sb_secret_')||key?.startsWith('eyJ'))) throw Error('Dashboard history unavailable');
  const limit=allowedRanges[range]||allowedRanges.week;
  const query=new URLSearchParams({account_key:'eq.'+account,select:'observed_at,equity',
    order:'observed_at.desc',limit:String(limit)});
  const response=await fetcher(url+'/rest/v1/paper_snapshots?'+query,{method:'GET',cache:'no-store',redirect:'error',
    signal:AbortSignal.timeout(4500),headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})}});
  if(!response.ok) throw Error('Dashboard history unavailable');
  const rows=await response.json();
  if(!Array.isArray(rows)) throw Error('Invalid dashboard history');
  return rows.reverse();
}
async function dashboardStatus(account,env=process.env,fetcher=fetch) {
  const key=env.SUPABASE_SERVICE_KEY, url=env.SUPABASE_URL;
  const telegram=env.TELEGRAM_MONITORING_V11;
  const defaultStatus={limits:null,telegram:{mode:telegram==='mute'?'Muted':telegram==='on'?'Enabled':'Off',
    available:false,lastDelivered:null,lastAttempt:null,issues:null,daily:null,weekly:null}};
  if(!/^[a-f0-9]{64}$/.test(account || '') || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url || '') ||
    !(key?.startsWith('sb_secret_') || key?.startsWith('eyJ'))) return defaultStatus;
  const get=async path=>{
    const response=await fetcher(url+'/rest/v1/'+path,{method:'GET',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(4500),headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})}});
    if(!response.ok) throw Error('Dashboard status unavailable');
    return response.json();
  };
  const bound=env.AUTO_PAPER_ACCOUNT_KEY===account;
  // The V1.1 ledger grants no direct SELECT. Its context RPC loads full trading history.
  // A bounded delivery projection requires a separately reviewed database change.
  let config=null;
  try {
    if(bound) config=await get('auto_v1_control?'+new URLSearchParams({account_key:'eq.'+account,
      select:'initial_cash,gross,weight,holdings,reserve,min_order,max_order,turnover,daily_loss,drawdown'}));
  } catch {}
  if(Array.isArray(config) && config.length===1)
    defaultStatus.limits=Object.fromEntries(['initial_cash','gross','weight','holdings','reserve','min_order','max_order',
      'turnover','daily_loss','drawdown'].map(field=>[field,config[0][field]]));
  return defaultStatus;
}

module.exports={dashboardStatus,dashboardHistory,allowedRanges};
