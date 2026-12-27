# Emergency stop — shadow rollout

For the original emergency-control setup, run webapp/emergency.sql once in the existing Supabase SQL Editor, then
pull the branch and run npm test (expected 71 tests in the manual pilot release). Apply pilot.sql as described in PILOT.md. Deploy only with
ENGINE_MODE=shadow. The new independent stop defaults to active. No
new credentials or schedule are needed. Do not clear the stop or arm
paper execution in this release.

The dashboard reads the stop directly from its database record, so it
does not depend on the last scheduled engine tick. Shadow analysis
continues without broker mutations. The stop is project-wide for this
dedicated paper deployment and persists across deploys. A missing stop
row, missing RPC, expired lease or invalid authorization blocks new
paper submissions. The last gate checks the persisted intent immediately
before the POST.

## Emergency runbook

1. In Supabase SQL Editor, run the following in a transaction:

   begin;
   update public.paper_engine_control
   set stopped=true, reason='Manual emergency stop', updated_at=now()
   where id=1;
   update public.paper_engine_state set armed=false where mode='paper';
   commit;

   Refresh the dashboard and verify STOP ACTIVE. This does not reset
   risk marks, positions, order history or research plans. This is not
   an arm/resume procedure.

2. Open the Alpaca PAPER dashboard and inspect open orders immediately.
   If necessary, manually cancel open paper orders there. Confirm actual
   canceled/filled status, partial fills and remaining holdings. A stop
   is not liquidation. An order already submitted can fill before
   cancellation; a race between final database check and POST remains.

3. In a future explicitly approved paper-mode deployment, the engine
   reconciles the known unresolved order by client order ID even while
   stopped or disarmed. It checks the broker ID, symbol, side and
   cumulative quantity. If the order can be canceled, it saves a
   cancellation intent, checks the database authorization and requests
   cancellation of that specific paper order. It never uses cancel-all.
   An HTTP success is only a request acknowledgment. Subsequent broker
   observation confirms status. If cancellation is denied or uncertain,
   do not assume success; inspect Alpaca and intervene manually.
   No automatic retry of uncertain cancellation. External/manual orders
   are not automatically canceled. Existing holdings are not sold.

4. If paper execution ever exists, pause the Vercel engine schedule
   after verifying or manually managing the outstanding broker orders.
   Disable any other executor (including Python V1). An in-flight
   invocation may still complete. Old deployment URLs can retain older
   code and env: do not activate any prior deployment or invoke old
   execution endpoints.

5. Do not resume after a halt without reviewing the order ledger,
   actual paper holdings, risk marks and unresolved submissions.
   No automated reset/rearm endpoint is implemented.

## Limitations

This is a scheduled paper safeguard, not an instantaneous trading stop.
Cancellation checks run only when the engine is invoked in correctly
configured paper mode; weekend/outage/delayed scheduling may prevent a
request. The current shadow deployment cannot cancel or submit anything.
For immediate intervention use the Alpaca paper UI. No automatic
liquidation or guaranteed loss ceiling. No real-money host.

The database stop protects the updated cloud implementation. The pilot.sql
migration also retires the legacy submission RPC, but cannot stop a separate
Python V1 process, an external writer, or an already submitted order.
Retain one executor at most. Synthetic tests validate intent lifecycle
and transport gating, not real exchange fills or actual RPC behavior.
Verify SQL migration and shadow status before Monday.
