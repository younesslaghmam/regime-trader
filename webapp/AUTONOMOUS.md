# Autonomous paper engine v1

The autonomous engine runs in a separate Vercel function on the existing paper desk. It uses the approved Alpaca **paper** host and an isolated Supabase ledger. The legacy engine can continue shadow analysis, and the two completed manual pilot intents stay in `paper_engine_state`. The pilot and autonomous authorization paths remain separate.

## Repository audit

| Area | Starting implementation at `224611a` | Autonomous v1 |
| --- | --- | --- |
| Python | `config/settings.yaml`, `brain/hmm_engine.py`, `strategy/{momentum,portfolio}.py`, `backtest/portfolio_backtester.py` and `portfolio_trader.py`. Portfolio mode uses 252-session momentum with a 21-session skip, risk-adjusted ranking, ten equal-weight names, 21-session rebalancing, a 9% annualized volatility target, 1× leverage and a 5 bps backtest trading-cost assumption. The HMM portfolio searches 3–5 regimes. The independent single-anchor mode searches 3–7. Inverse-volatility weights are optional and disabled. All configured portfolio regimes have a base allocation of 1× before volatility scaling. | No Python code or research configuration changes. The cloud engine uses the existing cloud strategy. |
| Cloud shadow | `engine_strategy.js` uses adjusted Alpaca IEX closes over 253 completed US sessions. SPY trend and crash thresholds classify four regimes. A minimum of 40 complete stock series from the configured 63-stock universe is required when the baseline is calculated. The adaptive ranking drives the volatility estimate, while the actual selected names come from risk-adjusted momentum. Equal-weight targets use a 9% volatility target, a 10% single-name cap and bull/neutral/bear/crash caps of 80%/40%/30%/0%. `daily_risk.js` can only reduce the monthly baseline until the next 21-session rebalance. | Reuses both functions directly with the same completed data and cadence. Tests compare regime, weights and overlay directly. Python HMM and cloud regime outputs differ by design. IEX and the historical Yahoo inputs can also differ. |
| Research | `research_model.js` / `research_store.js` maintain independent virtual books with frozen strategy and cost assumptions. `performance.js` records actual broker observations and a separate SPY price comparator. | Existing experiments and benchmark history remain independent. Actual fills stay in the autonomous ledger. |
| Broker | Fixed paper/data hosts, account hash, limit/day fractional orders, bounded manual pilot, durable intent and reconciliation. | Separate account-bound acknowledgement, one in-flight order and one authorization per signal and symbol. |
| Database | `engine.sql`, `emergency.sql`, `pilot.sql` manage fenced shadow/pilot state, the shared administrative stop and pilot-specific authorization. The legacy automated submission RPC returns false. | Additive, service-role-only runtime RPCs with an owner-only operator RPC and separate tables for approval, runtime, daily decisions, reservations, fill events and operator activity. |
| HTTP | Dashboard uses Basic authentication. Engine and monitoring use the cron bearer. The manual pilot requires an authenticated POST and side confirmation. | `GET /api/autonomous` uses the cron bearer and accepts no order, account, target or arming inputs. The dashboard reads autonomous state and fills using GET. Only the database owner can arm or clear a halt. |
| Scheduling | Vercel Schedules invokes the engine every 15 minutes on weekdays in its UTC band, monitoring hourly and research six times per weekday. | Adds a separate autonomous schedule within the same engine band, disabled by default via environment. Dashboard, monitor and research keep their routes. |

## Signal, action and reconciliation

