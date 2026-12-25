from datetime import datetime, timezone, timedelta
from unittest.mock import Mock
import pytest
from deployment.telegram_notifier import events, telegram_call

NOW = datetime(2026,12,28,21,30,tzinfo=timezone.utc)

def snapshot():
    return dict(timestamp=NOW.isoformat(),mode="paper_read_only",equity=500,
        cash=500,change_from_baseline=0,positions=[],open_orders=[],
        trading_blocked=False,account_status="ACTIVE")

def test_start_and_daily_report_dedup():
    msg,state=events(snapshot(),{"ok":True},{},NOW)
    assert any("Daily" in s for s in msg)
    assert any("connected" in s for s in msg)
    assert events(snapshot(),{"ok":True},state,NOW)==([],state)

def test_position_change():
    s=snapshot()
    _,state=events(s,{"ok":True},{},NOW)
    s["positions"]=[{"symbol":"SPY","qty":.5}]
    msg,_=events(s,{"ok":True},state,NOW)
    assert any("Observed position change" in m for m in msg)

def test_outage_and_recovery():
    s=snapshot()
    _,state=events(s,{"ok":True},{},NOW)
    msg,state=events(s,{"ok":False},state,NOW)
    assert any("unavailable" in m for m in msg)
    assert events(s,{"ok":False},state,NOW)==([],state)
    msg,_=events(s,{"ok":True},state,NOW)
    assert any("connected" in m for m in msg)

def test_stale_data():
    msg,_=events(snapshot(),{"ok":True},{},NOW+timedelta(minutes=10))
    assert any("stale" in m for m in msg)
    assert not any("Equity" in m for m in msg)

def test_token_not_leaked_on_network_failure():
    s=Mock()
    s.post.side_effect=RuntimeError("secret 123:token")
    with pytest.raises(RuntimeError,match="Telegram request failed") as err:
        telegram_call("123:token","sendMessage",{},s)
    assert "123:token" not in str(err.value)
