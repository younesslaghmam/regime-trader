"""V2.1 classifier ablation on the frozen V2 snapshot. Research only.

Usage: python -m regime_trader.backtest.regime_research
No data download, broker calls, or trading integration.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

from regime_trader.backtest.adaptive_research import build_signals, metrics, simulate, validate_prices


def trend_regime(anchor_prices):
    """Fixed, causal macro-trend rules; not a probability model."""
    p = anchor_prices.iloc[:, 0].tail(200)
    if len(p) < 200 or not np.isfinite(p).all() or (p <= 0).any():
        raise ValueError("Insufficient valid anchor history")
    last = float(p.iloc[-1])
    ma50, ma200 = float(p.tail(50).mean()), float(p.mean())
    dd63 = last / float(p.tail(63).max()) - 1
    ret5 = last / float(p.iloc[-6]) - 1
    if ret5 <= -.07 or (dd63 <= -.10 and last < ma50):
        return "crash"
    if last > ma200 and ma50 > ma200:
        return "bull"
    if last < ma200 and ma50 < ma200:
        return "bear"
    return "neutral"


def trend_classifier(anchor_prices):
    # 1.0 here is an eligibility sentinel for a deterministic rule, NOT confidence.
    return trend_regime(anchor_prices), 1., False, True


def smoothed_features(anchor_prices):
    p = anchor_prices.iloc[:,0].astype(float)
    if not np.isfinite(p).all() or (p <= 0).any():
        raise ValueError("Invalid anchor prices")
    r = np.log(p).diff()
    vol20, vol60 = r.rolling(20).std(), r.rolling(60).std()
    return pd.DataFrame({
        "mean_return_10": r.rolling(10).mean(),
        "vol_20": vol20,
        "vol_ratio": vol20 / vol60.replace(0, np.nan),
    }).replace([np.inf,-np.inf],np.nan).dropna()


def validate_model(model, x):
    trans = np.asarray(model.transmat_)
    start = np.asarray(model.startprob_)
    if (not np.isfinite(trans).all() or (trans < 0).any()
            or not np.allclose(trans.sum(axis=1), 1.)
            or not np.isfinite(start).all() or (start < 0).any()
            or not np.isclose(start.sum(),1.)
            or not np.isfinite(model.means_).all()
            or not np.isfinite(model.covars_).all()):
        raise ValueError("Invalid HMM parameters")
    hist = np.asarray(list(model.monitor_.history), dtype=float)
    if len(hist) < 2 or not np.isfinite(hist).all():
        raise ValueError("Invalid HMM likelihood history")
    delta = hist[-1] - hist[-2]
    # Tiny numerical decreases tolerated; unresolved fits are not accepted.
    if delta < -.001 or delta > .01:
        raise ValueError("HMM did not settle")
    score = model.score(x)
    if not np.isfinite(score):
        raise ValueError("Nonfinite HMM score")
    labels = model.predict(x)
    count = np.bincount(labels, minlength=3)
    if count.min() < max(5, int(len(x)*.02)):
        raise ValueError("Underrepresented HMM state")


def sticky_classifier(config):
    from hmmlearn.hmm import GaussianHMM
    from regime_trader.brain.hmm_engine import RegimeDetector

    class StickyDetector(RegimeDetector):
        def _fit_one(self, x, k):
            prior = np.full((k,k), 1.1)
            np.fill_diagonal(prior, 10.)
            model = GaussianHMM(n_components=k, covariance_type="diag",
                n_iter=max(300,int(config.get("n_iter",200))),
                tol=.001, random_state=int(config.get("random_state",42)),
                transmat_prior=prior, min_covar=.001)
            model.fit(x)
            validate_model(model,x)
            return model

    def classify(anchor_prices):
        # Independent crash overlay: 3 relative-return states alone cannot
        # reliably identify an absolute market crash.
        if trend_regime(anchor_prices) == "crash":
            return "crash", 1., False, True
        f = smoothed_features(anchor_prices.tail(584)).tail(504)
        if len(f) < 400:
            raise ValueError("Too few usable HMM observations")
        d = StickyDetector(min_regimes=3,max_regimes=3,covariance_type="diag",
            min_persistence_bars=3,max_flips_in_window=4,flip_window_bars=20)
        d.fit(f)
        s = d.detect(f)
        if not np.isfinite(s.confidence) or not np.isclose(sum(s.posteriors.values()),1.):
            raise ValueError("Invalid HMM posterior")
        return s.canonical,float(s.confidence),bool(s.uncertain),s.raw_label==s.label
    return classify


def cached_classifier(audit, expected_dates):
    if (not audit.index.is_unique or not audit.index.equals(expected_dates)):
        raise ValueError("Original signals do not match frozen price dates")
    for col in ("uncertain","consistent"):
        if not audit[col].isin([True,False]).all():
            raise ValueError(f"Invalid cached flag: {col}")
    def classify(prefix):
        r = audit.loc[prefix.index[-1]]
        return r.regime,float(r.confidence),bool(r.uncertain),bool(r.consistent)
    return classify


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", default="logs/adaptive_v2")
    parser.add_argument("--output", default="logs/adaptive_v21")
    parser.add_argument("--cost-bps",type=float,nargs="+",default=[10.,25.])
    parser.add_argument("--trend-only", action="store_true", help="Skip HMM fitting for quick comparison")
    args = parser.parse_args()
    src, out = Path(args.source), Path(args.output)
    if src.resolve()==out.resolve():
        raise ValueError("Choose a separate output directory")
    metadata = json.loads((src/"run.json").read_text())
    price_file = src/"prices.csv"
    digest = hashlib.sha256(price_file.read_bytes()).hexdigest()
    if digest != metadata["snapshot_sha256"]:
        raise ValueError("Frozen price snapshot hash mismatch")
    p = pd.read_csv(price_file,index_col=0,parse_dates=True)
    validate_prices(p)
    anchor = metadata["anchor"]
    initial,warmup,cadence = float(metadata["initial"]),int(metadata["warmup"]),int(metadata["cadence"])
    expected = p.index[warmup::cadence]
    old = pd.read_csv(src/"signals.csv",parse_dates=["date"]).set_index("date")
    classifiers = {"original":cached_classifier(old,expected), "trend":trend_classifier}
    if not args.trend_only:
        classifiers["sticky3"] = sticky_classifier(metadata["hmm_config"])
    out.mkdir(parents=True,exist_ok=True)
    all_signals, diagnostics = {}, []
    for name,classify in classifiers.items():
        print(f"\n=== {name} classifier ===",flush=True)
        s,a = build_signals(p,anchor,classify,warmup=warmup,cadence=cadence)
        a.to_csv(out/f"signals_{name}.csv",index=False)
        error_count = int((a.error!="").sum()) if name!="original" else int(old.error.notna().sum())
        diagnostics.append(dict(classifier=name,signals=len(a),
            unstable_pct=100*float(a.uncertain.mean()),
            disagreement_pct=100*float((~a.consistent).mean()),
            active_pct=100*float((a.gross>0).mean()),
            average_target_pct=100*float(a.gross.mean()),
            regime_changes=int((a.regime!=a.regime.shift()).sum()-1),errors=error_count))
        for k in ("adaptive","matched_momentum"):
            all_signals[f"{name}_{k}"] = s[k]
        if name=="original":
            for k in ("pure_momentum","sma200","buy_hold"):
                all_signals[k]=s[k]
    evaluation=p.iloc[warmup:]
    split=int(len(evaluation)*.70)
    report=[]
    for bps in args.cost_bps:
        for name,s in all_signals.items():
            stops=(None,) if name in ("buy_hold","sma200") else (None,.10)
            for stop in stops:
                h=simulate(evaluation,s,initial=initial,cost=bps/10000,hard_stop=stop)
                variant=name+("_stop10" if stop else "")
                h.to_csv(out/f"{variant}_cost{bps:g}.csv")
                for period,chunk,start in (("full",h,initial),("early70",h.iloc[:split],initial),
                    ("recent30",h.iloc[split:],float(h.equity.iloc[split-1]))):
                    report.append(dict(strategy=variant,period=period,cost_bps=bps,**metrics(chunk,start)))
    report=pd.DataFrame(report)
    report.to_csv(out/"metrics.csv",index=False)
    diag=pd.DataFrame(diagnostics)
    diag.to_csv(out/"diagnostics.csv",index=False)
    (out/"run.json").write_text(json.dumps(dict(source=str(src),snapshot_sha256=digest,
        initial=initial,warmup=warmup,cadence=cadence,anchor=anchor,cost_bps=args.cost_bps,
        classifiers=list(classifiers),hmm_config=metadata["hmm_config"],research_only=True),indent=2))
    print("\n=== Classifier diagnostics ===")
    print(diag.round(2).to_string(index=False))
    cols=["strategy","return_pct","cagr_pct","sharpe","max_dd_pct","final_equity","avg_exposure_pct","fees","halted"]
    for bps in args.cost_bps:
        for period in ("full","recent30"):
            print(f"\n=== {period} / {bps:g} bps ===")
            print(report.loc[(report.period==period)&(report.cost_bps==bps),cols].round(2).to_string(index=False))
    print("\nSame historical sample as V2: development diagnostics only, not independent validation.")
    print("Trend eligibility sentinel is not a calibrated probability. No broker orders possible.")
    print(f"Results: {out.resolve()}")


if __name__=="__main__":
    main()