1. Claim a 90-second database lease with a random invocation owner. At most one worker for the bound account can claim it. Read the shared stop and reconcile any previous autonomous reservation by deterministic client ID. Reconciliation and observation are available while administratively stopped, disarmed or persistently halted.
2. Review one signal per exchange day using data through the previous completed exchange session. The first successful scheduled check that exchange day sets the signal. Invalid or missing SPY bars, short or malformed history, pagination failures and stale timing block execution. Normalization uses IEX `adjustment=all` for the whole lookback. Missing constituent histories reduce eligibility or block a required daily basket check. Adjusted bars can be revised later by providers. Parity tests use identical inputs and do not establish point-in-time historical vendor behavior.
3. Produce the theoretical target with the shared cloud strategy. Apply execution limits in weight/rank order and record the capped portfolio and reasons. Dropped allocations remain in cash. During an incomplete rebalance, a later signal recalculates the target from current holdings after outstanding orders resolve. A completed unchanged portfolio does not trade automatically on small daily mark drift.
4. Calculate reductions first. A material unfilled reduction blocks purchases. Choose at most one order per tick and at least ten minutes after the last reservation. Recheck account identity, cash, positions, recent orders, exchange session, market clock and quotes. Cash available is the minimum of cash, buying power and non-marginable buying power. Sell proceeds become available only when the broker reports the fill and available cash.
5. The database compares the order and evidence against the lease, mode, strategy/rebalance, arming expiry, stop, pilot state, cash and quantity ledger, loss limits, quote and position bounds, and turnover. It atomically inserts a reservation and returns its exact limit/day payload with a five-second authorization deadline. The transport requires the independent environment acknowledgement and checks that payload before attempting one paper POST. It sends decimal quantities with up to nine fractional places rounded down and cent prices rounded towards the touch. Orders use regular-hours execution only.
6. The database transaction and broker operation cannot be atomic. A worker can obtain a reservation just before an operator activates the stop, and the broker can still receive that authorized request. Stop all further authorizations and verify any already-reserved order at the broker. A failed gate response, POST timeout or crash is never automatically retried. A reservation with no matching broker order requires manual resolution. Duplicate route calls cannot reuse the reservation.
7. Order identity, side, quantity, price, client ID and cumulative fills are verified. Accepted and partial orders remain open. Terminal fills are immutable. Rejected, canceled or expired orders latch a halt for review, including partial fills. Replacements and unknown states require operator investigation. An external recent/open order, inventory mismatch or cash movement beyond $0.10 also latches a halt. A single unresolved order blocks new commitments. If the broker's latest 50 orders are insufficient to cover a gap in observations, the worker halts for review.
8. The calendar and the broker clock must agree. Execution starts 20 minutes after regular open and ends 30 minutes before that day's actual close. The clock must be within 30 seconds of worker time. The order gate requires quotes no older than 60 seconds and a spread of at most 1%. DST, holidays and early closures follow the exchange calendar.

### Limits

Limits reside in the owner-managed `auto_v1_control` row. Change limits while stopped and disarmed and record the decision in the deployment review.

| Parameter | Default | Allowed | Rationale and effect |
| --- | --- | --- | --- |
| `gross` | 0.80 | 0.10–1.00 | Maximum buy-side gross exposure. Cloud strategy still caps theoretical exposure at 80%. |
| `weight` | 0.10 | 0.01–0.10 | Caps each executable target and blocks any new buy that exceeds it. |
| `holdings` | 8 | 1–10 | Leaves dropped positions in cash. Limits new names and small orders. |
| `reserve` | 0.05 | 0.02–0.50 | Holds back liquid cash. A further fixed 0.5% buffer applies to each buy's limit cost. This buffer is a safety bound, not a backtest cost assumption. |
| `min_order` | $5 | $1–$25 | Avoids small rebalance differences. Residual holdings below the minimum may remain until later review. |
| `max_order` | $50 | `min_order`–$100 | Caps any outstanding commitment since a single order may be unresolved. |
| `turnover` | 0.80 | 0.02–2.00 | Maximum daily sum of authorized limit notionals as a fraction of current equity, counting buys and sells. Reservations count even when unfilled. |
| `daily_loss` | 3% | 0.5%–3% | Latches a halt versus the broker's prior closing equity. |
| `drawdown` | 10% | 1%–10% | Latches a halt versus the highest observed equity or the initial baseline. |
| Equity | Around $500 | $1–$1,000 at initialization, $1,000 execution ceiling | Bounds the account designated for this release. |
| Canary | Up to three orders, $10 each, $30 total | Fixed, lifetime for the registered account | Time-limited approval up to eight hours. Full approval requires a canary fill and separate operator approval. |
| Full approval | Disarmed | Up to seven days per approval | Renew explicitly after review. Paper only. |

