"""Research-only V2. No order submission, credentials, or live trader imports.

Run: python -m regime_trader.backtest.adaptive_research --help
Signals use completed close t; trades execute at close t+1.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
import pandas as pd

CAPS = {"bull": .80, "euphoria": .50, "neutral": .40, "bear": .30, "crash": 0.0}
KINDS = {"bull": "momentum", "euphoria": "momentum", "neutral": "reversion", "bear": "defensive"}


def rank(prices, kind, top_n=10):
    p = prices.tail(253)
    p = p.loc[:, np.isfinite(p).all() & (p > 0).all()]
    if len(p) < 253 or p.empty:
        return []
    r = p.pct_change(fill_method=None)
    trend = p.iloc[-1] > p.tail(200).mean()
    if kind == "momentum":
        score = (p.iloc[-22] / p.iloc[0] - 1) / r.tail(252).std().replace(0, np.nan)
    elif kind == "defensive":
        score = (1 / r.tail(60).std().replace(0, np.nan)).where(trend)
    elif kind == "reversion":
        pullback = p.iloc[-1] / p.iloc[-6] - 1
        score = (-pullback / r.tail(20).std().replace(0, np.nan)).where(trend & (pullback < 0))
    else:
        return []
    return (score.replace([np.inf, -np.inf], np.nan).dropna()
            .sort_index().sort_values(ascending=False, kind="stable").head(top_n).index.tolist())


def allocate(prices, names, gross, vol_target=.09, position_cap=.10):
    if not names or gross <= 0:
        return {}
    r = prices[names].pct_change(fill_method=None).tail(20)
    if r.isna().any().any():
        return {}
    vol = float(r.mean(axis=1).std() * np.sqrt(252))
    if not np.isfinite(vol) or vol <= 0:
        return {}
    w = min(gross / len(names), vol_target / vol / len(names), position_cap)
    return {n: w for n in names} if w > 0 else {}


def decision(prices, regime, confidence, uncertain, consistent):
    """Return policy, target weights; abstention explicitly means cash."""
    if regime == "crash":
        return "cash", {}
    if (uncertain or not consistent or not np.isfinite(confidence)
            or confidence < .80 or regime not in KINDS):
        return "abstain", {}
    kind = KINDS[regime]
    return kind, allocate(prices, rank(prices, kind), CAPS[regime])


def validate_prices(prices):
    if (prices.empty or not prices.index.is_unique or not prices.columns.is_unique
            or not prices.index.is_monotonic_increasing):
        raise ValueError("Prices require unique columns and ordered unique dates")


def simulate(prices, signals, *, initial=500., cost=.001, hard_stop=None):
    """Cash/share accounting. Daily risk check after close; liquidation next close.
    Fractional units, no leverage. Target exposure limits apply at execution,
    not continuously as prices drift. Costs are charged on actual dollar turnover.
    """
    validate_prices(prices)
    if not np.isfinite(initial) or initial <= 0 or not 0 <= cost < .10:
        raise ValueError("Invalid capital or cost")
    if hard_stop is not None and not 0 < hard_stop < 1:
        raise ValueError("Invalid drawdown threshold")
    cash = peak = float(initial)
    units = pd.Series(0., index=prices.columns)
    pending = None
    halted = False
    rows = []
    for dt, px in prices.iterrows():
        held = units != 0
        valid = np.isfinite(px) & (px > 0)
        if (held & ~valid).any():
            raise ValueError(f"Invalid held price on {dt}")
        value = units * px.where(valid, 0)
        equity = cash + float(value.sum())
        fee = turnover = 0.
        executed = pending is not None
        if executed:
            if set(pending) - set(prices.columns):
                raise ValueError("Unknown target ticker")
            target = pd.Series(pending, dtype=float).reindex(prices.columns, fill_value=0.)
            if (not np.isfinite(target).all() or (target < 0).any()
                    or target.sum() > 1 + 1e-10):
                raise ValueError("Invalid long-only target")
            if ((target > 0) & ~valid).any():
                raise ValueError(f"Invalid execution price on {dt}")
            # Fixed point: post-cost NAV determines target dollar allocations.
            net = equity
            for _ in range(24):
                turnover = float((target * net - value).abs().sum())
                net = equity - cost * turnover
            fee = equity - net
            new_value = target * net
            units = (new_value / px.where(valid)).fillna(0.)
            cash = net - float(new_value.sum())
            equity = net
            pending = None
            if cash < -1e-8:
                raise RuntimeError("Cash invariant violated")
        peak = max(peak, equity)
        drawdown = equity / peak - 1
        if hard_stop is not None and drawdown <= -hard_stop:
            halted = True
        if halted:
            if (units != 0).any():
                pending = {}
        elif dt in signals:
            pending = dict(signals[dt])
        rows.append((dt, equity, cash, drawdown, fee, turnover, halted, executed,
                     (equity - cash) / equity if equity > 0 else 0.))
    return pd.DataFrame(rows, columns=["date", "equity", "cash", "drawdown",
        "fees", "turnover_usd", "halted", "executed", "exposure"]).set_index("date")


def metrics(history, initial):
    curve = np.r_[initial, history.equity.to_numpy()]
    r = np.diff(curve) / curve[:-1]
    vol = r.std(ddof=1) if len(r) > 1 else 0.
    total = curve[-1] / initial - 1
    return dict(return_pct=100 * total, cagr_pct=100 * ((1+total)**(252/len(r))-1),
        sharpe=float(r.mean()/vol*np.sqrt(252)) if vol > 0 else 0.,
        max_dd_pct=100 * float((curve/np.maximum.accumulate(curve)-1).min()),
        final_equity=float(curve[-1]), fees=float(history.fees.sum()),
        turnover_usd=float(history.turnover_usd.sum()), avg_exposure_pct=100*float(history.exposure.mean()),
        halted=bool(history.halted.any()))


def build_signals(closes, anchor, classifier, warmup=504, cadence=5):
    """Classifier receives only the completed historical prefix through date t."""
    validate_prices(closes)
    if anchor not in closes or len(closes) <= warmup + 1 or warmup < 253 or cadence < 1:
        raise ValueError("Invalid anchor, warmup, cadence or history length")
    stocks = [c for c in closes if c != anchor]
    if not stocks:
        raise ValueError("No stock universe")
    names = ("adaptive", "matched_momentum", "pure_momentum", "sma200", "buy_hold")
    signals = {name: {} for name in names}
    rows = []
    for i in range(warmup, len(closes), cadence):
        dt = closes.index[i]
        prefix = closes.iloc[:i+1]
        p = prefix[stocks]
        error = ""
        try:
            regime, confidence, uncertain, consistent = classifier(prefix[[anchor]])
        except Exception as exc:
            regime, confidence, uncertain, consistent = "unknown", 0., True, False
            error = f"{type(exc).__name__}: {exc}"
        strategy, target = decision(p, regime, confidence, uncertain, consistent)
        momentum = rank(p, "momentum")
        signals["adaptive"][dt] = target
        # Same actual gross target and dates as adaptive; only selection differs.
        gross = sum(target.values())
        signals["matched_momentum"][dt] = ({n: gross/len(momentum) for n in momentum}
            if momentum and gross/len(momentum) <= .10 and gross > 0 else
            {n: min(.10, gross/len(momentum)) for n in momentum} if momentum and gross > 0 else {})
        signals["pure_momentum"][dt] = allocate(p, momentum, .80)
        a = prefix[anchor]
        signals["sma200"][dt] = {anchor: .80} if a.iloc[-1] > a.tail(200).mean() else {}
        if i == warmup:
            signals["buy_hold"][dt] = {anchor: 1.}
        rows.append(dict(date=dt, regime=regime, confidence=confidence, uncertain=uncertain,
                         consistent=consistent, strategy=strategy, gross=gross,
                         names=",".join(target), error=error))
        if len(rows) % 25 == 0:
            print(f"Signals calculated: {len(rows)}", flush=True)
    return signals, pd.DataFrame(rows)


def hmm_classifier(config, window=504):
    from regime_trader.brain.hmm_engine import RegimeDetector
    from regime_trader.core.features import build_features
    def classify(anchor_prices):
        f = build_features(anchor_prices.tail(window+80).rename(columns={anchor_prices.columns[0]: "close"})).tail(window)
        d = RegimeDetector(min_regimes=3, max_regimes=5,
            random_state=config.get("random_state",42), n_iter=config.get("n_iter",200),
            min_persistence_bars=config.get("min_persistence_bars",3),
            max_flips_in_window=config.get("max_flips_in_window",4),
            flip_window_bars=config.get("flip_window_bars",20)).fit(f)
        s = d.detect(f)
        # Posterior is for raw state, so require raw/stable label agreement.
        return s.canonical, float(s.confidence), bool(s.uncertain), s.raw_label == s.label
    return classify


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prices", help="CSV snapshot; no download when supplied")
    parser.add_argument("--bars", type=int, default=1500)
    parser.add_argument("--cadence", type=int, default=5)
    parser.add_argument("--cost-bps", type=float, default=10)
    parser.add_argument("--initial", type=float, default=500)
    parser.add_argument("--output", default="logs/adaptive_v2")
    args = parser.parse_args()
    from regime_trader.core.settings import load_settings
    s = load_settings()
    anchor = s.get("universe.regime_anchor", "SPY")
    universe = list(s.get("portfolio", {}).get("universe", []))
    if args.prices:
        closes = pd.read_csv(args.prices, index_col=0, parse_dates=True)
    else:
        from regime_trader.broker.market_data import get_histories
        print(f"Fetching {len(universe)} stocks plus {anchor}", flush=True)
        closes = get_histories(universe+[anchor], lookback_days=args.bars)
    closes = closes.sort_index().replace([np.inf, -np.inf], np.nan)
    closes = closes.where(closes > 0)
    validate_prices(closes)
    if anchor not in closes or closes[anchor].isna().any() or len(closes) < 604:
        raise ValueError("Need at least 604 daily bars and complete anchor history")
    out = Path(args.output)
    out.mkdir(parents=True, exist_ok=True)
    snapshot = out/"prices.csv"
    closes.to_csv(snapshot)
    # Use the saved data for both the original run and reproducible reruns.
    closes = pd.read_csv(snapshot, index_col=0, parse_dates=True)
    sig, audit = build_signals(closes, anchor, hmm_classifier(s.get("hmm",{})), cadence=args.cadence)
    audit.to_csv(out/"signals.csv", index=False)
    evaluation = closes.iloc[504:]
    results = {n: simulate(evaluation, v, initial=args.initial, cost=args.cost_bps/10000)
               for n,v in sig.items()}
    for n in ("adaptive","matched_momentum","pure_momentum"):
        results[n+"_stop10"] = simulate(evaluation, sig[n], initial=args.initial,
                                       cost=args.cost_bps/10000, hard_stop=.10)
    split = int(len(evaluation)*.70)
    report = []
    for n,h in results.items():
        h.to_csv(out/f"{n}.csv")
        for period,chunk,start in (("full",h,args.initial),("early70",h.iloc[:split],args.initial),
            ("recent30",h.iloc[split:],float(h.equity.iloc[split-1]))):
            report.append(dict(strategy=n,period=period,**metrics(chunk,start)))
    report = pd.DataFrame(report)
    report.to_csv(out/"metrics.csv",index=False)
    metadata = dict(anchor=anchor, initial=args.initial, cost_bps=args.cost_bps,
        cadence=args.cadence, warmup=504, policy_caps=CAPS, confidence_threshold=.80,
        first=str(evaluation.index[0]), last=str(evaluation.index[-1]),
        snapshot_sha256=hashlib.sha256(snapshot.read_bytes()).hexdigest(),
        research_only=True, hmm_config=s.get("hmm",{}),
        numpy=np.__version__, pandas=pd.__version__)
    (out/"run.json").write_text(json.dumps(metadata,indent=2,default=str))
    for period in ("full","recent30"):
        print(f"\n=== {period} ===")
        print(report[report.period==period].drop(columns="period").round(2).to_string(index=False))
    print("\n=== Signal counts ===")
    print(audit.groupby(["regime","strategy"]).size().to_string())
    print(f"HMM exceptions: {(audit.error!='').sum()}")
    print("Recent30 is a chronological diagnostic, not independent holdout.")
    print("Fixed modern universe; forward-filled adjusted closes; hypothetical next-close fills.")
    print(f"Results: {out.resolve()}; no broker orders possible.")


if __name__ == "__main__":
    main()
