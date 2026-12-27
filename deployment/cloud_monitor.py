"""Read-only paper-account cloud monitor. Never submits or cancels an order."""
from __future__ import annotations

import argparse
import fcntl
import json
import logging
import math
import os
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

PAPER_URL = "https://paper-api.alpaca.markets"
READ_PATHS = frozenset({"/v2/account", "/v2/clock", "/v2/positions", "/v2/orders"})
LOG = logging.getLogger("paper-monitor")


def paper_credentials(env):
    url = env.get("ALPACA_BASE_URL", PAPER_URL).rstrip("/")
    paper = env.get("ALPACA_PAPER", "true").strip().lower()
    if url != PAPER_URL or paper not in {"true", "1", "yes"}:
        raise ValueError("Only the Alpaca paper endpoint is permitted")
    key, secret = env.get("ALPACA_API_KEY", ""), env.get("ALPACA_SECRET_KEY", "")
    if not key.strip() or not secret.strip():
        raise ValueError("Missing paper API credentials")
    return key, secret


class ReadOnlyPaperClient:
    def __init__(self, env=os.environ, session=None):
        key, secret = paper_credentials(env)
        self.session = session if session is not None else requests.Session()
        self.session.headers.update({"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret})

    def get(self, path, params=None):
        if path not in READ_PATHS:
            raise ValueError("Endpoint not allowlisted")
        response = self.session.get(PAPER_URL + path, params=params,
                                    timeout=15, allow_redirects=False)
        if response.status_code != 200:
            # Never include response body or headers in logs.
            raise RuntimeError(f"Paper API HTTP {response.status_code}")
        return response.json()


def finite(value):
    x = float(value)
    if not math.isfinite(x):
        raise ValueError("Nonfinite broker number")
    return x


def utc_now():
    return datetime.now(timezone.utc)


def snapshot(client):
    account = client.get("/v2/account")
    clock = client.get("/v2/clock")
    positions = client.get("/v2/positions")
    orders = client.get("/v2/orders", {"status": "open", "limit": 500})
    if not isinstance(positions, list) or not isinstance(orders, list):
        raise ValueError("Unexpected paper API response")
    equity, cash = finite(account["equity"]), finite(account["cash"])
    baseline = 500.
    return {
        "timestamp": utc_now().isoformat(),
        "mode": "paper_read_only",
        "account_status": str(account["status"]),
        "trading_blocked": bool(account.get("trading_blocked", True)),
        "equity": equity, "cash": cash,
        "buying_power": finite(account["buying_power"]),
        "baseline": baseline, "change_from_baseline": equity-baseline,
        "return_from_baseline_pct": 100*(equity/baseline-1),
        "market_open": bool(clock["is_open"]),
        "next_open": clock.get("next_open"), "next_close": clock.get("next_close"),
        "positions": [{"symbol": p["symbol"], "qty": finite(p["qty"]),
                       "market_value": finite(p["market_value"]),
                       "unrealized_pl": finite(p["unrealized_pl"])} for p in positions],
        "open_orders": [{"symbol": o["symbol"], "side": o["side"],
                         "status": o["status"], "qty": o.get("qty"),
                         "filled_qty": o.get("filled_qty")} for o in orders],
    }


def atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def healthy(state, max_age=240):
    try:
        data = json.loads((state/"latest.json").read_text())
        age = (utc_now()-datetime.fromisoformat(data["timestamp"])).total_seconds()
        return data["mode"] == "paper_read_only" and 0 <= age <= max_age
    except (OSError, ValueError, TypeError, KeyError):
        return False


def run(client, state, interval=60, once=False):
    if not 30 <= interval <= 300:
        raise ValueError("Poll interval must be 30–300 seconds")
    state.mkdir(parents=True, exist_ok=True)
    # A single process per persistent state volume. Not a cross-server lock.
    with (state/"monitor.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        while True:
            try:
                data = snapshot(client)
                atomic_json(state/"latest.json", data)
                # Daily last-observed snapshot, not official closing NAV.
                day = data["timestamp"][:10]
                atomic_json(state/"daily"/f"{day}.json", data)
                atomic_json(state/"status.json", {"ok": True, "timestamp": data["timestamp"]})
                LOG.info("Paper monitor equity=%.2f cash=%.2f positions=%d pending=%d market_open=%s",
                    data["equity"], data["cash"], len(data["positions"]),
                    len(data["open_orders"]), data["market_open"])
            except Exception as exc:
                LOG.error("Read-only poll failed (%s); last successful snapshot retained", type(exc).__name__)
                atomic_json(state/"status.json", {"ok": False,
                    "timestamp": utc_now().isoformat(), "error_type": type(exc).__name__})
                if once:
                    raise RuntimeError("Read-only poll failed") from None
            if once:
                return
            time.sleep(interval)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, default=Path("state/cloud-monitor"))
    parser.add_argument("--interval", type=int, default=60)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--health", action="store_true")
    args = parser.parse_args()
    if args.health:
        return 0 if healthy(args.state, max(240, args.interval*3+60)) else 1
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    os.umask(0o077)
    try:
        run(ReadOnlyPaperClient(), args.state, args.interval, args.once)
    except (ValueError, RuntimeError, OSError) as exc:
        # Validation failures and lock contention are fatal; no secret values.
        LOG.error("Monitor could not start or complete (%s)", type(exc).__name__)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
