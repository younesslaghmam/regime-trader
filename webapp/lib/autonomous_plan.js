const {target, nyDate, UNIVERSE} = require('./engine_strategy');
const {review} = require('./daily_risk');
const {validateWeights} = require('./engine');

const VERSION = 'cloud-shadow-v2.2-auto-v1';
const DEFAULT_LIMITS = Object.freeze({
  gross: .8, weight: .10, holdings: 8, reserve: .05, min_order: 5,
  max_order: 50, turnover: .8, daily_loss: .03, drawdown: .10
});
const COST_BUFFER = .005;
const sum = values => values.reduce((total, value) => total + value, 0);

function number(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !/^-?\d+(\.\d+)?$/.test(value)) ||
      !Number.isFinite(Number(value))) throw Error('Invalid numeric evidence');
  return Number(value);
}

function signal(history, prior, now) {
  const {sessions, signalDate, prices} = history;
  if (!Array.isArray(sessions) || sessions.length < 253 || sessions.at(-1) !== signalDate ||
      signalDate >= nyDate(now) || sessions.some((day, i) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(day) || (i > 0 && day <= sessions[i - 1])) ||
      (prior && prior.daily.signalDate > signalDate)) throw Error('Invalid signal sessions');
  if (prior?.daily.signalDate === signalDate) return prior;
  let plan = prior?.plan;
  if (!plan || sessions.filter(day => day > plan.signalDate).length >= 21) {
    const result = target(prices);
    validateWeights(result.weights);
    plan = {...result, signalDate};
  }
  const daily = review({plan, prior: prior?.daily, prices, signalDate, now});
  return {version: VERSION, plan, daily};
}

function portfolio(weights, equity, limits) {
  validateWeights(weights);
  const executable = {};
  const differences = [];
  let remaining = Math.min(limits.gross, 1 - limits.reserve);
  // Preserve strategy rank on ties. Do not redistribute dropped allocations.
  for (const [symbol, weight] of Object.entries(weights).sort((a, b) => b[1] - a[1])) {
    const capped = Math.min(weight, limits.weight, remaining);
    if (Object.keys(executable).length >= limits.holdings) {
      differences.push({symbol, reason: 'holdings cap'});
    } else if (capped * equity < limits.min_order) {
      differences.push({symbol, reason: 'below minimum notional'});
    } else {
      executable[symbol] = capped;
      remaining = Math.max(0, remaining - capped);
      if (capped < weight) differences.push({symbol, reason: 'exposure or position cap'});
    }
  }
  return {theoretical: weights, executable, differences};
}

function sessionTimes(session) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session?.date || '') ||
      ![session.open,session.close].every(v=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v))) return null;
  const offset = new Intl.DateTimeFormat('en-US',{
    timeZone:'America/New_York',timeZoneName:'longOffset'
  }).formatToParts(new Date(session.date+'T17:00:00Z')).find(p=>p.type==='timeZoneName').value.slice(3);
  const open = Date.parse(session.date+'T'+session.open+':00'+offset);
  const close = Date.parse(session.date+'T'+session.close+':00'+offset);
  if (!Number.isFinite(close-open) || close-open<=50*60_000 || close-open>390*60_000) return null;
  return {from:open+20*60_000,until:close-30*60_000,close};
}

function sessionWindow(clock, session, now) {
  if (session?.date !== nyDate(now) || clock?.is_open !== true) return null;
  const time = Date.parse(clock.timestamp);
  const times = sessionTimes(session);
  if (!times || !Number.isFinite(time) || Math.abs(now-time)>30_000 ||
      Date.parse(clock.next_close)!==times.close || now<times.from || now>=times.until) return null;
  return times;
}

function balances(account) {
  const equity = number(account.equity);
  const cash = number(account.cash);
  const available = Math.min(cash, number(account.buying_power), number(account.non_marginable_buying_power));
  const lastEquity = number(account.last_equity);
  if (account.status !== 'ACTIVE' || account.trading_blocked !== false || account.account_blocked !== false ||
      equity <= 0 || lastEquity <= 0 || available < 0 || cash > equity + .1 ||
      (account.currency && account.currency !== 'USD')) throw Error('Account not eligible');
  return {equity, cash, available, lastEquity};
}

function positions(rows) {
  if (!Array.isArray(rows)) throw Error('Invalid positions');
  const result = {};
  for (const row of rows) {
    const qty = number(row.qty), value = number(row.market_value);
    if (!UNIVERSE.includes(row.symbol) || row.side !== 'long' || result[row.symbol] || qty <= 0 || value <= 0)
      throw Error('Unexpected holding');
    result[row.symbol] = {qty, value};
  }
  return result;
}

function candidates(weights, holdings, equity, attempted) {
  return [...new Set([...Object.keys(holdings), ...Object.keys(weights)])].sort()
    .map(symbol => ({symbol, delta: (weights[symbol] || 0) * equity - (holdings[symbol]?.value || 0)}))
    .filter(({delta}) => Math.abs(delta) >= 1e-8)
    .map(entry => ({...entry, side: entry.delta < 0 ? 'sell' : 'buy', attempted: attempted.has(entry.symbol)}))
    .sort((a, b) => a.delta - b.delta);
}

function boundedOrder({candidate, asset, quote, now, holdings, weights, funds, limits, budget, id}) {
  const {symbol, side} = candidate;
  if (asset?.symbol !== symbol || asset.class !== 'us_equity' || asset.status !== 'active' ||
      asset.tradable !== true || asset.fractionable !== true) return {reason:'asset unavailable'};
  let bid, ask;
  try { bid = number(quote?.bp); ask = number(quote?.ap); } catch { return {reason:'quote missing'}; }
  const age = now - Date.parse(quote.t);
  if (bid < 1 || ask < bid || (ask - bid) / bid > .01 ||
      !Number.isFinite(age) || age < -1000 || age > 60_000) return {reason:'quote stale, invalid or wide'};
  const price = (side === 'buy' ? Math.ceil(ask * 100 - 1e-9) : Math.floor(bid * 100 + 1e-9)) / 100;
  const holding = holdings[symbol] || {qty:0, value:0};
  const gross = sum(Object.values(holdings).map(p => p.value));
  const targetValue = (weights[symbol] || 0) * funds.equity;
  // Value at the more conservative of the broker mark and current quote.
  const conservativeValue = Math.max(holding.value, holding.qty * ask);
  const conservativeGross = gross - holding.value + conservativeValue;
  const room = side === 'buy' ? Math.min(
    targetValue - conservativeValue,
    funds.available / (1 + COST_BUFFER),
    (funds.cash - funds.equity * limits.reserve) / (1 + COST_BUFFER),
    funds.equity * limits.gross - conservativeGross
  ) : Math.min(Math.max(0, holding.qty * bid - targetValue), holding.qty * price);
  if (side === 'buy' && !holding.qty && Object.keys(holdings).length >= limits.holdings)
    return {reason:'holdings cap'};
  const qty = Math.floor(Math.max(0, Math.min(room, limits.max_order, budget)) / price * 1e9) / 1e9;
  if (qty * price < limits.min_order - 1e-8) return {reason:'below minimum after cash, target or turnover bounds'};
  return {order:{symbol, side, qty:qty.toFixed(9), type:'limit', limit_price:price.toFixed(2),
    time_in_force:'day', extended_hours:false, client_order_id:id}, conservativeValue, conservativeGross, bid, ask, quoteAt:quote.t};
}

module.exports = {VERSION, DEFAULT_LIMITS, COST_BUFFER, number, sum, signal, portfolio, sessionWindow, sessionTimes,
  balances, positions, candidates, boundedOrder};
