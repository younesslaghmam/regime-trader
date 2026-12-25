"""Offline regression checks for V2.1 classifiers and cached replay."""
from types import SimpleNamespace
import numpy as np
import pandas as pd
import pytest
from regime_trader.backtest.regime_research import (
    cached_classifier, smoothed_features, trend_classifier, trend_regime, validate_model,
)


def prices(values):
    return pd.DataFrame({"SPY":values},index=pd.bdate_range("2020-01-01",periods=len(values)))


@pytest.mark.parametrize("values,expected",[
    (np.linspace(100,150,300),"bull"),
    (np.linspace(150,100,300),"bear"),
    (np.full(300,100.),"neutral"),
    (np.r_[np.linspace(100,150,295),[140,135,130,125,120]],"crash"),
])
def test_trend_rules(values,expected):
    p=prices(values)
    assert trend_regime(p)==expected
    assert trend_classifier(p)==(expected,1.,False,True)


def test_bad_prices_fail_closed():
    p=prices(np.linspace(100,150,300))
    p.iloc[-1,0]=np.nan
    with pytest.raises(ValueError):
        trend_classifier(p)


def test_features_are_causal():
    rng=np.random.default_rng(42)
    p=prices(100*np.exp(np.cumsum(rng.normal(.001,.01,300))))
    a=smoothed_features(p.iloc[:250])
    b=smoothed_features(p)
    pd.testing.assert_frame_equal(a,b.loc[a.index])


def test_cached_replay_matches_exact_dates():
    p=prices(np.linspace(100,150,300))
    dates=p.index[[253,258]]
    audit=pd.DataFrame({"regime":["bull","bear"],"confidence":[.91,.99],
        "uncertain":[False,True],"consistent":[True,False]},index=dates)
    f=cached_classifier(audit,dates)
    assert f(p.iloc[:254])==("bull",.91,False,True)
    with pytest.raises(ValueError):
        cached_classifier(audit,dates[::-1])


def good_model():
    return SimpleNamespace(
        transmat_=np.full((3,3),1/3),startprob_=np.full(3,1/3),
        means_=np.zeros((3,3)),covars_=np.ones((3,3)),
        monitor_=SimpleNamespace(history=[-101,-100.999]),
        score=lambda x:-100.,predict=lambda x:np.tile([0,1,2],len(x)//3))


def test_model_valid():
    validate_model(good_model(),np.zeros((300,3)))


@pytest.mark.parametrize("defect",["zero_row","not_settled","empty_state","nan"])
def test_model_rejects_bad_fit(defect):
    m=good_model()
    if defect=="zero_row":
        m.transmat_[0]=0
    elif defect=="not_settled":
        m.monitor_.history=[-102,-100]
    elif defect=="empty_state":
        m.predict=lambda x:np.zeros(len(x),dtype=int)
    else:
        m.means_[0,0]=np.nan
    with pytest.raises(ValueError):
        validate_model(m,np.zeros((300,3)))
