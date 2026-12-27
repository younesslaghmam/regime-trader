// Fixed, manually approved technical round-trip; no investment signal.
const SYMBOL='AAPL',MAX_BUY_USD=10,ACK='I_ACCEPT_ONE_PAPER_ROUND_TRIP';
const CONFIRM={buy:'SUBMIT_ONE_PAPER_BUY',sell:'SUBMIT_ONE_PAPER_SELL'};
const near=(a,b)=>Math.abs(a-b)<=1e-8;
function pilotTarget({state,positions,account,action}){
 if(!['buy','sell'].includes(action))throw Error('Explicit pilot action required');
 const orders=state.orders,eq=Number(account.equity);
 if(!Number.isFinite(eq)||eq<=0||!Array.isArray(orders))throw Error('Invalid pilot state');
 if(action==='buy'){
  if(orders.length||Object.keys(positions).length||!near(eq,500)||!near(Number(account.cash),500))return null;
  return {symbol:SYMBOL,weight:Math.min(MAX_BUY_USD/eq,.02),side:'buy'};
 }
 // Only sell the fully reconciled position created by this exact pilot.
 if(orders.length!==1)return null;
 const buy=orders[0],pos=positions[SYMBOL];
 if(buy.pilot!==true||buy.symbol!==SYMBOL||buy.side!=='buy'||buy.phase!=='filled'||!buy.brokerId||
    !pos||Object.keys(positions).length!==1||!near(pos.qty,Number(buy.filledQty))||!(pos.qty>0))return null;
 return {symbol:SYMBOL,weight:0,side:'sell'};
}
function validPilotOrder(order,side,position){
 if(!order||order.symbol!==SYMBOL||order.side!==side||!['buy','sell'].includes(side))return false;
 const qty=Number(order.qty),price=Number(order.limit_price);
 if(!Number.isFinite(qty)||!Number.isFinite(price)||qty<=0||qty>=1||price<1)return false;
 return side==='buy'?qty*price<=MAX_BUY_USD+1e-8:position?.qty>0&&near(qty,position.qty);
}
module.exports={SYMBOL,MAX_BUY_USD,ACK,CONFIRM,pilotTarget,validPilotOrder};
