const {randomUUID, createHash} = require('node:crypto');
const {hashAccount} = require('./engine_transport');
const {completedHistory, nyDate, dateShift} = require('./engine_strategy');
const {number, sum, signal, portfolio, sessionWindow, sessionTimes, balances, positions, candidates,
  boundedOrder, DEFAULT_LIMITS} = require('./autonomous_plan');

const OPEN = '/v2/orders?status=open&limit=500';
const RECENT = '/v2/orders?status=all&limit=50&direction=desc';
const TERMINAL = new Set(['filled','canceled','rejected','expired']);
const LIVE = new Set(['new','accepted','pending_new','accepted_for_bidding','partially_filled',
  'pending_cancel','done_for_day','suspended','stopped']);
const idFor = (account, date, symbol) => 'ra-' + createHash('sha256')
  .update([account, date, symbol].join('|')).digest('hex').slice(0,32);

function validateRemote(order, remote) {
  if (!remote || typeof remote.id !== 'string' || !remote.id ||
      (order.broker_id && order.broker_id !== remote.id) || remote.client_order_id !== order.id ||
      remote.symbol !== order.symbol || remote.side !== order.side || remote.type !== 'limit' ||
      remote.time_in_force !== 'day' || remote.extended_hours !== false ||
      number(remote.qty) !== number(order.qty) || number(remote.limit_price) !== number(order.price) ||
      (!TERMINAL.has(remote.status) && !LIVE.has(remote.status))) throw Error('Order identity or status mismatch');
  const fill = number(remote.filled_qty);
  const average = remote.filled_avg_price === null ? null : number(remote.filled_avg_price);
  if (fill < number(order.fill_qty) || fill > number(order.qty) ||
      (remote.status === 'filled' && fill !== number(order.qty)) ||
      (fill === 0 && average !== null) || (fill > 0 && !(average > 0)))
    throw Error('Invalid cumulative fill');
  const violatesLimit = fill > 0 && (order.side === 'buy' ?
    average > number(order.price) + 1e-8 : average < number(order.price) - 1e-8);
  return {fill, average, violatesLimit};
}

function reconcileAccount({orders, control, funds, holdings, open, recent, checkpoint}) {
  if (!Array.isArray(open) || !Array.isArray(recent)) throw Error('Invalid order inventory');
  const ids = new Set(orders.map(o => o.id));
  const since = Date.parse(control.initialized_at);
  if (!Number.isFinite(since)) throw Error('Invalid autonomous ledger start');
  const cutoff = Math.max(since, Date.parse(checkpoint || control.initialized_at) - 60_000);
  for (const o of recent) {
    const created = Date.parse(o.created_at);
    if (!Number.isFinite(created) || (created >= since && !ids.has(o.client_order_id)))
      throw Error('External or invalid recent order');
  }
  if (recent.length >= 50 && recent.every(o => Date.parse(o.created_at) >= cutoff))
    throw Error('Broker history exceeds reconciliation window');
  if (open.some(o => !orders.some(owned=>owned.id===o.client_order_id && !owned.terminal)))
    throw Error('Unexpected open order');
  const ledger = {};
  let expectedCash = number(control.initial_cash);
  for (const order of orders) {
    const signed = number(order.fill_qty) * (order.side === 'buy' ? 1 : -1);
    ledger[order.symbol] = (ledger[order.symbol] || 0) + signed;
    if (signed) expectedCash -= signed * number(order.fill_price);
  }
  if (Math.abs(funds.cash - expectedCash) > .100000001) throw Error('Unexpected cash movement');
  for (const symbol of new Set([...Object.keys(ledger),...Object.keys(holdings)])) {
    if (Math.abs((ledger[symbol] || 0) - (holdings[symbol]?.qty || 0)) > 1e-9)
      throw Error('Holdings do not match autonomous fills');
  }
}

