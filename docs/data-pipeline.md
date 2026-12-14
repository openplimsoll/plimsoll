# The data pipeline

> How numbers get into this project, how they stay honest, and how the paper
> finds out when it has fallen behind.

Everything here is computed from numbers that move: token prices, GPU spot rates,
which providers serve a model and at what precision, and how fast real hardware
actually goes. A calculator built on stale numbers gives confident wrong answers,
and a paper built on stale numbers quietly stops agreeing with its own calculator.

This document is the contract for avoiding both.

---

## 1. The one rule: cadence follows cost

| | Free sources | Paid sources |
|---|---|---|
| **Examples** | LiteLLM price feed, Vast.ai spot offers, OpenRouter catalogue | Renting GPUs to measure throughput |
| **Runs** | On a timer, as often as useful | Only when a human decides to pay |
| **Trigger** | `schedule:` cron | `workflow_dispatch` with an explicit budget |
| **Cost of a wasted run** | Nothing | Real money, gone |

Free sources run unattended because the only thing a bad run costs is a revert.
Paid sources never run on a timer. The GPU sweep rents real hardware, and a cron
job that quietly burns money while nobody is looking is exactly the failure this
project has already paid for once.

That asymmetry is the whole design. Everything below follows from it.

---

## 2. What runs, and when

```
  DAILY ─────────────── observe.yml ──────────► data/observations/*.jsonl
  07:20 UTC             free feeds only              (append-only, committed)
                              │
                              ▼
                     observe:check gates it
                     (CI runs the same check)

  WEEKLY ────────────── refresh-data.yml ─────► server/*snapshot.json
  Sun 06:00 UTC         rebuilds the snapshots the app serves offline

  WEEKLY ────────────── paper-drift.yml ──────► a GitHub issue
  Mon 08:00 UTC         "would re-pinning move the paper?"  changes NOTHING

  MONTHLY ───────────── refresh-data.yml ─────► server/price-history.json
  1st 06:00 UTC         slow git-history backfill

  ON DEMAND ─────────── benchmark.yml ────────► data/benchmarks/*.json
  human dispatch        rents a GPU. costs money. never on a timer.
```

Run any of them yourself from the **Actions** tab — every scheduled workflow also
accepts `workflow_dispatch`.

---

## 3. The observation log

`npm run observe` appends to `data/observations/<source>/YYYY-MM.jsonl` and the
result is committed to the repository. That is deliberate: the history should
survive the loss of every external service, and it should be greppable without
credentials or a database.

Two line kinds, and the split is the whole trick:

```jsonc
// written ONLY when a value actually moved
{"k":"obs","t":"2026-11-30","id":"a100","v":{"median":0.84,"min":0.36,"max":1.94,"n":45},
 "was":{"median":0.83,"min":0.36,"max":1.94,"n":44}}

// written on EVERY run, whether anything moved or not
{"k":"digest","t":"2026-11-30","checked":6,"moved":1,"asOf":"2026-11-30","live":true}
```

**Why change-only rows.** A daily snapshot of ~400 models would be about 17 MB a
year of almost identical lines. Prices move a few times a month, so recording only
movements turns the file into a changelog you can read, at roughly a megabyte a
year.

**Why a digest on quiet days.** Without it, silence is ambiguous: you cannot tell
"nothing moved" from "this job has been broken since August". The digest is the
proof the pipeline ran, and it carries the count of what was checked.

**Why `was` rides along.** When a price moves the next question is always *from
what*, and a reader should not have to scan backwards through the file to find out.

**Why some changes are ignored.** A source can declare what counts as movement.
GPU offer counts tick up and down as listings come and go, and the first day of
real data logged two GPUs purely because `n` went 31→33 and 12→13 with *identical
prices*. Depth is real information, so it is still recorded — but only when the
market actually thinned or deepened (±25%), not for every listing churn. The
digest reports `belowThreshold` so a suppressed change is disclosed rather than
silently dropped.

Tune this per source, and keep the bar low: the risk is not a file that is too big,
it is a file so noisy that nobody reads it and a real movement goes unnoticed.

### Provenance is recorded, never assumed

The log distinguishes what was *verified today* from what was merely *read from a
file today*. Two cases matter:

