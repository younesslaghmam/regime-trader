# Adaptive V2 — research only

This branch is based on the tested paper-trading V1 branch. The existing
portfolio trading command and broker safety code are unchanged. The new
module does not load broker credentials or submit orders. Do not treat
backtest performance as evidence of future profitability.

## Run locally (Codespaces)

From the repository root, with the project's existing virtual environment:

    python -m pytest -q tests/test_adaptive_research.py
    python -m pytest -q --disable-warnings
    python -m regime_trader.backtest.adaptive_research

Default: $500 simulated starting equity, 1,500 historical sessions requested,
504-session warmup, decisions every 5 trading sessions, 10 bps per traded dollar
(one way), no borrowing. Signals use completed bars and execute at the next
session close. No brokerage account is needed.

## Predeclared experimental policies

| Regime | Selection | Gross cap |
|---|---|---:|
| Bull | 12-1 risk-adjusted momentum | 80% |
| Euphoria | Momentum | 50% |
| Neutral | Five-day pullback among stocks above SMA200 | 40% |
| Bear | Low 60-day volatility among stocks above SMA200 | 30% |
| Crash | Cash | 0% |
| Uncertain / inconsistent / posterior below 0.80 / fit failure | Cash | 0% |

These are hypotheses, not optimized recommendations. Individual equity target
weights are capped at 10%; strategy exposure is also capped by a 9% annualized
volatility target estimated from trailing basket returns. Allocation caps
apply at rebalancing, not continuously. HMM posterior is classification
confidence, not a probability of profitable trades.

## Comparisons

- Adaptive V2, matched-exposure momentum, and pure momentum.
- SMA200 with 80% target exposure; SPY buy-and-hold at 100%.
- Each of the three stock strategies with a sticky 10% peak-drawdown stop.

Matched momentum uses the adaptive strategy's signal dates and gross target,
subject to the same per-position cap and available names. It separates selection
from exposure effects more cleanly than comparing adaptive solely to SPY.
The breaker is checked at each daily close and liquidation executes next close;
price gaps can exceed the threshold. No live risk-manager parity is claimed.

## Reproducibility

Outputs under logs/adaptive_v2: prices.csv, signals.csv, metrics.csv,
run.json (data hash and settings), daily CSV histories for each strategy.

Repeat with frozen prices and more conservative costs:

    python -m regime_trader.backtest.adaptive_research --prices logs/adaptive_v2/prices.csv --cost-bps 25 --output logs/adaptive_v2_cost25

The report includes the whole period and chronological 70/30 diagnostics.
The recent 30% is NOT a fresh independent holdout; previous experiments have
used overlapping data. Freeze the policy before prospectively collecting
unseen data. Compare returns, Sharpe, drawdown, turnover and exposure; a
low-risk cash-heavy strategy should not be judged solely by absolute returns.

## Limits and promotion gate

Fixed present-day universe (survivorship bias), provider-forward-filled adjusted
closing prices, hypothetical next-close fills, constant cash yield of zero,
no taxes, no broker minimums and no intraday fills. Model fitting can fail;
the research engine goes to cash and logs errors. A high abstention rate can
leave it underinvested. Results should not be used for real trading decisions.

Before any paper integration: pass full regression suite; examine identical
data/cost comparisons and forward validation; reconcile signal timestamps,
risk marks, scheduling, price source, pending orders and fills. Preserve V1
for separate controlled paper tests. No autonomous deployment in this branch.
