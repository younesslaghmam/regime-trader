// Frozen prospective IEX variant of V2.2 (reference 44c3352). Research only.
const VERSION='v22-iex-20261228-v1',START='2026-12-28';
const UNIVERSE='AAPL MSFT NVDA AMZN GOOGL META TSLA ORCL CSCO INTC IBM ADBE CRM AMD QCOM TXN HPQ T VZ JPM BAC WFC C GS MS V MA AXP JNJ UNH PFE MRK ABBV ABT TMO LLY CVS BMY PG KO PEP WMT COST MCD NKE SBUX TGT HD LOW DIS GE CAT BA HON UPS MMM XOM CVX SLB GM F KHC MO'.split(' ');
const NAMES=['matched_momentum_21d_stop10','sma200_21d_stop10','spy_cash50_21d_stop10','matched_spy_21d_stop10','buy_hold'];
const COSTS=[10,25], SYMBOLS=[...UNIVERSE,'SPY'];
const good=x=>Number.isFinite(x)&&x>0, mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const std=a=>Math.sqrt(a.reduce((s,x)=>s+(x-mean(a))**2,0)/(a.length-1));
const ret=a=>a.slice(1).map((x,i)=>x/a[i]-1);
const valid=a=>Array.isArray(a)&&a.length===253&&a.every(good);
function signals(prices){
 const a=prices.SPY;if(!valid(a))throw Error('Missing SPY history');
 const last=a.at(-1),ma50=mean(a.slice(-50)),ma200=mean(a.slice(-200));
 const regime=last/a.at(-6)-1<=-.07||(last/Math.max(...a.slice(-63))-1<=-.10&&last<ma50)?'crash':last>ma200&&ma50>ma200?'bull':last<ma200&&ma50<ma200?'bear':'neutral';
 const eligible=UNIVERSE.filter(s=>valid(prices[s]));
 if(!eligible.length)throw Error('No eligible universe stocks');
 function rank(kind){
  return eligible.map(s=>{
   const p=prices[s],r=ret(p),trend=p.at(-1)>mean(p.slice(-200)),pull=p.at(-1)/p.at(-6)-1;
   let score=NaN;
   if(kind==='momentum')score=(p.at(-22)/p[0]-1)/std(r);
   if(kind==='defensive'&&trend)score=1/std(r.slice(-60));
   if(kind==='reversion'&&trend&&pull<0)score=-pull/std(r.slice(-20));
   return [s,score];
  }).filter(x=>Number.isFinite(x[1])).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(x=>x[0]);
 }
 const adaptive=rank({bull:'momentum',neutral:'reversion',bear:'defensive'}[regime]),momentum=rank('momentum');
 let gross=0;
 if(adaptive.length){
  const rs=adaptive.map(s=>ret(prices[s]).slice(-20)),vol=std(Array.from({length:20},(_,i)=>mean(rs.map(r=>r[i]))))*Math.sqrt(252);
  if(good(vol))gross=Math.min({bull:.8,bear:.3,neutral:.4}[regime],.09/vol,.1*adaptive.length);
 }
 const w=momentum.length?Math.min(.1,gross/momentum.length):0;
 const weights=w>0?Object.fromEntries(momentum.map(s=>[s,w])):{};
 const actual=Object.values(weights).reduce((a,b)=>a+b,0);
 return {regime,eligible,targets:{[NAMES[0]]:weights,[NAMES[1]]:last>ma200?{SPY:.8}:{},[NAMES[2]]:{SPY:.5},[NAMES[3]]:actual?{SPY:actual}:{},buy_hold:{SPY:1}}};
}
function initial(){return NAMES.flatMap(name=>COSTS.map(bps=>({name,bps,cash:500,holdings:{},equity:500,peak:500,drawdown:0,maxDrawdown:0,halted:false,pending:null,fees:0,turnover:0,dayFee:0,dayTurnover:0,exposure:0})));}
const sum=o=>Object.values(o).reduce((a,b)=>a+b,0);
function step(previous,prices,index){
 if(!Number.isInteger(index)||index<0||(!previous&&index!==0))throw Error('Invalid cadence');
 const due=index%21===0,decision=due?signals(prices):null;
 const book=(previous||initial()).map(p=>{
  const holdings={};
  for(const [s,value] of Object.entries(p.holdings)){
   const a=prices[s];if(!good(a?.at(-2))||!good(a?.at(-1)))throw Error('Missing held price '+s);
   holdings[s]=value*a.at(-1)/a.at(-2);
  }
  let cash=p.cash,equity=cash+sum(holdings),fee=0,turnover=0,pending=null;
  if(!good(equity))throw Error('Invalid NAV');
  if(p.pending!==null){
   const weights=p.pending;
   if(Object.keys(weights).some(s=>!SYMBOLS.includes(s)||!good(prices[s]?.at(-1))||!good(weights[s]))||sum(weights)>1+1e-10)throw Error('Invalid execution target');
   const names=[...new Set([...Object.keys(holdings),...Object.keys(weights)])];
   let net=equity;
   for(let i=0;i<24;i++){turnover=names.reduce((a,s)=>a+Math.abs((weights[s]||0)*net-(holdings[s]||0)),0);net=equity-p.bps/10000*turnover;}
   fee=equity-net;equity=net;
   for(const s of Object.keys(holdings))delete holdings[s];
   for(const [s,w] of Object.entries(weights))holdings[s]=w*net;
   cash=net-sum(holdings);if(cash< -1e-8)throw Error('Cash invariant');cash=Math.max(0,cash);
  }
  const peak=Math.max(p.peak,equity),drawdown=equity/peak-1,halted=p.halted||(p.name!=='buy_hold'&&drawdown<=-.10);
  if(halted){if(Object.keys(holdings).length)pending={};}
  else if(due&&(p.name!=='buy_hold'||index===0))pending=decision.targets[p.name];
  return {...p,cash,holdings,equity,peak,drawdown,maxDrawdown:Math.min(p.maxDrawdown,drawdown),halted,pending,fees:p.fees+fee,turnover:p.turnover+turnover,dayFee:fee,dayTurnover:turnover,exposure:sum(holdings)/equity,executed:p.pending!==null};
 });
 return {book,decision};
}
module.exports={VERSION,START,UNIVERSE,SYMBOLS,NAMES,COSTS,signals,initial,step};
