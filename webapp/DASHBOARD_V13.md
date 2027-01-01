# Dashboard V1.3 review

The authenticated paper dashboard remains server rendered, read only and covered by the existing content security policy. Expanded comparison, shadow and risk panels occupy full width beneath the compact cockpit. No scripts, trading controls, production credentials, migrations or new environment variables are required.

## Financial definitions

| Display | Source and calculation |
| --- | --- |
| Equity, cash, positions, market state | Fresh Alpaca paper snapshot retrieved by the existing dashboard API. |
| Daily P&L | Snapshot equity minus broker prior equity. The daily percentage divides by that prior equity. |
| Cumulative P&L | Snapshot equity minus the recorded autonomous starting capital, only after initialization. This is account performance, which can include manual activity and flows. |
| Invested and exposure | Sum of absolute broker position market values, divided by broker equity for exposure. Cash is shown separately. If cash and positions do not reconcile to equity within 1%, the allocation graphic is withheld. |
| Unrealized return | Broker unrealized P&L divided by market value less broker unrealized P&L, when that derived cost basis is positive. |
| Target and rebalance | Last recorded autonomous executable weights and proposal, regardless of whether an order is eligible now. Target dollars use current snapshot equity. They are indicative. |
| Equity chart | Existing hourly snapshot table. Default vertical scale includes recorded starting capital and at least 5% padding. Zoom uses the observed span. Return view divides by the first visible equity observation. Gaps over three hours break the line. The four ranges query at most 24, 168, 720 and 1,000 records, respectively, and apply calendar-time filters. An empty 24-hour view does not imply zero return. |
| SPY comparison | First stored post-close pair plus up to 90 recent matching paper equity and unadjusted IEX SPY price pairs. Difference is paper return minus SPY price return in percentage points. Account flows, cash exposure and benchmark price limitations prevent causal claims. |
| Drawdown and turnover | Latest saved engine observation and latest completed daily mark. The session date is displayed with turnover. These measures are not inferred from the most recent 12 displayed orders. |
| Order quality | The ledger's terminal flag classifies completion. Filled quantity times average fill price is executed notional. A recorded submission bid and ask give the midpoint. Signed slippage is filled quantity times execution price minus midpoint for buys, with the opposite sign for sells. Basis points divide by filled quantity times midpoint. Positive slippage is adverse. |
| Realized P&L | The engine's recorded aggregate is shown with its scope. Sale-level realized P&L is unavailable from the bounded ledger projection. |
| Authorization and halts | Durable control row, emergency stop and runtime halt. Approval permits eligible submissions but does not guarantee them. Halts block new submissions and do not imply liquidation. |

Values never use synthetic zero for unavailable data. Dollar values show two decimals and suppress negative zero. Small returns use enough decimal places to show meaningful nonzero changes. Paris time uses Europe/Paris with daylight saving. SPY session dates are exchange dates.

## Known source limits

- The broker snapshot provides ticker symbols, not verified company names. The activity panel names tickers and does not guess company names.
- Current risk observations can age while the market is closed. Source timestamps and freshness badges remain visible. Hourly observations have no guaranteed long-term retention; all available history is capped at 1,000 records. The cap is disclosed when reached.
- The V1.1 notification ledger revokes direct SELECT. Its existing context RPC loads entire trading and notification histories, so the dashboard does not call it. Monitoring mode is visible from configuration, while last delivery, attempt, report times and issue count are marked unavailable. A separate bounded, read-only projection would be needed for those metrics and must be reviewed independently. The absence of observed errors is never presented as proof of delivery.
- The latest 12 order records provide a bounded activity view. Per-sale realized basis, older orders, and unrecorded submission quotes remain unavailable.
- Research portfolios use their own stored simulated NAV and cost assumptions. They are independent of broker holdings and do not establish profitability from a short period.

## Isolated review

From webapp/, run: node scripts/dashboard_preview.js --port 3003. The loopback server uses synthetic fixtures and never contacts the broker, database or Telegram. The state=canary query models about $30 invested in a $500 account. Other states are normal, neutral, bear, crash, gain, loss, sell, halt, expired, sparse, no-telegram, delivery, stale, missing and unavailable. The range=day|week|month|all and view=standard|zoom|return query fields switch equity views. Export an offline HTML bundle with: node scripts/dashboard_preview.js --export /tmp/dashboard-preview.html. Keep the 12 sibling HTML files beside the main file so chart range and scale links work offline.

The browser check uses existing Playwright and axe-core test dependencies and covers 2560, 1920, 1440, 1280, 1024, 768, 430, 390, 375 and 320 px, the expanded disclosures, keyboard access, axe WCAG A/AA, and all synthetic states.

## Deployment and rollback

Review the draft PR and green JavaScript, PostgreSQL, Python and browser checks. Deploy only the reviewed commit through the usual Vercel release path after human approval. No SQL or environment change is part of this release. Confirm basic authentication, the paper account status and the read-only dashboard before approving release completion. Roll back by redeploying production commit c463750; no data or authorization rollback is needed. The trading engine and its schedule continue independently of this page.
