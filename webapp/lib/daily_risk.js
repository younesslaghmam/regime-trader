// Shadow-only daily risk overlay. Monthly stock selection remains unchanged.
// This module cannot submit/cancel orders; reductions are advisory targets.
const {regime,UNIVERSE}=require('./engine_strategy');
const CAPS={bull:.8,neutral:.4,bear:.3,crash:0};
const VERSION='daily-risk-v1';
const EPS=1e-10;
const sum=w=>Object.values(w).reduce((a,b)=>a+b,0);
const validWeights=w=>w&&typeof w==='object'&&!Array.isArray(w)&&Object.entries(w).every(([s,v])=>UNIVERSE.includes(s)&&Number.isFinite(v)&&v>=0&&v<=.1+EPS)&&sum(w)<=.8+EPS;
const validSeries=a=>Array.isArray(a)&&a.length===253&&a.every(v=>Number.isFinite(v)&&v>0);
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
function basketVol(weights,prices){
 const entries=Object.entries(weights).filter(([,w])=>w>0),gross=sum(weights);
 if(!entries.length)return null;
 if(entries.some(([s])=>!validSeries(prices[s])))throw Error('Missing target basket history');
 const returns=Array.from({length:20},(_,i)=>entries.reduce((a,[s,w])=>a+w/gross*(prices[s][233+i]/prices[s][232+i]-1),0));
 const m=mean(returns),v=Math.sqrt(returns.reduce((a,r)=>a+(r-m)**2,0)/19)*Math.sqrt(252);
 if(!Number.isFinite(v))throw Error('Invalid target basket volatility');
 return v;
}
function review({plan,prior,prices,signalDate,now}){
 if(!validWeights(plan?.weights)||!/^\d{4}-\d{2}-\d{2}$/.test(plan.signalDate||'')||!/^\d{4}-\d{2}-\d{2}$/.test(signalDate||'')||signalDate<plan.signalDate)throw Error('Invalid monthly plan or review date');
 const current=regime(prices.SPY),cap=CAPS[current],base=plan.weights;
 const previous=prior?.version===VERSION&&prior.baselineSignal===plan.signalDate?prior:null;
 if(previous&&(!validWeights(previous.weights)||previous.signalDate>signalDate||Object.entries(previous.weights).some(([s,w])=>w>(base[s]||0)+EPS)))throw Error('Invalid persisted daily risk target');
 const starting=previous?.weights||base,priorGross=sum(starting);
 // A crash explicitly reduces to zero even if a selected stock has no bar.
 // A zero basket stays in cash until the next regular monthly rebalance.
 const vol=current==='crash'||priorGross===0?null:basketVol(starting,prices);
 const limit=Math.min(cap,vol!==null&&vol>0?.09/vol:cap);
 const allowed=Math.min(priorGross,limit);
 const scale=priorGross>0?allowed/priorGross:0;
 const weights=Object.fromEntries(Object.entries(starting).filter(([,w])=>w*scale>0).map(([s,w])=>[s,w*scale]));
 const gross=sum(weights),reduced=gross<priorGross-EPS,regimeChanged=current!==(previous?.regime||plan.regime);
 return {version:VERSION,baselineSignal:plan.signalDate,signalDate,reviewedAt:now.toISOString(),regime:current,cap,volatility:vol,
  baseGross:sum(base),previousGross:priorGross,gross,weights,reduced,regimeChanged,
  reason:current==='crash'?'Crash regime: zero advisory exposure':reduced?'Reduced to regime/volatility cap':gross<sum(base)-EPS?'Prior reduction retained until regular rebalance':'Monthly target retained; no increase between rebalances'};
}
module.exports={VERSION,CAPS,basketVol,review};
