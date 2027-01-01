const {NAMES,COSTS}=require('../../lib/research_model');
const now=Date.parse('2027-01-05T16:24:00Z');
const plan={
  signalDate:'2027-01-04',tradeDay:'2027-01-05',startedAt:'2027-01-05T14:10:00Z',status:'active',
  theoretical:{AAPL:.10,MSFT:.095,NVDA:.09,AVGO:.08,COST:.075,LLY:.07},
  executable:{AAPL:.10,MSFT:.095,NVDA:.09,AVGO:.08,COST:.075},
  differences:[{symbol:'LLY',reason:'Holdings cap leaves this weight in cash'}],
  skipped:[{symbol:'MSFT',reason:'Remaining difference below the minimum trade size'}]
};
const state={
  mode:'execute',status:'reconciling',lastSuccess:'2027-01-05T16:22:30Z',lastReconciled:'2027-01-05T16:18:00Z',
  nextWindow:'2027-01-05T16:25:00Z',strategy:{version:'cloud-shadow-v2.2-auto-v1',daily:{regime:'bull',signalDate:plan.signalDate}},
  previousRegime:'neutral',regimeChangedAt:plan.startedAt,rebalance:plan,summary:{drawdown:-.0365},
  actual:{buyingPower:327.12},proposed:[{symbol:'COST',side:'buy',notional:28.40}]
};
const orders=[
  {id:'private-fixture-order',broker_id:'private-fixture-broker',symbol:'COST',side:'buy',phase:'partially_filled',
    fill_qty:.015,qty:.045,fill_price:948.15,updated_at:'2027-01-05T16:21:30Z'},
  {symbol:'AAPL',side:'buy',phase:'filled',fill_qty:.124,qty:.124,fill_price:251.15,updated_at:'2027-01-05T16:02:24Z'},
  {symbol:'TSLA',side:'sell',phase:'filled',fill_qty:.101,qty:.101,fill_price:418.20,updated_at:'2027-01-05T15:38:12Z'},
  {symbol:'NVDA',side:'buy',phase:'filled',fill_qty:.208,qty:.208,fill_price:175.52,updated_at:'2027-01-04T18:41:00Z'}
];
const data={
  synthetic:true,now,autoEnabled:true,bound:true,executionConfigured:true,control:{stopped:false},
  snapshot:{account_key:'private-fixture-account',observed_at:'2027-01-05T16:23:36Z',account_status:'ACTIVE',
    market_open:true,blocked:false,equity:518.42,last_equity:513.56,cash:327.12,
    positions:[{symbol:'AAPL',qty:.192,value:48.57,pnl:2.41},{symbol:'MSFT',qty:.103,value:46.33,pnl:1.75},
      {symbol:'NVDA',qty:.239,value:43.38,pnl:-1.22},{symbol:'AVGO',qty:.114,value:38.8,pnl:1.98},
      {symbol:'COST',qty:.015,value:14.22,pnl:0.06}],
    orders:[{symbol:'COST',side:'buy',status:'partially_filled',filled:'.015',qty:'.045'}]},
  meta:{telegram:'No issue recorded in last 24h',limits:{initial_cash:500,gross:.8,weight:.10,holdings:8,reserve:.05,
    min_order:5,max_order:50,turnover:.8,daily_loss:.03,drawdown:.10}},
  rows:Array.from({length:168},(_,i)=>({observed_at:new Date(now-(168-i)*3_600_000).toISOString(),
    equity:i===167?518.42:493+i*.145+Math.sin(i*.16)*4.1+Math.sin(i*.77)*1.3})),
  performanceRows:[
    {session_date:'2026-12-28',equity:498.18,spy_close:691.25},
    {session_date:'2026-12-29',equity:503.13,spy_close:693.4},
    {session_date:'2026-12-30',equity:507.92,spy_close:692.8},
    {session_date:'2026-12-31',equity:506.68,spy_close:694.2},
    {session_date:'2027-01-04',equity:513.56,spy_close:699.1}
  ],
  autoView:[[{state,halted_at:null}],[{stage:'full',armed_until:'2027-01-08T11:13:00Z',
    initialized_at:'2026-12-28T15:00:00Z'}],orders,
  [{trade_day:'2027-01-04',mark:{day:'2027-01-04',dailyReturn:.0136,exposure:.369,drawdown:-.019,turnover:.07,regime:'bull'}},
    {trade_day:'2026-12-31',mark:{day:'2026-12-31',dailyReturn:-.0024,exposure:.32,drawdown:-.039,turnover:0,regime:'neutral'}}]],
  engineRows:[{mode:'shadow',state:{status:'shadow_ready',lastTick:'2027-01-05T16:20:00Z',plan:{regime:'bull',
    signalDate:'2027-01-04',weights:{AAPL:.09,MSFT:.09}},risk:{equity:518.42,drawdown:-.02},orders:[]}}],
  researchRow:{session_date:'2027-01-04',session_index:4,book:NAMES.flatMap((name,i)=>COSTS.map(bps=>
    ({name,bps,equity:503+i,cash:310,exposure:.34,maxDrawdown:-.03,fees:.03,turnover:21,pending:null})))}
};
function fixture(mode='normal') {
  const copy=structuredClone(data);
  if(mode==='stale'){
    copy.snapshot.observed_at='2027-01-05T13:00:00Z';
    copy.autoView[0][0].state.lastReconciled='2027-01-04T20:22:00Z';
    copy.autoView[1][0].armed_until='2027-01-05T11:13:00Z';
    copy.meta.telegram='Issue in last 24h';
  }
  if(mode==='missing'){
    copy.snapshot.last_equity=null;
    copy.snapshot.positions=[];
    copy.snapshot.orders=[];
    copy.rows=[];
    copy.performanceRows=[];
    copy.autoView=null;
    copy.meta={telegram:'Unavailable'};
    copy.researchRow=null;
  }
  if(mode==='unavailable'){
    copy.snapshot=null;
    copy.rows=[];
    copy.historyError=true;
    copy.performanceError=true;
    copy.autoError=true;
    copy.autoView=null;
    copy.control=null;
    copy.meta={telegram:'Unavailable'};
  }
  return copy;
}
module.exports={fixture};
