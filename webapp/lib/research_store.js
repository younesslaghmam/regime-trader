// Standalone research reader. All Alpaca calls are GET; only immutable DB inserts.
const {paperConfig}=require('./paper');
const {nyDate,dateShift}=require('./engine_strategy');
const {nyMinutes,closeMinutes}=require('./performance');
const {VERSION,START,SYMBOLS,step}=require('./research_model');
const good=x=>Number.isFinite(x)&&x>0;
function db(env){
 const url=env.SUPABASE_URL,key=env.SUPABASE_SERVICE_KEY;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url||'')||!(key?.startsWith('sb_secret_')||key?.startsWith('eyJ')))throw Error('Research DB configuration');
 return {url:url+'/rest/v1/virtual_research_daily',headers:{apikey:key,...(key.startsWith('eyJ')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json'}};
}
async function request(fetcher,url,opts,deadline){
 const left=deadline-Date.now();if(left<1200)throw Error('Research time budget exhausted');
 const r=await fetcher(url,{...opts,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(Math.min(8000,left-500))});
 if(!r.ok)throw Error('Research provider HTTP '+r.status);
 return r.status===204?null:await r.json();
}
async function latest(env=process.env,fetcher=fetch,deadline=Date.now()+10000){
 const d=db(env),q=new URLSearchParams({version:'eq.'+VERSION,select:'session_date,session_index,observed_at,book,audit',order:'session_date.desc',limit:'1'});
 const rows=await request(fetcher,d.url+'?'+q,{method:'GET',headers:d.headers},deadline);
 if(!Array.isArray(rows)||rows.length>1)throw Error('Invalid research ledger');
 return rows[0]||null;
}
function sessionIndex(sessions,day,previous){
 const prospective=sessions.filter(d=>d>=START&&d<=day),index=prospective.length-1;
 if(index<0||prospective.at(-1)!==day)throw Error('Session not found');
 if(previous?.session_date===day)return null;
 if(!previous&&index!==0)throw Error('Missed first prospective session; no backfill');
 if(previous&&(previous.session_date!==prospective.at(-2)||previous.session_index!==index-1))throw Error('Research session gap; no backfill');
 return index;
}
async function collect(env=process.env,fetcher=fetch,clock=()=>new Date()){
 const deadline=Date.now()+45000,now=clock(),day=nyDate(now),minute=nyMinutes(now);
 if(day<START||[0,6].includes(new Date(day+'T12:00:00Z').getUTCDay())||minute<810||minute>1110)return {stored:false,reason:'outside research window'};
 const auth=paperConfig(env),get=(url)=>request(fetcher,url,{method:'GET',headers:auth},deadline);
 const calendar=await get('https://paper-api.alpaca.markets/v2/calendar?'+new URLSearchParams({start:dateShift(day,-440)<START?dateShift(day,-440):START,end:day}));
 if(!Array.isArray(calendar))throw Error('Invalid research calendar');
 const session=calendar.find(x=>x.date===day);if(!session)return {stored:false,reason:'holiday'};
 const close=closeMinutes(session.close),since=minute-close;
 if(since<30||since>150)return {stored:false,reason:'outside post-close window'};
 const previous=await latest(env,fetcher,deadline);
 const sessions=[...new Set(calendar.map(x=>x.date).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&x<=day))].sort();
 const index=sessionIndex(sessions,day,previous);if(index===null)return {stored:false,reason:'already observed'};
 const due=index%21===0,wanted=sessions.slice(due?-253:-2);
 if(wanted.length!==(due?253:2))throw Error('Insufficient session history');
 const symbols=due?SYMBOLS:[...new Set(['SPY',...previous.book.flatMap(p=>[...Object.keys(p.holdings),...Object.keys(p.pending||{})])])];
 if(symbols.some(s=>!SYMBOLS.includes(s)))throw Error('Invalid ledger symbol');
 const data=Object.fromEntries(symbols.map(s=>[s,{}])),days=new Set(wanted),seen=new Set();let token;
 for(let i=0;i<8;i++){
  const q=new URLSearchParams({symbols:symbols.join(','),timeframe:'1Day',start:wanted[0]+'T00:00:00Z',end:now.toISOString(),feed:'iex',adjustment:'all',limit:'10000',sort:'asc'});
  if(token)q.set('page_token',token);
  const page=await get('https://data.alpaca.markets/v2/stocks/bars?'+q);
  if(!page.bars||typeof page.bars!=='object')throw Error('Invalid research bars');
  for(const [s,bars] of Object.entries(page.bars)){
   if(!symbols.includes(s)||!Array.isArray(bars))throw Error('Unexpected research symbol');
   for(const b of bars){
    const d=nyDate(new Date(b.t));if(!days.has(d))continue;
    if(Object.hasOwn(data[s],d))throw Error('Duplicate daily bar');
    data[s][d]=good(b.c)?b.c:null;
   }
  }
  token=page.next_page_token;if(!token)break;
  if(seen.has(token)||i===7)throw Error('Incomplete research pagination');seen.add(token);
 }
 const prices=Object.fromEntries(symbols.map(s=>[s,wanted.map(d=>data[s][d]??null)]));
 if(!prices.SPY.slice(-2).every(good))throw Error('Missing latest SPY bars');
 const last=Object.fromEntries(symbols.map(s=>[s,prices[s].at(-1)]));
 const revised=symbols.filter(s=>good(previous?.audit?.last?.[s])&&good(prices[s].at(-2))&&Math.abs(prices[s].at(-2)/previous.audit.last[s]-1)>1e-8);
 const result=step(previous?.book,prices,index),observed=clock(),elapsed=nyMinutes(observed)-close;
 if(nyDate(observed)!==day||elapsed<30||elapsed>150)throw Error('Research observation window ended');
 const audit={source:'Alpaca IEX adjusted all',reference:'44c3352594066473b2f21192fde11fec4e7a9705',dates:wanted,prices,last,revisedPreviousClose:revised,decision:result.decision};
 const d=db(env),row={version:VERSION,session_date:day,session_index:index,observed_at:observed.toISOString(),audit,book:result.book};
 const rows=await request(fetcher,d.url+'?on_conflict=version,session_date',{method:'POST',headers:{...d.headers,Prefer:'resolution=ignore-duplicates,return=representation'},body:JSON.stringify(row)},deadline);
 if(!Array.isArray(rows))throw Error('Invalid research insert');
 return {stored:rows.length===1,reason:rows.length?'recorded':'already observed',session:day,index};
}
module.exports={latest,collect,sessionIndex};
