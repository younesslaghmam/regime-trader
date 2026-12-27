// Durable shadow/paper engine. One intent per invocation, never retry a POST.
// Stops latch, prohibit new orders, and require human review (no auto liquidation).
const crypto=require('node:crypto');
const {notifyState}=require('./engine_alerts');
const {hashAccount,clientId}=require('./engine_transport');
const {target,completedHistory,nyDate,dateShift,UNIVERSE}=require('./engine_strategy');
const {review:reviewDailyRisk,VERSION:DAILY_RISK_VERSION}=require('./daily_risk');
const {ACK:PILOT_ACK,pilotTarget,validPilotOrder}=require('./paper_pilot');

const TERMINAL=new Set(['filled','canceled','expired','rejected','replaced','not_submitted']);
const LIVE=new Set(['new','accepted','pending_new','accepted_for_bidding','partially_filled','pending_cancel','pending_replace','done_for_day','stopped','suspended','calculated']);
const num=v=>{if(v===null||v===''||!Number.isFinite(Number(v)))throw Error('Invalid numeric account data');return Number(v);};
const near=(a,b)=>Math.abs(a-b)<=1e-7;
const empty=()=>({version:1,orders:[],lastRebalance:null,plan:null,risk:null,status:'starting'});
function latch(state,reason){if(!state.halted){state.haltedAt=new Date().toISOString();state.reason=reason;}state.halted=true;state.status='halted';}
function status(state,s,reason){if(!state.halted){state.status=s;state.reason=reason;}}
function weekOf(day){const d=new Date(day+'T12:00:00Z');return dateShift(day,-((d.getUTCDay()+6)%7));}
function riskCheck(state,account,now){
 const equity=num(account.equity),cash=num(account.cash);
 if(equity<=0||cash<-.01){latch(state,'Invalid or negative equity/cash');return;}
 const day=nyDate(now),week=weekOf(day);
 const r=state.risk??{peak:equity,day,dayOpen:equity,week,weekOpen:equity};
 if(![r.peak,r.dayOpen,r.weekOpen].every(x=>Number.isFinite(x)&&x>0)){latch(state,'Invalid persisted risk marks');return;}
 if(day!==r.day){r.day=day;r.dayOpen=equity;}
 if(week!==r.week){r.week=week;r.weekOpen=equity;}
 r.peak=Math.max(r.peak,equity);r.equity=equity;r.drawdown=equity/r.peak-1;
 r.daily=equity/r.dayOpen-1;r.weekly=equity/r.weekOpen-1;state.risk=r;
 if(r.drawdown<=-.10)latch(state,'Observed peak drawdown reached 10%');
 else if(r.daily<=-.03)latch(state,'Observed daily loss reached 3%');
 else if(r.weekly<=-.05)latch(state,'Observed weekly loss reached 5%');
 if(account.status!=='ACTIVE'||account.trading_blocked!==false)latch(state,'Account blocked or inactive');
}
function holdings(rows){
 if(!Array.isArray(rows))throw Error('Invalid positions response');
 const result={};
 for(const p of rows){
  if(!UNIVERSE.includes(p.symbol)||p.side!=='long'||result[p.symbol])throw Error('Unexpected non-engine position');
  const qty=num(p.qty),value=num(p.market_value);
  if(qty<=0||value<0)throw Error('Invalid long position');
  result[p.symbol]={qty,value};
 }
 return result;
}
function owned(state){
 const q={};
 for(const o of state.orders){
  const n=num(o.filledQty??0);
  q[o.symbol]=(q[o.symbol]||0)+(o.side==='buy'?n:-n);
 }
 return q;
}
function matchesOwned(state,positions){
 const q=owned(state);
 return [...new Set([...Object.keys(q),...Object.keys(positions)])]
  .every(s=>near(q[s]||0,positions[s]?.qty||0));
}
function applyOrder(state,intent,remote){
 if(!remote||remote.client_order_id!==intent.id||remote.symbol!==intent.symbol||
     remote.side!==intent.side||!near(num(remote.qty),num(intent.qty))||!remote.id)
  throw Error('Order identity mismatch');
 if(intent.brokerId&&intent.brokerId!==remote.id)throw Error('Broker order ID changed');
 const fill=num(remote.filled_qty);
 if(fill<0||fill>num(intent.qty)+1e-7||fill+1e-7<num(intent.filledQty||0))throw Error('Invalid cumulative fill');
 if(!TERMINAL.has(remote.status)&&!LIVE.has(remote.status))throw Error('Unknown order status');
 intent.brokerId=remote.id;intent.filledQty=fill;
 intent.filledAvgPrice=remote.filled_avg_price==null?null:num(remote.filled_avg_price);
 intent.phase=remote.status;intent.updatedAt=new Date().toISOString();
 if(intent.pilot===true&&fill>0){
  const avg=intent.filledAvgPrice,limit=num(intent.limitPrice);
  if(!Number.isFinite(avg)||avg<=0||(intent.side==='buy'&&(avg>limit+1e-8||fill*avg>10+1e-8))||(intent.side==='sell'&&avg<limit-1e-8))
   latch(state,'Pilot fill price or notional violates approved bounds; review broker');
 }
 if(TERMINAL.has(intent.phase)&&
    (intent.phase!=='filled'||!near(fill,num(intent.qty))))latch(state,'Order ended without full fill; reconcile manually');
}
function unresolved(state){return state.orders.find(o=>!TERMINAL.has(o.phase));}
const CANCELABLE=new Set(['new','accepted','pending_new','accepted_for_bidding','partially_filled','done_for_day','stopped','suspended']);
async function cancelOwned({io,state,intent,accountKey,env,save,owner}){
 if(!state.halted||!CANCELABLE.has(intent.phase)||intent.cancelRequestedAt||
    env.ENGINE_MODE!=='paper'||env.ENGINE_PAPER_ACK!=='I_ACCEPT_PAPER_ONLY'||env.ENGINE_ACCOUNT_KEY!==accountKey)return;
 intent.cancelRequestedAt=new Date().toISOString();
 intent.cancelOutcome='authorization_pending';
 await save();
 const authorized=await io.rpc('engine_can_cancel',{p_account:accountKey,p_owner:owner,p_intent:intent.id,p_broker:intent.brokerId});
 if(authorized!==true){intent.cancelOutcome='authorization_denied';await save();return;}
 try{
  await io.cancel(intent.brokerId,{authorized:true,account:accountKey});
  intent.cancelOutcome='requested_not_confirmed';
 }catch{intent.cancelOutcome='uncertain_verify_broker';}
 await save();
}
function validateWeights(w){
 if(Object.keys(w).some(s=>!UNIVERSE.includes(s))||
    Object.values(w).some(v=>!Number.isFinite(v)||v<0||v>.100000001)||
    Object.values(w).reduce((a,b)=>a+b,0)>.800000001)throw Error('Invalid target weights');
}
function floorQty(n){return Math.floor(Math.max(0,n)*1e9)/1e9;}
function makeOrder({sym,weight,pos,account,quote,accountKey,signalDate,now,gross}){
 const equity=num(account.equity),cash=num(account.cash),bp=num(account.buying_power);
 if(equity<=0||cash<0||bp<0)throw Error('Invalid account balance');
 const bid=num(quote.bp),ask=num(quote.ap),age=now.getTime()-new Date(quote.t).getTime();
 if(!(bid>=1&&ask>=bid&&Number.isFinite(age)&&age>=-5000&&age<=120000&&(ask-bid)/bid<=.01))
  throw Error('Stale or wide IEX quote');
 const current=pos?.qty||0,mid=(bid+ask)/2;
 const delta=weight*equity-current*mid;
 if(Math.abs(delta)<5&&!(weight===0&&current>0))return null;
 const side=delta>0?'buy':'sell';
 const price=side==='buy'?Math.ceil(ask*100)/100:Math.floor(bid*100)/100;
 const qty=side==='sell'&&weight===0?Number(current.toFixed(9)):floorQty(side==='buy'?delta/price:Math.min(current,-delta/price));
 if(side==='sell'&&qty>current+1e-12)throw Error('Sell quantity exceeds owned position');
 if(qty<=0)return null;
 if(side==='buy'&&(qty*price*1.02>Math.min(cash,bp)+1e-8||gross+qty*price>equity*.80+1e-8||
    (pos?.value||0)+qty*price>equity*.10+1e-8))throw Error('Cash or gross/name exposure guard');
 return {symbol:sym,side,qty:qty.toFixed(9).replace(/\.?0+$/,''),
  type:'limit',limit_price:price.toFixed(2),time_in_force:'day',extended_hours:false,
  client_order_id:clientId(accountKey,signalDate,sym,side)};
}
function orderSummary(rows){
 if(!Array.isArray(rows))throw Error('Invalid order history response');
 return rows.map(o=>({id:o.id?String(o.id):null,symbol:String(o.symbol),side:String(o.side),status:String(o.status),
   qty:String(o.qty??''),filledQty:String(o.filled_qty??''),submittedAt:o.submitted_at??null,
   filledAvgPrice:o.filled_avg_price??null}));
}
async function tick({io,state,account,accountKey,armed,mode,env,save,owner,now=new Date(),history=completedHistory,pilotAction='observe'}){
 state.lastTick=now.toISOString();
 riskCheck(state,account,now);
 // Persist the breaker before any possible broker mutation.
 await save();
 const [clock,rawPos,open]=await Promise.all([io.get('/v2/clock'),io.get('/v2/positions'),io.get('/v2/orders?status=open&limit=500')]);
 if(typeof clock.is_open!=='boolean'||!Array.isArray(rawPos)||!Array.isArray(open))throw Error('Invalid broker state');
 state.marketOpen=clock.is_open;state.observedPositions=rawPos.length;state.observedOpenOrders=open.length;
 if(mode==='shadow'){
  state.observedOrders=orderSummary(await io.get('/v2/orders?status=all&limit=50&direction=desc'));
  if(state.halted){await save();return;}
  const day=nyDate(now);
  if(state.checkedDay===day&&state.plan&&state.dailyRisk?.version===DAILY_RISK_VERSION&&state.dailyRisk.baselineSignal===state.plan.signalDate&&state.status!=='data_error'){await save();return;}
  const h=await history(io,now);
  const sessions=h.sessions;
  if(!Array.isArray(sessions)||!sessions.length||sessions.at(-1)!==h.signalDate||h.signalDate>=day||sessions.some((d,i)=>!/^\d{4}-\d{2}-\d{2}$/.test(d)||(i>0&&d<=sessions[i-1])))throw Error('Invalid completed session sequence');
  const since=state.lastRebalance?sessions.filter(d=>d>state.lastRebalance).length:Infinity;
  if(state.lastRebalance&&h.signalDate<state.lastRebalance)throw Error('Completed history precedes monthly signal');
  let plan=state.plan;
  if(!plan||since>=21){
   const t=target(h.prices);validateWeights(t.weights);
   plan={signalDate:h.signalDate,tradeDate:day,regime:t.regime,eligible:t.eligible,weights:t.weights,createdAt:now.toISOString(),feed:'iex',complete:true,symbols:Object.keys(t.weights),done:[]};
  }
  const daily=reviewDailyRisk({plan,prior:state.dailyRisk,prices:h.prices,signalDate:h.signalDate,now});
  state.plan=plan;state.dailyRisk=daily;state.lastRebalance=plan.signalDate;state.checkedDay=day;
  status(state,'shadow_ready',daily.reason+'; advisory only, no broker writes');await save();return;
 }else{
  // Independent durable stop is read before reconciliation or any new intent.
  const control=await io.control();
  state.emergencyStopped=control.stopped;
  if(control.stopped)latch(state,'Emergency stop active; review broker orders');
  await save();
  // Resolve prior durable intent even while halted or disarmed.
  const intent=unresolved(state);
  if(intent){
   const remote=await io.get('/v2/orders:by_client_order_id?client_order_id='+intent.id);
   if(!remote){latch(state,'Order submission unresolved; never auto-retry');await save();return;}
   applyOrder(state,intent,remote);
   status(state,'reconciling','Observed '+remote.status+'; no second order this run');await save();
   await cancelOwned({io,state,intent,accountKey,env,save,owner});
   return;
  }
  if(state.halted){await save();return;}
  // Scheduled paper ticks reconcile only. New orders require a separate
  // authenticated manual POST, explicit side, arming and pilot acknowledgement.
  if(pilotAction==='observe'){
   if(state.orders.length){
    const p=holdings(rawPos);
    if(open.length||!matchesOwned(state,p)){latch(state,'Pilot holdings or open orders do not reconcile');await save();return;}
    if(state.orders.every(o=>o.pilot===true&&o.phase==='filled')&&state.orders.length===2&&Object.keys(p).length===0){
     status(state,'pilot_complete','Round trip reconciled; no further pilot submissions allowed');await save();return;
    }
    if(state.orders.length===1&&state.orders[0].pilot===true&&state.orders[0].phase==='filled'){
     status(state,'pilot_buy_reconciled','Buy reconciled; separate manual sell approval required');await save();return;
    }
   }
   status(state,'pilot_waiting','Manual pilot approval required; scheduled ticks never submit');await save();return;
  }
  if(armed!==true||env.ENGINE_PAPER_ACK!=='I_ACCEPT_PAPER_ONLY'||env.ENGINE_ACCOUNT_KEY!==accountKey||env.ENGINE_PILOT_ACK!==PILOT_ACK){
   status(state,'disarmed','Pilot requires explicit account-bound arming and acknowledgement');await save();return;
  }
  if(await io.rpc('engine_can_pilot_submit',{p_account:accountKey,p_owner:owner,p_intent:null})!==true){latch(state,'Database submission gate closed');await save();return;}
  let pos;
  try{pos=holdings(rawPos);}catch{latch(state,'Unexpected positions; dedicated empty account required at start');await save();return;}
  if(open.length||!matchesOwned(state,pos)){latch(state,'External order or holding mismatch; single writer required');await save();return;}
  if(!clock.is_open){status(state,'market_closed','No submissions outside regular market hours');await save();return;}
  const remaining=new Date(clock.next_close).getTime()-now.getTime();
  if(!Number.isFinite(remaining)||remaining<20*60000){status(state,'near_close','No new orders in final 20 minutes');await save();return;}
  const candidate=pilotTarget({state,positions:pos,account,action:pilotAction});
  if(!candidate){status(state,'pilot_waiting','Pilot action not eligible; no order created');await save();return;}
  const sym=candidate.symbol;
  const [asset,quotes]=await Promise.all([io.get('/v2/assets/'+sym),io.data('/v2/stocks/quotes/latest?'+new URLSearchParams({symbols:sym,feed:'iex'}))]);
  if(!asset||asset.status!=='active'||asset.tradable!==true||asset.fractionable!==true||!quotes.quotes?.[sym])throw Error('Asset/quote unavailable');
  const [latest,latestClock,latestOpen,latestRawPos]=await Promise.all([io.get('/v2/account'),io.get('/v2/clock'),io.get('/v2/orders?status=open&limit=500'),io.get('/v2/positions')]);
  const freshPos=holdings(latestRawPos),freshNow=new Date();
  const closeTime=new Date(latestClock.next_close).getTime();
  if(hashAccount(latest.id)!==accountKey||latest.status!=='ACTIVE'||latest.trading_blocked!==false||
     latestClock.is_open!==true||!Number.isFinite(closeTime)||closeTime-freshNow.getTime()<20*60000||
     !Array.isArray(latestOpen)||latestOpen.length||!matchesOwned(state,freshPos)||!near(num(latest.cash),num(account.cash))){
   status(state,'deferred','Account changed during planning; no submission');await save();return;
  }
  riskCheck(state,latest,freshNow);await save();if(state.halted)return;
  const fresh=pilotTarget({state,positions:freshPos,account:latest,action:pilotAction});
  if(!fresh){status(state,'deferred','Pilot eligibility changed');await save();return;}
  const gross=Object.values(freshPos).reduce((a,p)=>a+p.value,0);
  const order=makeOrder({sym,weight:fresh.weight,pos:freshPos[sym],account:latest,quote:quotes.quotes[sym],
    accountKey,signalDate:'controlled-pilot-v1',now:freshNow,gross});
  if(!validPilotOrder(order,pilotAction,freshPos[sym])){status(state,'pilot_waiting','Pilot order outside fixed bounds; no submission');await save();return;}
  if(state.orders.some(o=>o.id===order.client_order_id)){latch(state,'Duplicate intent prevented');await save();return;}
  const pilotIntent={id:order.client_order_id,symbol:sym,side:order.side,qty:order.qty,limitPrice:order.limit_price,
    pilot:true,phase:'submitting',filledQty:0,createdAt:freshNow.toISOString()};
  state.orders.push(pilotIntent);
  status(state,'submitting','Durable manually approved pilot intent: '+pilotAction);await save();
  if(await io.rpc('engine_can_pilot_submit',{p_account:accountKey,p_owner:owner,p_intent:pilotIntent.id})!==true){
   pilotIntent.phase='not_submitted';latch(state,'Emergency submission gate closed before POST');await save();return;
  }
  try{
   const remote=await io.submit(order,{armed,account:accountKey,pilot:true,side:pilotAction,positionQty:freshPos[sym]?.qty});
   applyOrder(state,pilotIntent,remote);status(state,'reconciling','Manual pilot submitted; verify cumulative fills');
  }catch{latch(state,'Submission outcome uncertain; reconcile by client order ID');}
  await save();return;
 }
}

