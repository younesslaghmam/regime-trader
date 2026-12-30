// V2.2-derived paper experiment. Causal daily close inputs only.
// Live IEX data is NOT identical to the frozen Yahoo backtest.
const UNIVERSE='AAPL MSFT NVDA AMZN GOOGL META TSLA ORCL CSCO INTC IBM ADBE CRM AMD QCOM TXN HPQ T VZ JPM BAC WFC C GS MS V MA AXP JNJ UNH PFE MRK ABBV ABT TMO LLY CVS BMY PG KO PEP WMT COST MCD NKE SBUX TGT HD LOW DIS GE CAT BA HON UPS MMM XOM CVX SLB GM F KHC MO'.split(' ');
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const std=a=>{if(a.length<2)return NaN;const m=mean(a);return Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/(a.length-1));};
const returns=a=>a.slice(1).map((v,i)=>v/a[i]-1);
const valid=a=>Array.isArray(a)&&a.length===253&&a.every(x=>Number.isFinite(x)&&x>0);
const trend=a=>a.at(-1)>mean(a.slice(-200));
function regime(a){
 if(!valid(a))throw Error('Insufficient SPY history');
 const last=a.at(-1),ma50=mean(a.slice(-50)),ma200=mean(a.slice(-200));
 if(last/a.at(-6)-1<=-.07||(last/Math.max(...a.slice(-63))-1<=-.10&&last<ma50))return 'crash';
 if(last>ma200&&ma50>ma200)return 'bull';
 if(last<ma200&&ma50<ma200)return 'bear';
 return 'neutral';
}
function rank(data,kind){
 const scores=[];
 for(const [sym,p] of Object.entries(data)){
  if(sym==='SPY'||!valid(p))continue;
  const r=returns(p);let score;
  if(kind==='momentum')score=(p.at(-22)/p[0]-1)/std(r);
  else if(kind==='defensive'&&trend(p))score=1/std(r.slice(-60));
  else if(kind==='reversion'&&trend(p)&&p.at(-1)<p.at(-6))score=-(p.at(-1)/p.at(-6)-1)/std(r.slice(-20));
  if(Number.isFinite(score))scores.push([sym,score]);
 }
 return scores.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(a=>a[0]);
}
function target(data){
 const r=regime(data.SPY);
 const eligible=UNIVERSE.filter(s=>valid(data[s]));
 if(eligible.length<40)throw Error('Fewer than 40 eligible universe stocks');
 const clean=Object.fromEntries(eligible.map(s=>[s,data[s]]));
 if(r==='crash')return {regime:r,weights:{},eligible:eligible.length};
 const kind={bull:'momentum',bear:'defensive',neutral:'reversion'}[r];
 const cap={bull:.8,bear:.3,neutral:.4}[r];
 const adaptive=rank(clean,kind),momentum=rank(clean,'momentum');
 if(!adaptive.length||!momentum.length)return {regime:r,weights:{},eligible:eligible.length};
 const rets=adaptive.map(s=>returns(clean[s]).slice(-20));
 const vol=std(Array.from({length:20},(_,i)=>mean(rets.map(a=>a[i]))))*Math.sqrt(252);
 if(!Number.isFinite(vol)||vol<=0)throw Error('Invalid basket volatility');
 const gross=Math.min(cap,.09/vol,.1*adaptive.length);
 const weight=Math.min(.1,gross/momentum.length);
 return {regime:r,weights:Object.fromEntries(momentum.map(s=>[s,weight])),eligible:eligible.length};
}
function nyDate(date){const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;}
function dateShift(date,days){const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);}
async function completedHistory(broker,now,{strict=false}={}){
 const today=nyDate(now),start=dateShift(today,-440),end=dateShift(today,-1);
 const calendar=await broker.get('/v2/calendar?'+new URLSearchParams({start,end:today}));
 if(!Array.isArray(calendar))throw Error('Invalid market calendar');
 const sessions=[...new Set(calendar.map(x=>x.date).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&x<today))].sort();
 if(sessions.length<253)throw Error('Too few completed sessions');
 const wanted=sessions.slice(-253), all=[...UNIVERSE,'SPY'],by={};
 let token;const seen=new Set();
 for(let i=0;i<8;i++){
  const q=new URLSearchParams({symbols:all.join(','),timeframe:'1Day',start:wanted[0]+'T00:00:00Z',end:today+'T00:00:00Z',feed:'iex',adjustment:'all',limit:'10000',sort:'asc'});
  if(token)q.set('page_token',token);
  const page=await broker.data('/v2/stocks/bars?'+q);
  for(const [sym,bars] of Object.entries(page.bars||{})){
   if(!all.includes(sym)||!Array.isArray(bars))continue;
   by[sym]??={};
   for(const b of bars){
    const stamp=new Date(b.t);
    if(strict&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(b.t||'')||
       !Number.isFinite(stamp.getTime())||stamp>=now))throw Error('Invalid completed bar timestamp');
    const day=nyDate(stamp);
    if(wanted.includes(day)&&Number.isFinite(b.c)&&b.c>0){
     if(strict&&by[sym][day]!==undefined&&by[sym][day]!==b.c)throw Error('Conflicting adjusted daily bars');
     by[sym][day]=b.c;
    }
   }
  }
  token=page.next_page_token;if(!token)break;
  if(seen.has(token)||i===7)throw Error('Incomplete market data pagination');seen.add(token);
 }
 const prices=Object.fromEntries(all.map(s=>[s,wanted.map(d=>by[s]?.[d])]));
 return {prices,sessions,signalDate:wanted.at(-1),today};
}
module.exports={UNIVERSE,regime,rank,target,nyDate,dateShift,completedHistory};