- The price feed can fall back to a committed offline snapshot when upstream is
  down. The digest records `live: true|false`, so a fallback reading is never
  mistaken for evidence that upstream said so today.
- The OpenRouter source reads a snapshot refreshed weekly. Observing it daily
  would log "checked 32, moved 0" every day and imply a daily verification that
  never happened — so when the snapshot has not changed, **nothing is written**
  and the run says so.

A history that overstates its own provenance is worse than a shorter honest one.

### The gate

`npm run observe:check` validates every line: parseable JSON, a known kind, a real
date, in the right month file, in chronological order, and at least one digest per
file. It runs in the daily workflow *before* the commit and in CI on every push.

This is not ceremony. The next run reads the log back to decide what moved, so one
corrupt line makes a value look new forever — or, worse, look unchanged when it
moved.

---

### Reading observation trends

`npm run trend` reads the append-only observation log without changing it.

```bash
npm run trend -- --source gpu-prices
npm run trend -- --source gpu-prices --id rtx4090 --field median
npm run trend -- --source gpu-prices --days 30
npm run trend -- --source gpu-prices --json
```

The reader reports recorded movements, including the previous and new values,
absolute and percentage changes, and whether the reading came from a live
source or an offline fallback.

Observation rows are change-only. When a digest confirms a source check but
contains no observation for an entity, its last known value remains unchanged.
A missing observation is not an unknown value. A missing digest, however,
does not prove that the source was checked.

Live and fallback readings are kept in separate histories. A fallback value
must never be presented as evidence that upstream supplied that value on
that date.

The report also discloses `belowThreshold` counts from digests. These are
changes the collector deliberately did not record individually, so the
reported movement history is not a complete account of every small change.

Use `--json` for machine-readable output. The command is read-only: it does
not modify observation logs or source data.

## 4. How the paper moves

The paper's tables are computed against **pinned** feed snapshots
(`server/paper-*.json`), not live data. A reader who checks out the tagged version
gets the numbers the PDF prints. That reproducibility is the point.

The cost is that the pin goes stale silently. So:

```bash
npm run paper:drift
```

regenerates every published figure against the **live** feeds and reports what
re-pinning today would move. It changes nothing. `paper-drift.yml` runs it weekly
and keeps **one** issue updated in place — a job that opens a fresh issue every
Monday just teaches everyone to ignore it.

A real example of what it catches:

```
  prices       2026-10-01   60 days ago
  [PAPER FIGURES]
    STRUCTURE changed
      was:  hardware: H100 80GB @ $2.4/hr (constant), capex $28000
      now:  hardware: H100 80GB @ $2.161/hr (live),   capex $28000
```

H100 spot fell 10% while the paper kept quoting the old rate. Not wrong — pinned,
dated, and reproducible — but worth a decision.

### The re-pin ritual

Re-pinning is a deliberate act, because a document with a DOI must not move
because a cron job ran.

```bash
npm run refresh:paper     # re-pin the feeds
npm run paper:figures     # regenerate every table
npm test                  # FAILS — and names every figure that moved
npm run test:update       # accept the new transcript
npm run paper:charts      # figures are generated from the paper's own tables
```

**The failing test is the feature.** `test/golden/paper-figures.txt` is a committed
transcript of every published number. When a pin moves, the diff is the checklist of
numbers the prose may describe in words — "roughly double", "under a dollar",
"three GPUs" — and those sentences are what actually goes stale. Then edit the
prose, regenerate the PDF, and cut a new DOI version.

`test/paper-consistency.test.js` enforces the other direction: the paper is the
source of truth, and claims it has retracted may not survive anywhere in the app.
That test exists because §6 narrowed what tensor parallelism does to latency, and
the app went on telling users the withdrawn version in seven places.

Its `RETRACTED` list holds the withdrawn phrasings themselves, so the test fails on
any file that reproduces one — **including this one**. That is why the sentence
above paraphrases rather than quotes. If you need to discuss a retracted claim
verbatim, paraphrase it instead of adding an exemption; the gate is only worth
having while it has no holes.

---

## 5. Paid measurement

The only thing here that costs money is measuring real throughput, because no free
source publishes it. `benchmark.yml` is manual-dispatch only.

