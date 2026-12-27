# Paper cloud deployment — Phase 1 (read-only)

This service is a separate operational component, based on the V1 paper branch.
It reads the Alpaca paper account every 60 seconds. It does NOT run the trading
strategy, submit orders, cancel orders, or liquidate holdings. It is intentionally
read-only while first fills and execution recovery remain unvalidated.

## Requirements

A Linux host with Docker Engine and Docker Compose v2; outbound HTTPS to Alpaca
and access to pull the Python base image and install requests. No inbound port
is needed for the monitor. The server must remain running for continuous
monitoring. A Codespace can be used to test the container but is not permanent
hosting. No cloud provider or paid server is created by these files.

## Local regression checks

From the repository root in the existing Python virtual environment:

    python -m pytest -q tests/test_cloud_monitor.py
    python -m pytest -q --disable-warnings

Linux is required for the fcntl process lock. These tests are offline and
do not contact Alpaca.

## Prepare a Linux host

Clone your fork and check out the deployment branch:

    git clone --branch paper-cloud-v1 https://github.com/younesslaghmam/regime-trader.git
    cd regime-trader
    umask 077
    touch .env
    chmod 600 .env
    nano .env

Set the following values in the local file using your existing paper API keys.
Do not paste keys into chat, commit them, use real-money keys, or share output
from docker inspect/config (it can expose environment variables).

    ALPACA_API_KEY=YOUR_PAPER_KEY
    ALPACA_SECRET_KEY=YOUR_PAPER_SECRET
    ALPACA_BASE_URL=https://paper-api.alpaca.markets
    ALPACA_PAPER=true

Verify the file is ignored:

    git check-ignore .env

If using your existing Codespace, reuse the existing .env rather than replacing it.
The Docker build context is deployment/ only, so .env is not copied into the image.

## First read-only check

    docker compose -f deployment/compose.yaml build
    docker compose -f deployment/compose.yaml run --rm --no-deps paper-monitor --state /data --once

Expect one successful account snapshot with equity, cash, positions, pending
orders and market status. This check is safe with the market closed. It does not
submit any orders. The account must have valid paper credentials.

## Continuous monitoring

    docker compose -f deployment/compose.yaml up -d
    docker compose -f deployment/compose.yaml ps
    docker compose -f deployment/compose.yaml logs --tail=20 paper-monitor

Read the latest snapshot on the server:

    docker compose -f deployment/compose.yaml exec -T paper-monitor cat /data/latest.json

Status and health:

    docker compose -f deployment/compose.yaml exec -T paper-monitor cat /data/status.json

The monitor restarts when the process exits, retries failed API polls, and keeps
the last successful snapshot. Docker's healthcheck marks stale snapshots
unhealthy; Docker Compose alone does not restart unhealthy running containers.
The named volume persists across ordinary restarts and compose down. Do not
use compose down -v unless intentionally deleting monitoring history.

To stop monitoring:

    docker compose -f deployment/compose.yaml stop

Stopping the monitor does not alter brokerage positions or cancel orders.

## What is stored

The /data named volume stores latest.json, status.json and one latest-observed
snapshot per UTC day under daily/. These are observations, not official
end-of-session valuations. The change from $500 is not necessarily trading
P&L if deposits or withdrawals occur. API observations are not atomic across
endpoints, and open orders can change between requests. The local process lock
prevents two monitor processes using the same volume; it is not a distributed
lock. No HTTP dashboard is exposed. Host administrators and Docker users can
access credentials and account snapshots; restrict access.

## Promotion gate for future paper execution

Do not start a continuous trading service yet. First reconcile V1 paper
submissions, fills and remaining cash on the actual paper account. Before
autonomous execution, implement and validate account-bound state migration,
single-writer execution, idempotent order intent/fill reconciliation, failure
latching, current executable price and cash checks, immediate risk reduction,
and a controlled restart procedure. V1's risk state and block file are separate
from the read-only monitor's volume. Do not reset or discard them.

When execution is eventually enabled, only one process should control the
dedicated paper account; never run the Codespaces trader and a cloud trader
against the same account simultaneously. This branch is not a real-money
deployment, and it does not implement the experimental V2 research strategy.
