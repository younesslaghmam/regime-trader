const {panel:performancePanel}=require('./performance_panel');
const {observations}=require('./autonomous_performance');
const escape = value => String(value ?? '—').replace(/[&<>"']/g,char=>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money = v => Number.isFinite(v) ? '$'+v.toFixed(2) : '—';
const pct = v => Number.isFinite(v) ? (v*100).toFixed(2)+'%' : '—';
const weights = w => Object.entries(w || {}).map(([s,v])=>escape(s)+' '+pct(v)).join(', ') || 'Cash';
const item = (label,value) => '<tr><th>'+label+'</th><td>'+escape(value)+'</td></tr>';

function autonomousPanel(data,enabled,error,performanceRows=[],globalStop=null) {
  if (!enabled) return '';
  const [runtime=[],configs=[],orders=[],marks=[]] = data || [];
  const control = configs[0];
  const row = runtime[0];
  if (error || !control || !row) return '<section><h2>Autonomous paper</h2><p class="warn">'+
    (error?'Autonomous status unavailable.':'Waiting for the first registered invocation.')+'</p></section>';
  const s = row.state || {};
  const plan = s.rebalance;
  const r = s.summary;
  const m = s.executionMetrics;
  const stats = observations(marks);
  const series = performanceRows.filter(row=>Date.parse(row.observed_at)>=Date.parse(control.initialized_at));
  return '<section><h2>Autonomous paper</h2><div class="table"><table><tbody>'+
    item('Mode / stage',s.mode+' / '+control.stage)+
    item('Arming expires',control.armed_until)+item('Emergency stop',
      typeof globalStop?.stopped==='boolean'?(globalStop.stopped?'Active':'Released'):'Unavailable')+
    item('Next eligible market window',s.nextWindow)+
    item('Persistent halt',row.halt_reason)+item('Engine / rebalance',s.status+' / '+(plan?.status || '—'))+
    item('Last successful invocation',s.lastSuccess)+item('Last reconciliation',s.lastReconciled)+
    item('Version / signal',s.strategy?.version+' / '+s.strategy?.daily.signalDate)+
    item('Regime',s.strategy?.daily.regime)+item('Previous regime / change',[s.previousRegime,s.regimeChangedAt].filter(Boolean).join(' / '))+
    item('Equity / available without margin',money(s.actual?.equity)+' / '+money(s.actual?.buyingPower))+
    item('Daily P&L / return since initialization / drawdown',
      money(r?.dailyPnl)+' / '+pct(r?.cumulative)+' / '+pct(r?.drawdown))+
    item('Traded notional / realized P&L / unrealized P&L',
      money(m?.traded)+' / '+money(m?.realized)+' / '+money(m?.unrealized))+
    item('Slippage versus submission midpoint',money(m?.slippage))+
    item('Target / observed exposure',pct(Object.values(plan?.executable || {}).reduce((a,b)=>a+b,0))+' / '+pct(s.actual?.gross))+
    '</tbody></table></div><p>Theoretical target · '+weights(plan?.theoretical)+'</p><p>Executable target · '+
    weights(plan?.executable)+'</p><p>Indicative rebalance · '+
    (s.proposed || []).map(p=>escape(p.side)+' '+escape(p.symbol)+' '+money(p.notional)).join(', ')+
    '</p><ul>'+[...(plan?.differences || []),...(plan?.skipped || [])].map(x=>
      '<li>'+escape([x.symbol,x.reason].filter(Boolean).join(' · '))+'</li>').join('')+
    '</ul><h3>Recent autonomous orders</h3><div class="table"><table><thead><tr><th>Symbol</th><th>Side</th>'+
    '<th>Status</th><th>Filled / quantity</th><th>Average price</th><th>Updated</th></tr></thead><tbody>'+
    orders.map(o=>'<tr>'+[o.symbol,o.side,o.phase,o.fill_qty+' / '+o.qty,o.fill_price,o.updated_at]
      .map(value=>'<td>'+escape(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></section>'+
    (stats?'<section><h2>Autonomous account observations</h2><p>'+
      escape(stats.first)+' to '+escape(stats.last)+' · '+stats.sessions+' sessions</p><div class="table"><table><tbody>'+
      item('Average daily return / daily volatility',pct(stats.average)+' / '+pct(stats.volatility))+
      item('Observed max drawdown / average daily turnover',pct(stats.maxDrawdown)+' / '+pct(stats.dailyTurnover))+
      item('Daily Sharpe / Sortino against flat cash',[stats.sharpe,stats.sortino].map(v=>v?.toFixed(2) ?? '—').join(' / '))+
      '</tbody></table></div><div class="table"><table><thead><tr><th>Signal regime</th><th>Sessions</th>'+
      '<th>Mean exposure</th><th>Compounded observed return</th></tr></thead><tbody>'+
      Object.entries(stats.byRegime).map(([regime,x])=>'<tr><td>'+escape(regime)+'</td><td>'+x.count+'</td><td>'+
        pct(x.exposure)+'</td><td>'+pct(x.compound)+'</td></tr>').join('')+
      '</tbody></table></div><p class="muted">Up to 90 observed sessions. Regime groups may be nonconsecutive. Ratios use daily returns'+
      ' after at least 60 observations. Missing sessions are excluded.</p></section>':'')+
    (series.length?performancePanel(series,false,'Paper account vs SPY since autonomous initialization'): '');
}
module.exports = {autonomousPanel};
