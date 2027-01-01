// Dashboard-only GET requests. The existing stable Telegram RPC is read-only.
async function dashboardStatus(account,env=process.env,fetcher=fetch) {
  const key=env.SUPABASE_SERVICE_KEY, url=env.SUPABASE_URL;
  const telegram=env.TELEGRAM_MONITORING_V11;
  const defaultStatus={limits:null,telegram:telegram==='mute'?'Muted':telegram==='on'?'Unavailable':'V1.1 monitoring off'};
  if(!/^[a-f0-9]{64}$/.test(account || '') || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url || '') ||
    !(key?.startsWith('sb_secret_') || key?.startsWith('eyJ'))) return defaultStatus;
  const get=async path=>{
    const response=await fetcher(url+'/rest/v1/'+path,{method:'GET',cache:'no-store',redirect:'error',
      signal:AbortSignal.timeout(4500),headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{})}});
    if(!response.ok) throw Error('Dashboard status unavailable');
    return response.json();
  };
  const bound=env.AUTO_PAPER_ACCOUNT_KEY===account;
  const [config,delivery]=await Promise.allSettled([
    bound?get('auto_v1_control?'+new URLSearchParams({account_key:'eq.'+account,
      select:'initial_cash,gross,weight,holdings,reserve,min_order,max_order,turnover,daily_loss,drawdown'})):null,
    bound && telegram==='on'?get('rpc/telegram_v11_context?'+new URLSearchParams({p_account:account})):null
  ]);
  if(delivery.status==='fulfilled' && typeof delivery.value?.delivery_issue==='boolean')
    defaultStatus.telegram=delivery.value.delivery_issue?'Issue in last 24h':'No issue recorded in last 24h';
  if(config.status==='fulfilled' && Array.isArray(config.value) && config.value.length===1)
    defaultStatus.limits=Object.fromEntries(['initial_cash','gross','weight','holdings','reserve','min_order','max_order',
      'turnover','daily_loss','drawdown'].map(field=>[field,config.value[0][field]]));
  return defaultStatus;
}

module.exports={dashboardStatus};
