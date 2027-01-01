// Render independent research books; no broker balance or order controls.
const {VERSION,START,NAMES,COSTS}=require('./research_model');
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'$'+n.toFixed(2),pct=n=>(100*n).toFixed(2)+'%';
const labels=['Adaptive momentum','SPY trend filter','SPY 50% / cash 50%','SPY matched gross','SPY buy and hold'];
function panel(row,error=false){
 const heading='<section><h2>Independent virtual strategies</h2><p class="muted">Research only · 5 strategies × 2 cost assumptions · $500 each · no broker orders</p>';
 if(error)return heading+'<p class="warn">Research ledger unavailable. Check migration and collector logs.</p></section>';
 if(!row)return heading+'<p class="muted">Waiting for the first completed session on or after '+START+'. Targets execute hypothetically at the following close.</p></section>';
 if(!Array.isArray(row.book)||row.book.length!==10||row.book.some(p=>!NAMES.includes(p.name)||!COSTS.includes(p.bps)||![p.equity,p.cash,p.exposure,p.maxDrawdown,p.fees,p.turnover].every(Number.isFinite)))return heading+'<p class="warn">Invalid research ledger.</p></section>';
 const body=row.book.map(p=>'<tr><td>'+labels[NAMES.indexOf(p.name)]+'</td><td>'+p.bps+'</td><td>'+money(p.equity)+'</td><td class="'+(p.equity>=500?'up':'down')+'">'+pct(p.equity/500-1)+'</td><td>'+pct(p.maxDrawdown)+'</td><td>'+pct(p.exposure)+'</td><td>'+money(p.fees)+'</td><td>'+money(p.turnover)+'</td><td>'+(p.halted?'Halted':p.pending!==null?'Next-close target':'Tracking')+'</td></tr>').join('');
 return heading+'<p class="muted">Last recorded session: '+esc(row.session_date)+' · '+esc(row.session_index+1)+' session(s) · '+esc(VERSION)+'</p><div class="table" tabindex="0" role="region" aria-label="Virtual research portfolios"><table><thead><tr><th>Strategy</th><th>Cost (bps)</th><th>NAV</th><th>Return</th><th>Max DD</th><th>Exposure</th><th>Fees</th><th>Turnover</th><th>Status</th></tr></thead><tbody>'+body+'</tbody></table></div><p class="muted">Adjusted IEX daily bars; hypothetical next-close fills; 21-session rebalancing; 10% peak drawdown intervention except buy-and-hold. No leverage. Missing sessions halt the research sequence rather than backfilling. Check latest recorded date. This is not actual paper account performance, nor an exact replay of the historical Yahoo price snapshot.</p></section>';
}
module.exports={panel};
