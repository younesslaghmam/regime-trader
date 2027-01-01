const styles=require('./dashboard_styles');
const {esc,num,usd,qty,pct,signedMoney,signedPct,tone,tick,time,label,freshness}=require('./dashboard_format');
const {hourlySeries,equityChart,benchmarkChart}=require('./dashboard_chart');
const {compare}=require('./performance');
const {observations}=require('./autonomous_performance');
const {enginePanel}=require('./engine_panel');
const {panel:researchPanel}=require('./research_panel');

const empty=text=>'<p class="empty">'+esc(text)+'</p>';
const pill=(text,type='')=>'<span class="pill '+type+'">'+esc(text)+'</span>';
const details=(summary,content)=>'<details><summary>'+esc(summary)+'</summary><div class="detail-body stack">'+content+'</div></details>';
const list=rows=>'<dl class="list">'+rows.map(([key,value])=>'<div><dt>'+esc(key)+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
const field=(name,value,note='',type='')=>'<div class="field"><span>'+esc(name)+'</span><strong class="'+type+'">'+
  value+'</strong>'+(note?'<small>'+esc(note)+'</small>':'')+'</div>';
const title=(name,caption='')=>'<div class="card-head"><div><h2>'+esc(name)+'</h2>'+
  (caption?'<p class="muted note">'+esc(caption)+'</p>':'')+'</div></div>';
const sum=values=>values.reduce((a,b)=>a+b,0);
const weights=value=>value && typeof value==='object' && !Array.isArray(value) &&
  Object.values(value).every(w=>Number.isFinite(w)&&w>=0&&w<=1)?value:null;
const gross=map=>map===null?null:sum(Object.values(map));
const TERMINAL=new Set(['filled','canceled','expired','rejected','not_submitted']);
const nav=[['overview','Overview'],['performance','Performance'],['portfolio','Portfolio'],
  ['activity','Activity'],['strategy','Strategy & research'],['system','System & risk']];

function table(name,columns,rows,style='') {
  return '<div class="table '+style+'" tabindex="0" role="region" aria-label="'+esc(name)+'"><table aria-label="'+esc(name)+
    '"><thead><tr>'+columns.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(([nameCell,...rest])=>'<tr><th scope="row">'+nameCell+
    '</th>'+rest.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
}

function authorization({enabled,error,config,runtime,control,bound,executionConfigured,now}) {
  if(control?.stopped===true) return {text:'Emergency stop active',type:'danger'};
  if(runtime?.halted_at) return {text:'Persistent halt',type:'danger'};
  if(!enabled) return {text:'Autonomous off',type:''};
  if(error || !config || !runtime || control?.stopped!==false) return {text:'Authorization unavailable',type:'warn'};
  if(bound!==true) return {text:'Account binding unavailable',type:'warn'};
  const expiry=tick(config.armed_until);
  if(expiry!==null && expiry<=now) return {text:'Authorization expired',type:'warn'};
  if(!executionConfigured) return {text:runtime.state?.mode==='shadow'?'Monitoring only':'Execution disabled',type:''};
  if(!config.initialized_at || !['canary','full'].includes(config.stage) || expiry===null) return {text:'Disarmed',type:'warn'};
  return {text:'Armed · '+label(config.stage),type:'ok'};
}

function overview({snapshot:s,state,config,authorization:auth,now,daily,cumulative,capital,bound}) {
  const snapshotAge=freshness(s?.observed_at,now,10*60_000);
  const rec=freshness(state.lastReconciled,now,45*60_000);
  const market=typeof s?.market_open==='boolean'?(s.market_open?'Market open':'Market closed'):'Market unavailable';
  const reg=label(state.strategy?.daily?.regime);
  return `<section id="overview" aria-labelledby="overview-heading">
    <div class="intro"><div><h1 id="overview-heading">Portfolio overview</h1>
      <div class="status-list status-dots">${pill('Autonomous · '+auth.text,auth.type)}${pill(market,s?.market_open?'ok':'')}
        ${pill(snapshotAge.text==='Recent'?'Broker snapshot fresh':snapshotAge.text==='Stale'?'Broker snapshot stale':'Broker snapshot unavailable',snapshotAge.type)}</div>
    </div><div class="observation muted">Observed ${time(s?.observed_at)} <span>· Paris time</span></div></div>
    <div class="metrics">
      <article class="card equity-card">
        <h2 class="eyebrow">Portfolio equity · USD</h2><strong class="equity">${usd(s?.equity)}</strong>
        <div class="field-grid">${field('Daily P&L',signedMoney(daily.amount),'From broker prior equity · '+signedPct(daily.rate),tone(daily.amount))}
          ${field('Cumulative P&L',signedMoney(cumulative.amount),'Since autonomous initialization · '+signedPct(cumulative.rate),tone(cumulative.amount))}</div>
      </article>
      <article class="card">
        ${title('Capital & exposure')}
        <div class="field-grid">${field('Cash',usd(s?.cash),'Broker cash')}${field('Invested',usd(capital.invested),'Sum of position values')}
          ${field('Actual exposure',pct(capital.exposure),'Gross market value / equity')}${field('Executable target',pct(gross(capital.target)),capital.target?'Latest recorded rebalance target':'Target unavailable')}</div>
      </article>
      <article class="card engine-card">
        ${title('Autonomous trading')}
        ${list([['Signal regime',esc(reg)],['Last reconciliation',time(state.lastReconciled)+' '+pill(rec.text,rec.type)],['Approval expires',time(config?.armed_until)],
          ['Account binding',bound===true?'Verified':bound===false?'Unverified':'Unavailable']])}
      </article>
    </div>
  </section>`;
}

function allocation({snapshot:s,capital}) {
  const {actual,exposure,target}=capital;
  if(!s || !(s.equity>0)) return empty('Capital allocation is unavailable.');
  const pos=[...actual].sort((a,b)=>b.value-a.value);
  const cash=s.cash/s.equity;
  const assets=pos.slice(0,5).map((p,i)=>({symbol:p.symbol,weight:p.weight,color:'asset-'+i}));
  if(pos.length>5) assets.push({symbol:'Other holdings',weight:sum(pos.slice(5).map(p=>p.weight)),color:'asset-5'});
  assets.push({symbol:'Cash',weight:cash,color:'cash-color'});
  const validBar=assets.every(p=>Number.isFinite(p.weight)&&p.weight>=0) && Math.abs(sum(assets.map(p=>p.weight))-1)<.01;
  return (validBar?'<div class="allocation-bar" aria-hidden="true">'+assets.filter(p=>p.weight>0)
    .map(p=>'<span class="segment '+p.color+'" style="flex-basis:'+Math.min(100,p.weight*100).toFixed(4)+'%"></span>').join('')+'</div>':
    '<p class="note">Allocation bar unavailable. Reported values do not reconcile to equity within 1%.</p>')+
    '<ul class="allocation-list" aria-label="Capital allocation">'+assets.map(p=>'<li><span><i class="key '+p.color+
      '" aria-hidden="true"></i>'+esc(p.symbol)+'</span><strong>'+pct(p.weight)+'</strong></li>').join('')+'</ul>'+
    '<p class="note">Actual gross '+pct(exposure)+' · Executable cash target '+pct(target===null?null:Math.max(0,1-gross(target)))+'</p>';
}

function portfolio(data) {
  const {snapshot:s,capital,state}=data;
  const {actual,target}=capital;
  const stocks=new Map(actual.map(p=>[p.symbol,p]));
  for(const symbol of Object.keys(target || {})) if(!stocks.has(symbol)) stocks.set(symbol,null);
  const rows=[...stocks].map(([symbol,p])=>[esc(symbol),p?usd(p.value):s?'—':'Unavailable',
    p?'<span class="'+tone(p.pnl)+'">'+signedMoney(p.pnl)+'</span>':'—',
    pct(p?.weight ?? (s&&s.equity>0?0:null)),pct(target?.[symbol] ?? (target?0:null))]);
  const proposals=Array.isArray(state.proposed)?state.proposed:[];
  return `<section class="card stack" id="portfolio" aria-labelledby="portfolio-heading">
    <h2 id="portfolio-heading">Portfolio allocation</h2>
    ${allocation(data)}
    <h3>Holdings &amp; targets</h3>
    ${rows.length?table('Holdings and target allocation',['Ticker','Value','Unrealized P&L','Actual','Target'],rows):
      empty(s?'No open positions or executable targets.':'Holdings are unavailable.')}
    <p class="note">Values come from the broker snapshot. Targets come from the last recorded plan.</p>
    ${details('Rebalance requirements',
      proposals.length?table('Indicative rebalance requirements',['Ticker','Side','Estimated notional'],
        proposals.map(p=>[esc(p.symbol),esc(label(p.side)),usd(p.notional)]))+
        '<p class="note">Indicative differences from the engine’s observed positions. These are planning estimates.</p>':
        empty(state.rebalance?'No remaining requirements reported by the engine.':'Rebalance data unavailable.'))}
  </section>`;
}

function performance({rows,historyError,performanceRows,performanceError,marks,state,daily,cumulative}) {
  const points=hourlySeries(rows || []);
  let match=null;
  try {
    match=compare(performanceRows || []);
    if(match?.points.some(point=>tick(point.date)===null || !Number.isFinite(point.account) || !Number.isFinite(point.spy))) match=null;
  } catch {}
  const stats=observations(Array.isArray(marks)?marks:[]);
  const latest=points.at(-1),first=points[0];
  const matched=match?.points.length>=2;
  const period=first && latest?time(new Date(first.timestamp).toISOString())+' – '+time(new Date(latest.timestamp).toISOString()):'';
  return `<section class="card wide stack" id="performance" aria-labelledby="performance-heading">
    <div class="card-head"><div><h2 id="performance-heading">Performance</h2><p class="note muted">Hourly paper equity · USD</p></div>
      ${pill(historyError?'History unavailable':points.length+' observations',historyError?'warn':'')}</div>
    ${historyError?empty('Equity history could not be loaded.'):
      `<figure>${equityChart(points)}${period?'<figcaption>'+period+' · Paris time · gaps over 3h shown as breaks</figcaption>':''}</figure>`}
    <div class="field-grid three">${field('Daily return',signedPct(daily.rate),'Vs broker prior equity',tone(daily.rate))}
      ${field('Cumulative return',signedPct(cumulative.rate),'Since autonomous initialization',tone(cumulative.rate))}
      ${field('Observed drawdown',pct(num(state.summary?.drawdown)),'Latest engine risk observation',tone(num(state.summary?.drawdown)))}</div>
    ${details(matched?'Paper vs SPY · '+signedPct(match.accountReturn)+' / '+signedPct(match.spyReturn):'Paper vs SPY',
      performanceError?empty('Benchmark observations are unavailable.'):
      !matched?empty('At least two matched post-close observations are needed.'):
      '<figure>'+benchmarkChart(match)+'<figcaption>'+esc(match.first)+' – '+esc(match.last)+' · '+match.points.length+
      ' paired exchange observations · base 0% on first pair.</figcaption></figure>'+
      '<div class="legend"><span><i class="key" aria-hidden="true"></i>Paper account</span>'+
      '<span><i class="key spy-key" aria-hidden="true"></i>SPY price</span></div>'+
      '<p class="note">The stored baseline and up to 90 recent paired observations are shown. Gaps over four calendar days are broken.'+
      ' Account equity can include cash movements and manual activity. SPY uses unadjusted IEX closes.</p>')}
    ${details('Recent observations & drawdown',
      stats?list([['Autonomous session marks',esc(stats.sessions+' · '+stats.first+' to '+stats.last)],
        ['Maximum observed drawdown',pct(stats.maxDrawdown)],['Mean daily turnover',pct(stats.dailyTurnover)]])+
        '<p class="note">Up to 90 reconciled session marks. Missing sessions are excluded.</p>':
        empty('No reconciled session marks available.'))}
  </section>`;
}

function activity({orders,snapshot:s,autoUnavailable}) {
  const recent=orders.filter(o=>TERMINAL.has(o.phase));
  const pending=orders.filter(o=>!TERMINAL.has(o.phase));
  const ledgerRows=items=>items.map(o=>[
    esc(o.symbol)+'<small class="cell-meta '+(o.side==='buy'?'up':o.side==='sell'?'down':'')+'">'+esc(label(o.side))+'</small>',
    esc(label(o.phase))+'<small class="cell-meta">'+qty(o.fill_qty)+' / '+qty(o.qty)+' shares · '+usd(o.fill_price)+' avg.</small>',
    time(o.updated_at)
  ]);
  const headings=['Order','Execution','Ledger update (Paris)'];
  const broker=s?.orders || [];
  return `<section class="card stack" id="activity">
    ${title('Activity','Autonomous order ledger · Paris time')}
    <h3>Recent autonomous orders</h3>
    ${recent.length?table('Recent autonomous orders',headings,ledgerRows(recent),'orders-table'):
      empty(autoUnavailable?'Autonomous order history unavailable.':'No recently completed autonomous orders.')}
    <h3>Pending reconciliation</h3>
    ${pending.length?table('Autonomous orders pending reconciliation',headings,ledgerRows(pending),'orders-table'):
      empty(autoUnavailable?'Pending ledger unavailable.':'No unresolved orders in the latest ledger.')}
    ${details('Broker open orders'+(s?' · '+broker.length:''),
      broker.length?table('Broker open orders',['Ticker','Side','Status','Filled / order'],broker.map(o=>
        [esc(o.symbol),esc(label(o.side)),esc(label(o.status)),qty(o.filled)+' / '+qty(o.qty)])):
        empty(s?'No open orders on the broker snapshot.':'Broker orders are unavailable.'))}
  </section>`;
}

function strategy({state,capital,engineRows,engineError,control,researchRow,researchError}) {
  const plan=state.rebalance, signal=state.strategy?.daily;
  const theoretical=weights(plan?.theoretical), executable=capital.target;
  const symbols=[...new Set([...Object.keys(theoretical || {}),...Object.keys(executable || {})])];
  const notes=[...(plan?.differences || []),...(plan?.skipped || [])];
  return `<section class="card stack" id="strategy">
    ${title('Strategy & research')}
    ${list([['Autonomous regime',esc(label(signal?.regime))],['Signal session',esc(signal?.signalDate)],
      ['Theoretical exposure',pct(gross(theoretical))],['Executable exposure',pct(gross(executable))],
      ['Rebalance',esc(label(plan?.status))]])}
    ${details('Autonomous targets & decisions',
      (symbols.length?table('Theoretical and executable targets',['Ticker','Theoretical','Executable'],symbols.map(s=>
        [esc(s),pct(theoretical?.[s] ?? (theoretical?0:null)),pct(executable?.[s] ?? (executable?0:null))])):
        empty(theoretical && executable?'The recorded target is cash.':'Target details are unavailable.'))+
      (notes.length?'<ul class="list-plain">'+notes.map(n=>'<li>'+esc([n.symbol,n.reason].filter(Boolean).join(' · '))+'</li>').join('')+'</ul>':'')+
      list([['Previous regime',esc(label(state.previousRegime))],['Regime changed',time(state.regimeChangedAt)],
        ['Strategy version',esc(state.strategy?.version)],['Plan recorded',time(plan?.startedAt)]]))}
    ${details('Legacy shadow & manual pilot',enginePanel(engineRows,engineError,control?{stopped:control.stopped}:null))}
    ${details('Virtual research portfolios',researchPanel(researchRow,researchError))}
  </section>`;
}

function system({authorization:auth,state,config,runtime,control,meta,snapshot:s,now}) {
  const risk=meta.limits;
  const stop=typeof control?.stopped==='boolean'?(control.stopped?'Active':'Released'):'Unavailable';
  const halt=runtime?runtime.halted_at?'Active':'Clear':'Unavailable';
  const rec=freshness(state.lastReconciled,now,45*60_000);
  const last=freshness(state.lastSuccess,now,45*60_000);
  return `<section class="card stack" id="system">
    ${title('System & risk')}
    ${list([['Authorization',pill(auth.text,auth.type)],['Expiry',time(config?.armed_until)],
      ['Emergency stop',pill(stop,stop==='Active'?'danger':stop==='Unavailable'?'warn':'')],
      ['Persistent halt',pill(halt,halt==='Active'?'danger':halt==='Unavailable'?'warn':'')],
      ['Reconciliation',pill(rec.text,rec.type)],['Telegram V1.1',esc(meta.telegram || 'Unavailable')]])}
    ${details('Configured risk limits',risk?list([['Gross exposure cap',pct(num(risk.gross))],
      ['Position weight cap',pct(num(risk.weight))],['Holdings cap',qty(risk.holdings)],['Cash reserve',pct(num(risk.reserve))],
      ['Minimum / maximum order',usd(risk.min_order)+' / '+usd(risk.max_order)],['Daily turnover limit',pct(num(risk.turnover))],
      ['Daily loss threshold',pct(num(risk.daily_loss))],['Drawdown threshold',pct(num(risk.drawdown))]]):
      empty('Approved risk limits unavailable.'))}
    ${details('Diagnostics',list([['Broker account status',esc(label(s?.account_status))],
      ['Broker restriction',typeof s?.blocked==='boolean'?(s.blocked?'Blocked':'Unblocked'):'Unavailable'],
      ['Last successful run',time(state.lastSuccess)],['Run freshness',pill(last.text,last.type)],
      ['Last reconciliation',time(state.lastReconciled)],['Engine state',esc(label(state.status))],
      ['Next eligible window',time(state.nextWindow)],['Observed drawdown',pct(num(state.summary?.drawdown))],
      ['Available without margin',usd(state.actual?.buyingPower)],['Halt recorded',time(runtime?.halted_at)]])+
      '<p class="note">Freshness thresholds are 10 minutes for the broker snapshot and 45 minutes for engine observations. Scheduled readings may age while the market is closed.</p>')}
  </section>`;
}

function renderDashboard({snapshot=null,rows=[],historyError=false,engineRows=[],engineError=false,control=null,
  performanceRows=[],performanceError=false,researchRow=null,researchError=false,autoView=null,autoEnabled=false,
  autoError=false,bound=null,executionConfigured=false,meta={},now=Date.now(),synthetic=false}) {
  const [runtimeRows=[],configRows=[],orders=[],marks=[]]=autoView || [];
  const runtime=runtimeRows[0], config=configRows[0], state=runtime?.state || {};
  const equity=num(snapshot?.equity), prior=num(snapshot?.last_equity);
  const initial=num(meta.limits?.initial_cash);
  const returns=base=>({amount:equity!==null&&base>0?equity-base:null,rate:equity!==null&&base>0?equity/base-1:null});
  const actual=(snapshot?.positions || []).map(p=>({...p,weight:equity>0?Math.abs(p.value)/equity:null}));
  const invested=snapshot?sum(actual.map(p=>Math.abs(p.value))):null;
  const capital={actual,invested,exposure:equity>0?invested/equity:null,target:weights(state.rebalance?.executable)};
  const authorizationStatus=authorization({enabled:autoEnabled,error:autoError,config,runtime,control,bound,executionConfigured,now});
  const data={snapshot,rows,historyError,engineRows,engineError,control,performanceRows,performanceError,researchRow,
    researchError,orders,marks,state,config,runtime,authorization:authorizationStatus,autoUnavailable:autoError||!runtime,
    daily:returns(prior),cumulative:returns(config?.initialized_at?initial:null),capital,meta,now,bound};
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Regime Trader · Paper dashboard</title><style>${styles}</style></head><body>
    <a class="skip" href="#main">Skip to dashboard</a>
    <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>Regime Trader</div>
      <div class="header-tools">${synthetic?pill('Synthetic preview','warn'):''}${pill('PAPER · READ ONLY')}
      <a class="refresh" href="${synthetic?'':'/api/dashboard'}">Refresh</a></div></header>
    <nav class="navigation" aria-label="Dashboard sections"><div class="nav-inner">
      ${nav.map(([id,text])=>'<a href="#'+id+'">'+esc(text)+'</a>').join('')}</div></nav>
    <main id="main" tabindex="-1">${snapshot?'':'<p class="callout warn">Broker account unavailable. Check configuration and try again.</p>'}
      ${overview(data)}
      <div class="workspace-grid">${performance(data)}${portfolio(data)}${activity(data)}${strategy(data)}${system(data)}</div>
      <footer>Read-only paper account dashboard. Equity observations may include cash movements and manual activity. Timestamp displays use Europe/Paris unless marked as exchange session dates.</footer>
    </main></body></html>`;
}

module.exports={renderDashboard};
