# Daily risk overlay — shadow-only v1

The cloud engine's shadow mode now reviews the latest completed New York
session on its first successful scheduled check each New York calendar
day. It uses the existing adjusted IEX market-data history and schedule.
There is no new database table, environment setting or scheduled job.
Daily review state is persisted in the existing account/mode-specific
engine state under dailyRisk. Existing monthly plans migrate on the
first successful review without resetting their signal or cadence.

## Policy

- Keep the existing 21-session selection and monthly baseline target.
- Reassess SPY trend regime daily using the existing deterministic
  classifier. Regime gross caps: bull 80%, neutral 40%, bear 30%, crash 0%.
- Compute annualized realized volatility from the latest 20 completed
  daily returns of the existing target basket, weighted proportionally
  by its current advisory weights. Cap gross at 9% divided by basket
  volatility when positive; this is a target, not a guaranteed risk limit.
- Between monthly rebalances only reduce the previous advisory gross.
  Preserve relative weights and never add a security. A crash sets the
  advisory target to zero even if a selected stock bar is missing.
  A subsequent recovery cannot restore exposure before the next
  regular rebalance. At that rebalance a new baseline may be selected.
- Missing required bars or invalid state cause a shadow data error.
  Retain the previous observation as historical, not a current instruction,
  and retry on the next scheduled tick. Account-risk halts still take
  precedence. No intraday market-regime or continuous risk calculation.

## Scope and safeguards

This overlay does not execute sells, liquidate holdings, change the
existing paper-mode plan or change the emergency stop. It operates only
on shadow advisory targets. The prior paper execution path is unchanged
and must remain disarmed; a separate reviewed implementation of
reduction-only execution and actual order/fill validation is required
before promotion. The frozen independent research experiment is
unchanged. This is a new pilot policy, not validated outperformance
evidence. The 9% volatility target and 10% peak-equity halt do not
guarantee realized risk. Existing daily/weekly account-risk marks and
their first-observation baseline limitations remain unchanged.

## Deployment and verification

1. Run npm test in webapp (62 tests expected). Review CI and merge.
2. Keep ENGINE_MODE=shadow and emergency stop active. Manually deploy
   to the existing Vercel project. No Supabase migration or schedule
   change is needed.
3. Trigger paper-engine once. Verify HTTP 200, shadow_ready, and the
   dashboard's latest reviewed regime, monthly baseline gross, effective
   advisory gross, completed signal date and review timestamp.
4. Existing plan notification reports effective advisory gross when a
   daily review exists. A daily risk alert is attempted for a changed
   regime or reduction; deduplication is durable per completed signal
   and monthly baseline. Delivery may fail or be uncertain. The alert is
   not an order or confirmed fill.
5. On the following trading days verify completed signal dates advance
   without altering the monthly baseline until its scheduled rebalance.
   Never arm merely because offline tests or a manual invocation pass.