async function runEngine({io,env=process.env,now=new Date(),history,send,pilotAction='observe'}){
 const mode=env.ENGINE_MODE||'shadow';
 if(!['shadow','paper'].includes(mode))throw Error('Invalid engine mode');
 if(!['observe','buy','sell'].includes(pilotAction)||(mode!=='paper'&&pilotAction!=='observe'))throw Error('Invalid manual pilot action');
 const account=await io.get('/v2/account');
 if(!account.id)throw Error('Missing account identity');
 const accountKey=hashAccount(account.id),owner=crypto.randomUUID();
 const args={p_account:accountKey,p_mode:mode,p_owner:owner};
 const claim=await io.rpc('engine_claim',args);
 if(!claim)return {ok:true,skipped:'lease held'};
 const state=Object.keys(claim.state||{}).length?claim.state:empty();
 const save=async()=>{
  if(await io.rpc('engine_save',{...args,p_state:state})!==true)throw Error('Engine lease lost');
 };
 const alert=async()=>{try{await notifyState({state,mode,save,send});}catch{console.error('Engine notification state unavailable');}};
 const wasError=state.status==='data_error';
 try{
  if(state.version!==1||!Array.isArray(state.orders))throw Error('Invalid persisted state');
  await tick({io,state,account,accountKey,armed:claim.armed,mode,env,save,owner,now,history,pilotAction});
  if(wasError&&state.status!=='data_error'&&!state.halted){state.recoveredAt=now.toISOString();delete state.errorSince;await save();}
  await alert();
  return {ok:true,mode,status:state.status};
 }catch{
  // Any failed prerequisite blocks the next order; never erase an intent.
  if(mode==='shadow'&&!state.halted){state.errorSince??=now.toISOString();status(state,'data_error','Shadow prerequisite failed; retry on next scheduled tick');}
  else latch(state,'Engine prerequisite or reconciliation failed; inspect before reset');
  try{await save();await alert();}catch{}
  return {ok:false,mode,status:state.status};
 }finally{try{await io.rpc('engine_release',args);}catch{}}
}
module.exports={empty,riskCheck,owned,matchesOwned,applyOrder,unresolved,makeOrder,validateWeights,tick,runEngine,cancelOwned};
