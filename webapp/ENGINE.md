# Cloud shadow engine and manual paper pilot

**Current release:** [PILOT.md](PILOT.md) supersedes the earlier autonomous
paper plan. Scheduled paper ticks only reconcile; manual one-round-trip
approval is required for any new paper order. Keep shadow mode and the
emergency stop active. See [DAILY_RISK.md](DAILY_RISK.md) for daily advisory
risk and [RESEARCH.md](RESEARCH.md) for the independent experiment.

This branch extends the working Vercel paper dashboard. It does not modify
the Python V1 execution branch, research branch, or Docker monitor. Default
mode is **shadow**: automatic market-data analysis, account observation,
target planning and observed order reporting, with no broker mutations.

## Deployment (shadow only)

1. Preserve the existing Supabase paper_snapshots table and Vercel project.
   Run engine.sql once in the same dedicated Supabase project's SQL Editor.
   This adds a private account/mode-specific table and three restricted RPCs.
   All new rows are disarmed. Do not manually arm any row.
2. In your existing Codespace, switch to this branch:
   
       cd /workspaces/regime-trader
       git fetch origin refs/heads/vercel-paper-engine:refs/remotes/origin/vercel-paper-engine
       git switch --track origin/vercel-paper-engine
       cd webapp
       npm test
   
   Expected: 71 tests in the current pilot release. Synthetic tests do not access
   Alpaca, Supabase or Telegram. Run them before deploying.
3. In the existing regime-paper-desk Vercel project, add Production variable
   ENGINE_MODE=shadow. Do not add any arming variables. The existing paper
   credentials, database service key, CRON_SECRET and dashboard password are
   reused. Keep them private. Do not expose the Telegram token.
4. From webapp/ verify the CLI remains linked to regime-paper-desk, not any
   other project. Then:
   
       npx vercel@latest deploy --prod

5. Vercel Schedules should show paper-hourly, paper-engine and virtual-research. Run paper-engine
   manually once. Verify an HTTP 200 response and a shadow row in
   paper_engine_state. If the route returns 502, inspect the dashboard engine
   status (a data_error in shadow can retry). Do not use live credentials,
   change the data requirements or arm the account to work around an error.
6. Open /api/dashboard using the existing trader login. Inspect the new
   Strategy engine panel, target weights, signal date, data status and risk
   marks. The order ledger stays empty in shadow mode; recent observed orders
   can show manual V1 paper orders. The existing hourly history is unchanged.

## Research-derived planner

Trend-controlled momentum from the V2.2 candidate, implemented in JS.
Uses 253 complete daily sessions of adjusted Alpaca IEX closes, the fixed
63-stock universe, SPY regime rules, 12-1 risk-adjusted momentum, top ten
names, adaptive basket volatility cap 9% annualized, maximum target gross
80% and maximum name weight 10%. Rebalance every 21 completed sessions in shadow; daily risk can reduce advisory exposure.
Incomplete individual histories are excluded; fewer than 40 eligible
stocks or missing SPY bars blocks planning. No forward filling.
Only dates before the current New York calendar day are included.
This live-data pilot is NOT the original prospective simulation: feed,
missing-bar policy, order sizes and timing differ. IEX quotes cover one
exchange, not NBBO. Shadow results must be compared before promotion.
Neither 21-session cadence nor 10% drawdown threshold is a guarantee.

## Persistent order lifecycle

A per-account and per-mode transactional database lease (180 seconds)
prevents overlapping engine invocations. Function limit 60s, internal
request budget about 48s. A unique deterministic client_order_id identifies
each intended symbol/side/signal. Persist the intent before POST, then
reconcile by client ID on a later invocation. Never retry a submission
when its outcome is uncertain; a 404 requires manual review. Cumulative
filled quantities are checked and not added twice. Only one new order per
tick; no second order while an intent is unresolved. Terminal incomplete
orders and positions that differ from the ledger latch the engine.
The ledger is capped at 1,000 intents; no automatic deletion.

The bounded manual pilot exists but must remain disarmed in this
release. The old autonomous submission gate is retired by pilot.sql. Activation requires distinct environment acknowledgments, exact
account hash and a database arming flag. It also requires a dedicated
initially empty $500 paper account. Do NOT activate while V1 or another
writer is connected. Existing manual paper holdings are not adopted.
Do NOT arm merely because offline tests pass. A separate controlled
paper-fill test and recovery review are required.

## Risk and operational limitations

- No live endpoint; only exact paper host and read-only IEX market-data
  host are permitted. Paper orders are bounded fractional day limit
  orders during regular hours, with fresh narrow-spread IEX quotes,
  active fractionable assets, available cash and buying-power checks,
  2% cash buffer, 80% gross and 10% name buy caps. Caps may drift with price.
- Observed peak loss >=10%, daily loss >=3%, weekly loss >=5%, blocked
  account or invalid account state latches new-order submission. Day/week
  baselines are first observations, not official session opening NAV.
  Marks are persistent per mode. A risk halt does NOT cancel outstanding
  orders or liquidate holdings. It is not a guaranteed loss limit. Cash
  transfers, splits and other external changes may require review.
- No new orders in final 20 minutes of a session. The manual pilot has at most one buy and one separately approved sell.
  Free-tier scheduling jitter, illiquidity or outages can delay reconciliation.
- A database lease fences state updates, not a simultaneous manual broker
  writer or the small interval between the last check and POST. Never
  run another executor on this account. No browser trading controls or
  automated emergency liquidation exist. For emergency intervention,
  pause the engine schedule, disable paper mode and manage outstanding
  paper orders directly with Alpaca. An in-flight invocation may finish.
- The engine schedule runs every 15 minutes during UTC hours 13–21,
  weekdays (up to 36 ticks per weekday); the existing hourly monitor
  stays active. Total roughly 1,600 runs in a long month, excluding manual
  triggers and other projects. Check Hobby quota; delayed/missed runs
  are possible. Outside that schedule there are no engine risk checks.
- Telegram retains daily account reports and deduplicated engine
  target, risk, fill and stop alerts; delivery is not guaranteed. Shadow plan, order ledger and risk state are visible
  on dashboard refresh, not a live stream. The chart remains hourly.
- No autonomous production order execution has been validated. Continue
  with shadow and the controlled manual pilot only after explicit approval;
  do not use real money.

## Promotion checklist

SQL migration and RPC privileges verified; shadow plans on real IEX
data verified; first controlled fractional paper order and actual fills
reconciled; ambiguous response and restart tests; account ownership
review; schedule delays measured; stop and disarming procedure tested;
new-data research tracked separately. Only then consider a separately
approved paper execution experiment. No real-money deployment.