Failures in signal or quote quality withhold new orders and can be retried on a later tick. Account or broker reconciliation failures latch a halt. A database outage prevents authorization. A database failure after reservation preserves the in-flight reservation for recovery. Neither a persistent halt nor the administrative stop triggers liquidation or new risk-reducing trades. Existing regular-hours DAY orders can remain working until cancellation, fill or expiry. Cancel a verified order manually in the paper account when needed and let the next tick observe its final state.

## Observability and limitations

The autonomous dashboard displays account and risk marks, last reconciliation, signal and strategy version, previous and current regime, the market window, proposed trades, targets, differences, exposure and recent orders. The existing actual account and SPY benchmark chart is also shown for post-initialization observations as a separate series from virtual research. Realized and unrealized P&L use fill-based average cost before fees. Estimated slippage uses the midpoint captured at authorization. Broker execution fees are not inferred from cash. Cash reconciliation currently tolerates up to $0.10 of cumulative differences, including any broker fees. The benchmark is SPY price only, without reinvested distributions. Up to 90 reconciled post-close marks provide observed daily return, volatility, drawdown, turnover and performance grouped by the day's signal regime. Turnover uses filled notional attributed to the order's trade day. Missing sessions are excluded. Ratios against flat cash use daily returns and require at least 60 observed sessions and a nonzero denominator. Regime groups can contain nonconsecutive sessions, and observations may contain position and timing effects. There is no annualization of short histories. A dedicated shadow NAV history, exact broker fees, explicit cash benchmark chart and historical backtest overlay remain outside this release.

Telegram batches startup/reconciliation readiness, regime, target, recorded order states, completion, stop/halt and post-close summary events. It durably claims messages before attempting delivery. A failed or uncertain send cannot trigger another order. Short-lived broker states that appear and disappear between observations may not be seen. Use the broker and database logs for incident review.

Review application and deploy credentials. Treat the Supabase service role as a trusted runtime identity. It can supply observation inputs to the RPCs but cannot arm execution, clear halts or directly write the autonomous tables. The database cannot independently fetch broker evidence. Read actions and authorization are scoped to one registered account. Freeze old routes and rotate paper credentials if an old deployment or external writer has independent broker write access. Trade on only one engine per account. No credentials enter logs or the browser. Confirm Vercel and Supabase project capabilities during shadow validation.

## Review and rollout

### 1. Review and prepare while stopped

Review the PR against `vercel-paper-engine`, including Node tests and the disposable PostgreSQL test. Review Vercel project settings before merge or deploy. Confirm any Git auto-deployment is disabled and the paper project supports Vercel Schedules. Merge according to repository practice only after review. Keep production credentials scoped to Production. Confirm the paper account is flat, has no open orders and is exclusively assigned to this engine. Record the authenticated account ID hash, equity, cash, prior pilot rows and no other activity using the existing dashboard and paper broker console. You can derive the hash locally without putting the account ID in shell history.

```bash
read -r -s -p 'Paper account ID: ' paper_account_id
printf '%s' "$paper_account_id" | shasum -a 256
unset paper_account_id
```

As database owner in the existing dedicated Supabase project's SQL Editor, check the stop and completed pilot ledger. Retain the output securely for later comparison. Use the hash you verified in place of `<account_hash>` in the SQL that follows. Stop and disarm the pilot before applying the migration.

```sql
begin;
update public.paper_engine_control set stopped=true,reason='Autonomous rollout review',
  updated_at=clock_timestamp() where id=1;
update public.paper_engine_state set armed=false where mode='paper' and account_key='<account_hash>';
commit;

select stopped,reason from public.paper_engine_control where id=1;
select armed,state->>'status' as status,state->'orders' as pilot_intents
from public.paper_engine_state where account_key='<account_hash>' and mode='paper';
select public.engine_can_submit('<account_hash>','verification-owner',null) as legacy_gate;
```

Expect `stopped=true`, `armed=false`, both reconciled pilot orders and `legacy_gate=false`. Apply [001_autonomous_paper_v1.sql](migrations/001_autonomous_paper_v1.sql) once, as a transaction, after `engine.sql`, `emergency.sql` and `pilot.sql`. Register the account without arming or initializing.

