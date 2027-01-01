// Render independent research books; no broker balance or order controls.
const {VERSION,START,NAMES,COSTS}=require('./research_model');
const {usd,pct,signedPct,tone,qty}=require('./dashboard_format');
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels=['Adaptive momentum','SPY trend filter','SPY 50% / cash 50%','SPY matched gross','SPY buy and hold'];
function panel(row,error=false){
 const heading='<section><h2>Independent virtual strategies</h2><p class="muted">Research only · 5 strategies × 2 cost assumptions · $500 each · no broker orders</p>';
 if(error)return heading+'<p class="warn">Research ledger unavailable. Check migration and collector logs.</p></section>';
 if(!row)return heading+'<p class="muted">Waiting for the first completed session on or after '+START+'. Targets execute hypothetically at the following close.</p></section>';
 if(!Array.isArray(row.book)||row.book.length!==10||row.book.some(p=>!NAMES.includes(p.name)||!COSTS.includes(p.bps)||![p.equity,p.cash,p.exposure,p.maxDrawdown,p.fees,p.turnover].every(Number.isFinite)))return heading+'<p class="warn">Invalid research ledger.</p></section>';
 const body=row.book.map(p=>'<tr><td>'+labels[NAMES.indexOf(p.name)]+'</td><td>'+p.bps+'</td><td>'+usd(p.equity)+'</td><td class="'+tone(p.equity/500-1,'pct')+'">'+signedPct(p.equity/500-1)+'</td><td>'+pct(p.maxDrawdown)+'</td><td>'+pct(p.exposure)+'</td><td>'+usd(p.fees)+'</td><td>'+usd(p.turnover)+'</td><td>'+(p.halted?'Halted':p.pending!==null?'Next-close target':'Tracking')+'</td></tr>').join('');
 const maxReturn=Math.max(.0001,...row.book.map(p=>Math.abs(p.equity/500-1)));
 const visual=NAMES.map((name,i)=>{
   const pair=COSTS.map(bps=>row.book.find(p=>p.name===name&&p.bps===bps));
   const returns=pair.map(p=>p.equity/500-1);
   return '<div><strong>'+esc(labels[i])+'</strong><small>10 bps '+signedPct(returns[0])+' · 25 bps '+signedPct(returns[1])+'</small>'+
     returns.map((ret,index)=>'<span class="compare-track" role="img" aria-label="'+COSTS[index]+' basis points return '+esc(signedPct(ret))+'"><i class="'+(ret<0?'negative':'')+'" style="width:'+Math.min(100,Math.abs(ret)/maxReturn*100).toFixed(2)+'%"></i></span>').join('')+'</div>';
 }).join('');
 return heading+'<p class="muted">Last recorded session: '+esc(row.session_date)+' · '+esc(qty(row.session_index+1))+' session(s) · '+esc(VERSION)+'</p>'+
 '<div class="research-compare" role="group" aria-label="Stored cumulative return by strategy and transaction cost">'+visual+'</div>'+
 '<div class="table" tabindex="0" role="region" aria-label="Virtual research portfolios"><table><thead><tr><th>Strategy</th><th>Cost (bps)</th><th>NAV</th><th>Return</th><th>Max DD</th><th>Exposure</th><th>Fees</th><th>Turnover</th><th>Status</th></tr></thead><tbody>'+body+'</tbody></table></div><p class="muted">Bars are scaled to the highest absolute recorded return in this group; color indicates its sign. They are not an investment ranking. Adjusted IEX daily bars; hypothetical next-close fills; 21-session rebalancing; 10% peak drawdown intervention except buy-and-hold. No leverage. Missing sessions halt the research sequence rather than backfilling. These independent virtual portfolios are not broker holdings. Short histories do not establish profitability.</p></section>';
}
module.exports={panel};
