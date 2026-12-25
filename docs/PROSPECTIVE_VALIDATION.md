# Prospective validation — frozen V2.2 research protocol

Research only. Frozen on 2026-12-25 after review of the historical V2.2 experiment.
Reference implementation: commit 44c3352594066473b2f21192fde11fec4e7a9705.
Do not merge research into the V1 paper execution branch or place orders from this protocol.

## Fixed candidates

All virtual portfolios start at USD 500, with no leverage, fractional units and zero modeled cash interest. Rebalance every 21 trading sessions, using completed closes and hypothetical execution at the following close. The first prospective signal is at the first completed session on or after 2026-12-28. Count the cadence from that signal.

- Primary research candidate: matched_momentum_21d_stop10 from turnover_research.py. This uses risk-adjusted momentum selection with the same target gross as trend-adaptive stock selection, subject to the 10% per-name cap. It is not simply SMA200 gating and must retain the exact gross calculation from the frozen implementation.
- Simpler active comparator: sma200_21d_stop10 (80% SPY when above its 200-session average, otherwise cash).
- Simpler risk-matched comparator: spy_cash50_21d_stop10 (50% SPY, 50% cash).
- Attribution comparator: matched_spy_21d_stop10 (SPY at the primary candidate's target gross).
- Market benchmark: buy_hold (100% SPY, no breaker).

Evaluate modeled transaction costs of 10 and 25 bps per traded dollar. Retain the same 10% peak-equity drawdown intervention for the four stop10 portfolios. Check at each completed daily close and liquidate at the next close; thereafter remain in cash. This is not a guaranteed drawdown limit.

## Historical development evidence

At 10 bps the primary candidate returned 53.04%, CAGR 11.37%, Sharpe 1.14, max drawdown -8.71%, with average exposure 52.12% and no halt. At 25 bps it returned 48.28%, CAGR 10.48%, Sharpe 1.06, max drawdown -8.75%, with no halt. The 50/50 SPY/cash portfolio had Sharpe 1.22 at both costs. The full-risk SPY benchmark had higher absolute return. These are previously inspected results, not independent evidence.

## New-data protocol

1. Preserve the existing logs/adaptive_v2/prices.csv, run.json, and V2.2 metrics as historical evidence.
2. Keep the candidate rules, cadence, costs, and original universe fixed before observing the new period. Record data source, dates, and exact available tickers; do not silently substitute securities.
3. Save dated completed-bar input snapshots and target signals before the hypothetical next-close execution. If a day is missed or data is revised, record this explicitly; do not present retrospectively reconstructed signals as timely prospective decisions.
4. Maintain separate virtual balances for each candidate and cost assumption. Record daily equity, exposure, cash, turnover, fees, drawdown and halt status. Do not mix the V1 Alpaca balance with these hypothetical portfolios.
5. Review operational reliability weekly; compare investment metrics after at least 90 calendar days and preferably a longer period across different market conditions. With monthly cadence, 90 days yields only a few rebalances and cannot establish a statistical edge.
6. No parameter tuning during this prospective window. Any changed strategy receives a new version and a new evaluation window.

## Implementation and promotion status

This document freezes a research plan; it does not implement a prospective tracker, scheduler or broker integration. V1's first Alpaca paper fills, reconciliation, recovery and autonomous operation still require validation. Keep all execution in paper mode. Do not promote any candidate solely on historical results. Evaluate simpler benchmarks, data integrity, prospective results, realistic costs, risk controls and deployment reliability before any further integration.