`scripts/bench-cloud.mjs` rents the cheapest suitable box, runs the sweep, and
destroys it. Two clocks, deliberately:

- a **money cap** (`--max-minutes`) from the moment billing starts, after which the
  box dies no matter what;
- a **sweep budget** (`--run-minutes`) that starts when the sweep starts.

Sharing one clock is a bug this harness shipped with: pulling the image and
downloading weights ate 20 of 25 minutes and the measurement got four. It now
reports how long provisioning took, refuses to start a sweep that cannot finish,
and names the flag to raise.

The sweep writes `partial.json` after every cell, and the runner recovers partial
results, because a run that dies at 80% should not return nothing. Earlier versions
did exactly that, three times.

Before spending real money: run the smoke test. A 0.6B model on one cheap GPU
exercises the entire lifecycle for a few cents.

```bash
npm run bench:cloud -- --yes --gpus 1 --min-vram 16 --model Qwen/Qwen3-0.6B \
  --model-gb 2 --precision fp16 --tp 1 --conc 1,8,32 --prompts 32 \
  --run-minutes 20 --max-price 0.5 --max-minutes 45 --disk 60
```

**`--prompts` is not optional on a cheap run.** The sweep defaults to 200 requests
per cell and raises that to `concurrency × 2` when larger, so the default only ever
binds the *low*-concurrency cells — and those are the serial ones. 200 prompts at
concurrency 1 is 200 sequential 512-token generations, roughly a quarter of an hour
for a single cell. The first smoke test sat there until its budget expired.

### What goes wrong, and what the harness now tells you

| Symptom | Cause | What to do |
|---|---|---|
| "ran out of time before completing a single cell" | A serial cell at 200 prompts, or a server that never started | Read the **vLLM output** section the error now prints |
| "only N min left under the cap" | Provisioning ate the budget; the image pull is ~10GB | Re-run with the `--max-minutes` the message suggests |
| "no vLLM log — the server process wrote nothing" | vLLM never execed | Check the image and `--precision` |

Two clocks, deliberately: a **money cap** (`--max-minutes`) from the moment billing
starts, after which the box dies regardless, and a **sweep budget**
(`--run-minutes`) that starts when the sweep does. The on-box health wait
(`--health-minutes`) is derived to sit strictly *inside* the sweep budget, leaving a
third of it to report a failure — because a health wait that consumes the whole
budget gets the box destroyed mid-wait and takes the reason with it.

See [benchmark-protocol.md](benchmark-protocol.md) for the measurement rules and
[credentials.md](credentials.md) for which keys are free, which cost money, and how
to get them.

---

## 6. Confidence grades

Every number the app shows carries one. They are not decoration — they are the
difference between this tool and a vendor's break-even chart.

| Grade | Means | Example |
|---|---|---|
| `measured` | We ran it on real hardware and published the artefact | GPU sweep results |
| `derived` | Computed from a measured or published input | $/1M tokens from spot price |
| `published` | A dated figure from a named external source | LiteLLM token prices |
| `estimate` | A heuristic with a stated caveat | throughput where nobody has measured |

Never silently upgrade a grade. An `estimate` that gets measured becomes
`measured`; an `estimate` that merely gets *confident* stays an estimate.

---

## 7. Adding a source

1. Write a function in `scripts/observe.mjs` returning `{ id, v }` per entity.
   Keep `v` small and stable — anything that jitters run to run creates fake
   movements and buries the real ones.
2. Record values **as a reader sees them**. The token-price source resolves through
   the app's own `resolvePrice`, not raw feed keys, so the history can never
   disagree with a published figure.
3. Register it in the `SOURCES` map.
4. If it reads a cached snapshot rather than the wire, skip when unchanged (see
   §3) and say so in the digest.
5. Run `npm run observe -- --dry-run`, then `npm run observe:check`.
6. Document it in `client/src/sources.js` so it appears in the app's Sources tab
   with its confidence grade and as-of date.

**Never** put a credential in a scheduled workflow that spends money.

---

## 8. If you only remember three things

1. **Free runs on a timer. Paid runs when a human pays.**
2. **The paper pins its feeds and is told when it drifts.** It is never moved
   automatically.
3. **A number without a date and a confidence grade does not ship.**
