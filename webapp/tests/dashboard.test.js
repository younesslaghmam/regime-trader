const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./fixtures/dashboard');
const {renderDashboard}=require('../lib/dashboard_page');
const {dashboardStatus,dashboardHistory}=require('../lib/dashboard_store');
const dashboard=require('../api/dashboard');
const {hourlySeries,equityChart,scale,selectRange}=require('../lib/dashboard_chart');
const {usd,pct,signedMoney,signedSmallMoney,signedPct,tone,compactQty}=require('../lib/dashboard_format');
const {capital,rebalance,terminal,orderQuality}=require('../lib/dashboard_metrics');

test('dashboard renders verified metrics, approvals, and distinct data sources',()=>{
  const html=renderDashboard(fixture());
  for(const entry of ['$518.42','+$4.86','+$18.42','36.90%','44.00%','08 Jan 2027, 12:13 CET',
    'Armed · Full','Partially filled','Legacy shadow &amp; manual pilot','Virtual research portfolios',
    'Delivery history is unavailable','Broker open orders','Paper vs SPY']) assert.ok(html.includes(entry),entry);
  for(const entry of ['private-fixture-account','private-fixture-order','private-fixture-broker','<script','<form'])
    assert.ok(!html.includes(entry),entry);
});

test('missing, stale and unavailable observations have visible states',()=>{
  assert.match(renderDashboard(fixture('missing')),/At least two valid observations/);
  assert.match(renderDashboard(fixture('missing')),/Authorization unavailable/);
  assert.match(renderDashboard(fixture('stale')),/Broker snapshot stale/);
  assert.match(renderDashboard(fixture('stale')),/Authorization expired/);
  assert.match(renderDashboard(fixture('unavailable')),/Broker account unavailable/);
  const stopped=fixture();
  stopped.control.stopped=true;
  assert.match(renderDashboard(stopped),/Autonomous · Emergency stop active/);
  const unknown=fixture();
  unknown.control=null;
  assert.match(renderDashboard(unknown),/Autonomous · Authorization unavailable/);
});

test('dashboard escapes upstream data and handles invalid chart points without fabricated zeros',()=>{
  const data=fixture();
  data.autoView[2][0].symbol='<img src=x onerror=alert(1)>';
  data.autoView[0][0].state.rebalance.differences[0].reason='</details><svg onload=alert(1)>';
  data.meta.telegram.mode='<script>no</script>';
  const html=renderDashboard(data);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('<svg onload'));
  assert.ok(!html.includes('<script>'));
  const series=hourlySeries([{observed_at:'',equity:450},{observed_at:'2027-01-05T12:00Z',equity:null},
    {observed_at:'2027-01-05T14:00Z',equity:'500'}]);
  assert.equal(series.length,1);
  assert.match(equityChart(series),/At least two valid observations/);
});

