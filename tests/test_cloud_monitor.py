"""Offline checks for read-only cloud deployment; no external calls."""
from datetime import datetime, timezone, timedelta
from unittest.mock import Mock
import json

import pytest

from deployment.cloud_monitor import (
    PAPER_URL, ReadOnlyPaperClient, atomic_json, healthy, paper_credentials, run,
)


def env():
    return {"ALPACA_API_KEY": "test-key", "ALPACA_SECRET_KEY": "test-secret",
            "ALPACA_PAPER": "true", "ALPACA_BASE_URL": PAPER_URL}


@pytest.mark.parametrize("override", [
    {"ALPACA_PAPER": "false"},
    {"ALPACA_BASE_URL": "https://api.alpaca.markets"},
    {"ALPACA_BASE_URL": PAPER_URL + ".example.org"},
    {"ALPACA_SECRET_KEY": ""},
])
def test_bad_credentials_rejected(override):
    with pytest.raises(ValueError):
        paper_credentials({**env(), **override})


def test_get_only_no_redirects():
    s = Mock()
    s.headers = {}
    s.get.return_value.status_code = 200
    s.get.return_value.json.return_value = []
    c = ReadOnlyPaperClient(env(), s)
    assert c.get("/v2/positions") == []
    s.get.assert_called_once_with(PAPER_URL+"/v2/positions", params=None,
                                  timeout=15, allow_redirects=False)
    assert not hasattr(c, "post")
    assert not hasattr(c, "delete")
    with pytest.raises(ValueError):
        c.get("/v2/assets")
    s.get.return_value.status_code = 302
    with pytest.raises(RuntimeError):
        c.get("/v2/account")


def fake_client():
    c = Mock()
    payloads = {"/v2/account": {"equity": "500", "cash": "500",
        "buying_power": "500", "status": "ACTIVE", "trading_blocked": False},
        "/v2/clock": {"is_open": False}, "/v2/positions": [], "/v2/orders": []}
    c.get.side_effect = lambda path, params=None: payloads[path]
    return c


def test_snapshot_persistent_and_healthy(tmp_path):
    c = fake_client()
    run(c, tmp_path, once=True)
    data = json.loads((tmp_path/"latest.json").read_text())
    assert data["mode"] == "paper_read_only"
    assert data["equity"] == 500
    assert data["change_from_baseline"] == 0
    assert not data["market_open"]
    assert c.get.call_count == 4
    assert healthy(tmp_path)
    assert len(list((tmp_path/"daily").glob("*.json"))) == 1


def test_failure_retains_last_snapshot(tmp_path):
    c = fake_client()
    run(c, tmp_path, once=True)
    previous = (tmp_path/"latest.json").read_bytes()
    c.get.side_effect = RuntimeError("private response body")
    with pytest.raises(RuntimeError):
        run(c, tmp_path, once=True)
    assert (tmp_path/"latest.json").read_bytes() == previous
    status = json.loads((tmp_path/"status.json").read_text())
    assert not status["ok"]
    assert "private" not in str(status)


def test_stale_health(tmp_path):
    assert not healthy(tmp_path)
    atomic_json(tmp_path/"latest.json", {
        "mode": "paper_read_only",
        "timestamp": (datetime.now(timezone.utc)-timedelta(minutes=30)).isoformat()})
    assert not healthy(tmp_path)