function executionMetrics(orders, holdings) {
  const basis = {};
  let traded = 0, realized = 0, slippage = 0, quotedFills = 0;
  for (const o of orders) {
    const quantity = number(o.fill_qty);
    if (!quantity) continue;
    const price = number(o.fill_price);
    const book = basis[o.symbol] ??= {quantity:0,cost:0};
    traded += quantity * price;
    const quote = o.evidence?.snapshot;
    if (quote?.bid > 0 && quote?.ask >= quote.bid) {
      slippage += quantity * (price - (quote.bid+quote.ask)/2) * (o.side==='buy'?1:-1);
      quotedFills++;
    }
    if (o.side === 'buy') {
      book.quantity += quantity;
      book.cost += quantity * price;
    } else {
      const cost = quantity * (book.cost / book.quantity);
      book.quantity -= quantity;
      book.cost -= cost;
      realized += quantity * price - cost;
    }
  }
  const unrealized = sum(Object.entries(holdings).map(([s,p])=>p.value-(basis[s]?.cost || 0)));
  return {traded,realized,unrealized,slippage:quotedFills?slippage:null,quotedFills};
}

function currentLimits(control) {
  return Object.fromEntries(Object.keys(DEFAULT_LIMITS).map(key => [key, number(control[key])]));
}

function budgetFor(orders, stage, day, equity, limits) {
  const reserved = list => sum(list.map(order => number(order.qty) * number(order.price)));
  const daily = orders.filter(order => order.trade_day === day);
  let budget = daily.length >= 20 ? 0 : equity * limits.turnover - reserved(daily);
  if (stage === 'canary') {
    const canary = orders.filter(order => order.stage === 'canary');
    budget = canary.length >= 3 ? 0 : Math.min(budget, 10, 30 - reserved(canary));
  }
  return budget;
}

async function alerts({state, orders, send, save, now}) {
  if (typeof send !== 'function') return;
  const events = [
    ['ready','Autonomous paper engine initialized and reconciled',state.lastReconciled],
    ['regime:'+state.regimeChangedAt,'Regime '+state.previousRegime+' → '+state.strategy?.daily.regime,state.regimeChangedAt],
    ['plan:'+state.rebalance?.signalDate,'Target '+state.rebalance?.signalDate+' · '+Object.entries(state.rebalance?.executable || {})
      .map(([symbol,weight])=>symbol+' '+(weight*100).toFixed(1)+'%').join(', '),state.rebalance?.startedAt],
    ['complete:'+state.rebalance?.signalDate,'Rebalance completed',state.rebalance?.completedAt],
    ['stop:'+state.stopChangedAt,'Emergency stop active',state.stopped && state.stopChangedAt],
    ['halt:'+state.haltAt,'Persistent halt · '+state.haltReason,state.haltAt],
    ['daily:'+state.summary?.day,'Equity $'+state.summary?.equity?.toFixed(2)+' · daily P&L $'+state.summary?.dailyPnl?.toFixed(2),
      state.dailyMark?.day === nyDate(now)],
    ...orders.slice(-12).map(o=>['order:'+o.id+':'+o.phase+':'+o.fill_qty,
      o.phase+' '+o.side+' '+o.symbol+' · '+o.fill_qty+'/'+o.qty+' · '+o.id,o.updated_at])
  ];
  const log = state.notifications ??= {};
  const pending = events.filter(([key,,ready])=>ready && !log[key]).slice(0,8);
  if (!pending.length || Object.keys(log).length >= 3000) return;
  for (const [key] of pending) log[key] = now.toISOString();
  await save();
  try { await send('Regime Trader · AUTONOMOUS PAPER\n'+now.toISOString()+'\n'+pending.map(([,msg])=>msg).join('\n')); }
  catch { state.notificationWarning = 'Delivery uncertain'; await save(); }
}

