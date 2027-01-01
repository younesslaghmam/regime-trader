const {hashAccount}=require('../../lib/engine_transport');
const accountId='synthetic-monitoring-account';
const account=hashAccount(accountId);
const env={TELEGRAM_MONITORING_V11:'on',AUTO_PAPER_ACCOUNT_KEY:account,ENGINE_MODE:'shadow',
  AUTO_PAPER_MODE:'execute',AUTO_PAPER_ACK:'I_ACCEPT_AUTONOMOUS_PAPER_V1',
  TELEGRAM_DASHBOARD_URL:'https://paper.example.com/api/dashboard'};
const ids=['11111111-aaaa-4111-8111-111111111111','22222222-bbbb-4222-8222-222222222222',
  '33333333-cccc-4333-8333-333333333333'];
const clientIds=['ra-'+'a'.repeat(32),'ra-'+'b'.repeat(32),'external-order'];
const now=new Date('2026-12-24T19:00:00Z');
const day='2026-12-24';
const market=(date,close='16:00')=>({date,open:'09:30',close});
const calendar=['2026-12-18','2026-12-21','2026-12-22','2026-12-23'].map(date=>market(date)).concat(market(day,'13:00'));
function broker(i,overrides={}) {
  const sale=i===1, stamp=sale?'2026-12-24T15:22:00Z':'2026-12-23T15:06:00Z';
  return {id:ids[i],client_order_id:clientIds[i],symbol:'AAPL',side:sale?'sell':'buy',
    qty:sale?'0.05':'0.2',filled_qty:sale?'0.05':'0.2',filled_avg_price:sale?'110':'100',status:'filled',
    created_at:stamp,updated_at:stamp,filled_at:stamp,...overrides};
}
function ledger(i) {
  const o=broker(i);
  return {id:o.client_order_id,broker_id:o.id,symbol:o.symbol,side:o.side,trade_day:o.created_at.slice(0,10),
    signal_date:i===0?'2026-12-22':'2026-12-23',phase:'filled',terminal:true,qty:o.qty,fill_qty:o.filled_qty,fill_price:o.filled_avg_price,
    created_at:o.created_at,updated_at:o.updated_at,target_weight:'.08',bid:o.side==='sell'?'109.90':'99.80',
    ask:o.side==='sell'?'110.10':'100.00'};
}
function context() {
  const prior={trade_day:'2026-12-23',observed_at:'2026-12-23T15:00:00Z',plan:{executable:{AAPL:.1},theoretical:{AAPL:.13}},
    strategy:{daily:{regime:'bull',signalDate:'2026-12-22'}}};
  const latest={trade_day:day,observed_at:'2026-12-24T15:00:00Z',plan:{executable:{AAPL:.08},theoretical:{AAPL:.105}},
    strategy:{daily:{regime:'neutral',signalDate:'2026-12-23'}}};
  return {cutover:'2026-12-20T00:00:00Z',floor:'2026-12-20T00:00:00Z',
    approval:{initialized_at:'2026-12-18T21:00:00Z',initial_cash:500,stage:'full',armed_until:'2026-12-31T11:13:00Z'},
    stop:{stopped:false,updated_at:'2026-12-20T00:00:00Z'},legacy:{},orders:[ledger(0),ledger(1)],
    runtime:{state:{lastTick:'2026-12-24T18:55:00Z',lastReconciled:'2026-12-24T18:58:00Z',status:'complete',
      evaluatedDay:day,strategy:latest.strategy,rebalance:{...latest.plan,tradeDay:day,signalDate:'2026-12-23',
        completedAt:'2026-12-24T16:00:00Z'},summary:{day,equity:502.15,cash:485.50,lastEquity:501.10},
      actual:{gross:16.65/502.15,cash:485.50,equity:502.15}}},
    decisions:[prior,latest],marks:[{trade_day:'2026-12-23',mark:{drawdown:-.009}},
      {trade_day:day,mark:{drawdown:-.003}}],incidents:[]};
}
function snapshot() {
  return {account_key:account,observed_at:'2026-12-24T18:59:30Z',equity:502.15,cash:485.50,last_equity:501.10,
    market_open:false,positions:[{symbol:'AAPL',qty:.15,value:16.65,pnl:1.65}],orders:[],order_refs:[]};
}
const history=[
  {session_date:'2026-12-18',equity:500,spy_close:597},
  {session_date:'2026-12-23',equity:501.10,spy_close:600},
  {session_date:day,equity:502.15,spy_close:602}
];
module.exports={accountId,account,env,ids,broker,context,snapshot,now,day,calendar,history,market};