```sql
insert into public.auto_v1_control(account_key) values ('<account_hash>');
select stage,armed_until,initialized_at from public.auto_v1_control;
select has_function_privilege('service_role',
  'public.auto_v1_operate(text,text,text,numeric,timestamp with time zone,text)','EXECUTE') as service_can_arm,
  has_table_privilege('service_role','public.auto_v1_orders','INSERT') as service_can_insert,
  has_function_privilege('anon','public.auto_v1_authorize(text,uuid,jsonb,jsonb)','EXECUTE') as anon_can_authorize;
select public.auto_v1_authorize('<account_hash>','00000000-0000-0000-0000-000000000001','{}','{}') is null as gate_closed;
select count(*) from public.auto_v1_orders;
```

Expect stage `shadow`, null arming and initialization, all three privilege checks false, gate closed and zero autonomous orders. Recheck the pilot rows against the snapshot.

### 2. Shadow validation

Set or verify these Vercel Production environment variables. Enter sensitive values using the settings interface.

| Variable | Shadow setting |
| --- | --- |
| `ENGINE_MODE` | Explicitly `shadow` |
| `AUTO_PAPER_MODE` | `shadow` |
| `AUTO_PAPER_ACCOUNT_KEY` | Verified 64-character lowercase SHA-256 hash |
| `AUTO_PAPER_ACK` | Unset during shadow |
| `ALPACA_PAPER`, `ALPACA_BASE_URL` | `true`, `https://paper-api.alpaca.markets` |
| `ALPACA_API_KEY`, `ALPACA_SECRET_KEY` | Existing dedicated Alpaca paper account bindings |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Existing dedicated project bindings |
| `CRON_SECRET`, `DASHBOARD_PASSWORD` | Existing application authentication bindings |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Existing optional notifications bindings |

Once deployment is approved, deploy the reviewed commit through the existing manual Vercel workflow with the shared stop closed. Verify `/api/dashboard` and `/api/autonomous` reject unauthenticated requests. Run `autonomous-paper` through the Schedules UI and observe the dashboard. The cron path records shadow state; dashboard and SQL SELECTs are read-only preflight. Compare theoretical weights and regime with the existing shadow decision for the same signal date. A new shadow namespace can begin its 21-session baseline on a different date from an existing shadow portfolio. Compare the shared calculation on matching baselines before making allocation judgments. Record expected executable reductions. Confirm no autonomous order row and the original pilot ledger still intact.

The new schedule runs at `*/15 13-21 * * 1-5` UTC with a 60-second function maximum and the transport reserves recovery time. In a 23-weekday, 31-day month, four schedules request up to approximately 2,538 runs including the hourly monitor. Check the project's actual Schedules availability and team-wide quota. A legacy once-daily cron does not support intraday reconciliation for this rollout. Starts can be delayed or missed. The exchange clock, lease and authorization rules govern each actual invocation.

### 3. Initialize and authorize a bounded canary

Recheck flat holdings, cash, buying power, paper account ID and no open orders at the broker. Stop changes in the account. Initialize while stopped and without arming. Substitute the current **verified** cash in this example. Invoke the shadow schedule after initialization and verify a clean reconciled baseline, null halt and empty autonomous ledger.

```sql
select public.auto_v1_operate('<account_hash>','initialize',
  'Verified flat paper account, no open orders, pilot complete',499.99);
select r.state->>'lastReconciled',r.halted_at,c.armed_until
from public.auto_v1_runtime r join public.auto_v1_control c using (account_key);
```

After reviewing shadow output and obtaining separate operator approval, set `AUTO_PAPER_MODE=execute` and `AUTO_PAPER_ACK=I_ACCEPT_AUTONOMOUS_PAPER_V1` on the reviewed deployment with the stop still active. Confirm stopped status, reconciled cash within the past 30 minutes, no external writer and the timing window. Pause competing invocations if the operator RPC returns false due to an active lease, then wait for the lease to release or expire. Arm shortly before the intended session window, with a specific incident or change reference.

```sql
select public.auto_v1_operate('<account_hash>','canary',
  'Approved bounded canary, change reference REPLACE-ME',null,now()+interval '3 hours');
select stage,armed_until from public.auto_v1_control where account_key='<account_hash>';
```

