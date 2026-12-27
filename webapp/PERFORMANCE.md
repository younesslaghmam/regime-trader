# Paper account benchmark — prospective observations

This is a read-only comparison of actual **paper account equity** with SPY
price changes. It is not the frozen V2.2 virtual strategy experiment, and
shadow targets do not create returns. While the paper account is entirely
in cash, its measured return can remain zero.

## Install

1. On the development branch, run `cd webapp && npm test` (44 tests expected).
2. Run `webapp/performance.sql` once in the existing Supabase SQL Editor.
   It creates a private table, without modifying existing risk or trade state.
3. Review and merge the pull request. Deploy the validated code manually
   to the existing Vercel project, with ENGINE_MODE=shadow and emergency
   stop active. No new environment variables or schedules.
4. The existing paper-hourly monitor attempts one paired observation per
   US trading session beginning December 28, 2026. It uses the exchange
   calendar and records only when the market is closed, 30–150 minutes
   after the scheduled close, including early closes. No backfill. The
   first successful paired observation becomes the baseline; two distinct
   sessions are required before the chart appears.
5. Check paper_performance in Supabase after a close and the paper account
   vs SPY panel. Monitor logs/response report optional benchmark errors.
   Before the observation window a manual run will skip by design.

## Measurement limitations

Equity is an observed post-close value, not official closing NAV. SPY is
the same-session unadjusted IEX daily bar price (not consolidated official
close or total return); distributions and splits are not adjusted. The
observations are not perfectly time-aligned. Cash transfers, manual orders,
and corporate actions can distort comparisons; no cash-flow adjustment is
implemented. Do not interpret the difference as risk-adjusted alpha.
The original baseline is retained and up to 90 latest sessions are plotted,
with calendar gaps and no imputation. Missing sessions are not recreated.
If the schedule or providers are unavailable throughout the collection
window, that session is missed. Data stored is scoped to the paper account.
Existing hourly snapshots and daily Telegram messages remain independent.

Independent frozen-strategy portfolios, matched-risk comparators, modeled
costs, and a prospective signal/fill ledger are a separate future feature.
No strategy rules, emergency gates, or order submission settings changed.
