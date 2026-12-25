"""Live portfolio trader: momentum + regime + vol-target, on Alpaca.

Each rebalance:
  1. read account equity, run the risk circuit breakers FIRST
     (halt -> stop; daily-flatten -> close everything; else get a size multiplier)
  2. fetch universe history, detect the regime (causal HMM on the anchor)
  3. rank momentum, select the top N, compute vol-targeted target weights
  4. diff target vs current positions and submit the rebalancing orders
     (sells first to free buying power, then buys)

Rebalances on the configured cadence (monthly by default); the breakers are
checked every loop iteration so a drawdown can flatten the book intraday. Uses
the SAME strategy objects as the backtester, so live behaviour matches the test.
"""
from __future__ import annotations

import json
import hashlib
import math
import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone

import pandas as pd

from regime_trader.brain.hmm_engine import RegimeDetector
from regime_trader.broker.alpaca_client import AlpacaClient
from regime_trader.broker.market_data import get_histories, get_history
from regime_trader.broker.order_executor import OrderExecutor
from regime_trader.broker.position_tracker import PositionTracker
from regime_trader.core.features import build_features
from regime_trader.core.logging_config import setup_logging, log_event
from regime_trader.core.settings import load_settings, load_credentials, PROJECT_ROOT
from regime_trader.monitor.alerts import AlertManager
from regime_trader.risk.risk_manager import RiskManager
from regime_trader.strategy.momentum import MomentumRanker
from regime_trader.strategy.portfolio import PortfolioConstructor

logger = logging.getLogger("regime.portfolio")

MIN_ORDER_NOTIONAL = 5.0   # skip dust trades smaller than this


@dataclass
class TargetBasket:
    regime: str
    selected: list[str]
    weights: dict[str, float]    # ticker -> target weight of equity


