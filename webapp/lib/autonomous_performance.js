const mean = values => values.reduce((total,x)=>total+x,0)/values.length;

function observations(rows) {
  const valid = rows.map(row=>row.mark).filter(mark=>mark && [mark.dailyReturn,mark.exposure,mark.drawdown,
    mark.turnover].every(Number.isFinite) && mark.dailyReturn > -1);
  if (!valid.length) return null;
  const returns = valid.map(mark=>mark.dailyReturn);
  const average = mean(returns);
  const volatility = returns.length>1 ? Math.sqrt(returns.reduce((total,x)=>total+(x-average)**2,0)/(returns.length-1)) : null;
  const downside = Math.sqrt(mean(returns.map(x=>Math.min(x,0)**2)));
  const byRegime = Object.fromEntries([...new Set(valid.map(mark=>mark.regime))].map(regime=>{
    const group = valid.filter(mark=>mark.regime===regime);
    return [regime,{count:group.length,exposure:mean(group.map(mark=>mark.exposure)),
      compound:group.reduce((total,mark)=>total*(1+mark.dailyReturn),1)-1}];
  }));
  return {
    sessions:valid.length, first:valid.at(-1).day,last:valid[0].day, average, volatility,
    maxDrawdown:Math.min(...valid.map(mark=>mark.drawdown)),
    dailyTurnover:mean(valid.map(mark=>mark.turnover)),
    sharpe:returns.length>=60 && volatility>0 ? average/volatility : null,
    sortino:returns.length>=60 && downside>0 ? average/downside : null,
    byRegime
  };
}

module.exports = {observations};
