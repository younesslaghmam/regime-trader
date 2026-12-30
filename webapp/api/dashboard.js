const {dashboardAuth,snapshot,history,headers}=require('../lib/paper');
const {transport}=require('../lib/engine_transport');
const {autonomousPanel}=require('../lib/autonomous_panel');
const {enginePanel}=require('../lib/engine_panel');
const {performanceHistory}=require('../lib/performance');
const {panel:performancePanel}=require('../lib/performance_panel');
const {latest:researchLatest}=require('../lib/research_store');
const {panel:researchPanel}=require('../lib/research_panel');
const esc=s=>String(s??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(v);
const sign=v=>(v>=0?'+':'')+money(v);
const cls=v=>v>=0?'up':'down';
function chart(rows) {
  const values=rows.map(r=>Number(r.equity)).filter(Number.isFinite);
  if(values.length<2)return '<p class="muted">History will appear after at least two scheduled observations.</p>';
  const lo=Math.min(...values),hi=Math.max(...values),span=Math.max(hi-lo,.01);
  const pts=values.map((v,i)=>(12+i*576/(values.length-1)).toFixed(2)+','+(148-(v-lo)/span*128).toFixed(2)).join(' ');
  return '<svg viewBox="0 0 600 164" role="img" aria-label="Recent observed equity history"><path d="M12 148H588 M12 84H588 M12 20H588" stroke="#29384a" fill="none"/><polyline points="'+pts+'" fill="none" stroke="#45d9ae" stroke-width="2.5"/></svg><div class="foot"><span>Low '+money(lo)+'</span><span>High '+money(hi)+'</span></div>';
}
const css='*{box-sizing:border-box}body{margin:0;background:#0b1220;color:#e8eef8;font:15px system-ui,sans-serif}main{max-width:1000px;margin:auto;padding:24px 16px 48px}header,.foot,.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}h1{font-size:23px;margin:0}h2{font-size:16px;margin:0 0 14px}small,.muted,.foot{color:#9eafc6}a{color:#a7e8d5;text-decoration:none}a.refresh{padding:10px 16px;background:#1a2e3b;border:1px solid #33586a;border-radius:10px}section{border:1px solid #243246;border-radius:16px;background:#111c2c;padding:20px;margin-top:16px}.equity{font-size:40px;font-weight:700;letter-spacing:-1px;margin:8px 0}.up{color:#45d9ae}.down{color:#ff8790}.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.tile{background:#162338;border-radius:10px;padding:12px}.tile strong{display:block;font-size:19px;margin-top:5px}.pill{border:1px solid #376755;background:#17382f;color:#a7e8d5;border-radius:50px;padding:5px 10px;font-size:12px}.warn{color:#ffc775}.table{overflow-x:auto}table{width:100%;border-collapse:collapse;white-space:nowrap}th,td{text-align:right;padding:10px 8px;border-bottom:1px solid #263449}th:first-child,td:first-child{text-align:left}th{font-size:12px;color:#a4b1c5}svg{width:100%;height:auto}.bar{height:8px;border-radius:8px;background:#34465a;overflow:hidden}.bar i{display:block;height:100%;background:#45d9ae}footer{margin-top:24px;line-height:1.55}@media(max-width:550px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.equity{font-size:34px}section{padding:16px}.tile strong{font-size:17px}}';
function page(s,rows,historyError,engineRows=[],engineError=false,control=null,performanceRows=[],performanceError=false,researchRow=null,researchError=false,autoView=null,autoEnabled=false,autoError=false) {
  const change=s.equity-500, invested=s.equity>0?Math.max(0,Math.min(100,100*(s.equity-s.cash)/s.equity)):0;
  const pos=s.positions.map(p=>'<tr><td>'+esc(p.symbol)+'</td><td>'+esc(p.qty)+'</td><td>'+money(p.value)+'</td><td class="'+cls(p.pnl)+'">'+sign(p.pnl)+'</td></tr>').join('');
  const orders=s.orders.map(o=>'<tr><td>'+esc(o.symbol)+'</td><td>'+esc(o.side)+'</td><td>'+esc(o.status)+'</td><td>'+esc(o.filled)+' / '+esc(o.qty)+'</td></tr>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Regime Trader | Paper desk</title><style>'+css+'</style></head><body><main><header><div><h1>Regime Trader</h1><small>Personal paper trading desk</small></div><a class="refresh" href="/api/dashboard">Refresh</a></header><section><div class="top"><small>Portfolio equity · USD</small><span class="pill">PAPER · READ ONLY</span></div><div class="equity">'+money(s.equity)+'</div><strong class="'+cls(change)+'">'+sign(change)+' ('+(change/500*100).toFixed(2)+'%) from $500</strong><p class="muted">Observed '+esc(s.observed_at)+'</p><div class="grid"><div class="tile"><small>Cash</small><strong>'+money(s.cash)+'</strong></div><div class="tile"><small>Positions</small><strong>'+s.positions.length+'</strong></div><div class="tile"><small>Market</small><strong>'+ (s.market_open?'Open':'Closed')+'</strong></div><div class="tile"><small>Open orders</small><strong>'+s.orders.length+'</strong></div><div class="tile"><small>Account</small><strong>'+esc(s.account_status)+'</strong></div><div class="tile"><small>Trading restriction</small><strong class="'+(s.blocked?'warn':'up')+'">'+(s.blocked?'Blocked':'Unblocked')+'</strong></div></div><p>Net invested estimate: '+invested.toFixed(1)+'%</p><div class="bar"><i style="width:'+invested.toFixed(2)+'%"></i></div></section><section><h2>Recent observed equity · up to 168 hourly snapshots</h2>'+ (historyError?'<p class="warn">History unavailable; live account values above remain available.</p>':chart(rows))+'</section><section><h2>Holdings</h2>'+(pos?'<div class="table"><table><thead><tr><th>Symbol</th><th>Shares</th><th>Value</th><th>Unrealized P&amp;L</th></tr></thead><tbody>'+pos+'</tbody></table></div>':'<p class="muted">No open positions.</p>')+'</section><section><h2>Open orders</h2>'+(orders?'<div class="table"><table><thead><tr><th>Symbol</th><th>Side</th><th>Status</th><th>Filled / qty</th></tr></thead><tbody>'+orders+'</tbody></table></div>':'<p class="muted">No open orders.</p>')+'</section>'+enginePanel(engineRows,engineError,control)+performancePanel(performanceRows,performanceError)+researchPanel(researchRow,researchError)+autonomousPanel(autoView,autoEnabled,autoError,performanceRows,control)+'<footer class="muted">Read-only dashboard. Observations are not official NAV. Change from $500 includes any deposits or withdrawals. Engine checks are scheduled, not continuous.</footer></main></body></html>';
}
async function handler(req,res) {
  headers(res);
  if(req.method!=='GET'){res.statusCode=405;return res.end('Method not allowed');}
  if(!dashboardAuth(req.headers.authorization)){res.statusCode=401;res.setHeader('WWW-Authenticate','Basic realm="Paper desk", charset="UTF-8"');return res.end('Authentication required');}
  try {
    const s=await snapshot();
    let rows=[],historyError=false,engineRows=[],engineError=false,control=null,performanceRows=[],performanceError=false,researchRow=null,researchError=false;
    const autoEnabled=['shadow','execute'].includes(process.env.AUTO_PAPER_MODE);
    let autoView=null,autoError=false;
    await Promise.all([
      autoEnabled ? transport().autonomousView(s.account_key).then(v=>{autoView=v;}).catch(()=>{autoError=true;}) : null,
      history(s.account_key).then(v=>{rows=v;}).catch(()=>{historyError=true;}),
      transport().state(s.account_key).then(v=>{engineRows=v;}).catch(()=>{engineError=true;}),
      transport().control().then(v=>{control=v;}).catch(()=>{}),
      performanceHistory(s.account_key).then(v=>{performanceRows=v;}).catch(()=>{performanceError=true;}),
      researchLatest().then(v=>{researchRow=v;}).catch(()=>{researchError=true;})
    ]);
    res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(page(s,rows,historyError,engineRows,engineError,control,performanceRows,performanceError,researchRow,researchError,autoView,autoEnabled,autoError));
  }catch{res.statusCode=502;return res.end('Paper account unavailable. Verify server configuration and try again.');}
}
module.exports=handler;
module.exports.page=page;
