"""V2.2: cadence and simple exposure benchmarks, research only.

Uses the exact V2 price snapshot. No network or broker execution.
python -m regime_trader.backtest.turnover_research
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import pandas as pd

from regime_trader.backtest.adaptive_research import build_signals, metrics, simulate
from regime_trader.backtest.regime_research import trend_classifier


def anchor_exposure_signals(targets, anchor):
    """Same target gross at each signal date, invested in the anchor instead."""
    return {dt: ({anchor: sum(weights.values())} if weights else {})
            for dt, weights in targets.items()}


def build_experiments(prices, anchor, warmup):
    signals = {}
    for cadence in (5, 21):
        s, _ = build_signals(prices, anchor, trend_classifier,
                             warmup=warmup, cadence=cadence)
        for name in ("pure_momentum", "matched_momentum", "sma200"):
            signals[f"{name}_{cadence}d"] = s[name]
        signals[f"matched_spy_{cadence}d"] = anchor_exposure_signals(
            s["matched_momentum"], anchor)
    signals["spy_cash50_21d"] = {
        dt: {anchor: .5} for dt in prices.index[warmup::21]}
    signals["buy_hold"] = {prices.index[warmup]: {anchor: 1.}}
    return signals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", default="logs/adaptive_v2")
    parser.add_argument("--output", default="logs/adaptive_v22")
    args = parser.parse_args()
    src, out = Path(args.source), Path(args.output)
    if src.resolve() == out.resolve():
        raise ValueError("Choose a separate output directory")
    meta = json.loads((src/"run.json").read_text())
    price_file = src/"prices.csv"
    digest = hashlib.sha256(price_file.read_bytes()).hexdigest()
    if digest != meta["snapshot_sha256"]:
        raise ValueError("Frozen price snapshot hash mismatch")
    prices = pd.read_csv(price_file, index_col=0, parse_dates=True)
    warmup, initial, anchor = int(meta["warmup"]), float(meta["initial"]), meta["anchor"]
    signals = build_experiments(prices, anchor, warmup)
    evaluation = prices.iloc[warmup:]
    split = int(len(evaluation)*.70)
    out.mkdir(parents=True, exist_ok=True)
    report = []
    for bps in (10,25):
        for name, targets in signals.items():
            for stop in ((None,) if name == "buy_hold" else (None,.10)):
                h = simulate(evaluation, targets, initial=initial,
                             cost=bps/10000, hard_stop=stop)
                variant = name + ("_stop10" if stop else "")
                h.to_csv(out/f"{variant}_cost{bps}.csv")
                for period, chunk, start in (
                    ("full",h,initial),
                    ("recent30",h.iloc[split:],float(h.equity.iloc[split-1]))):
                    row = metrics(chunk,start)
                    row["trade_days"] = int((chunk.turnover_usd>1e-8).sum())
                    report.append(dict(strategy=variant,period=period,cost_bps=bps,**row))
    report = pd.DataFrame(report)
    report.to_csv(out/"metrics.csv",index=False)
    (out/"run.json").write_text(json.dumps(dict(snapshot_sha256=digest,anchor=anchor,
        initial=initial,warmup=warmup,cadences=[5,21],cost_bps=[10,25],
        research_only=True),indent=2))
    cols = ["strategy","return_pct","cagr_pct","sharpe","max_dd_pct",
            "final_equity","avg_exposure_pct","fees","trade_days","halted"]
    for bps in (10,25):
        for period in ("full","recent30"):
            print(f"\n=== {period} / {bps} bps ===")
            print(report.loc[(report.cost_bps==bps)&(report.period==period),cols]
                  .round(2).to_string(index=False))
    print("\nMatched SPY uses stock strategy target gross, not continuous realized exposure.")
    print("21d means trading sessions; risk signals can wait until next scheduled rebalance.")
    print("Hard stop is checked daily with next-close liquidation; losses can exceed 10%.")
    print("All results use previously inspected data. No independent holdout or orders.")
    print(f"Results: {out.resolve()}")


if __name__=="__main__":
    main()
