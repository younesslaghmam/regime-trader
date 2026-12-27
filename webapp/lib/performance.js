// Post-close observations only. Never submits orders; no historical backfill.
const {paperConfig}=require('./paper');
const {nyDate,dateShift}=require('./engine_strategy');
const START='2026-12-28';
const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const finite=v=>typeof v==='number'&&Number.isFinite(v);
function nyMinutes(d){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
 return Number(p.hour)*60+Number(p.minute);
}
function closeMinutes(s){
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(s||''))throw Error('Invalid calendar close');
 return Number(s.slice(0,2))*60+Number(s.slice(3));
}
function database(env){
 const url=env.SUPABASE_URL,key=env.SUPABASE_SERVICE_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url||'')||!(key?.startsWith('sb_secret_')||key?.startsWith('eyJ')))throw Error('Performance database configuration missing');
 return {url:url+'/rest/v1/paper_performance',headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'}};
}
async function request(fetcher,url,opts){
 const r=await fetcher(url,{...opts,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(7000)});
 if(!r.ok)throw Error('Performance provider HTTP '+r.status);
 return r.status===204?null:await r.json();
}
async function recordPerformance(s,env=process.env,fetcher=fetch){
 const now=new Date(s.observed_at),day=nyDate(now),minute=nyMinutes(now);
 if(day<START||[0,6].includes(new Date(day+'T12:00:00Z').getUTCDay())||s.market_open!==false||minute<13*60+30)return {stored:false,reason:'outside observation window'};
 if(!/^[a-f0-9]{64}$/.test(s.account_key)||!positive(s.equity)||!finite(s.cash))throw Error('Invalid performance snapshot');
 const auth=paperConfig(env);
 const calendar=await request(fetcher,'https://paper-api.alpaca.markets/v2/calendar?'+new URLSearchParams({start:day,end:day}),{method:'GET',headers:auth});
 if(!Array.isArray(calendar))throw Error('Invalid calendar response');
 const session=calendar.find(x=>x.date===day);
 if(!session)return {stored:false,reason:'market holiday'};
 const since=minute-closeMinutes(session.close);
 if(since<30||since>150)return {stored:false,reason:'outside post-close window'};
 const db=database(env);
 const query=new URLSearchParams({account_key:'eq.'+s.account_key,session_date:'eq.'+day,select:'session_date',limit:'1'});
 const prior=await request(fetcher,db.url+'?'+query,{method:'GET',headers:db.headers});
 if(!Array.isArray(prior))throw Error('Invalid performance history');
 if(prior.length)return {stored:false,reason:'already observed'};
 const bars=await request(fetcher,'https://data.alpaca.markets/v2/stocks/bars?'+new URLSearchParams({symbols:'SPY',timeframe:'1Day',start:day+'T00:00:00Z',end:now.toISOString(),feed:'iex',adjustment:'raw',limit:'10'}),{method:'GET',headers:auth});
 const matching=(bars.bars?.SPY||[]).filter(b=>nyDate(new Date(b.t))===day);
 if(bars.next_page_token||matching.length!==1||!positive(matching[0].c))throw Error('Same-session SPY bar unavailable');
 const rows=await request(fetcher,db.url+'?on_conflict=account_key,session_date',{method:'POST',
  headers:{...db.headers,Prefer:'resolution=ignore-duplicates,return=representation'},
  body:JSON.stringify({account_key:s.account_key,session_date:day,observed_at:s.observed_at,equity:s.equity,cash:s.cash,spy_close:matching[0].c})});
 if(!Array.isArray(rows))throw Error('Invalid insert response');
 return {stored:rows.length===1,reason:rows.length?'recorded':'already observed'};
}
async function performanceHistory(account,env=process.env,fetcher=fetch){
 if(!/^[a-f0-9]{64}$/.test(account))throw Error('Invalid account hash');
 const db=database(env),base={account_key:'eq.'+account,select:'session_date,observed_at,equity,cash,spy_close'};
 const get=q=>request(fetcher,db.url+'?'+new URLSearchParams({...base,...q}),{method:'GET',headers:db.headers});
 const [first,rows]=await Promise.all([get({order:'session_date.asc',limit:'1'}),get({order:'session_date.desc',limit:'90'})]);
 if(!Array.isArray(first)||!Array.isArray(rows))throw Error('Invalid history response');
 if(!first.length&&!rows.length)return [];
 if(!first.length||!rows.length)throw Error('Inconsistent history response');
 const merged=new Map([...first,...rows].map(r=>[r.session_date,r]));
 return [...merged.values()].sort((a,b)=>a.session_date.localeCompare(b.session_date));
}
function compare(rows){
 if(!Array.isArray(rows)||!rows.length)return null;
 const data=rows.map(r=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(r.session_date)||!positive(r.equity)||!positive(r.spy_close))throw Error('Invalid benchmark observation');
  return r;
 });
 if(data.some((r,i)=>i>0&&r.session_date<=data[i-1].session_date))throw Error('Unordered benchmark history');
 const first=data[0],last=data.at(-1),accountReturn=last.equity/first.equity-1,spyReturn=last.spy_close/first.spy_close-1;
 return {first:first.session_date,last:last.session_date,accountReturn,spyReturn,spread:accountReturn-spyReturn,
  points:data.map(r=>({date:r.session_date,account:100*r.equity/first.equity,spy:100*r.spy_close/first.spy_close}))};
}
module.exports={recordPerformance,performanceHistory,compare,nyMinutes,closeMinutes};
