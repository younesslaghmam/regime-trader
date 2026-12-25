from unittest.mock import Mock

import pytest

from regime_trader.broker.order_executor import OrderExecutor
from regime_trader.portfolio_trader import PortfolioTrader


@pytest.mark.parametrize("side", ["buy", "sell"])
def test_fractional_market_order(side):
    client = Mock()

    client.post.return_value = {
        "id": "test-order",
        "symbol": "AAPL",
        "side": side,
        "qty": "0.083804279",
        "status": "accepted"
    }

    executor = OrderExecutor(client)

    result = executor.submit_market_order(
        symbol="AAPL",
        qty=0.083804279,
        side=side
    )

    payload = client.post.call_args.kwargs["json"]

    assert payload["qty"] == "0.083804279"
    assert payload["time_in_force"] == "day"
    assert payload["type"] == "market"
    assert payload["side"] == side
    assert result.qty == pytest.approx(0.083804279)


def test_small_capital_portfolio():
    orders = PortfolioTrader.plan_orders(
        target={"AAPL": 0.058, "COST": 0.058},
        equity=500,
        prices={"AAPL": 250, "COST": 1000},
        current_shares={}
    )

    assert len(orders) == 2

    for symbol, side, qty in orders:
        assert side == "buy"
        assert 0 < qty < 1


def test_fractional_exit():
    orders = PortfolioTrader.plan_orders(
        target={},
        equity=500,
        prices={"AAPL": 250},
        current_shares={"AAPL": 0.01}
    )

    assert orders == [("AAPL", "sell", 0.01)]


def test_no_duplicate_purchase():
    orders = PortfolioTrader.plan_orders(
        target={"AAPL": 0.05},
        equity=500,
        prices={"AAPL": 250},
        current_shares={"AAPL": 0.1}
    )

    assert orders == []
