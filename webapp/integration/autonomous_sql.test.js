const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {PGlite} = require(process.env.REGIME_PGLITE_MODULE || '@electric-sql/pglite');
const {nyDate,dateShift} = require('../lib/engine_strategy');
const {VERSION} = require('../lib/autonomous_plan');

test('disposable PostgreSQL: migration, owner-only arming, stop, fencing, reservation and fills',async()=>{
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const file of ['engine.sql','emergency.sql','pilot.sql','migrations/001_autonomous_paper_v1.sql'])
      await db.exec(readFileSync(new URL('../'+file,'file://'+__filename),'utf8'));
    const scalar = async (sql,args=[]) => (await db.query(sql,args)).rows[0].result;
    const account = 'a'.repeat(64), owner = '11111111-1111-4111-8111-111111111111';
    const other = '22222222-2222-4222-8222-222222222222';
    const now = new Date(), day = nyDate(now), prior = dateShift(day,-1);
    const order = {symbol:'AAPL',qty:'0.090000000',limit_price:'100.00',side:'buy',
      client_order_id:'ra-'+'a'.repeat(32),type:'limit',time_in_force:'day',extended_hours:false};
    const initialized = async () => scalar("select public.auto_v1_operate($1,'initialize','Reviewed flat account',500) result",[account]);
    const authorize = (orderArg=order,snapshot={},worker=owner) => scalar(
      'select public.auto_v1_authorize($1,$2,$3::jsonb,$4::jsonb) result',[account,worker,JSON.stringify(orderArg),
      JSON.stringify({account,session:day,observedAt:new Date().toISOString(),from:new Date(Date.now()-1000),
        until:new Date(Date.now()+60_000),openCount:0,equity:500,available:500,cash:500,lastEquity:500,
        gross:0,heldValue:0,heldQty:0,holdingCount:0,positions:{},bid:99.95,ask:100,quoteAt:new Date(),...snapshot})]);
    const claim = (worker=owner) => scalar('select public.auto_v1_claim($1,$2) result',[account,worker]);
    const release = () => scalar('select public.auto_v1_release($1,$2) result',[account,owner]);
    const state = {mode:'execute',peak:500,strategy:{version:VERSION,daily:{signalDate:prior}},
      rebalance:{tradeDay:day,signalDate:prior,status:'active',executable:{AAPL:.1,MSFT:.1}}};
    const save = (halt=null,worker=owner) => scalar('select public.auto_v1_save($1,$2,$3::jsonb,$4) result',
      [account,worker,JSON.stringify(state),halt]);
    const observe = (phase,fill,average) => scalar('select public.auto_v1_observe($1,$2,$3,$4,$5,$6,$7) result',
      [account,owner,order.client_order_id,'mock-broker-id',phase,fill,average]);
    assert.equal(await claim(),null);
    await db.query('insert into public.auto_v1_control(account_key) values($1)',[account]);
    const pilot = {orders:[{phase:'filled',id:'completed-buy'},{phase:'filled',id:'completed-sell'}]};
    await db.query("insert into public.paper_engine_state(account_key,mode,state) values($1,'paper',$2::jsonb)",
      [account,JSON.stringify(pilot)]);
    assert.ok(await claim());
    assert.equal(await initialized(),false,'active worker blocks administrative changes');
    assert.equal(await claim(other),null);
    assert.equal(await save(null,other),false);
    assert.equal(await release(),true);
    assert.equal(await initialized(),true);
    assert.equal(await initialized(),false);
    await db.exec('set role service_role');
    await assert.rejects(initialized,/permission denied/);
    await assert.rejects(db.exec("update public.auto_v1_control set stage='full'"),/permission denied/);
    await db.exec('reset role; set role anon');
    await assert.rejects(claim,/permission denied/);
    await db.exec('reset role');
    assert.equal(await scalar('select public.engine_can_submit($1,$2,null) result',[account,owner]),false);
    assert.ok(await claim());
    assert.equal(await save(),true);
    assert.equal(await authorize(),null,'emergency stop');
    await db.exec('update public.paper_engine_control set stopped=false');
    assert.equal(await authorize(),null,'disarmed');
    await db.exec('update public.paper_engine_control set stopped=true');
    await release();
    assert.equal(await scalar("select public.auto_v1_operate($1,'full','No canary exists',null,now()+interval '1 hour') result",[account]),false);
    assert.ok(await claim());
    state.lastReconciled = new Date().toISOString();
    assert.equal(await save(),true);
    await release();
    assert.equal(await scalar("select public.auto_v1_operate($1,'canary','Approved bounded canary',null,now()+interval '1 hour') result",[account]),true);
    await assert.rejects(db.exec("update public.paper_engine_state set armed=true where mode='paper'"),/excludes manual pilot/);
    await db.exec('update public.paper_engine_control set stopped=false');
    assert.ok(await claim());
    assert.equal(await save(),true);
    assert.equal(await authorize(order,{},other),null,'wrong lease owner');
    assert.equal(await authorize(order,{account:'b'.repeat(64)}),null);
    assert.equal(await authorize(order,{until:new Date(Date.now()-60_000)}),null);
    assert.equal(await authorize(order,{available:8}),null);
    assert.equal(await authorize(order,{bid:98}),null);
    assert.equal(await authorize(order,{quoteAt:new Date(Date.now()-120_000)}),null);
    assert.equal(await authorize(order,{equity:480}),null);
    assert.equal(await authorize({...order,qty:'0.110000000'}),null,'canary cap');
    assert.equal(await authorize({...order,side:'sell',limit_price:'99.95'}),null,'unowned sale');
    assert.equal(await authorize({...order,symbol:'BTCUSD'}),null);
    await db.exec("update public.auto_v1_runtime set lease_until=now()-interval '1 second'");
    assert.equal(await authorize(),null,'expired lease');
    assert.ok(await claim());
    const results = await Promise.all([authorize(),authorize()]);
    assert.equal(results.filter(Boolean).length,1);
    assert.deepEqual(results.find(Boolean).order,order);
    assert.equal(await scalar('select count(*)::int result from public.auto_v1_orders'),1);
    await db.exec('update public.paper_engine_control set stopped=true');
    assert.equal(await scalar('select armed_until result from public.auto_v1_control'),null);
    assert.equal(await scalar("select count(*)::int result from public.auto_v1_operator_log where action='stop_disarm'"),1);
    assert.equal(await observe('partially_filled',.04,99),true,'observation works while stopped');
    assert.equal(await observe('accepted',0,null),false,'fill cannot regress');
    assert.equal(await observe('filled',.04,99),false,'filled must be complete');
    assert.equal(await observe('filled',.09,99),true);
    assert.equal(await observe('filled',.09,99),false,'terminal order is immutable');
    assert.equal(await scalar('select count(*)::int result from public.auto_v1_order_events'),3);
    assert.equal(await scalar('select count(*)::int result from public.auto_v1_decisions'),1);
    assert.equal(await save('Manual investigation needed'),true);
    assert.equal(await save(),true,'save does not clear a halt');
    assert.equal(await scalar('select halt_reason result from public.auto_v1_runtime'),'Manual investigation needed');
    await release();
    assert.equal(await scalar("select public.auto_v1_operate($1,'disarm','Canary fill confirmed') result",[account]),true);
    assert.equal(await scalar("select public.auto_v1_operate($1,'clear_halt','Reviewed completed reconciliation') result",[account]),true);
    assert.ok(await claim());
    state.lastReconciled = new Date().toISOString();
    assert.equal(await save(),true);
    await release();
    assert.equal(await scalar("select public.auto_v1_operate($1,'full','Canary filled and reconciled',null,now()+interval '1 hour') result",[account]),true);
    await db.exec("update public.auto_v1_orders set created_at=now()-interval '11 minutes'");
    await db.exec('update public.paper_engine_control set stopped=false');
    assert.ok(await claim());
    assert.equal(await save(),true);
    const second = {...order,symbol:'MSFT',client_order_id:'ra-'+'b'.repeat(32)};
    assert.ok(await authorize(second,{cash:491.09,available:491.09,holdingCount:1,
      gross:9,positions:{AAPL:9}}));
    assert.equal(await scalar('select public.auto_v1_observe($1,$2,$3,$4,$5,$6,$7) result',
      [account,owner,second.client_order_id,'mock-rejected-id','rejected',0,null]),true);
    assert.equal(await scalar('select halt_reason result from public.auto_v1_runtime'),'Order ended without full fill');
    assert.deepEqual(await scalar("select state result from public.paper_engine_state where mode='paper'"),pilot);
  } finally { await db.close(); }
});
