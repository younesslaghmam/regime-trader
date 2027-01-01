// All dynamic strings escaped. Dashboard remains read-only.
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=n=>Number.isFinite(n)?(n*100).toFixed(2)+'%':'—';
const money=n=>Number.isFinite(n)?'$'+n.toFixed(2):'—';
function enginePanel(rows,unavailable=false,control=null){
 const stopLabel=control?.stopped===false?'Stop flag clear (not authorization)':control?.stopped===true?'STOP ACTIVE':'Unknown — submission denied';
 if(unavailable)return '<section><h2>Engine status</h2><p class="warn">Engine state unavailable. Run migration and verify schedule.</p></section>';
 if(!Array.isArray(rows)||!rows.length)return '<section><h2>Engine status</h2><p class="muted">No engine observations yet. Shadow mode is the default.</p></section>';
 const mode=process.env.ENGINE_MODE||'shadow';
 const row=rows.find(x=>x.mode===mode);
 if(!row)return '<section><h2>Engine status</h2><p class="muted">No state for current engine mode yet.</p></section>';
 const s=row.state||{},p=s.plan,r=s.risk||{};
 const age=Date.now()-new Date(s.lastTick).getTime();
 const freshness=Number.isFinite(age)&&age>=0&&age<45*60000?'Recent observation':'Older or unavailable observation';
 const d=mode==='shadow'&&s.dailyRisk?.baselineSignal===p?.signalDate?s.dailyRisk:null;
 const weights=Object.entries(d?.weights||p?.weights||{}).sort((a,b)=>b[1]-a[1]);
 const review=d?'<div class="grid"><div class="tile"><small>Latest reviewed regime</small><strong>'+esc(d.regime)+'</strong></div><div class="tile"><small>Monthly baseline gross</small><strong>'+pct(d.baseGross)+'</strong></div><div class="tile"><small>Effective advisory gross</small><strong>'+pct(d.gross)+'</strong></div><div class="tile"><small>Regime gross cap</small><strong>'+pct(d.cap)+'</strong></div><div class="tile"><small>Basket annualized vol (20 sessions)</small><strong>'+pct(d.volatility)+'</strong></div><div class="tile"><small>Completed review signal</small><strong>'+esc(d.signalDate)+'</strong></div></div><p class="muted">'+esc(d.reason)+' · Reviewed '+esc(d.reviewedAt)+'. No increase between monthly rebalances; advisory only.</p>':mode==='shadow'?'<p class="muted">Daily risk overlay awaiting first review; monthly baseline shown.</p>':'';
 const warning=s.halted||s.status==='data_error'?'<p class="warn">Last saved target is historical; current engine is halted or data is unavailable.</p>':'';
 const targets=weights.map(([symbol,w])=>'<tr><td>'+esc(symbol)+'</td><td>'+pct(w)+'</td><td>'+money(w*r.equity)+'</td></tr>').join('');
 const ledger=(Array.isArray(s.orders)?s.orders:[]).slice(-20).reverse().map(o=>'<tr><td>'+esc(o.symbol)+'</td><td>'+esc(o.side)+'</td><td>'+esc(o.phase)+(o.cancelOutcome?' · '+esc(o.cancelOutcome):'')+'</td><td>'+esc(o.filledQty)+' / '+esc(o.qty)+'</td></tr>').join('');
 const observed=(Array.isArray(s.observedOrders)?s.observedOrders:[]).slice(0,20).map(o=>'<tr><td>'+esc(o.symbol)+'</td><td>'+esc(o.side)+'</td><td>'+esc(o.status)+'</td><td>'+esc(o.filledQty)+' / '+esc(o.qty)+'</td></tr>').join('');
 return '<section><div class="top"><h2>Strategy engine</h2><span class="pill">'+esc(mode.toUpperCase())+'</span></div>'+
 '<div class="grid"><div class="tile"><small>Engine state</small><strong class="'+(s.halted?'warn':'')+'">'+esc(s.status)+'</strong></div>'+
 '<div class="tile"><small>Regime at signal</small><strong>'+esc(p?.regime)+'</strong></div>'+
 '<div class="tile"><small>Displayed target gross</small><strong>'+pct(weights.reduce((a,b)=>a+b[1],0))+'</strong></div>'+
 '<div class="tile"><small>Observed drawdown</small><strong>'+pct(r.drawdown)+'</strong></div>'+
 '<div class="tile"><small>Observed daily change</small><strong>'+pct(r.daily)+'</strong></div>'+
 '<div class="tile"><small>Paper arming flag</small><strong>'+ (row.armed===true?'Armed':'Disarmed')+'</strong></div></div>'+
 '<p><strong class="warn">Emergency control: '+esc(stopLabel)+'</strong> · '+esc(control?.reason)+'</p><p>'+esc(s.reason)+'</p><p class="muted">'+esc(freshness)+' · '+esc(s.lastTick)+'</p>'+
 review+warning+'<h2>'+(d?'Effective advisory target · '+esc(d.signalDate):'Latest target · '+esc(p?.signalDate))+'</h2>'+
 (targets?'<div class="table" tabindex="0" role="region" aria-label="Shadow target allocation"><table><thead><tr><th>Symbol</th><th>Target weight</th><th>Estimated value</th></tr></thead><tbody>'+targets+'</tbody></table></div>':'<p class="muted">No invested target available.</p>')+
 '<h2 style="margin-top:20px">Persistent engine order ledger</h2>'+
 (ledger?'<div class="table" tabindex="0" role="region" aria-label="Legacy engine order ledger"><table><thead><tr><th>Symbol</th><th>Side</th><th>Broker state</th><th>Filled / qty</th></tr></thead><tbody>'+ledger+'</tbody></table></div>':'<p class="muted">No engine order intents.</p>')+
 '<h2 style="margin-top:20px">Recent observed paper orders (shadow mode)</h2>'+
 (observed?'<div class="table" tabindex="0" role="region" aria-label="Shadow observed orders"><table><thead><tr><th>Symbol</th><th>Side</th><th>Status</th><th>Filled / qty</th></tr></thead><tbody>'+observed+'</tbody></table></div>':'<p class="muted">No observed orders.</p>')+
 '<p class="muted">Target only, not a fill or a recommendation. Scheduled loss checks are not continuous and a latched halt blocks new orders; it does not liquidate holdings. In armed paper-account configuration only, verified engine-owned pending orders may receive a cancellation request; check Alpaca for confirmation. No live trading.</p></section>';
}
module.exports={enginePanel};