Only after both checks succeed, release the shared stop. Keep the pilot disarmed. Watch the dashboard and broker orders during the first tick and all resulting fills.

```sql
update public.paper_engine_control set stopped=false,reason='Approved autonomous canary',
  updated_at=clock_timestamp() where id=1;
select id,signal_date,symbol,side,qty,price,phase,fill_qty,fill_price,broker_id
from public.auto_v1_orders order by created_at desc;
select intent_id,observed_at,phase,fill_qty,fill_price
from public.auto_v1_order_events order by sequence desc limit 30;
```

For promotion, stop and disarm, confirm the canary produced actual reconciled paper fills, compare all broker orders and positions with both ledgers, confirm exposure and cash, and record explicit approval. Arm `full` while stopped, then verify the stage and expiry before releasing the stop. Approval is time-limited and no stage promotes itself. Continue shadow/research comparison across market conditions.

```sql
select public.auto_v1_operate('<account_hash>','full',
  'Canary reviewed and reconciled, full paper approved REPLACE-ME',null,now()+interval '3 days');
```

### 4. Stop, recover or roll back

Set the shared stop first. The transition revokes the existing autonomous approval. Releasing the stop later requires fresh arming for autonomous orders. Inspect the database ledger **and** broker by immutable client ID for any live or just-authorized orders. If needed, cancel the verified order through the paper broker console, then confirm the final status and fills. Preserve both ledgers. Reconciliation can continue with `AUTO_PAPER_MODE=shadow`. Use `off` only after all pending orders are addressed or a manual reconciliation owner takes over.

```sql
update public.paper_engine_control set stopped=true,reason='Operator stop REPLACE-ME',
  updated_at=clock_timestamp() where id=1;
select public.auto_v1_operate('<account_hash>','disarm','Operator stop REPLACE-ME');
select * from public.auto_v1_orders where not terminal;
```

If the disarm operation reports false because of an active lease, wait and rerun it while the stop stays set. If a durable reservation has no broker record, wait for the worker and any provider in-flight request to conclude, check Alpaca history **by client ID** and verify holdings and cash. Only the database owner can mark an ambiguous reservation as unsubmitted. Do not mark an accepted, pending or possibly submitted order as unsubmitted. Once discrepancies are understood and the broker is reconciled, an operator can clear a halt. Neither command arms the engine. A risk limit still breached on the next tick will latch another halt. For external trades or unexplained deposits, keep the deployment stopped and investigate ledger repair separately. There is no automatic baseline reset or write-off.

```sql
select public.auto_v1_operate('<account_hash>','confirm_not_submitted',
  'Verified broker absence, balance, positions and worker completion REPLACE-ME',null,null,'<client_order_id>');
select public.auto_v1_operate('<account_hash>','clear_halt',
  'Reviewed final fills, cash and position evidence REPLACE-ME');
```

To roll back the deployment, maintain the administrative stop and disarm the autonomous gate. Leave the migration and all historical rows in place. If needed, revoke authorization from the runtime before restoring the prior known-good deployment. Remove the autonomous schedule only after reconciliation ownership is established. Restore `ENGINE_MODE=shadow`, unset the autonomous acknowledgement, and verify both legacy and autonomous gates are closed and the pilot ledger is preserved. If the runtime later needs authorization again, regrant the privilege only during an approved, stopped rollout.

```sql
revoke execute on function public.auto_v1_authorize(text,uuid,jsonb,jsonb) from service_role;
```

## Offline validation

The production runtime has no new npm dependencies. Node 22 matches CI. The PostgreSQL test uses disposable PGlite with the actual SQL migrations and role grants. The JS lifecycle uses a synthetic broker and synthetic prices. Local tests do not establish Supabase/PostgREST latency, Vercel delivery, real Alpaca fractional-order behavior or production Telegram delivery. These need explicit staged validation.

```bash
cd webapp
find api lib tests integration -name '*.js' -print0 | xargs -0 -n1 node --check
npm test
npm install --prefix /tmp/regime-pg --no-audit --no-fund --ignore-scripts @electric-sql/pglite@0.6.4
REGIME_PGLITE_MODULE=/tmp/regime-pg/node_modules/@electric-sql/pglite node --test integration/autonomous_sql.test.js
```
