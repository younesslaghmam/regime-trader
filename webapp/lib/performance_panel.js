const {compare}=require('./performance');
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=n=>(n>=0?'+':'')+(100*n).toFixed(2)+'%';
const cls=n=>n>=0?'up':'down';
function panel(rows,error=false,heading='Paper account vs SPY'){
 const title='<section><h2>'+esc(heading)+'</h2>';
 if(error)return title+'<p class="warn">Benchmark data unavailable. Check performance migration and monitor logs.</p></section>';
 let m;try{m=compare(rows);}catch{return title+'<p class="warn">Invalid performance observations.</p></section>';}
 if(!m||m.points.length<2)return title+'<p class="muted">Waiting for at least two paired post-close trading-session observations.</p></section>';
 const points=m.points,values=points.flatMap(p=>[p.account,p.spy]),lo=Math.min(100,...values),hi=Math.max(100,...values),span=Math.max(hi-lo,.1);
 const first=Date.parse(m.first),duration=Date.parse(m.last)-first;
 const path=key=>points.map((p,i)=>{
  const t=Date.parse(p.date),x=12+(t-first)/duration*576,y=148-(p[key]-lo)/span*128;
  return (i===0||t-Date.parse(points[i-1].date)>4*86400000?'M':'L')+x.toFixed(2)+' '+y.toFixed(2);
 }).join(' ');
 return title+'<p class="muted">'+esc(m.first)+' to '+esc(m.last)+' · '+points.length+' observations · Base 100 on first paired observation</p>'+
 '<div class="grid"><div class="tile"><small>Paper equity change</small><strong class="'+cls(m.accountReturn)+'">'+pct(m.accountReturn)+'</strong></div>'+
 '<div class="tile"><small>SPY price change</small><strong class="'+cls(m.spyReturn)+'">'+pct(m.spyReturn)+'</strong></div>'+
 '<div class="tile"><small>Difference</small><strong class="'+cls(m.spread)+'">'+(m.spread>=0?'+':'')+(100*m.spread).toFixed(2)+' pp</strong></div></div>'+
 '<svg viewBox="0 0 600 164" role="img" aria-label="Indexed paper equity and SPY price observations"><path d="M12 148H588 M12 84H588 M12 20H588" fill="none" stroke="#29384a"/><path d="'+path('account')+'" fill="none" stroke="#45d9ae" stroke-width="2.5"/><path d="'+path('spy')+'" fill="none" stroke="#92b9ff" stroke-width="2.5"/></svg>'+
 '<div class="foot"><span style="color:#45d9ae">Paper account</span><span style="color:#92b9ff">SPY price</span></div>'+
 '<p class="muted">First baseline plus latest 90 recorded sessions. Gaps are not backfilled. Account equity includes deposits/withdrawals and manual activity; this is not a strategy-only return. SPY uses unadjusted IEX daily bars, excluding reinvested dividends and not adjusted for splits. Account values are post-close observations, not synchronized official closing NAV.</p></section>';
}
module.exports={panel};
