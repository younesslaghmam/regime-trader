"""Offline regression checks for V2.2 benchmark construction."""
import numpy as np
import pandas as pd
import pytest
from regime_trader.backtest.turnover_research import anchor_exposure_signals, build_experiments


def test_anchor_matching_keeps_dates_and_target_gross():
    d=pd.bdate_range("2020-01-01",periods=3)
    s=anchor_exposure_signals({d[0]:{"A":.2,"B":.1},d[1]:{},d[2]:{"A":.5}},"SPY")
    assert list(s)==list(d)
    assert s[d[0]]["SPY"]==pytest.approx(.3)
    assert s[d[1]]=={}
    assert s[d[2]]=={"SPY":.5}


def test_experiment_schedule_and_fixed_cash():
    rng=np.random.default_rng(42)
    p=pd.DataFrame(100*np.exp(np.cumsum(rng.normal(.001,.01,(320,5)),axis=0)),
        index=pd.bdate_range("2020-01-01",periods=320),columns=["SPY","A","B","C","D"])
    s=build_experiments(p,"SPY",253)
    assert len(s)==10
    for cadence in (5,21):
        expected=list(p.index[253::cadence])
        a=s[f"matched_momentum_{cadence}d"]
        b=s[f"matched_spy_{cadence}d"]
        assert list(a)==expected==list(b)
        for dt in expected:
            assert sum(a[dt].values())==pytest.approx(sum(b[dt].values()))
    assert list(s["spy_cash50_21d"])==list(p.index[253::21])
    assert all(w=={"SPY":.5} for w in s["spy_cash50_21d"].values())
    assert s["buy_hold"]=={p.index[253]:{"SPY":1.}}
