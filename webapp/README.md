# Regime Trader — Vercel paper desk

Separate read-only serverless application. The Python research and trading
branches are unchanged. This app cannot submit/cancel orders, liquidate
positions or execute either trading strategy. It polls only the exact Alpaca
paper URL, using four GET endpoints. Browser access requires a strong
password; secrets are server-side only.

## 1. Check locally

From the repository root:

    git fetch origin
    git switch --track origin/vercel-paper-dashboard
    cd webapp
    node --version
    npm test

Node 22 is the configured runtime. There are no npm dependencies to install
for the app. Tests use synthetic responses and never contact providers.

## 2. Create a dedicated Supabase Free project

Sign in at https://supabase.com/dashboard. Create a Free project in an EU
region if available. In SQL Editor, run the contents of supabase.sql once.
The table is inaccessible to anon/authenticated roles, with RLS enabled;
the server uses a dedicated project secret. In the project's API settings,
copy the Project URL (https://PROJECT.supabase.co) and a server-only secret
key (sb_secret_... or legacy service_role JWT), NOT a publishable/anon key.

Free projects can pause for inactivity; no availability guarantee.
Only account-key hash, observation time, balances, counts and market status
are persisted. Live holdings/orders are requested on demand and not stored.
The dashboard offers bounded 24-hour, 7-day, 30-day and available-history equity views, not official closing NAV. See [Dashboard V1.3](DASHBOARD_V13.md) for definitions and review instructions.

## 3. Link a NEW personal Vercel Hobby project

From webapp/ in Codespaces:

    npx vercel@latest link

Sign in with your existing account and select your personal Hobby scope.
Create a new project (e.g. regime-paper-desk), not another existing project.
The app directory is webapp/; for CLI deployment run from that directory
and select the current directory when asked. Framework is Other, output
directory public, no custom build command required. The package pins the
Node major to 22. If using the Git import UI instead, select the fork,
production branch vercel-paper-dashboard and root directory webapp.
Do not merge into main simply to deploy. If the branch is not offered at
import, use the CLI path.

## 4. Set Production environment variables

In Vercel project Settings > Environment Variables (Production only):

- ALPACA_API_KEY and ALPACA_SECRET_KEY: existing PAPER keys.
- ALPACA_BASE_URL: https://paper-api.alpaca.markets
- ALPACA_PAPER: true
- DASHBOARD_PASSWORD: generate a unique random password of at least 24 characters.
- CRON_SECRET: generate a different random secret of at least 32 characters.
- SUPABASE_URL and SUPABASE_SERVICE_KEY: from your dedicated project.
- TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID: optional; use your existing bot
  configuration, or omit both to disable Telegram.

Generate random passwords locally with openssl rand -hex 32. Keep secrets
in the provider settings or a password manager. Existing paper and Telegram
credentials are in the root .env and state/telegram.env in your Codespace.
Do not copy those files into webapp, publish them, use NEXT_PUBLIC_ names,
paste secrets into chat or put secrets in command arguments. No production
secrets belong in Preview. Environment changes require a new deployment.

## 5. Deploy and verify

    npx vercel@latest deploy --prod

Open the returned HTTPS production URL at /api/dashboard. The login is
trader and your DASHBOARD_PASSWORD. Unauthenticated access must return 401.
Check the account equity and positions against Alpaca. If your browser
shows Vercel's own deployment protection first, check your project settings;
do not disable app authentication.

In Vercel's Schedules UI, verify paper-hourly, and run it once on demand.
Check the execution logs and Supabase Table Editor: one row for that
account and UTC hour should be present. Reload the dashboard. The history
chart appears after two separate hourly observations. The API route
/api/monitor must reject unauthenticated calls. Never reveal CRON_SECRET
in a URL or screenshot.

The schedule uses Vercel Schedules (public beta as of December 2026), not
legacy Cron Jobs. One hourly schedule consumes about 744 runs in a 31-day
month, plus manual runs, out of the team-wide 5,000 Hobby limit. Starts
can be delayed, skipped or duplicated. Monitor deduplicates by account
and observed UTC hour, not by scheduled invocation ID. A missed hour is
not backfilled. If Schedules beta is unavailable, disable/remove the
schedules entry and use legacy once-daily cron {"crons":[{"path":"/api/monitor",
"schedule":"0 22 * * *"}]} instead. Never configure both simultaneously.

One Telegram report attempt occurs if an observation is first inserted
during the 22:00 UTC hour on a weekday (23:00 Paris in winter, midnight
in summer). It is not an official close, can run on market holidays,
and is not retried automatically after a send failure. Verify delivery
on a weekday. Disable the existing Docker Telegram sender after Vercel
notification delivery is confirmed if you do not want duplicate reports.
No individual position-change or outage alerts in the Vercel version yet.

## Limits

Hobby is intended for personal/non-commercial use and is quota limited.
No paid resources are required by the code. Check usage and any other
projects on your account. Supabase has its own Free limits.
Basic auth is single-user access over HTTPS; no public sharing, no
rate-limiting layer or multi-user login has been implemented. Use a
high-entropy unique password. Do not rely on hourly observations for
intraday loss protection. Neither V1 execution nor V2 prospective
portfolio tracking is deployed here. This is not a continuous worker.
Live observations from different API endpoints are not atomic.
No real-money credentials or trades.
