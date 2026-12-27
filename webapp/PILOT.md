# Controlled paper execution — one manual round trip

## Current release: preflight only

This release replaces the cloud engine's autonomous order-planning path
with a bounded technical pilot. The production environment must remain
ENGINE_MODE=shadow, with the durable emergency stop active and all paper
rows disarmed. Do not configure any new acknowledgement or arm the account
during installation. No actual broker write has been validated yet.

The selected test symbol is AAPL solely as a fixed fractional-order test
fixture, not an investment recommendation. One initial buy is permitted
with a limit notional no greater than USD 10, fractional quantity below
one share, on a dedicated empty USD 500 paper account. A separate approval
is required to sell the exact owned, fully reconciled pilot quantity.
No third order is allowed. No automatic rebalancing, entry, exit or
liquidation. The frozen research experiment and shadow daily risk
calculations remain unchanged.

## Install while stopped

1. Run npm test in webapp (71 tests expected); verify CI on the PR head.
2. Run webapp/pilot.sql in the existing Supabase SQL Editor. It explicitly
   sets the independent stop active and disarms all paper rows, retires
   engine_can_submit, and creates the new restricted engine_can_pilot_submit
   RPC. It does not erase any orders, positions, state or research.
   Do not run this migration during a live paper order or an in-flight
   execution test. No broker cancellation is implied.
3. Review and merge, then manually deploy to the existing Vercel project
   with ENGINE_MODE=shadow. No new schedule, key or acknowledgement.
4. Open /api/pilot in the authenticated dashboard browser. This GET
   endpoint only reads account, engine and control data. It reports mode,
   stop status, arming, account readiness and recorded intent count.
   It does not claim a lease, mutate DB state, or authorize trading.
5. Confirm the three existing schedules remain active and shadow analysis
   and independent research are unaffected.

## Separate approval before actual pilot

The future controlled test requires an open regular market session,
a dedicated empty paper account, zero external writers, an explicit
operator approval for the buy, correct account-bound paper configuration,
the additional pilot acknowledgement, and the database arming/stop gate.
Do not enable these until the preflight, migration, production deployment,
and test plan are reviewed. Keep all API and cron credentials private.

A manual POST to /api/pilot requires cron bearer authentication and an
exact side-specific confirmation. No symbol, quantity or price is
accepted from the caller. The server independently verifies the current
market clock, quote freshness/spread, asset fractionability, account
identity and balance, owned holdings, open orders, persistent risk marks,
and database lease. The final gate verifies the specific durable intent
and the permitted order count/side/notional before a paper POST. A missing
migration denies submission. The old autonomous RPC always returns false.
The normal /api/engine schedule cannot submit orders, even if armed.

After the buy, inspect actual broker order status, full cumulative fill
quantity, average fill price and holdings. Scheduled reconciliation never
opens a new order. A separate operator decision is required for the sell.
A partial, rejected, expired, ambiguous or otherwise inconsistent terminal
order requires manual review; no automatic retry or fallback order.
The stop can request verified pending-order cancellation, not liquidation.
After both fills and empty holdings reconcile, pilot_complete is reported.
Never clear the ledger just to repeat the test.

## Remaining validation

Offline tests use synthetic responses, not Alpaca or a running Supabase.
The database migration and actual broker fractional limit order support,
fills, cancellation, latency and production authentication still require
verification. The final DB gate is not atomic with the broker POST.
Old deployments and external Python/manual writers must not be used
concurrently. No real-money endpoint or autonomous paper strategy is
authorized by this release. Subsequent autonomous execution and
reduction-only risk exits require a separate implementation and review.