async function runAutonomous({io, env=process.env, time=()=>new Date(), history=completedHistory, send}) {
  const mode = env.AUTO_PAPER_MODE || 'off';
  if (mode === 'off') return {ok:true,status:'disabled'};
  if (!['shadow','execute'].includes(mode) || (env.ENGINE_MODE || 'shadow') !== 'shadow' ||
      !/^[a-f0-9]{64}$/.test(env.AUTO_PAPER_ACCOUNT_KEY || '')) throw Error('Autonomous configuration invalid');
  const key = env.AUTO_PAPER_ACCOUNT_KEY;
  const args = {p_account:key,p_owner:randomUUID()};
  const claim = await io.rpc('auto_v1_claim',args);
  if (!claim) return {ok:true,status:'unregistered or lease held'};
  const {control, orders} = claim;
  const state = claim.state;
  const now = time(), day = nyDate(now);
  let halt = claim.halt_reason || null;
  let verifying = !!control.initialized_at;
  const latch = reason => {
    halt ??= reason;
    state.haltAt ??= claim.halted_at || time().toISOString();
    state.haltReason = halt;
    state.status = 'halted';
  };
  if (halt) latch(halt);
  else { delete state.haltAt; delete state.haltReason; }
  const save = async () => {
    if (await io.rpc('auto_v1_save',{...args,p_state:state,p_halt:halt}) !== true)
      throw Error('Autonomous lease or save lost');
  };
  const publish = () => alerts({state,orders,send,save,now}).catch(()=>{});
  async function observe(order, remote) {
    const {fill,average,violatesLimit} = validateRemote(order,remote);
    if (await io.rpc('auto_v1_observe',{...args,p_id:order.id,p_broker:remote.id,
      p_phase:remote.status,p_fill:fill,p_average:average}) !== true) throw Error('Order observation rejected');
    Object.assign(order,{phase:remote.status,terminal:TERMINAL.has(remote.status),broker_id:remote.id,
      fill_qty:fill,fill_price:average,updated_at:time().toISOString()});
    if (violatesLimit) latch('Fill violates limit price');
    if (order.terminal && order.phase !== 'filled') latch('Order ended without full fill');
  }
  async function readAccount() {
    const [account,clock,raw,open] = await Promise.all([
      io.get('/v2/account'),io.get('/v2/clock'),io.get('/v2/positions'),io.get(OPEN)]);
    if (!account?.id || hashAccount(account.id) !== key) {
      latch('Paper account binding mismatch');
      throw Error('Account mismatch');
    }
    return {funds:balances(account),clock,holdings:positions(raw),open};
  }
  function risk(funds, limits) {
    state.peak = Math.max(state.peak || 0, number(control.initial_cash), funds.equity);
    const daily = funds.equity / funds.lastEquity - 1;
    const drawdown = funds.equity / state.peak - 1;
    state.summary = {day,...funds,dailyPnl:funds.equity-funds.lastEquity,drawdown,
      cumulative:funds.equity / number(control.initial_cash) - 1};
    if (daily <= -limits.daily_loss || drawdown <= -limits.drawdown) latch('Daily loss or peak drawdown limit breached');
    if (funds.equity > 1000) latch('Account exceeds approved equity ceiling');
  }
  function recordDailyMark(snap) {
    const sinceClose = now.getTime() - Date.parse(state.sessionClose);
    if (!control.initialized_at || snap.clock.is_open !== false || sinceClose<30*60_000 || sinceClose>150*60_000 ||
        !Number.isFinite(sinceClose) || state.dailyMark?.day===day) return;
    const traded = sum(orders.filter(o=>o.trade_day===day && number(o.fill_qty)>0)
      .map(o=>number(o.fill_qty)*number(o.fill_price)));
    state.dailyMark = {day,close:state.sessionClose,
      regime:state.evaluatedDay===day?state.strategy.daily.regime:'unclassified',equity:snap.funds.equity,
      exposure:state.actual.gross,dailyReturn:snap.funds.equity/snap.funds.lastEquity-1,drawdown:state.summary.drawdown,
      turnover:traded/snap.funds.lastEquity};
  }
  async function tick() {
    state.lastTick = now.toISOString();
    state.mode = mode;
    const stop = await io.control();
    if (state.stopped !== stop.stopped) state.stopChangedAt = now.toISOString();
    state.stopped = stop.stopped;
    const pending = orders.find(o=>!o.terminal);
    if (pending) {
      const account = await io.get('/v2/account');
      if (!account?.id || hashAccount(account.id) !== key) { latch('Paper account binding mismatch'); return; }
      const remote = await io.get('/v2/orders:by_client_order_id?client_order_id='+pending.id);
      if (!remote) { latch('Reserved order missing at broker · never retry automatically'); return; }
      await observe(pending,remote);
      if (!pending.terminal) {
        const {funds, open} = await readAccount();
        risk(funds,currentLimits(control));
        if (!Array.isArray(open) || open.some(o=>o.client_order_id!==pending.id)) latch('Unexpected open order');
        if (!halt) state.status = 'reconciling';
        return;
      }
    }

    const snap = await readAccount();
    const limits = currentLimits(control);
    const recent = control.initialized_at ? await io.get(RECENT) : [];
    state.actual = {holdings:snap.holdings,equity:snap.funds.equity,cash:snap.funds.cash,
      buyingPower:snap.funds.available,gross:sum(Object.values(snap.holdings).map(p=>p.value))/snap.funds.equity};
    if (control.initialized_at) {
      reconcileAccount({...snap,orders,control,recent,checkpoint:state.lastReconciled});
      state.lastReconciled = time().toISOString();
      state.executionMetrics = executionMetrics(orders,snap.holdings);
      risk(snap.funds,limits);
    }
    verifying = false;
    if (pending) return;
    if (state.calendar?.day !== day) {
      const end = dateShift(day,7);
      const rows = await io.get('/v2/calendar?'+new URLSearchParams({start:day,end}));
      if (!Array.isArray(rows) || rows.length>8 || rows.some((row,i)=>!sessionTimes(row) ||
          row.date<day || row.date>end || (i>0 && rows[i-1].date>=row.date))) throw Error('Calendar unavailable');
      state.calendar = {day,session:rows.find(row=>row.date===day) || null,next:rows.find(row=>row.date>day) || null};
    }
    const todayWindow = sessionTimes(state.calendar.session);
    const nextWindow = sessionTimes(state.calendar.next);
    state.sessionClose = todayWindow ? new Date(todayWindow.close).toISOString() : null;
    const eligibleTime = todayWindow && now<todayWindow.until ? Math.max(now.getTime(),todayWindow.from) : nextWindow?.from;
    state.nextWindow = eligibleTime ? new Date(eligibleTime).toISOString() : null;

    if (halt) { recordDailyMark(snap); return; }
    if (!state.calendar.session) { state.status = 'market_holiday'; return; }
    if (state.evaluatedDay !== day) {
      const prior = state.strategy;
      const next = signal(await history(io,now,{strict:true}),prior,now);
      if (next.daily.regime !== prior?.daily.regime) {
        state.previousRegime = prior?.daily.regime || null;
        state.regimeChangedAt = now.toISOString();
      }
      const desired = portfolio(next.daily.weights,snap.funds.equity,limits);
      if (next.daily.signalDate !== state.rebalance?.signalDate) {
        const same = JSON.stringify(desired.executable) === JSON.stringify(state.rebalance?.executable);
        const continuePlan = !same || state.rebalance?.status === 'active' || state.rebalance?.status === 'shadow' ||
          state.rebalance?.status === 'deferred' || state.forcePlan;
        state.rebalance = {...desired,signalDate:next.daily.signalDate,tradeDay:day,
          status:continuePlan?'active':'unchanged',startedAt:now.toISOString(),skipped:[]};
        delete state.forcePlan;
      }
      state.strategy = next;
      state.evaluatedDay = day;
    }
    const plan = state.rebalance;
    recordDailyMark(snap);
    state.proposed = candidates(plan.executable,snap.holdings,snap.funds.equity,new Set())
      .filter(c=>Math.abs(c.delta)>=limits.min_order)
      .map(({symbol,side,delta})=>({symbol,side,notional:Math.abs(delta)}));
    if (mode === 'shadow' || env.AUTO_PAPER_ACK !== 'I_ACCEPT_AUTONOMOUS_PAPER_V1' ||
        !control.initialized_at || stop.stopped || !['canary','full'].includes(control.stage) ||
        !(Date.parse(control.armed_until) > time())) {
      state.status = !control.initialized_at ? 'uninitialized' : stop.stopped ? 'stopped' :
        mode === 'shadow' ? 'shadow' : 'disarmed';
      if (plan.status === 'active' && state.status !== 'shadow') plan.status='deferred';
      return;
    }
    const window = sessionWindow(snap.clock,state.calendar.session,time());
    if (!window || plan.tradeDay !== day || !['active','deferred'].includes(plan.status)) {
      state.status = window ? plan.status : 'outside_execution_window';
      return;
    }
    if (orders.some(o=>time()-Date.parse(o.created_at)<600_000)) { state.status='cooldown'; return; }
    const attempted = new Set(orders.filter(o=>o.signal_date===plan.signalDate).map(o=>o.symbol));
    const needed = candidates(plan.executable,snap.holdings,snap.funds.equity,attempted);
    const actionable = needed.filter(c=>Math.abs(c.delta)>=limits.min_order);
    const sells = actionable.filter(c=>c.side==='sell');
    const previouslySkipped = new Set(plan.skipped.map(c=>c.symbol));
    plan.skipped = needed.filter(c=>Math.abs(c.delta)<limits.min_order)
      .map(c=>({symbol:c.symbol,reason:'below minimum rebalance difference'}));
    if (!actionable.length) {
      plan.status='complete';
      plan.completedAt=time().toISOString();
      state.status='complete';
      return;
    }
    // A material unfilled reduction blocks purchases, even if its quote or asset is unavailable.
    const eligible = (sells.length?sells:actionable).filter(c=>!c.attempted)
      .sort((a,b)=>Number(previouslySkipped.has(a.symbol))-Number(previouslySkipped.has(b.symbol)));
    for (const candidate of eligible.slice(0,3)) {
      const [asset, quotes] = await Promise.all([io.get('/v2/assets/'+candidate.symbol),
        io.data('/v2/stocks/quotes/latest?'+new URLSearchParams({symbols:candidate.symbol,feed:'iex'}))]);
      verifying = true;
      const [fresh,freshRecent] = await Promise.all([readAccount(),io.get(RECENT)]);
      reconcileAccount({...fresh,orders,control,recent:freshRecent,checkpoint:state.lastReconciled});
      risk(fresh.funds,limits);
      verifying = false;
      const at = time();
      const freshWindow = sessionWindow(fresh.clock,state.calendar.session,at);
      if (halt || !freshWindow || fresh.open.length) return;
      const freshNeeds = candidates(plan.executable,fresh.holdings,fresh.funds.equity,attempted);
      const refreshed = freshNeeds.find(c=>c.symbol===candidate.symbol && c.side===candidate.side);
      if (!refreshed || (refreshed.side==='buy' && freshNeeds.some(c=>c.delta < -limits.min_order))) return;
      const result = boundedOrder({candidate:refreshed,asset,quote:quotes?.quotes?.[candidate.symbol],now:at,
        holdings:fresh.holdings,weights:plan.executable,funds:fresh.funds,limits,
        budget:budgetFor(orders,control.stage,day,fresh.funds.equity,limits),id:idFor(key,plan.signalDate,candidate.symbol)});
      if (!result.order) { plan.skipped.push({symbol:candidate.symbol,reason:result.reason}); continue; }
      const order = result.order;
      plan.status='active';
      state.status='authorizing';
      await save();
      try {
        const response = await io.submitAutonomous(order,args,{account:key,session:day,observedAt:at.toISOString(),
          from:new Date(freshWindow.from).toISOString(),until:new Date(freshWindow.until).toISOString(),
          openCount:fresh.open.length,bid:result.bid,ask:result.ask,quoteAt:result.quoteAt,...fresh.funds,gross:result.conservativeGross,heldValue:result.conservativeValue,
          heldQty:fresh.holdings[order.symbol]?.qty || 0,holdingCount:Object.keys(fresh.holdings).length,
          positions:Object.fromEntries(Object.entries(fresh.holdings).map(([s,p])=>[s,p.value]))});
        if (response.denied) { state.status='authorization_denied'; return; }
        const durable = {id:order.client_order_id,symbol:order.symbol,side:order.side,qty:order.qty,
          price:order.limit_price,fill_qty:0,phase:'submitting',terminal:false};
        await observe(durable,response.remote);
        orders.push(durable);
        if (!halt) state.status='reconciling';
      } catch {
        latch('Authorization or broker outcome uncertain · reconcile reservation before recovery');
      }
      return;
    }
    state.status='rebalance_pending';
    if (!eligible.length) plan.skipped.push({reason:'signal already attempted · wait for the next eligible session'});
  }

  try {
    await tick();
    if (!halt) state.lastSuccess=time().toISOString();
    await save();
    await publish();
    return {ok:!halt,status:state.status};
  } catch {
    if (verifying) latch('Account or order reconciliation failed · review broker and ledger');
    if (!halt) state.status='data_unavailable';
    try { await save(); await publish(); } catch {}
    return {ok:false,status:state.status};
  } finally {
    try { await io.rpc('auto_v1_release',args); } catch {}
  }
}

module.exports = {runAutonomous, idFor, validateRemote, reconcileAccount, budgetFor, executionMetrics};
