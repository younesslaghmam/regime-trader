# Telegram portfolio monitoring V1.1

V1.1 adds a read-only notification pipeline to the existing hourly monitor and the autonomous function. It runs after the autonomous worker completes and releases its lease. Vercel schedules, strategy, risk limits, broker submission, account binding and existing trade history are unchanged.

## Before V1.1

- The shadow engine reported recent Alpaca fills regardless of their source. The autonomous engine reported its own states with a different key, producing duplicate alerts.
- The hourly route sent a short 22:00 UTC observation on weekdays while the autonomous engine could send a separate close summary. These messages lacked session-aware attribution, a matched SPY interval and authorization expiry.
- Both engines persisted deduplication inside their trading state. They stopped claiming new notification events at 3,000 keys and conflated ambiguous delivery with other failures.

## V1.1 behavior

- **Trades** use the broker UUID, state and cumulative executed quantity as their shared identity. The authenticated broker account must match the configured account hash. An autonomous or pilot label requires a match on broker order ID, client ID, symbol, side and quantity. A likely engine order whose ownership is still unresolved gets a 20-minute verification window before the hourly monitor can report it with an unverified label. Known external orders remain visible. Legacy attempts that can be matched are suppressed, including uncertain attempts. Telegram messages omit all internal IDs. The delivery records retain broker order IDs for support.
- **Financial reports** run 30–150 minutes after the exchange close. Weeklies run on the last scheduled session of the New York exchange week, including a holiday-shortened week. Cash, equity and holdings require a fresh paper snapshot that reconciles to the autonomous fills. Degraded summaries flag unavailable data and retain available status, orders and alerts. Weekly coverage shows available marks versus scheduled sessions. Weekly opening equity uses the last available observation on the exact preceding exchange session. The SPY comparison requires the exact same start and end session on both series. SPY is the existing IEX price series. Returns are observed, with no annualization. Research portfolios and theoretical strategy are excluded from realized results.
- **Strategy** messages reflect a regime change, an exposure change of at least two percentage points or an executable weight change of at least half a percentage point. Rebalances generate a separate completion event.
- **Safety** alerts carry the applicable stop, halt, failed reconciliation, stale data or quote, unexpected broker activity, missing heartbeat or authorization context. The hourly route can read authorization even if obtaining a broker snapshot fails. A global Vercel or Supabase outage can prevent this service from reporting its own failure.
- **Delivery** uses plain text, Paris-local timestamps and a single optional dashboard link. Workers claim immutable events under a notification-only lock before sending. Telegram outcomes are attempted, delivered, definitively failed, or uncertain. A structured Telegram 4xx rejection is definitive. Timeouts, 5xx and unconfirmed responses are uncertain. A stale attempted claim becomes uncertain after two minutes. No result triggers an automatic resend. A daily report and broker dashboard provide an independent way to see transactions if a trade alert was missed.
- **Retention** uses a rolling 21-day ledger. Cleanup advances a durable replay floor before removing rows. Keep this floor and the original cutover. The same canonical event remains ineligible after deletion, restart or redeployment. The notification table and controls grant no trading privileges.

## Release procedure

1. Review the PR and confirm the CI checks. The production trade schedule and authorization can remain active during the migration. As database owner, apply [002_telegram_monitoring_v11.sql](migrations/002_telegram_monitoring_v11.sql) once. It creates only notification tables and RPCs. Existing ledgers and gates are read by the notification context and are never written by this migration.

2. Create the notification scope using the currently registered autonomous account. Choose a cutover after the prior deployment's notification invocations have had time to drain. The ten-minute example is a placeholder for the reviewed deployment timing. Setting the switch before the cutover creates an intentional alert gap while existing trade schedules continue.

   ```sql
   select stage,armed_until from public.auto_v1_control;
   insert into public.telegram_v11_scope(account_key,cutover_at)
   select account_key,clock_timestamp()+interval '10 minutes' from public.auto_v1_control
   on conflict (account_key) do nothing;
   select cutover_at,replay_floor from public.telegram_v11_scope;
   select has_function_privilege('service_role','public.telegram_v11_claim(text,uuid,jsonb)','EXECUTE') as runtime_can_claim,
          has_function_privilege('anon','public.telegram_v11_context(text)','EXECUTE') as anonymous_can_read;
   ```

   The privilege checks should return true and false, respectively. Leave the scope intact after registering it. Preserve all authorization settings, including the existing expiry.

