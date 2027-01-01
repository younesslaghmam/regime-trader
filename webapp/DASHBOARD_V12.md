# Dashboard V1.2

The authenticated dashboard remains a server-rendered, read-only view. The autonomous execution approval, broker snapshot and reconciliation time appear in the opening view. The layout uses three columns from 1280 px, two from 701 px and one below that. Comparison charts, strategy decisions, research and runtime diagnostics expand with native disclosure controls. Wide tables scroll inside named, keyboard-focusable regions.

## Data definitions

- Daily change compares the broker snapshot against the broker's prior equity. Cumulative change compares snapshot equity against the recorded autonomous initial cash. Both are account observations and may include deposits, withdrawals or manual activity.
- Position values and unrealized P&L come from the broker snapshot. Actual exposure uses the sum of absolute position market values divided by equity. The executable target and rebalance requirements come from the most recent recorded autonomous plan, which has its own timestamp.
- The hourly USD chart breaks the line at gaps greater than three hours. The benchmark chart uses the existing paired post-close series and breaks at gaps greater than four calendar days. There is no interpolation across these gaps. Observed drawdown comes from the existing autonomous risk data.
- The order panel shows Paris-local ledger update times and cumulative average fill prices. The broker open-order panel is a separate observation. Legacy shadow and virtual research are excluded from actual portfolio returns.
- Authorization summarizes the durable approval, account binding, stop and halt state, and execution configuration. Armed status alone does not establish that a specific order is eligible. A broker observation older than 10 minutes and a reconciliation or engine observation older than 45 minutes are labeled stale.
- Telegram shows whether the existing V1.1 notification context recorded a delivery issue in the past 24 hours. An absent scope, failed read or unavailable context is shown as unavailable. The UI does not render message bodies, notification keys, account hashes or internal order identifiers.

The dashboard uses GET requests against existing data sources. Deployment requires no schema migration, scheduling change or new environment variables.

## Isolated preview

From `webapp/` with Node.js 22:

```bash
node scripts/dashboard_preview.js --port 3000
```

Open `/api/dashboard` on port 3000. Use `?state=stale`, `?state=missing`, or `?state=unavailable` to inspect unavailable fields and failure states. The server is loopback-only and renders synthetic fixtures without upstream requests. Export a standalone HTML copy with `node scripts/dashboard_preview.js --export dashboard-preview.html`.

## Browser checks

The optional browser script uses Playwright and axe-core from the test environment. Set `DASHBOARD_CHROMIUM` to a system Chromium path when needed and `DASHBOARD_AXE_MODULE` to the installed axe script if it is outside Node's module path.

```bash
DASHBOARD_PREVIEW_URL=http://127.0.0.1:3000/api/dashboard \
  DASHBOARD_SCREENSHOTS=./artifacts node scripts/check_dashboard_browser.js
```

Create the screenshot directory before running. The check covers 2560, 1920, 1440, 1024, 768, 390 and 320 px. It verifies column count, page overflow, keyboard access to the skip link and section navigation, native disclosures, and axe WCAG A/AA checks with the panels collapsed and expanded. It also checks missing, stale and unavailable fixtures.
