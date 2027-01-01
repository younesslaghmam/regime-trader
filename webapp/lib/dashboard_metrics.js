const {num}=require('./dashboard_format');
const TERMINAL=new Set(['filled','canceled','expired','rejected','not_submitted']);
const sum=values=>values.reduce((total,value)=>total+value,0);
const weights=value=>value && typeof value==='object' && !Array.isArray(value) &&
  Object.values(value).every(w=>Number.isFinite(w)&&w>=0&&w<=1)?value:null;
const gross=map=>map===null?null:sum(Object.values(map));
function capital(snapshot,target) {
  const equity=num(snapshot?.equity);
  const actual=Array.isArray(snapshot?.positions)?snapshot.positions.filter(p=>
    typeof p.symbol==='string' && Number.isFinite(p.value) && Number.isFinite(p.pnl)).map(p=>({
      ...p,weight:equity>0?Math.abs(p.value)/equity:null,
      pnlRate:p.value-p.pnl>0?p.pnl/(p.value-p.pnl):null
    })):[];
  const invested=snapshot?sum(actual.map(p=>Math.abs(p.value))):null;
  return {actual,invested,exposure:equity>0?invested/equity:null,target:weights(target),
    cashWeight:equity>0&&Number.isFinite(snapshot?.cash)?snapshot.cash/equity:null};
}
function rebalance(snapshot,capital,proposed) {
  if(!snapshot || !(snapshot.equity>0) || !capital.target || !Array.isArray(proposed)) return null;
  const bySymbol=new Map(capital.actual.map(p=>[p.symbol,p]));
  const rows=proposed.filter(p=>p && ['buy','sell'].includes(p.side) &&
    typeof p.symbol==='string' && Number.isFinite(p.notional) && p.notional>0).map(p=>({
      symbol:p.symbol,side:p.side,actual:bySymbol.get(p.symbol)?.weight||0,
      target:capital.target[p.symbol]||0,amount:p.notional,newHolding:!bySymbol.has(p.symbol)
    }));
  return {rows,buy:sum(rows.filter(p=>p.side==='buy').map(p=>p.amount)),
    sell:sum(rows.filter(p=>p.side==='sell').map(p=>p.amount))};
}
function terminal(order) {
  return typeof order.terminal==='boolean'?order.terminal:TERMINAL.has(order.phase);
}
function orderQuality(order) {
  const quantity=num(order.fill_qty),price=num(order.fill_price);
  const quote=order.evidence?.snapshot;
  const bid=num(quote?.bid),ask=num(quote?.ask);
  const midpoint=bid>0 && ask>=bid?(bid+ask)/2:null;
  const notional=quantity>0 && price>0?quantity*price:null;
  const slippage=notional!==null && midpoint!==null && ['buy','sell'].includes(order.side)?
    quantity*(price-midpoint)*(order.side==='buy'?1:-1):null;
  return {notional,midpoint,slippage,bps:slippage!==null && quantity*midpoint>0?
    slippage/(quantity*midpoint)*10000:null};
}
module.exports={capital,rebalance,terminal,orderQuality,weights,gross,sum};