3. When authorized to deploy, set the two non-secret Production variables below on the reviewed release. Reuse the current Telegram and account bindings. The application does not need new credentials.

   | Variable | Value |
   | --- | --- |
   | `TELEGRAM_MONITORING_V11` | `on` enables V1.1 and disables legacy delivery on every route |
   | `TELEGRAM_DASHBOARD_URL` | The trusted HTTPS dashboard URL, such as `https://paper.example.com/api/dashboard`, with no credentials, query or fragment |
   | `AUTO_PAPER_ACCOUNT_KEY` | Existing bound account hash |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Existing notification bindings |

   Keep the same production routes and schedule definitions. Verify the active schedules point to the reviewed deployment and do not leave legacy and V1.1 senders active together. No synthetic Telegram test call is needed. Inspect the first naturally scheduled outcome and compare the trade and arming state with the dashboard.

   ```sql
   select kind,event_at,attempted_at,finished_at,outcome,broker_id
   from public.telegram_v11_delivery order by attempted_at desc limit 25;
   select stage,armed_until from public.auto_v1_control;
   ```

4. If alerting must be paused, deploy the same release with `TELEGRAM_MONITORING_V11=mute`. This disables all Telegram delivery by this release. The trading and observation routes continue. Retain the scope, replay floor and delivery table. Restore `on` with that same scope once recovered. If reverting to a version that predates V1.1, keep its Telegram delivery disabled at deployment configuration until the operator explicitly reviews historical replay risk. Legacy versions cannot read V1.1 delivery records. The migration can safely remain installed during rollback.

## Operational limits

The broker's recent order endpoint is capped at 50 records. Reports include durable autonomous fills and the externally observed broker window. Intermediate broker states can advance between polls, and an unavailable asset lookup leaves the ticker as the label. The trade notice uses broker timestamps where provided and labels other times as observations. Realized P&L uses ledger-based average cost before fees. Actual fees are unavailable. Weekly slippage covers only orders with recorded bid and ask, and weekly turnover uses autonomous orders with recorded fills. An unreconciled account, a missed post-close window or missing matched benchmark rows can limit the report. An already claimed daily report is not sent again if data becomes available later.

## Rendered synthetic examples

```text
🟢 BUY · Apple Inc. (AAPL)
Filled · Autonomous paper
Executed $20.00 · 0.2 shares at $100.00 average
Signal regime · bull
Executable allocation · 8.00%
Reconciled portfolio · $502.15 equity · $485.50 cash
Broker time · 23 Dec 2026, 16:06 CET (Paris)

Dashboard · https://paper.example.com/api/dashboard
```

```text
🔴 SELL · Apple Inc. (AAPL)
Filled · Autonomous paper
Executed $5.50 · 0.05 shares at $110.00 average
Signal regime · neutral
Executable allocation · 8.00%
Realized P&L · +$0.50 before fees
Reconciled portfolio · $502.15 equity · $485.50 cash
Broker time · 24 Dec 2026, 16:22 CET (Paris)

Dashboard · https://paper.example.com/api/dashboard
```

```text
📊 Daily paper portfolio · 2026-12-24
Equity $502.15 · Cash $485.50 · Invested $16.65
Daily +$1.05 (0.21%) · Since initialization +$2.15 (0.43%)
Exposure 3.32% actual · 8.00% executable target
Positions · AAPL $16.65 (+$1.65 unrealized)
Realized today +$0.50 before fees · Unrealized +$1.65
Signal regime · neutral
Completed trades · SELL AAPL $5.50
Open at broker 0 · Unresolved autonomous 0
Engine · complete | Authorization · Armed (full) · 31 Dec 2026, 12:13 CET (Paris)
Matched 2026-12-23 → 2026-12-24 · Paper 0.21% · SPY 0.33%

Dashboard · https://paper.example.com/api/dashboard
```

```text
📈 Weekly paper performance · 2026-12-21 → 2026-12-24
Opening $500.00 · Closing $502.15
Weekly return 0.43% · Since initialization 0.43%
Session marks 2/4 · Maximum observed account drawdown -0.90%
Autonomous orders with fills · 1 buys / 1 sells · Traded $25.50
Turnover 5.10% · Slippage vs quote midpoint +$0.02 (2/2 orders)
Positions · AAPL $16.65 (+$1.65 unrealized)
Recorded regimes · bull → neutral
Risk alerts recorded 0 · Authorization · Armed (full) · 31 Dec 2026, 12:13 CET (Paris)
Matched 2026-12-18 → 2026-12-24 · Paper 0.43% · SPY 0.84%

Dashboard · https://paper.example.com/api/dashboard
```
