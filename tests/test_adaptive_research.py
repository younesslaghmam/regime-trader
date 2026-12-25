"""Offline regression tests for the research engine; no broker calls."""
import numpy as np
import pandas as pd
import pytest

from regime_trader.backtest.adaptive_research import (
    allocate, build_signals, decision, metrics, rank, simulate,
)


def frame(n=300):
    rng = np.random.default_rng(42)
    return pd.DataFrame(
        100*np.exp(np.cumsum(rng.normal(.0007,.009,(n,12)),axis=0)),
        index=pd.bdate_range("2020-01-01",periods=n),
        columns=["SPY"]+[f"S{i:02}" for i in range(11)])


@pytest.mark.parametrize("regime,cap,kind", [
    ("bull",.8,"momentum"),("euphoria",.5,"momentum"),
    ("neutral",.4,"reversion"),("bear",.3,"defensive"),
    ("crash",0.,"cash"),
])
def test_regime_caps(regime,cap,kind):
    policy,w=decision(frame().drop(columns="SPY"),regime,.95,False,True)
    assert policy==kind
    assert sum(w.values())<=cap+1e-10
    assert all(0<v<=.10 for v in w.values())


@pytest.mark.parametrize("confidence,uncertain,consistent", [
    (.79,False,True),(.99,True,True),(.99,False,False),(float("nan"),False,True)
])
def test_abstention(confidence,uncertain,consistent):
    assert decision(frame(),"bull",confidence,uncertain,consistent)==("abstain",{})


def test_next_close_and_drift():
    px=pd.DataFrame({"A":[100.,200.,220.,180.]},index=pd.bdate_range("2020-01-01",periods=4))
    h=simulate(px,{px.index[0]:{"A":.5}},cost=0)
    assert np.allclose(h.equity,[500,500,525,475])
    assert np.allclose(h.cash,[500,250,250,250])


def test_fee_on_dollar_turnover_and_cash():
    px=pd.DataFrame({"A":[100.,100.,100.]},index=pd.bdate_range("2020-01-01",periods=3))
    h=simulate(px,{px.index[0]:{"A":1},px.index[1]:{}},cost=.001)
    assert h.equity.iloc[1]==pytest.approx(500/1.001)
    assert h.equity.iloc[2]==pytest.approx(500/1.001*.999)
    assert h.cash.min()>=-1e-8
    assert np.allclose(h.fees,h.turnover_usd*.001)


def test_sticky_breaker_and_gap():
    px=pd.DataFrame({"A":[100.,100.,80.,70.,120.]},index=pd.bdate_range("2020-01-01",periods=5))
    h=simulate(px,{px.index[0]:{"A":1},px.index[3]:{"A":1}},cost=0,hard_stop=.10)
    assert np.allclose(h.equity,[500,500,400,350,350])
    assert h.halted.tolist()==[False,False,True,True,True]
    assert h.cash.iloc[-1]==350
    assert metrics(h,500)["max_dd_pct"]==pytest.approx(-30)


@pytest.mark.parametrize("target",[{"A":1.1},{"A":-.1},{"B":.5},{"A":float("nan")}])
def test_invalid_target(target):
    px=pd.DataFrame({"A":[100.,100.]},index=pd.bdate_range("2020-01-01",periods=2))
    with pytest.raises(ValueError):
        simulate(px,{px.index[0]:target})


def test_future_prices_do_not_change_past_signals():
    p=frame(340)
    def classifier(prefix):
        assert len(prefix)>=254
        return "bull",.99,False,True
    a,aa=build_signals(p,"SPY",classifier,warmup=253,cadence=5)
    changed=p.copy()
    changed.iloc[310:]*=9
    b,bb=build_signals(changed,"SPY",classifier,warmup=253,cadence=5)
    for name in a:
        assert {k:v for k,v in a[name].items() if k<p.index[310]}=={
            k:v for k,v in b[name].items() if k<p.index[310]}
    assert aa[aa.date<p.index[310]].equals(bb[bb.date<p.index[310]])


def test_matched_exposure():
    p=frame()
    def classifier(prefix):
        return "bear",.99,False,True
    s,_=build_signals(p,"SPY",classifier,warmup=253)
    for dt,target in s["adaptive"].items():
        assert sum(target.values())==pytest.approx(sum(s["matched_momentum"][dt].values()))


def test_model_exception_fails_closed():
    def bad(prefix):
        raise RuntimeError("synthetic model failure")
    s,a=build_signals(frame(),"SPY",bad,warmup=253)
    assert all(not w for w in s["adaptive"].values())
    assert all(not w for w in s["matched_momentum"].values())
    assert a.error.str.contains("synthetic model failure").all()


def test_missing_price_not_silently_zeroed():
    p=pd.DataFrame({"A":[100.,100.,np.nan]},index=pd.bdate_range("2020-01-01",periods=3))
    with pytest.raises(ValueError):
        simulate(p,{p.index[0]:{"A":1}},cost=0)


def test_deterministic_ranking_and_vol_cap():
    p=frame().drop(columns="SPY")
    names=rank(p,"momentum")
    assert len(names)==10
    assert rank(p[p.columns[::-1]],"momentum")==names
    w=allocate(p,names,.8)
    assert sum(w.values())<=.8+1e-10
    assert all(v<=.10 for v in w.values())
