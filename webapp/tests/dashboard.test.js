const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./fixtures/dashboard');
const {renderDashboard}=require('../lib/dashboard_page');
const {dashboardStatus}=require('../lib/dashboard_store');
const dashboard=require('../api/dashboard');
const {hourlySeries,equityChart}=require('../lib/dashboard_chart');

test('dashboard renders verified metrics, approvals, and distinct data sources',()=>{
  const html=renderDashboard(fixture());
  for(const entry of ['$518.42','+$4.86','+$18.42','36.90%','44.00%','08 Jan 2027, 12:13 CET',
    'Armed · Full','Partially filled','Legacy shadow &amp; manual pilot','Virtual research portfolios',
    'No issue recorded in last 24h','Broker open orders','Paper vs SPY']) assert.ok(html.includes(entry),entry);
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
  data.meta.telegram='<script>no</script>';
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
    return Response.json(url.includes('/rpc/')?{delivery_issue:true,orders:['private-data']}:
      [{gross:.8,weight:.1,secret:'private-data'}]);
  });
  assert.equal(seen.length,2);
  assert.equal(data.limits.gross,.8);
  assert.equal(data.telegram,'Issue in last 24h');
  assert.doesNotMatch(JSON.stringify(data),/private-data/);
  assert.equal((await dashboardStatus('b'.repeat(64),opts,()=>{throw Error('must not fetch');})).telegram,'Unavailable');
});

test('dashboard is GET-only and keeps its existing CSP and authentication',async()=>{
  const result={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.body=v;}};
  await dashboard({method:'POST',headers:{}},result);
  assert.equal(result.statusCode,405);
  await dashboard({method:'GET',headers:{}},result);
  assert.equal(result.statusCode,401);
  assert.match(result.headers['Content-Security-Policy'],/^default-src 'none';/);
});
