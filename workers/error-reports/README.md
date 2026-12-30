# Desktop error reports and device counts Worker

A Cloudflare Worker with two jobs. It runs apart from erdbpro-saas, so both still arrive when SaaS is down.

- **Error reports (OPS-010).** The Desktop updater window sends them. The Worker keeps only daily counts in D1 and sends one Telegram message the first time a combination shows up on a day.
- **Weekly device counts (OPS-018).** Desktop and CLI send at most one a week. The Worker keeps only totals per ISO week (UTC), app, version and OS, and the SaaS server reads them with a token. No Telegram message, no device ID, no address.

| Request | File |
|---|---|
| `POST /v1/desktop-error` | `src/desktop-error.ts` |
| `POST /v1/usage` and `GET /v1/usage/weekly` | `src/usage.ts` |

The request and response shapes are in the architecture repository: `contracts/desktop-error-report.md` and `contracts/usage-count.md`. The tests run with the app's tests (`npx vitest run workers`) against SQLite, which D1 uses too.

## Deploy

Run these in this folder. Wrangler 4.36 or later is needed for the rate limiting bindings.

1. `npm install`, then `npx wrangler login`.
2. `npx wrangler d1 create erdbpro-error-reports` and copy the `database_id` it prints into `wrangler.toml`.
3. `npm run db:init` to create the tables.
4. Set the secrets, each with `npx wrangler secret put <NAME>`: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` and `USAGE_READ_TOKEN`.
5. `npm run deploy`. The route in `wrangler.toml` attaches `reports.erdbuilderpro.com` as a custom domain; the zone must be on the same Cloudflare account.
6. Check it: an `OPTIONS` request to `https://reports.erdbuilderpro.com/v1/desktop-error` answers 204.

`USAGE_READ_TOKEN` is a random value of your own, for example from `openssl rand -hex 32`. Set the same value as `USAGE_READ_TOKEN` in SaaS, and use it for nothing else. While the secret is missing, nobody can read the counts: every request gets a 401.

The Desktop app has the address of the error reports built in. To point a build somewhere else, set `VITE_ERROR_REPORT_URL` when building the app.

### Add the device counts to a Worker that already runs

The database and the Telegram secrets are there already, so only steps 1, 3, 4 (`USAGE_READ_TOKEN`) and 5 are needed, in that order. `npm run db:init` only creates tables that do not exist yet; the error report counts stay.

Then send one test count and read it back. The version `0.0.0-test` keeps it apart from real counts:

```sh
curl -i https://reports.erdbuilderpro.com/v1/usage -H 'Content-Type: application/json' \
  -d '{"app":"cli","app_version":"0.0.0-test","os":"linux","new_install":false}'
```

```sh
curl -i 'https://reports.erdbuilderpro.com/v1/usage/weekly?weeks=1' -H 'Authorization: Bearer <USAGE_READ_TOKEN>'
```

The first answers 202, the second 200 with the test count. Without the header the second answers 401. Remove the test count afterwards:

```sh
npx wrangler d1 execute erdbpro-error-reports --remote \
  --command "DELETE FROM weekly_usage WHERE app_version = '0.0.0-test'"
```

## Read the counts

Error reports:

```sh
npx wrangler d1 execute erdbpro-error-reports --remote \
  --command "SELECT * FROM daily_reports ORDER BY day DESC, count DESC LIMIT 50"
```

Device counts, without the read token:

```sh
npx wrangler d1 execute erdbpro-error-reports --remote \
  --command "SELECT * FROM weekly_usage ORDER BY week DESC, active DESC LIMIT 50"
```

`active` is the number of devices in that one week. Do not add up the weeks: the same device counts again every week. `new_installs` can be added up. The version `other` holds the counts that came after 500 combinations in a week.
