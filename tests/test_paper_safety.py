from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from regime_trader.risk.risk_manager import RiskManager
from regime_trader.portfolio_trader import PortfolioTrader

NOW = datetime(2026, 12, 28, 15, tzinfo=timezone.utc)


def test_restart_preserves_peak(tmp_path):
    path = tmp_path / "marks.json"
    block = tmp_path / "BLOCK"
    a = RiskManager(block_file=block)
    a.load_persistent_marks(path)
    a.evaluate(500, NOW)
    b = RiskManager(block_file=block)
    b.load_persistent_marks(path)
    assert b.evaluate(449, NOW).halted
    assert block.exists()


def test_dry_run_does_not_write(tmp_path):
    a = RiskManager(block_file=tmp_path / "BLOCK")
    a.load_persistent_marks(tmp_path / "marks.json")
    a.evaluate(500, NOW, persist=False)
    assert a.evaluate(440, NOW, persist=False).halted
    assert not list(tmp_path.iterdir())


def test_daily_flatten_stays_active(tmp_path):
    path = tmp_path / "marks.json"
    a = RiskManager(block_file=tmp_path / "BLOCK")
    a.load_persistent_marks(path)
    a.evaluate(500, NOW)
    assert a.evaluate(480, NOW).flatten_all
    b = RiskManager(block_file=tmp_path / "BLOCK")
    b.load_persistent_marks(path)
    assert b.evaluate(499, NOW).flatten_all


def trader():
    t = PortfolioTrader.__new__(PortfolioTrader)
    t.creds = SimpleNamespace(paper=True, base_url="https://paper-api.alpaca.markets")
    t.client = Mock()
    t.client.get.return_value = []
    t.client.is_market_open.return_value = True
    t.executor = Mock()
    t.positions = Mock()
    t.positions.list_positions.return_value = [SimpleNamespace(symbol="AAPL", qty=.1)]
    return t


def test_live_endpoint_refused():
    t = trader()
    t.creds.base_url = "https://api.alpaca.markets"
    with pytest.raises(RuntimeError, match="paper trading only"):
        t._flatten_safely()
    t.executor.close_all_positions.assert_not_called()


def test_flatten_cancels_pending_buy_first():
    t = trader()
    t.client.get.return_value = [{"side": "buy", "id": "pending"}]
    t._flatten_safely()
    t.executor.cancel_order.assert_called_once_with("pending")
    t.executor.close_all_positions.assert_not_called()


def test_flatten_waits_for_pending_sell():
    t = trader()
    t.client.get.return_value = [{"side": "sell", "id": "pending"}]
    t._flatten_safely()
    t.executor.cancel_order.assert_not_called()
    t.executor.close_all_positions.assert_not_called()


def test_flatten_when_clear():
    t = trader()
    t._flatten_safely()
    t.executor.close_all_positions.assert_called_once()


def test_closed_market_no_flatten_order():
    t = trader()
    t.client.is_market_open.return_value = False
    t._flatten_safely()
    t.executor.close_all_positions.assert_not_called()


def test_pending_orders_block_plan():
    t = trader()
    t.client.get.return_value = [{"side": "buy"}]
    account = SimpleNamespace(status="ACTIVE", raw={"trading_blocked": False})
    with pytest.raises(RuntimeError, match="Pending orders"):
        t._validate_plan(account, {}, [], {}, {})
