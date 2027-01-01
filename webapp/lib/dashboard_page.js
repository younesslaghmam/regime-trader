const styles=require('./dashboard_styles');
const {esc,num,usd,qty,compactQty,pct,signedMoney,signedSmallMoney,signedPct,signedPoints,tone,tick,time,label,freshness,duration}=require('./dashboard_format');
const {hourlySeries,selectRange,equityChart,benchmarkChart}=require('./dashboard_chart');
const {capital:computeCapital,rebalance,terminal,orderQuality,weights,gross,sum}=require('./dashboard_metrics');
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

function overview({snapshot:s,state,config,authorization:auth,now,daily,cumulative,capital,bound,meta}) {
  const snapshotAge=freshness(s?.observed_at,now,10*60_000);
  const rec=freshness(state.lastReconciled,now,45*60_000);
  const market=typeof s?.market_open==='boolean'?(s.market_open?'Market open':'Market closed'):'Market unavailable';
  const reg=label(state.strategy?.daily?.regime);
  const next=state.nextWindow || s?.next_open;
  return `<section id="overview" aria-labelledby="overview-heading">
    <div class="intro"><div><h1 id="overview-heading">Portfolio overview</h1>
      <div class="status-list status-dots">${pill('Autonomous · '+auth.text,auth.type)}${pill(market,s?.market_open?'ok':'')}
        ${pill(snapshotAge.text==='Recent'?'Broker snapshot fresh':snapshotAge.text==='Stale'?'Broker snapshot stale':'Broker snapshot unavailable',snapshotAge.type)}</div>
    </div><div class="observation muted">Observed ${time(s?.observed_at)} <span>· Paris time</span></div></div>
    <div class="metrics">
      <article class="card equity-card">
        <h2 class="eyebrow">Portfolio equity · USD</h2><strong class="equity">${usd(s?.equity)}</strong>
        <div class="field-grid">${field('Daily P&L',signedMoney(daily.amount),'Broker prior equity · '+signedPct(daily.rate),tone(daily.amount))}
          ${field('Cumulative P&L',signedMoney(cumulative.amount),'Starting capital · '+signedPct(cumulative.rate),tone(cumulative.amount))}</div>
      </article>
      <article class="card">
        ${title('Capital & exposure')}
        <div class="field-grid">${field('Starting capital',config?.initialized_at?usd(num(meta.limits?.initial_cash)):'—')}
          ${field('Available cash',usd(s?.cash),'Broker cash')}${field('Invested capital',usd(capital.invested),'Sum of position values')}
          ${field('Holdings',s?qty(capital.actual.length):'—')}
          ${field('Actual exposure',pct(capital.exposure),'Gross market value / equity')}
          ${field('Executable target',pct(gross(capital.target)),capital.target?'Last recorded target':'Target unavailable')}
          ${field('Indicative remaining',capital.target&&capital.exposure!==null?
            pct(Math.max(0,gross(capital.target)-capital.exposure)):'—','Gross target exposure minus actual exposure')}</div>
      </article>
      <article class="card engine-card">
        ${title('Autonomous trading')}
        ${list([['Signal regime',esc(reg)+' <small>at '+esc(state.strategy?.daily?.signalDate)+'</small>'],
          ['Market',esc(market)],['Next eligible window',time(next)],
          ['Last successful run',time(state.lastSuccess)],
          ['Last reconciliation',time(state.lastReconciled)+' '+pill(rec.text,rec.type)],
          ['Authorization expiry',time(config?.armed_until)],
          ['Account binding',bound===true?'Verified':bound===false?'Unverified':'Unavailable']])}
        <p class="note">Armed permits eligible orders. A market opening does not guarantee a submission.</p>
      </article>
    </div>
  </section>`;
}