test('dashboard metadata uses only GET and projects approved limits and notification health',async()=>{
  const key='a'.repeat(64), seen=[];
  const opts={AUTO_PAPER_ACCOUNT_KEY:key,SUPABASE_URL:'https://synthetic.supabase.co',
    SUPABASE_SERVICE_KEY:'sb_secret_synthetic',TELEGRAM_MONITORING_V11:'on'};
  const data=await dashboardStatus(key,opts,async(url,request)=>{
    assert.equal(request.method,'GET');
    assert.equal(request.body,undefined);
    assert.ok(url.startsWith(opts.SUPABASE_URL));
    seen.push(url);
    return Response.json([{gross:.8,weight:.1,secret:'private-data'}]);
  });
  assert.equal(seen.length,1);
  assert.equal(data.limits.gross,.8);
  assert.equal(data.telegram.mode,'Enabled');
  assert.equal(data.telegram.available,false);
  assert.doesNotMatch(JSON.stringify(data),/private-data/);
  assert.equal((await dashboardStatus('b'.repeat(64),opts,()=>{throw Error('must not fetch');})).telegram.available,false);
});
test('hourly history fetches only bounded account equity observations for requested ranges',async()=>{
  const key='a'.repeat(64),seen=[];
  const opts={SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_SERVICE_KEY:'sb_secret_synthetic'};
  for(const [range,limit] of [['day','24'],['week','168'],['month','720'],['all','1000']]){
    const rows=await dashboardHistory(key,range,opts,async(url,request)=>{
      const parsed=new URL(url);
      assert.equal(request.method,'GET');
      assert.equal(request.body,undefined);
      assert.equal(parsed.searchParams.get('account_key'),'eq.'+key);
      assert.equal(parsed.searchParams.get('select'),'observed_at,equity');
      assert.equal(parsed.searchParams.get('limit'),limit);
      seen.push(range);
      return Response.json([{observed_at:'2027-01-05T12:00Z',equity:500}]);
    });
    assert.equal(rows.length,1);
  }
  assert.equal(seen.length,4);
});
test('rounded financial signs and colors agree, while tiny visible returns retain precision',()=>{
  assert.equal(usd(-.0001),'$0.00');
  assert.equal(signedMoney(-.0001),'$0.00');
  assert.equal(signedPct(-.00000001),'0.00000%');
  assert.equal(tone(-.0001),'');
  assert.equal(tone(-.00000001,'pct'),'');
  assert.equal(signedPct(.000003),'+0.00030%');
  assert.equal(signedPct(-.000003),'−0.00030%');
  assert.equal(tone(-.000003,'pct'),'down');
  assert.equal(signedSmallMoney(.00225),'+$0.0023');
  assert.equal(tone(-.00225,'small'),'down');
  assert.equal(compactQty(.123456789),'0.1235');
});
test('chart uses a capital baseline by default and offers explicit zoom and range filters',()=>{
  const points=[{timestamp:Date.parse('2027-01-05T12:00Z'),equity:500},
    {timestamp:Date.parse('2027-01-05T13:00Z'),equity:500.01}];
  const standard=scale(points,['equity'],'standard',500),zoom=scale(points,['equity'],'zoom',500);
  assert.ok(standard.high-standard.low>=50);
  assert.ok(zoom.high-zoom.low<1);
  assert.match(equityChart(points,{baseline:500}),/baseline-aware scale/);
  assert.match(equityChart(points,{mode:'zoom',baseline:500}),/Zoomed hourly/);
  assert.match(equityChart(points,{mode:'return'}),/return since the first visible/);
  assert.equal(selectRange(points,'day',Date.parse('2027-01-06T14:00Z')).length,0);
  assert.equal(selectRange(points,'all',Date.parse('2027-01-06T14:00Z')).length,2);
});
test('full-width details, portfolio estimates and ledger terminal status use actual records',()=>{
  const data=fixture();
  const html=renderDashboard(data);
  assert.match(html,/<details class="detail-region" id="research-detail"/);
  assert.match(html,/<details class="detail-region" id="shadow-detail"/);
  assert.match(html,/Indicative purchases \$28\.40/);
  const c=capital(data.snapshot,data.autoView[0][0].state.rebalance.executable);
  assert.ok(Math.abs(c.invested-191.3)<1e-9);
  assert.ok(Math.abs(c.exposure-191.3/518.42)<1e-9);
  assert.equal(rebalance(data.snapshot,c,data.autoView[0][0].state.proposed).buy,28.4);
  assert.equal(terminal({phase:'filled',terminal:false}),false);
  assert.equal(terminal({phase:'submitted',terminal:true}),true);
  const quality=orderQuality(data.autoView[2][1]);
  assert.equal(quality.midpoint,251.05);
  assert.ok(quality.slippage>0 && quality.bps>0);
  assert.equal(orderQuality(data.autoView[2][3]).slippage,null);
});
test('synthetic risk, regime, authorization and delivery states remain distinct',()=>{
  for(const [variant,expected] of [['canary','5.99%'],['neutral','90.00%'],['bear','Bear'],
    ['crash','Crash'],['gain','+$40.20'],['loss','−$10.01'],['sell','SELL'],
    ['halt','Daily loss or peak drawdown limit breached'],['expired','Authorization expired'],
    ['sparse','3 observations'],['delivery','Delivery issues · 24h']])
    assert.ok(renderDashboard(fixture(variant)).includes(expected),variant+' '+expected);
  assert.match(renderDashboard(fixture('no-telegram')),/Last successful delivery<\/dt><dd>Unavailable/);
});

test('dashboard is GET-only and keeps its existing CSP and authentication',async()=>{
  const result={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.body=v;}};
  await dashboard({method:'POST',headers:{}},result);
  assert.equal(result.statusCode,405);
  await dashboard({method:'GET',headers:{}},result);
  assert.equal(result.statusCode,401);
  assert.match(result.headers['Content-Security-Policy'],/^default-src 'none';/);
});
