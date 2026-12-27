# Independent prospective research — v22-iex-20261228-v1

Research only, never linked to Alpaca order execution. Existing account
benchmark, engine mode, emergency stop, and paper balances are unchanged.

## Frozen rules and differences from historical V2.2

The reference is 44c3352594066473b2f21192fde11fec4e7a9705 on
adaptive-strategy-v2; the research protocol is docs/PROSPECTIVE_VALIDATION.md
on that branch. The configured 62-stock universe and SPY are fixed. The
five candidates each run with $500, separately at 10 and 25 basis points
per traded dollar. No leverage or cash interest. Rebalance every 21
completed sessions from the first session on or after 2026-12-28.
The first signal is saved at that session's close; the next session's
close is the hypothetical execution price. A 10% peak-equity drawdown
queues next-close liquidation for the four stop10 books, then stays
in cash. Buy-and-hold buys once and has no breaker.

The math ports the reference trend classifier, ranked adaptive allocation
and matched momentum/anchor comparators. This is a new, explicitly
versioned adjusted IEX implementation, not an exact replay of the
historical Yahoo price snapshot. The historical CSV is local and is
not available to the cloud; the configured symbols are not substituted.
Eligible stocks must have 253 complete positive closes; missing bars
are not forward-filled. Signal-day input arrays, eligible names,
targets and regime are stored immutably. Daily held dollar values roll
forward by same-fetch adjacent adjusted-price ratios, equivalent to
fractional adjusted units for a consistent series. Revised previous
closes are flagged in the audit; old NAV is not rewritten. Provider
adjustments and limited IEX volume can differ from other data sources.
No actual fills, bid/ask spread model or dividend cash accounting.

## Setup

1. Run npm test from webapp: expect 53 tests.
2. Run webapp/research.sql in the existing Supabase SQL Editor.
   Table is private and append-only to service_role.
3. Review CI and merge; deploy manually to Vercel, with ENGINE_MODE=shadow
   and emergency stop active. No new environment variables.
4. Verify the virtual-research schedule exists and is active, with
   GET /api/research, UTC 0 18-23 * * 1-5, authenticated with the existing
   cron secret. It adds about 120–138 invocations/month (six per weekday).
   Confirm schedule quota before enabling; no paid upgrade intended.
5. The collector skips holidays, weekends and calls outside 30–150
   minutes after exchange-calendar close. First regular-session
   observation in winter is normally around 22:00 UTC (23:00 Paris).
   It uses only GET on Alpaca; database inserts are deduplicated.
6. Verify first record and pending targets; at the next session close
   verify modeled execution and fees. Run a read-only query:
   select session_date, session_index, observed_at,
          jsonb_array_length(book) as portfolios
   from public.virtual_research_daily
   where version = 'v22-iex-20261228-v1'
   order by session_date desc limit 10;

## Failure behavior and evaluation

If any session is missed, the collector rejects subsequent observations
with a gap error; no retrospective signals or catch-up fills. Preserve
the old ledger and investigate rather than deleting it or changing rules.
A restart after a missed session requires a separately versioned protocol
with a new prospective start. Dashboard shows the last recorded date;
check schedule logs for failures. Failed API/DB requests before insertion
may be retried in the same post-close window. At most one immutable row
per session/version is accepted. Data cannot be marked as verified
market execution: all fills are modeled and post-close timestamps
are stored. Review reliability weekly, compare after at least 90 calendar
days and preferably longer. No retuning within the window.
The dashboard shows latest NAV, return, drawdown, exposure, fees, turnover
and status for all ten books. Daily histories are persisted for later
charts and analysis. Actual paper-account benchmark remains separate.