function allocation({snapshot:s,capital}) {
  const {actual,exposure,target}=capital;
  if(!s || !(s.equity>0)) return empty('Capital allocation is unavailable.');
  const pos=[...actual].sort((a,b)=>b.value-a.value);
  const cash=s.cash/s.equity;
  const assets=pos.slice(0,5).map(p=>({symbol:p.symbol,weight:p.weight,color:assetColor(p.symbol)}));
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
function assetColor(symbol) {
  return 'asset-'+[...symbol].reduce((n,c)=>n+c.charCodeAt(0),0)%6;
}

function portfolio(data) {
  const {snapshot:s,capital,state}=data;
  const {actual,target}=capital;
  const stocks=new Map(actual.map(p=>[p.symbol,p]));
  for(const symbol of Object.keys(target || {})) if(!stocks.has(symbol)) stocks.set(symbol,null);
  const rows=[...stocks].map(([symbol,p])=>{
    const actualWeight=p?.weight ?? (s&&s.equity>0?0:null),targetWeight=target?.[symbol] ?? (target?0:null);
    return ['<i class="key '+assetColor(symbol)+'" aria-hidden="true"></i>'+esc(symbol)+
      '<small class="cell-meta">'+(p?'Held':'Proposed')+'</small>',
      p?usd(p.value):'—',
      p?'<span class="'+tone(p.pnl)+'">'+signedMoney(p.pnl)+'</span> · '+signedPct(p.pnlRate):'—',
      '<span class="weight-value">'+pct(actualWeight)+'</span><span class="weight-track"><i style="width:'+
        Math.min(100,(actualWeight||0)*500).toFixed(2)+'%"></i></span>',
      '<span class="weight-value">'+pct(targetWeight)+'</span><span class="weight-track target-track"><i style="width:'+
        Math.min(100,(targetWeight||0)*500).toFixed(2)+'%"></i></span>',
      targetWeight!==null&&s?usd(targetWeight*s.equity):'—',
      targetWeight!==null&&actualWeight!==null&&s?signedMoney((targetWeight-actualWeight)*s.equity):'—'];
  });
  const requirements=rebalance(s,capital,state.proposed);
  return `<section class="card stack" id="portfolio" aria-labelledby="portfolio-heading">
    <h2 id="portfolio-heading">Portfolio allocation</h2>
    ${allocation(data)}
    <h3>Holdings &amp; targets</h3>
    ${rows.length?table('Holdings and target allocation',['Ticker','Market value','Unrealized P&L / return','Actual','Target','Target value','Indicative Δ'],rows):
      empty(s?'No open positions or executable targets.':'Holdings are unavailable.')}
    <p class="mobile-table-hint">Scroll the holdings table sideways for targets and indicative differences.</p>
    <p class="note">Actual holdings use the broker snapshot. Unrealized return derives from broker market value and unrealized P&L. Targets are the last recorded plan.</p>
    ${details('Rebalance requirements',
      requirements?.rows.length?table('Indicative rebalance requirements',['Ticker','Side','Actual','Target','Estimated order'],
        requirements.rows.map(p=>[esc(p.symbol)+(p.newHolding?'<small class="cell-meta">New holding</small>':''),
          '<span class="'+(p.side==='buy'?'up':'down')+'">'+esc(p.side.toUpperCase())+'</span>',
          pct(p.actual),pct(p.target),usd(p.amount)]))+
        '<p class="note">Indicative purchases '+usd(requirements.buy)+' · sales '+usd(requirements.sell)+
        '. Estimates from the last engine proposal, subject to risk checks and execution conditions.</p>':
        empty(state.rebalance?'No remaining requirements reported by the engine.':'Rebalance data unavailable.'))}
  </section>`;
}

function performanceData({rows,performanceRows}) {
  const all=hourlySeries(rows || []);
  let match=null;
  try {
    match=compare(performanceRows || []);
    if(match?.points.some(point=>tick(point.date)===null || !Number.isFinite(point.account) || !Number.isFinite(point.spy))) match=null;
  } catch {}
  return {all,match,matched:match?.points.length>=2};
}
function performance(data) {
  const {historyError,performanceError,marks,state,daily,cumulative,range='week',view='standard',meta,now,
    staticPreview=false,previewName='preview'}=data;
  const {all,match,matched}=performanceData(data);
  const points=selectRange(all,range,now);
  const stats=observations(Array.isArray(marks)?marks:[]);
  const latest=points.at(-1),first=points[0];
  const period=first&&latest?time(new Date(first.timestamp).toISOString())+' – '+time(new Date(latest.timestamp).toISOString()):'Unavailable';
  const links=(items,param)=>items.map(([name,value])=>'<a class="chart-choice '+
    ((param==='range'?range:view)===value?'selected':'')+'"'+
    ((param==='range'?range:view)===value?' aria-current="true"':'')+
    ' href="'+(staticPreview?esc(previewName)+'-'+(param==='range'?value:range)+'-'+
      (param==='view'?value:view)+'.html':'/api/dashboard?range='+
      (param==='range'?value:range)+'&view='+(param==='view'?value:view))+
    '#performance">'+esc(name)+'</a>').join('');
  return `<section class="card wide stack" id="performance" aria-labelledby="performance-heading">
    <div class="card-head"><div><h2 id="performance-heading">Performance</h2><p class="note muted">Broker paper equity · hourly observations</p></div>
      ${pill(historyError?'History unavailable':points.length+' observations',historyError?'warn':'')}</div>
    <div class="chart-controls" role="group" aria-label="Equity history range">${links([['24h','day'],['7d','week'],['30d','month'],['All','all']],'range')}</div>
    <div class="chart-controls" role="group" aria-label="Equity chart scale">${links([['Baseline scale','standard'],['Zoomed · small changes','zoom'],['Return %','return']],'view')}</div>
    ${historyError?empty('Equity history could not be loaded.'):
      `<figure>${equityChart(points,{mode:view,baseline:num(meta.limits?.initial_cash),range})}
      <figcaption>${period} · Paris time · ${view==='standard'?
        (num(meta.limits?.initial_cash)>0?'Scale anchored to verified starting capital.':
          'Starting capital unavailable; observed scale shown.'):'Zoomed or return view.'}
      Missing periods are not interpolated. Gaps over 3 hours break the line.
      ${range==='all'&&all.length===1000?'Showing at most the latest 1,000 hourly records.':''}</figcaption></figure>`}
    <div class="field-grid three">${field('Daily return',signedPct(daily.rate),'Vs broker prior equity',tone(daily.rate,'pct'))}
      ${field('Cumulative return',signedPct(cumulative.rate),'Since autonomous initialization',tone(cumulative.rate,'pct'))}
      ${field('Observed drawdown',pct(num(state.summary?.drawdown)),'Latest engine risk observation',tone(num(state.summary?.drawdown),'pct'))}</div>
    <div class="benchmark-teaser">
      <h3>Paper vs SPY <small>matched post-close sessions</small></h3>
      ${matched?'<div class="field-grid three">'+field('Paper',signedPct(match.accountReturn),'Equity change',tone(match.accountReturn,'pct'))+
        field('SPY',signedPct(match.spyReturn),'Unadjusted IEX price',tone(match.spyReturn,'pct'))+
        field('Difference',signedPoints(match.spread),'Percentage points',tone(match.spread,'pct'))+'</div>'+
        '<p class="note">'+esc(match.first)+' – '+esc(match.last)+' · '+match.points.length+' paired sessions</p>':
        empty(performanceError?'Benchmark unavailable.':'At least two paired observations required.')}
      <p class="note">Cash weight and account flows affect this comparison. Relative return alone does not establish strategy superiority.</p>
    </div>
  </section>`;
}
function performanceDetails(data) {
  const {match,matched}=performanceData(data);
  const stats=observations(Array.isArray(data.marks)?data.marks:[]);
  return `<details class="detail-region" id="performance-detail"><summary>Performance comparison &amp; observation details</summary>
    <div class="detail-body detail-columns">
      <div class="stack"><h2>Paper equity vs SPY price</h2>
        ${data.performanceError?empty('Benchmark observations are unavailable.'):
          !matched?empty('At least two matched post-close observations are needed.'):
          '<figure>'+benchmarkChart(match)+'<figcaption>'+esc(match.first)+' – '+esc(match.last)+' · '+
          match.points.length+' paired exchange sessions · base 0% on first pair. Missing sessions are not interpolated.</figcaption></figure>'+
          '<div class="legend"><span><i class="key" aria-hidden="true"></i>Paper equity</span>'+
          '<span><i class="key spy-key" aria-hidden="true"></i>SPY price</span></div>'}
        <p class="note">Stored first baseline plus up to 90 recent paired sessions. SPY is unadjusted IEX price without dividends.
          Account equity may include cash movements and manual activity. This is not a controlled strategy comparison.</p></div>
      <div class="stack"><h2>Observed sessions</h2>
        ${stats?list([['Sessions',esc(stats.sessions+' · '+stats.first+' to '+stats.last)],
          ['Maximum observed drawdown',pct(stats.maxDrawdown)],
          ['Mean daily turnover',pct(stats.dailyTurnover)]])+
          '<p class="note">Up to 90 reconciled session marks. Missing sessions excluded.</p>':
          empty('No reconciled session marks available.')}</div>
    </div></details>`;
}

function activity({orders,snapshot:s,autoUnavailable,state,marks}) {
  const recent=orders.filter(terminal);
  const pending=orders.filter(o=>!terminal(o));
  const ledgerRows=items=>items.map(o=>{
    const q=orderQuality(o);
    return [esc(o.symbol)+'<small class="cell-meta '+(o.side==='buy'?'up':o.side==='sell'?'down':'')+'">'+esc(o.side?.toUpperCase())+'</small>',
      esc(label(o.phase))+(terminal(o)?'':'<small class="cell-meta warn">Pending reconciliation</small>'),
      q.notional===null?'—':usd(q.notional),
      usd(o.fill_price)+'<small class="cell-meta" title="Full quantity: '+esc(qty(o.fill_qty))+' shares">'+
        compactQty(o.fill_qty)+' / '+compactQty(o.qty)+' sh</small>',
      time(o.updated_at),
      q.midpoint===null?'—':usd(q.midpoint),
      q.slippage===null?'—':'<span class="'+tone(-q.slippage,'small')+'">'+signedSmallMoney(q.slippage)+'</span>'+
        '<small class="cell-meta">'+(Number.isFinite(q.bps)?q.bps.toFixed(2)+' bps':'—')+'</small>'];
  });
  const headings=['Order','Status','Executed','Average / quantity','Updated · Paris','Submission midpoint','Slippage'];
  const broker=s?.orders || [];
  const mark=Array.isArray(marks)?marks.find(m=>Number.isFinite(m.mark?.turnover)):null;
  return `<section class="card stack" id="activity">
    ${title('Activity','Autonomous order ledger · Paris time')}
    <h3>Recent autonomous orders</h3>
    ${recent.length?table('Recent autonomous orders',headings,ledgerRows(recent),'orders-table'):
      empty(autoUnavailable?'Autonomous order history unavailable.':'No recently completed autonomous orders.')}
    <p class="mobile-table-hint">Scroll order tables sideways for execution quality and timestamps.</p>
    <h3>Pending reconciliation</h3>
    ${pending.length?table('Autonomous orders pending reconciliation',headings,ledgerRows(pending),'orders-table'):
      empty(autoUnavailable?'Pending ledger unavailable.':'No unresolved orders in the latest ledger.')}
    ${details('Broker open orders'+(s?' · '+broker.length:''),
      broker.length?table('Broker open orders',['Ticker','Side','Status','Filled / order'],broker.map(o=>
        [esc(o.symbol),esc(label(o.side)),esc(label(o.status)),compactQty(o.filled)+' / '+compactQty(o.qty)])):
        empty(s?'No open orders on the broker snapshot.':'Broker orders are unavailable.'))}
    <div class="field-grid">${field('Recorded traded notional',usd(num(state.executionMetrics?.traded)),'Engine aggregate, not daily turnover')}
      ${field('Latest session turnover',pct(num(mark?.mark?.turnover)),mark?esc(mark.trade_day):'No session mark')}
      ${field('Recorded realized P&L',usd(num(state.executionMetrics?.realized)),'Engine aggregate; sale-level basis unavailable')}</div>
    <p class="note">Submission midpoint and signed slippage use a recorded quote and filled quantity. Positive slippage is adverse.
      A blank value means no reliable quote or fill. Company names are unavailable in the verified order ledger.</p>
  </section>`;
}

function strategy({state,capital}) {
  const plan=state.rebalance, signal=state.strategy?.daily;
  const theoretical=weights(plan?.theoretical), executable=capital.target;
  return `<section class="card stack" id="strategy">
    ${title('Strategy & research')}
    ${list([['Autonomous regime',esc(label(signal?.regime))],['Signal session',esc(signal?.signalDate)],
      ['Previous regime',esc(label(state.previousRegime))],
      ['Theoretical exposure',pct(gross(theoretical))],['Executable exposure',pct(gross(executable))],
      ['Actual exposure',pct(capital.exposure)],
      ['Rebalance',esc(label(plan?.status))]])}
    <p class="note">Theoretical is the research signal. Executable applies trading constraints.
      Actual is the broker position. Details below remain read-only.</p>
  </section>`;
}
function strategyDetails({state,capital,engineRows,engineError,control,researchRow,researchError}) {
  const plan=state.rebalance,theoretical=weights(plan?.theoretical),executable=capital.target;
  const symbols=[...new Set([...Object.keys(theoretical||{}),...Object.keys(executable||{})])];
  const notes=[...(plan?.differences||[]),...(plan?.skipped||[])];
  return `<div class="detail-regions" aria-label="Expanded dashboard details">
    <details class="detail-region" id="autonomous-detail"><summary>Autonomous targets &amp; decisions</summary><div class="detail-body stack">
      ${symbols.length?table('Theoretical and executable targets',['Ticker','Theoretical','Executable','Actual'],
        symbols.map(symbol=>[esc(symbol),pct(theoretical?.[symbol]??(theoretical?0:null)),
          pct(executable?.[symbol]??(executable?0:null)),
          pct(capital.actual.find(p=>p.symbol===symbol)?.weight??(capital.exposure!==null?0:null))])):
        empty(theoretical&&executable?'The recorded target is cash.':'Target details are unavailable.')}
      ${notes.length?'<h3>Excluded or deferred</h3><ul class="list-plain">'+
        notes.map(n=>'<li>'+esc([n.symbol,n.reason].filter(Boolean).join(' · '))+'</li>').join('')+'</ul>':
        '<p class="note">No excluded or deferred securities in the last plan.</p>'}
      ${list([['Regime changed',time(state.regimeChangedAt)],['Strategy version',esc(state.strategy?.version)],
        ['Plan recorded',time(plan?.startedAt)]])}
    </div></details>
    <details class="detail-region" id="shadow-detail"><summary>Legacy shadow &amp; manual pilot · advisory only</summary>
      <div class="detail-body">${enginePanel(engineRows,engineError,control?{stopped:control.stopped,reason:control.reason}:null)}</div></details>
    <details class="detail-region" id="research-detail"><summary>Virtual research portfolios · 5 strategies, 10 and 25 bps</summary>
      <div class="detail-body">${researchPanel(researchRow,researchError)}</div></details>
  </div>`;
}

function system({authorization:auth,state,config,runtime,control,meta,snapshot:s,now,capital,bound}) {
  const stop=typeof control?.stopped==='boolean'?(control.stopped?'Active':'Released'):'Unavailable';
  const halt=runtime?runtime.halted_at?'Active':'Clear':'Unavailable';
  const rec=freshness(state.lastReconciled,now,45*60_000);
  const last=freshness(state.lastSuccess,now,45*60_000);
  const reason=runtime?.halt_reason || (stop==='Active'?control?.reason:null);
  return `<section class="card stack" id="system">
    ${title('System & risk')}
    ${list([['Authorization',pill(auth.text,auth.type)],['Expiry',time(config?.armed_until)],
      ['Time remaining',esc(duration(config?.armed_until,now))],
      ['Emergency stop',pill(stop,stop==='Active'?'danger':stop==='Unavailable'?'warn':'')],
      ['Persistent halt',pill(halt,halt==='Active'?'danger':halt==='Unavailable'?'warn':'')],
      ['Halt reason',reason?esc(reason):halt==='Clear'?'None':'Unavailable'],
      ['Engine',esc(label(state.status))],
      ['Last successful run',time(state.lastSuccess)+' '+pill(last.text,last.type)],
      ['Reconciliation',time(state.lastReconciled)+' '+pill(rec.text,rec.type)],
      ['Exposure / cap',pct(capital.exposure)+' / '+pct(num(meta.limits?.gross))],
      ['Account binding',bound===true?'Verified':bound===false?'Unverified':'Unavailable']])}
    <p class="note">A halt blocks new submissions. Existing holdings remain until separately traded or liquidated.
      Authorization expiry does not liquidate positions.</p>
  </section>`;
}
function systemDetails({state,config,runtime,control,meta,snapshot:s,now,capital,marks,bound}) {
  const risk=meta.limits;
  const latestMark=Array.isArray(marks)?marks.find(row=>Number.isFinite(row.mark?.turnover)):null;
  const telegram=meta.telegram||{mode:'Unavailable',available:false};
  const recent=freshness(s?.observed_at,now,10*60000);
  const drawdown=num(state.summary?.drawdown);
  const daily=num(state.summary?.dailyPnl),prior=num(state.summary?.lastEquity);
  const dailyRate=daily!==null&&prior>0?daily/prior:null;
  return `<details class="detail-region" id="risk-detail"><summary>Risk limits, diagnostics &amp; Telegram monitoring</summary>
    <div class="detail-body detail-columns">
      <div class="stack"><h2>Risk limits &amp; observations</h2>
        ${risk?list([['Actual gross / cap',pct(capital.exposure)+' / '+pct(num(risk.gross))],
          ['Latest drawdown / limit',pct(drawdown)+' / '+pct(num(risk.drawdown))],
          ['Latest daily loss / limit',signedPct(dailyRate)+' / '+pct(num(risk.daily_loss))],
          ['Latest marked turnover / limit',pct(num(latestMark?.mark?.turnover))+' / '+pct(num(risk.turnover))+
            (latestMark?' · '+esc(latestMark.trade_day):'')],
          ['Order minimum / maximum',usd(risk.min_order)+' / '+usd(risk.max_order)],
          ['Holdings / cap',(s?qty(capital.actual.length):'—')+' / '+qty(risk.holdings)],
          ['Cash reserve',pct(num(risk.reserve))],['Position concentration cap',pct(num(risk.weight))]]):
          empty('Approved risk limits unavailable.')}
        <p class="note">Risk observations are from the latest saved engine state or completed session mark. They may age outside execution windows.</p></div>
      <div class="stack"><h2>System diagnostics</h2>
        ${list([['Account binding',bound===true?'Verified':bound===false?'Unverified':'Unavailable'],
          ['Broker account',esc(label(s?.account_status))],
          ['Broker restriction',typeof s?.blocked==='boolean'?(s.blocked?'Blocked':'Unblocked'):'Unavailable'],
          ['Market data',pill(recent.text,recent.type)],['Snapshot observed',time(s?.observed_at)],
          ['Last successful invocation',time(state.lastSuccess)],['Last reconciliation',time(state.lastReconciled)],
          ['Next eligible window',time(state.nextWindow||s?.next_open)],
          ['Halt recorded',time(runtime?.halted_at)],['Halt reason',esc(runtime?.halt_reason||
            (control?.stopped?control.reason:null))]])}
        <h3>Telegram V1.1 delivery</h3>
        ${list([['Monitoring mode',esc(telegram.mode)],
          ['Last successful delivery',time(telegram.lastDelivered)],
          ['Last attempt',time(telegram.lastAttempt)],
          ['Delivery issues · 24h',telegram.available?
            esc(String(telegram.issues)+(telegram.issuesCapped?' or more':'')):'Unavailable'],
          ['Latest daily report',time(telegram.daily)],['Latest weekly report',time(telegram.weekly)]])}
        <p class="note">Delivery history is unavailable without a bounded, approved read-only database projection.
          No recorded error is not proof of delivery.</p></div>
    </div></details>`;
}

function renderDashboard({snapshot=null,rows=[],historyError=false,engineRows=[],engineError=false,control=null,
  performanceRows=[],performanceError=false,researchRow=null,researchError=false,autoView=null,autoEnabled=false,
  autoError=false,bound=null,executionConfigured=false,meta={},now=Date.now(),synthetic=false,
  range='week',view='standard',staticPreview=false,previewName='preview'}) {
  const [runtimeRows=[],configRows=[],orders=[],marks=[]]=autoView || [];
  const runtime=runtimeRows[0], config=configRows[0], state=runtime?.state || {};
  const equity=num(snapshot?.equity), prior=num(snapshot?.last_equity);
  meta=meta||{};
  const initial=num(meta.limits?.initial_cash);
  const returns=base=>({amount:equity!==null&&base>0?equity-base:null,rate:equity!==null&&base>0?equity/base-1:null});
  const capital=computeCapital(snapshot,state.rebalance?.executable);
  const authorizationStatus=authorization({enabled:autoEnabled,error:autoError,config,runtime,control,bound,executionConfigured,now});
  const data={snapshot,rows,historyError,engineRows,engineError,control,performanceRows,performanceError,researchRow,
    researchError,orders,marks,state,config,runtime,authorization:authorizationStatus,autoUnavailable:autoError||!runtime,
    daily:returns(prior),cumulative:returns(config?.initialized_at?initial:null),capital,meta,now,bound,
    range,view,staticPreview,previewName};
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Regime Trader · Paper dashboard</title><style>${styles}</style></head><body>
    <a class="skip" href="#main">Skip to dashboard</a>
    <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>Regime Trader</div>
      <div class="header-tools">${synthetic?pill('Synthetic preview','warn'):''}${pill('PAPER · READ ONLY')}
      <a class="refresh" href="${staticPreview?esc(previewName)+'.html':synthetic?'':'/api/dashboard'}">Refresh</a></div></header>
    <nav class="navigation" aria-label="Dashboard sections"><div class="nav-inner">
      ${nav.map(([id,text])=>'<a href="#'+id+'">'+esc(text)+'</a>').join('')}</div></nav>
    <main id="main" tabindex="-1">${snapshot?'':'<p class="callout warn">Broker account unavailable. Check configuration and try again.</p>'}
      ${overview(data)}
      <div class="workspace-grid">${performance(data)}${system(data)}${portfolio(data)}${strategy(data)}${activity(data)}</div>
      <div class="detail-regions">${performanceDetails(data)}${strategyDetails(data)}${systemDetails(data)}</div>
      <footer>Read-only paper account dashboard. Equity observations may include cash movements and manual activity. Timestamp displays use Europe/Paris unless marked as exchange session dates.</footer>
    </main></body></html>`;
}

module.exports={renderDashboard};
