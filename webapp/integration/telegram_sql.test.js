const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {PGlite}=require(process.env.REGIME_PGLITE_MODULE || '@electric-sql/pglite');
const {digest}=require('../lib/telegram_delivery');

test('disposable PostgreSQL: notification roles, cutover, concurrent claims, delivery and rolling cleanup',async()=>{
  const db=new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    for (const file of ['engine.sql','emergency.sql','pilot.sql','migrations/001_autonomous_paper_v1.sql',
      'migrations/002_telegram_monitoring_v11.sql'])
      await db.exec(readFileSync(join(__dirname,'..',file),'utf8'));
    const account='a'.repeat(64), attempt='11111111-1111-4111-8111-111111111111';
    const other='22222222-2222-4222-8222-222222222222';
    const day=86_400_000;
    const scalar=async(sql,params=[]) => (await db.query(sql,params)).rows[0].result;
    const event=(id,age=0,kind='trade',size=80)=>({
      key:digest(id),at:new Date(Date.now()-age).toISOString(),kind,size,
      brokerId:kind==='trade'?'33333333-3333-4333-8333-333333333333':null
    });
    const claim=(events=[],owner=attempt,acct=account)=>scalar(
      'select public.telegram_v11_claim($1,$2,$3::jsonb) result',[acct,owner,JSON.stringify(events)]);
    const finish=(owner,outcome)=>scalar('select public.telegram_v11_finish($1,$2,$3) result',[account,owner,outcome]);
    const context=()=>scalar('select public.telegram_v11_context($1) result',[account]);
    await db.query("insert into public.auto_v1_control(account_key,stage,armed_until) values($1,'full','2027-01-08 11:13:00Z')",[account]);
    assert.deepEqual(await claim([event('missing scope')]),[]);
    await db.query("insert into public.telegram_v11_scope(account_key,cutover_at) values($1,now()-interval '30 days')",[account]);
    await db.exec('set role anon');
    await assert.rejects(context,/permission denied/);
    await assert.rejects(()=>claim([event('forbidden')]),/permission denied/);
    await db.exec('reset role; set role service_role');
    await assert.rejects(db.exec("update public.telegram_v11_scope set cutover_at='1900-01-01'"),/permission denied/);
    await assert.rejects(db.exec('delete from public.telegram_v11_delivery'),/permission denied/);
    assert.deepEqual(await claim([event('before cutover',40*day),event('before floor',22*day)]),[]);
    assert.deepEqual(await claim([event('unbound')],attempt,'b'.repeat(64)),[]);
    const one=event('same broker event'), two=event('different event',0,'risk');
    const concurrently=await Promise.all([claim([one,one,two]),claim([one],other)]);
    assert.equal(concurrently.flat().filter(k=>k===one.key).length,1);
    assert.equal(concurrently.flat().filter(k=>k===two.key).length,1);
    assert.equal(await finish(attempt,'delivered'),2);
    assert.equal(await finish(attempt,'uncertain'),0);
    assert.deepEqual(await claim([one,two],other),[]);
    const stale=event('process crashed');
    assert.deepEqual(await claim([stale],other),[stale.key]);
    await db.exec('reset role');
    await db.query("update public.telegram_v11_delivery set attempted_at=now()-interval '3 minutes' where event_key=$1",[stale.key]);
    await db.query(`insert into public.telegram_v11_delivery(account_key,event_key,event_at,kind,attempt,outcome)
      select $1,lpad(to_hex(i),64,'0'),now()-interval '24 days','trade',$2,'delivered' from generate_series(1,3050) i`,[account,attempt]);
    assert.equal(await scalar('select count(*)::int result from public.telegram_v11_delivery'),3053);
    const fresh=event('after cleanup',0,'daily',1800);
    const big=event('within message size',0,'weekly',2000);
    assert.deepEqual(await claim([fresh,big]),[fresh.key]);
    assert.equal(await scalar('select count(*)::int result from public.telegram_v11_delivery'),4);
    assert.equal(await scalar('select outcome result from public.telegram_v11_delivery where event_key=$1',[stale.key]),'uncertain');
    assert.deepEqual(await claim([{...event('purged order on restart',24*day),key:'1'.padStart(64,'0')}]),[]);
    assert.equal((await context()).delivery_issue,true);
    assert.deepEqual(await claim([event('definite failure')],other),[digest('definite failure')]);
    assert.equal(await finish(other,'definitively_failed'),1);
    assert.equal(await scalar("select extract(epoch from armed_until)::text result from public.auto_v1_control"),
      String(Date.parse('2027-01-08T11:13:00Z')/1000)+'.000000');
    assert.equal(await scalar('select count(*)::int result from public.auto_v1_orders'),0);
    const intent='ra-'+'a'.repeat(32);
    await db.query(`insert into public.auto_v1_orders(id,account_key,stage,strategy,signal_date,trade_day,symbol,side,qty,price,
      phase,terminal,broker_id,fill_qty,fill_price,evidence) values ($1,$2,'full','cloud-shadow-v2.2-auto-v1',
      current_date-1,current_date,'AAPL','buy',.1,100,'filled',true,$3,.1,99.99,$4::jsonb)`,
      [intent,account,one.brokerId,JSON.stringify({target_weight:.08,snapshot:{bid:99.95,ask:100,available:500}})]);
    const projected=(await context()).orders[0];
    assert.equal(projected.broker_id,one.brokerId);
    assert.equal(projected.bid,99.95);
    assert.equal(projected.target_weight,.08);
    assert.equal(projected.evidence,undefined);
    assert.equal(projected.available,undefined);
  } finally {await db.close();}
});