class PortfolioTrader:
    def __init__(self, settings=None):
        self.settings = settings or load_settings()
        s = self.settings
        setup_logging(s.get("monitoring.log_dir", "logs"))

        p = s.get("portfolio", {})
        self.universe = list(p.get("universe", []))
        self.anchor = s.get("universe.regime_anchor", "SPY")
        self.rebalance_days = int(p.get("rebalance_days", 21))
        self.vol_lookback = int(p.get("vol_lookback", 20))
        self.train_lookback = s.get("hmm.train_lookback_days", 504)
        # Between monthly rebalances, check the regime each run and go to cash
        # immediately if it turns risk-off (don't wait for the next rebalance).
        self.daily_derisk = bool(p.get("daily_derisk", True))

        self.ranker = MomentumRanker(
            lookback=p.get("momentum_lookback", 252),
            skip=p.get("momentum_skip", 21),
            top_n=p.get("top_n", 10),
            risk_adjusted=p.get("risk_adjusted_momentum", False),
            trend_filter=p.get("trend_filter", False),
            trend_ma=p.get("trend_ma", 200),
        )
        self.constructor = PortfolioConstructor(
            top_n=p.get("top_n", 10),
            regime_gross=p.get("regime_gross"),
            target_vol=p.get("target_vol", 0.09),
            vol_lookback=self.vol_lookback,
            max_leverage=p.get("max_leverage", 1.5),
            weighting=p.get("weighting", "equal"),
            vol_weight_lookback=p.get("vol_weight_lookback", 60),
        )
        # This strategy's overlay uses its own regime granularity (see config).
        self._hmm_cfg = dict(s.get("hmm", {}))
        if p.get("regime_max_regimes"):
            self._hmm_cfg["max_regimes"] = p["regime_max_regimes"]

        self.creds = load_credentials()
        self.client = AlpacaClient(self.creds)
        self.executor = OrderExecutor(self.client)
        self.positions = PositionTracker(self.client)
        self.risk = RiskManager(s.get("risk", {}))
        self.alerts = AlertManager(s.get("monitoring.alerts", {}))

        self.state_path = PROJECT_ROOT / "state" / "portfolio_state.json"

    # -------------------------------------------------------------- helpers
    def connect(self) -> bool:
        if not self.client.is_configured:
            logger.error("No Alpaca credentials — copy .env.example to .env and fill it in.")
            return False
        return self.client.ping()

    def _new_detector(self) -> RegimeDetector:
        c = self._hmm_cfg
        return RegimeDetector(
            min_regimes=c.get("min_regimes", 3),
            max_regimes=c.get("max_regimes", 5),
            covariance_type=c.get("covariance_type", "diag"),
            n_iter=c.get("n_iter", 200),
            random_state=c.get("random_state", 42),
            min_persistence_bars=c.get("min_persistence_bars", 3),
            max_flips_in_window=c.get("max_flips_in_window", 4),
            flip_window_bars=c.get("flip_window_bars", 20),
        )

    def detect_regime(self) -> str:
        """Current canonical regime from the anchor (causal, completed bars)."""
        prices = get_history(self.anchor, self.train_lookback + 80)
        feats = build_features(prices)
        return self._new_detector().fit(feats).detect(feats).canonical

    def should_derisk(self, regime: str, holding: bool) -> bool:
        """Go to cash now if the regime is risk-off (target gross 0) and we hold."""
        return bool(holding) and self.constructor.gross_for(regime) <= 0

    def compute_target(self, closes: pd.DataFrame) -> TargetBasket:
        """Momentum selection + regime overlay + vol target -> target weights."""
        stocks = [c for c in closes.columns if c != self.anchor]
        selected = self.ranker.select(closes[stocks])

        anchor_prices = closes[[self.anchor]].rename(columns={self.anchor: "close"})
        try:
            det = self._new_detector().fit(build_features(anchor_prices))
            regime = det.detect(build_features(anchor_prices)).canonical
        except Exception as exc:
            logger.warning("regime detection failed (%s); treating as neutral", exc)
            regime = "neutral"

        base = self.constructor.base_weights(selected, regime, closes[stocks])
        if not base:
            return TargetBasket(regime, selected, {})

        # Reconstruct the strategy's recent returns (base-weighted basket) so the
        # vol target uses the same basis as the backtest.
        recent = (closes[selected].pct_change().tail(self.vol_lookback) * pd.Series(base)).sum(axis=1)
        weights = self.constructor.target_weights(selected, regime, recent)
        return TargetBasket(regime, selected, weights)

    @staticmethod
    def plan_orders(target: dict[str, float], equity: float, prices,
                    current_shares: dict[str, float]) -> list[tuple[str, str, float]]:
        """Diff target weights against current shares -> (symbol, side, qty).

        Pure function: no broker calls, so it is directly unit-testable.
        """
        orders: list[tuple[str, str, float]] = []
        for sym in set(target) | set(current_shares):
            price = float(prices.get(sym, 0) or 0)
            if price <= 0:
                continue
            target_sh = max(0.0, int((target.get(sym, 0.0) * equity / price) * 10**9) / 10**9)
            cur_sh = float(current_shares.get(sym, 0))
            delta = round(target_sh - cur_sh, 9)
            if delta == 0 or (abs(delta) * price < MIN_ORDER_NOTIONAL and not (target_sh == 0 and delta < 0)):
                continue
            orders.append((sym, "buy" if delta > 0 else "sell", abs(delta)))
        # Sells first to free up buying power, then buys.
        orders.sort(key=lambda o: 0 if o[1] == "sell" else 1)
        return orders

    def _require_paper(self) -> None:
        if (not self.creds.paper or
                self.creds.base_url.rstrip("/") != "https://paper-api.alpaca.markets"):
            raise RuntimeError("Safety patch permits paper trading only")

    def _pending_orders(self):
        return self.client.get("/v2/orders", params={"status": "open", "limit": 500})

    def _flatten_safely(self) -> None:
        """Cancel outstanding buys, wait for pending sells, then close residuals."""
        self._require_paper()
        pending = self._pending_orders()
        if pending:
            for order in pending:
                if order.get("side") == "buy":
                    self.executor.cancel_order(order["id"])
            logger.warning("Flatten deferred until pending orders resolve")
            return
        if not self.client.is_market_open():
            logger.warning("Flatten deferred: market closed")
            return
        if self.positions.list_positions():
            self.executor.close_all_positions()
            logger.warning("Liquidation requested; verify actual fills")

    def _validate_plan(self, account, weights, orders, prices, current_shares):
        self._require_paper()
        if account.status != "ACTIVE" or account.raw.get("trading_blocked", True):
            raise RuntimeError("Account not eligible for trading")
        if not self.client.is_market_open():
            raise RuntimeError("Market closed; no orders submitted")
        if self._pending_orders():
            raise RuntimeError("Pending orders exist; wait for reconciliation")
        if any(not math.isfinite(w) or w < 0 or w > self.risk.max_position_weight + 1e-9
               for w in weights.values()):
            raise RuntimeError("Invalid target weight")
        if not self.risk.within_leverage(account.equity, sum(weights.values()) * account.equity):
            raise RuntimeError("Target exceeds exposure cap")
        if any(not math.isfinite(q) or q < 0 for q in current_shares.values()):
            raise RuntimeError("Unexpected position: short or invalid holding")
        buys = 0.0
        for sym, side, qty in orders:
            price = float(prices.get(sym, 0) or 0)
            if not math.isfinite(qty) or qty <= 0 or not math.isfinite(price) or price <= 0:
                raise RuntimeError(f"Invalid order or price: {sym}")
            asset = self.client.get(f"/v2/assets/{sym}")
            if not (asset.get("tradable") and asset.get("fractionable") and asset.get("status") == "active"):
                raise RuntimeError(f"Asset not fractionally tradable: {sym}")
            if side == "buy":
                buys += qty * price
            elif side != "sell" or qty > current_shares.get(sym, 0) + 1e-9:
                raise RuntimeError(f"Invalid sell quantity: {sym}")
        # Do not rely on unsettled sale proceeds or margin. Completed-close prices
        # are estimates, so keep a 2% buffer; broker checks still matter.
        if buys * 1.02 > min(account.cash, account.buying_power) + 1e-9:
            raise RuntimeError("Estimated purchases exceed buffered cash; no orders submitted")

    # -------------------------------------------------------------- rebalance
    def rebalance(self, dry_run: bool = False) -> list[tuple[str, str, float]]:
        account = self.client.get_account()
        equity = account.equity
        decision = self.risk.evaluate(equity, persist=not dry_run)
        log_event(logger, logging.INFO, f"Risk: {', '.join(decision.reasons)}",
                  event="risk_check", equity=equity, size_mult=decision.size_multiplier)

        if decision.halted or decision.flatten_all:
            self.alerts.critical(f"Risk halt / flatten at equity {equity:,.2f}.")
            if dry_run:
                print("[DRY RUN] Risk halt: would cancel buys and liquidate positions")
            else:
                self._flatten_safely()
            return []
        if not dry_run:
            self._require_paper()
            if not self.client.is_market_open() or self._pending_orders():
                logger.info("Rebalance deferred: market closed or orders pending")
                return []

        closes = get_histories(self.universe + [self.anchor], self.train_lookback + 60).dropna(axis=1)
        basket = self.compute_target(closes)
        # Circuit-breaker size multiplier scales the whole book.
        weights = {t: w * decision.size_multiplier for t, w in basket.weights.items()}
        prices = closes.iloc[-1]
        current_shares = {p.symbol: float(p.qty) for p in self.positions.list_positions()}
        orders = self.plan_orders(weights, equity, prices, current_shares)

        log_event(logger, logging.INFO,
                  f"Rebalance: regime={basket.regime} names={len(basket.weights)} orders={len(orders)}",
                  event="rebalance", regime=basket.regime,
                  weights={k: round(v, 3) for k, v in weights.items()}, n_orders=len(orders))

        if dry_run:
            self._print_plan(basket, weights, orders, equity)
            return orders

        self._validate_plan(account, weights, orders, prices, current_shares)
        for sym, side, qty in orders:
            result = self.executor.submit_market_order(sym, qty, side)
            if not result.id or result.status in {"rejected", "canceled", "expired"}:
                raise RuntimeError(f"Order not accepted: {sym}; reconcile before continuing")
            log_event(logger, logging.INFO, f"{side} {qty} {sym}",
                      event="order", symbol=sym, side=side, qty=qty, regime=basket.regime)
        # A submission is not a fill. Only record a completed rebalance after
        # a later evaluation sees no open orders and no outstanding plan.
        if not orders:
            self._save_state(TargetBasket(basket.regime, basket.selected, weights))
        return orders

    def _print_plan(self, basket, weights, orders, equity):
        print(f"\n=== Rebalance plan (DRY RUN) — equity ${equity:,.0f} ===")
        print(f"Regime: {basket.regime}")
        if not weights:
            print("Target: CASH (regime says flat)")
        else:
            print("Target basket:")
            for t, w in sorted(weights.items(), key=lambda x: -x[1]):
                print(f"  {t:6s} {w:6.1%}  (${w*equity:,.0f})")
        print(f"Orders ({len(orders)}):" if orders else "Orders: none (aligned or below minimum size)")
        for sym, side, qty in orders:
            print(f"  {side.upper():4s} {qty:>12.9f} {sym}")

    # -------------------------------------------------------------- schedule
    def _load_state(self) -> dict:
        if self.state_path.exists():
            try:
                return json.loads(self.state_path.read_text())
            except json.JSONDecodeError:
                return {}
        return {}

    def _save_state(self, basket: TargetBasket) -> None:
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        existing = self._load_state()
        now = datetime.now(timezone.utc).isoformat()
        self.state_path.write_text(json.dumps({
            # Set once on the first rebalance; marks the start of the challenge.
            "challenge_start": existing.get("challenge_start") or existing.get("last_rebalance") or now,
            "last_rebalance": now,
            "regime": basket.regime,
            "weights": {k: round(v, 4) for k, v in basket.weights.items()},
        }, indent=2))

    def _due_for_rebalance(self, now: datetime) -> bool:
        state = self._load_state()
        last = state.get("last_rebalance")
        if not last:
            return True
        try:
            elapsed = (now - datetime.fromisoformat(last)).days
        except ValueError:
            return True
        return elapsed >= self.rebalance_days

    # -------------------------------------------------------------- loop
    def run(self, once: bool = False, dry_run: bool = False, force: bool = False) -> None:
        if not dry_run:
            self._require_paper()
        if not self.connect():
            return
        account_id = str(self.client.get_account().raw["id"])
        account_key = hashlib.sha256(account_id.encode()).hexdigest()[:16]
        self.risk.load_persistent_marks(PROJECT_ROOT / "state" / f"risk_{account_key}.json")
        poll = self.settings.get("execution.poll_seconds", 60)
        logger.info("Portfolio loop started (rebalance every %dd, paper=%s).",
                    self.rebalance_days, self.creds.paper)
        while True:
            try:
                now = datetime.now(timezone.utc)
                equity = self.client.get_account().equity
                decision = self.risk.evaluate(equity, now, persist=not dry_run)
                # Full rebalance on breakers, when forced, or on the monthly cadence.
                if (decision.halted or decision.flatten_all or force
                        or self._due_for_rebalance(now)):
                    self.rebalance(dry_run=dry_run)
                else:
                    # Daily regime check between rebalances: if the regime has
                    # turned risk-off, de-risk to cash now instead of waiting.
                    regime = self.detect_regime()
                    holding = len(self.positions.list_positions()) > 0
                    if self.daily_derisk and self.should_derisk(regime, holding):
                        log_event(logger, logging.WARNING,
                                  f"Daily de-risk: {regime} regime is risk-off -> cash",
                                  event="derisk", regime=regime, equity=equity)
                        self.alerts.warning(f"Regime turned {regime} (risk-off) — de-risking to cash.")
                        if dry_run:
                            print(f"[DRY RUN] regime {regime} is risk-off -> "
                                  f"would sell all positions and hold cash")
                        else:
                            self._flatten_safely()
                    else:
                        logger.info("No action (regime=%s, holding=%s). Next rebalance <= %dd.",
                                    regime, holding, self.rebalance_days)
            except Exception as exc:
                logger.exception("Portfolio loop iteration failed: %s", exc)
                self.alerts.warning(f"Loop error: {exc}")
                if not dry_run:
                    raise
            if once:
                break
            time.sleep(poll)
