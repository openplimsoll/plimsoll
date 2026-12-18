# Deployment

One question this should answer: **can another engineer deploy this and know exactly
what will and will not run?**

Three ways to use it, in the order most people want them.

| | For | Needs |
|---|---|---|
| [Hosted](#1-hosted) | anyone | nothing |
| [Local](#2-local) | contributors, reviewers, researchers | Node 20+ |
| [Your own instance](#3-your-own-instance) | organisations wanting their own host or data cadence | a host, 10 minutes |

**Serving the application and running the data pipeline are separate things.** An
instance serves perfectly well without ever refreshing a feed. Nothing about
deploying it can spend money — see [what will not run](#what-will-not-run).

---

## 1. Hosted

<https://plimsoll.onrender.com>

Free tier, so it sleeps after ~15 minutes idle and takes 30–50 seconds to wake. The
first visit after a quiet period is slow; everything after is not.

## 2. Local

```bash
git clone https://github.com/openplimsoll/plimsoll
cd plimsoll
npm install
npm test            # ~0.5s, no network
npm start           # http://localhost:3001
```

Node 20 or newer. **No credentials, and no network.** Every figure, every test and
every table in the paper comes from committed snapshots. If `npm test` needs the
internet, that is a bug.

> On Apple Silicon, check `file $(which node)` says `arm64`. A stray x86_64 node in
> `/usr/local/bin` shadows nvm and every `npm run …` fails with
> `Bad CPU type in executable`.

For the frontend with hot reload, run the API and Vite separately:

```bash
npm run dev:server   # :3001
npm run dev:web      # :5173, proxies /api to 3001
```

## 3. Your own instance

### Render (what the hosted one uses)

`render.yaml` is a Blueprint. **New → Blueprint**, point it at your fork, deploy.

```yaml
buildCommand: npm install --include=dev && npm run build
startCommand: npm start
healthCheckPath: /api/health
```

Two things that look wrong and are not:

- **`--include=dev` is required.** Vite and React are devDependencies — they are
  bundled into `dist` at build time and unused at runtime. Render sets
  `NODE_ENV=production`, which would skip them and fail the build.
- **Do not rename the service.** The name sets the hostname, and that hostname is
  printed in a paper carrying a DOI.

### Docker

```bash
docker build -t plimsoll .
docker run -p 3001:3001 plimsoll
```

The image runs the test suite during build, so a green build also proves the suite
passes on a clean machine with only the lockfile.

### Anywhere else

It is one Node process serving the API and the built static files. `npm run build`
then `npm start`. Honour `PORT`; default 3001.

Shared estimate URLs receive query-specific Open Graph and Twitter metadata, plus a
1200×630 PNG at `/og.png`. The image is rendered without a browser and uses a bundled
Inter font. If live price feeds or rendering exceed the short response deadline, the
server returns the committed static card instead. The preview cache is in-memory,
keyed by the canonical estimate query, and expires after six hours to match the feed
refresh cadence.

---

## Environment variables

**All optional.** The calculator, the tests and the paper's tables work with none of
them set. `.env.example` documents each one and where to get it.

| Variable | Needed by | If unset |
|---|---|---|
| `PORT` | the host | defaults to 3001 |
| `PUBLIC_URL` | dynamic share previews behind a proxy | uses the request host and forwarded protocol |
| `SUBSCRIBE_WEBHOOK_URL` | `POST /api/subscribe` | returns 503 rather than accepting an address it would then drop |
| `SUBSCRIBE_WEBHOOK_AUTH` | same, if your endpoint needs auth | sent unauthenticated |
| `OPENROUTER_API_KEY` | `npm run refresh:openrouter` | throughput and latency come back null, and the refresh refuses to write |
| `VAST_API_KEY` | `npm run bench:cloud -- --yes` | **cannot rent anything** |
| `HF_TOKEN` | gated weights while benchmarking | public models only |
| `GITHUB_TOKEN` | `npm run refresh:history` | 60 req/hr anonymous limit |

Set them on the host, never in a committed file. `.env` is gitignored and must stay
that way — this project keeps no shared credentials anywhere, including CI. Whoever
runs something uses their own key.

---

## What will not run

The thing most worth knowing before you deploy.

**Serving costs nothing and risks nothing.** The server reads committed snapshots. It
never calls a paid API, never rents hardware, and contains no code path that can.
Verified: nothing under `server/` references `VAST_API_KEY` or the benchmark harness.

**The paid benchmark cannot start by itself.** `benchmark.yml` is
`workflow_dispatch` only — no schedule, no push trigger. It also needs a
`VAST_API_KEY` you supplied and an explicit `--yes`. Three independent things must be
true, and a schedule is not one of them.

**Scheduled jobs in a fork are disabled by GitHub.** Fork the repo and the crons do
not run. **But a clone pushed to a brand-new repository is not a fork**, and there
four free jobs will run on your copy:

| Workflow | When | What it does to your repo |
|---|---|---|
| `observe.yml` | daily | commits price observations |
| `refresh-data.yml` | weekly + monthly | commits refreshed snapshots |
| `paper-drift.yml` | weekly | opens an issue about pin staleness |
| `codeql.yml` | weekly | security scan |

None costs money. All are noise if you only wanted to serve the app. Turn them off:

```bash
gh workflow disable observe.yml
gh workflow disable refresh-data.yml
gh workflow disable paper-drift.yml
```

Or delete `.github/workflows/` from your deployment branch.

**`claude-review.yml` spends your API tokens** if you set `ANTHROPIC_API_KEY` or
`CLAUDE_CODE_OAUTH_TOKEN`. Unset, it is a no-op.

---

## Security posture

Deliberate choices, not oversights.

- **The read API is unauthenticated with open CORS.** It serves public figures from
  committed files. An agent or another site being able to ask it a question without
  an account is the point.
- **Rate limited to 240 requests/minute per IP** on `/api`, and separately on
  `/api/subscribe`. Generous: a person sends a handful a minute, a crawler indexing
  every model sends a few hundred, and this stops neither. It stops an unattended
  loop. In-memory and per-instance, so it resets whenever the host sleeps.
- **Query-driven share previews are limited to 60 requests/minute per IP.** This
  covers the dynamic root metadata and `/og.png`; requests for the static page and
  card do not count. The limiter is in-memory and per-instance.
- **No accounts, no user data, no sessions, no database.** The only write path is the
  mailing-list webhook, which forwards and stores nothing.
- Behind a proxy the limiter reads `x-forwarded-for`, so set `trust proxy` if your
  host needs it.

---

## Verifying a deployment

```bash
curl -sf https://your-host/api/health          # {"ok":true}
curl -s  https://your-host/api/sources | head  # every layer, grade and as-of date
curl -s  https://your-host/api/prices | head   # the dated price feed
```

Then, locally against the same commit:

```bash
npm test                  # 75 tests, and no test may skip
npm run paper:figures     # must match test/golden/paper-figures.txt exactly
```

That last one is the real check. It regenerates every number the paper publishes from
pinned snapshots, deterministically. If it matches, your deployment computes what the
paper claims.

---

## What this does not cover

[`docs/data-pipeline.md`](data-pipeline.md) — what runs when, and why paid work never
runs on a timer.
[`METHODOLOGY.md`](../METHODOLOGY.md) — where every number comes from.
[`docs/benchmark-protocol.md`](benchmark-protocol.md) — running a measurement, and
what it costs.
