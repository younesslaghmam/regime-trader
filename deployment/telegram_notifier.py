"""Optional Telegram sender for read-only paper monitor snapshots.

No broker credentials, order API, command listener or public HTTP server.
"""
from __future__ import annotations

import argparse
import fcntl
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import requests

LOG = logging.getLogger("paper-telegram")


def telegram_call(token, method, payload, session=requests):
    if not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+", token):
        raise ValueError("Invalid Telegram token format")
    if method not in {"sendMessage", "getUpdates"}:
        raise ValueError("Unsupported Telegram method")
    try:
        r = session.post(f"https://api.telegram.org/bot{token}/{method}",
                         json=payload, timeout=15, allow_redirects=False)
        if r.status_code != 200:
            raise RuntimeError(f"Telegram HTTP {r.status_code}")
        data = r.json()
        if not data.get("ok"):
            raise RuntimeError("Telegram API rejected request")
        return data["result"]
    except Exception:
        # requests exceptions can contain the token-bearing URL.
        raise RuntimeError("Telegram request failed; check credentials/network") from None


def read_json(path):
    return json.loads(path.read_text())


def save_json(path, data):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w") as f:
        json.dump(data, f, allow_nan=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def events(snapshot, status, previous, now):
    """Produce at most one combined notification and next dedup state."""
    state = dict(previous)
    messages = []
    try:
        timestamp = datetime.fromisoformat(snapshot["timestamp"])
        age = (now - timestamp).total_seconds()
        ok = (snapshot["mode"] == "paper_read_only" and 0 <= age <= 240
              and status.get("ok") is True)
    except (KeyError, ValueError, TypeError):
        ok = False
    if state.get("healthy") != ok:
        messages.append("✅ Paper monitor connected" if ok else
                        "⚠️ Paper monitor stale or unavailable")
    state["healthy"] = ok
    if not ok:
        return messages, state
    holdings = {p["symbol"]: round(float(p["qty"]), 8) for p in snapshot["positions"]}
    pending = len(snapshot["open_orders"])
    blocked = bool(snapshot["trading_blocked"]) or snapshot["account_status"] != "ACTIVE"
    if "holdings" in state and holdings != state["holdings"]:
        messages.append("📈 Observed position change: " + (", ".join(
            f"{k} {v:g}" for k,v in sorted(holdings.items())) or "no positions"))
    if "pending" in state and pending != state["pending"]:
        messages.append(f"📋 Open order count: {pending}")
    if state.get("blocked") != blocked and blocked:
        messages.append("⚠️ Paper account is blocked or not active")
    if state.get("blocked") is True and not blocked:
        messages.append("✅ Paper account is active and unblocked")
    state.update(holdings=holdings, pending=pending, blocked=blocked)
    ny = now.astimezone(ZoneInfo("America/New_York"))
    day = ny.date().isoformat()
    if ny.weekday() < 5 and (ny.hour, ny.minute) >= (16,15) and state.get("report_day") != day:
        messages.append("📊 Daily paper account observation (not official closing NAV)")
        state["report_day"] = day
    if messages:
        messages.append(f"Equity: ${float(snapshot['equity']):,.2f}\n"
                        f"Cash: ${float(snapshot['cash']):,.2f}\n"
                        f"Change from $500: {float(snapshot['change_from_baseline']):+,.2f} USD\n"
                        f"Positions: {len(holdings)} | Open orders: {pending}\n"
                        f"Observed: {timestamp.isoformat()}\n"
                        "Paper only — no trading commands.")
    return messages, state


def setup(path):
    from getpass import getpass
    token = getpass("Telegram bot token (hidden): ").strip()
    updates = telegram_call(token, "getUpdates", {"timeout":0,"allowed_updates":["message"]})
    ids = sorted({str(m["chat"]["id"]) for u in updates
                  if (m:=u.get("message")) and m["chat"]["type"]=="private"})
    if not ids:
        raise RuntimeError("Open your bot in Telegram and send /start, then retry")
    print("Private chat IDs found:", ", ".join(ids))
    chat = input("Enter your own private chat ID: ").strip()
    if chat not in ids:
        raise ValueError("Chat ID not found in private messages")
    # Explicit test message confirms intended destination before storing.
    telegram_call(token,"sendMessage",{"chat_id":chat,"text":"✅ Regime Trader: paper-monitor notifications configured."})
    path.parent.mkdir(parents=True,exist_ok=True)
    fd = os.open(path, os.O_CREAT|os.O_WRONLY|os.O_TRUNC, 0o600)
    with os.fdopen(fd,"w") as f:
        os.fchmod(f.fileno(),0o600)
        f.write(f"TELEGRAM_BOT_TOKEN={token}\nTELEGRAM_CHAT_ID={chat}\n")
    print("Notification credentials saved locally:", path)


def run(source, state_dir, token, chat, once=False):
    if not re.fullmatch(r"[0-9]+",chat) or not re.fullmatch(r"[0-9]+:[A-Za-z0-9_-]+",token):
        raise ValueError("Use a configured bot token and positive private chat ID")
    state_dir.mkdir(parents=True,exist_ok=True)
    path=state_dir/"sent.json"
    with (state_dir/"notify.lock").open("a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        while True:
            try:
                previous=read_json(path) if path.exists() else {}
                try:
                    snapshot=read_json(source/"latest.json")
                    status=read_json(source/"status.json")
                except (OSError,ValueError):
                    snapshot,status={},{}
                messages,next_state=events(snapshot,status,previous,datetime.now(timezone.utc))
                if messages:
                    telegram_call(token,"sendMessage",{"chat_id":chat,"text":"\n\n".join(messages)[:4000]})
                    LOG.info("Paper notification delivered")
                if next_state!=previous:
                    save_json(path,next_state)
            except Exception as exc:
                LOG.error("Notification cycle failed (%s); retry next poll",type(exc).__name__)
                if once:
                    return 2
            if once:
                return 0
            time.sleep(60)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--setup",action="store_true")
    parser.add_argument("--env-file",type=Path,default=Path("state/telegram.env"))
    parser.add_argument("--source",type=Path,default=Path("/monitor"))
    parser.add_argument("--state",type=Path,default=Path("/notifications"))
    parser.add_argument("--once",action="store_true")
    args=parser.parse_args()
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    os.umask(0o077)
    try:
        if args.setup:
            setup(args.env_file)
            return 0
        return run(args.source,args.state,os.getenv("TELEGRAM_BOT_TOKEN",""),
                   os.getenv("TELEGRAM_CHAT_ID",""),args.once)
    except (OSError,ValueError,RuntimeError) as exc:
        # Setup errors contain only our sanitized messages, not credentials.
        LOG.error("Notification service stopped (%s)",type(exc).__name__)
        if args.setup and isinstance(exc,(ValueError,RuntimeError)):
            print(str(exc))
        return 2


if __name__=="__main__":
    raise SystemExit(main())
