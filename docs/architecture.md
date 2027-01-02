# How this is built

The architecture of the data pipeline and the backend, as it is — not as it was
planned. Where something is weaker than it looks, this says so.

**The thing to understand first:** this is not a calculator with a database behind
it. It is a *provenance system* that happens to do arithmetic. Every number carries
where it came from, when, and how much it can be trusted, and the hard part is
keeping that true as the number moves.

---

## 1. The whole system on one page

```
   UPSTREAM                INGEST            PINNED              COMPUTE          SURFACES
   (we don't control)      (6h cache)        (we control)        (one engine)     (many)

   LiteLLM price file ─┐
   github raw          │
                       ├──> prices.js ──────> snapshot.json ──┐
   Vast.ai marketplace │                      (fallback)      │
   console.vast.ai  ───┼──> gpuprices.js ───> paper-*.json ───┼──> modelEconomics()
                       │                      (pinned, the    │    hwcalc.js
   OpenRouter API      │                       paper reads    │         │
   openrouter.ai    ───┴──> openrouter.js      only these)    │         ├──> web app
                                                              │         ├──> JSON API
   git history of the ─────> history.js ─────> price-history ─┘         ├──> SKILL.md
   price file itself                           .json + .csv             ├──> OG cards
                                                                        ├──> SVG badges
   contributed runs ───────> validate- ──────> data/benchmarks/         └──> the paper
   (pull request)            submission.mjs    (schema-checked)
```

Four upstream feeds, none of which we control. One engine. Six surfaces.

**The rule that holds it together:** a surface may *format* a number. It may not
compute one. The moment a second place does arithmetic, the two disagree, and the
project's entire claim is that they cannot.

---

## 2. Data coming in

| Source | What it gives | Cadence | If it is down |
|---|---|---|---|
| **LiteLLM price file** (GitHub raw) | ~3,250 per-token price keys | 6h cache | falls back to `server/snapshot.json` |
| **Vast.ai marketplace** | live GPU rental, min/median/max | 6h cache | falls back to a dated constant |
| **OpenRouter API** | provider endpoints, quantisation, uptime | weekly, committed | the cross-check is omitted |
| **Git history of the price file** | the 21-point monthly series | backfilled, re-runnable | served from the committed JSON |
| **Contributed benchmarks** | measured throughput runs | per pull request | n/a |

Nothing requires a key to read. Everything reproduces from committed files with no
network at all, which is what makes `npm test` work on a plane and the paper
regenerate on any machine.

### The two-clock problem

```
   LIVE path                           PINNED path
   the app reads this                  the paper reads this

   fetch -> 6h cache -> fallback       server/paper-*.json
        |                                   |
   moves whenever upstream moves       moves only when a human
                                       runs `npm run refresh:paper`
```

This separation is deliberate and load-bearing. **A published figure must not change
because a cron job ran.** The paper is a dated artefact with a DOI; if its tables
moved with the feed, every citation would be to something that no longer exists.

The cost is that the two can drift apart. `paper-drift.yml` runs weekly, regenerates
the figures against *live* feeds, and reports what re-pinning *would* do — without
doing it, and reusing one issue rather than opening a fresh one each week.

---

## 3. Data validity — the part that actually matters

Three independent things have to be true, and they fail differently.

```
   1. IS IT THERE?        fetch succeeded, shape is what we expect
   2. IS IT HONEST?       the grade on it matches how we actually got it
   3. DOES IT ARRIVE?     the number the page prints is the number we fetched
```

The third is the one that bit us, and it is the least obvious.

### Failure 1 — the feed is unreachable

Handled by cache then fallback. Degrades to a dated constant and **says so**:
`rentSource: 'constant'` travels with the number into the API and onto the page.

### Failure 2 — the grade overstates what we did

Five grades, and the strongest is deliberately empty:

| Grade | Means | Count |
|---|---|---|
| `measured` | **we** ran the experiment on hardware we rented | **0** |
| `observed` | fetched from a dated feed; we can point at the record | 4 |
| `derived` | computed by us from a feed; method published | 3 |
| `published` | a real figure from a named third party | 6 |
| `estimate` | our own judgement — the weakest class | 1 |

`measured` holds zero layers on purpose. Two benchmark runs exist, and they are a
0.6B model on uncatalogued cards by one operator, so the throughput layer stays
`published`. **The grade is not awarded for fetching something** — that correction
had to be made against ourselves, after `measured` was found to mean "retrieved from
a feed", which a reader seeing *Measured* on a marketplace price would misread.

### Failure 3 — the number does not arrive

**This happened, and nothing caught it for months.**

```
   server holds              API returns               browser re-prices
   { gpus: { h100: {...} } } { gpus: [ {...} ] }       pricedGpus(response)
   keyed by id               an ARRAY                   gpus['h100'] -> undefined
                                                              |
                                                              v
                                                   falls back to $2.40 constant
                                                   while the page renders
                                                   "live marketplace queries
                                                    as of <today>"
```

A 39% understatement of rental cost on every estimate, under a freshness stamp that
read `gpuFeed.asOf` directly and never touched the figure it described. Both paths
produce a plausible price, so nothing looked wrong.

**The lesson is structural:** a provenance label and the number it labels must be
derived from the same object, or they will eventually disagree. Pinned now by
`test/gpu-feed-shape.test.js`.

---

## 4. One engine, many surfaces

```
                        modelEconomics()   <- the only thing that prices anything
                         hwcalc.js
                             |
        ┌────────────┬───────┴────────┬──────────────┬────────────┐
        |            |                |              |            |
   calculateEstimate computeDecision  computeBudget  og.js    paper-figures.mjs
   (browser)         (/api/decide)    (/api/budget)  (cards)  (the paper)
        |            |                |              |            |
     the page     JSON API        JSON API       OG image    golden transcript
```

Every box below the engine *formats*. None of them price.

**This was violated and had to be repaired.** `/api/decide` was computing with
`DEFAULT_SERVING` — 1024 context, no prefix reuse, a fixed concurrency of 256 —
while the page used the selected workload shape and a concurrency derived from
traffic. The two disagreed by **2× on capex** for identical inputs.

That was survivable while it was only a number. It stopped being survivable when
`/api/budget` returned *"rent"* where the page said *"neocloud"* — a different
**verdict**, not a different figure. A surface that re-derives its own *inputs* is
the same failure as one that re-derives its own *arithmetic*.

---

## 5. What guards what

```
   every pull request
   ├── test (node 20/22/24) ....... 41 files, 383 test() call sites
   ├── published figures unchanged  regenerates the paper, diffs the transcript
   ├── committed data is sane ..... snapshots valid, log append-only,
   │                                offline fallback still prices the catalogue
   ├── the container builds ....... docker build + a live route
   ├── the app runs in a browser .. CDP: mounts, every tab, every export button
   ├── a PR does not quietly cost .. >256KB files, test-count floor, config warnings
   ├── submitted benchmarks valid .. schema check on contributed runs
   ├── commits are signed off ...... DCO
   └── CodeQL / analyse ............ security, also weekly

   on a schedule, no human needed
   ├── observe.yml ....... daily, append-only, change-only rows
   ├── refresh-data.yml .. weekly, opens a PR rather than pushing
   ├── paper-drift.yml ... weekly, REPORTS drift, never applies it
   └── scorecard.yml ..... weekly OpenSSF supply-chain score
```

The test line counts files and literal `test()` call sites, not what a run prints:
some tests are generated in loops, so the suite executes more than it declares.
Both numbers come from `test/` alone, which is the only reason they can be checked
without running anything — `npm run docs:counts` rewrites the line, and
`test/doc-drift.test.js` fails if nobody did.

The two that carry the most weight:

**The golden transcript.** `scripts/paper-figures.mjs` is deterministic against
pinned snapshots. Change the cost model and CI fails, naming which published figures
moved. It caught the GPU feed fix within seconds — one line, the provenance label.

**The browser suite.** The only check that *executes* the frontend. Added after the
site served an empty `<div id="root">` for four days while every other check passed:
the build was clean, 119 tests passed, and the container job passed because it serves
files and never opens one.

---

## 6. Provenance as it travels

The thing that makes an estimate shareable is that it stops being a number and
becomes a claim with a source attached.

```
   fetch  ──>  { value, source, asOf, grade, limitation }
                      |
                      ├──> API payload ........ every field carries its own asOf
                      ├──> page ................ freshness stamp + Sources panel
                      ├──> copied summary ...... "Prices as of <date>" + link back
                      ├──> Markdown export ..... same, in a table that survives paste
                      ├──> printed page ........ URL and as-of in the footer
                      ├──> SVG badge ........... as-of in the visible text AND <desc>
                      └──> OG card ............. finding, not a product name
```

**A shared artefact is the most decontextualised form this takes.** Someone sees the
number without the page, the caveats, or the ability to ask a question. So the as-of
date and the grade travel with it or the artefact is worse than nothing — it is a
confident figure with no way to check it.

This is why the badge refuses to render for a curated price rather than quietly
showing a fallback, and why the copied summary carries a link back to the exact
estimate.

---

## 7. Known weaknesses, stated rather than hidden

| | |
|---|---|
| **Throughput** | fitted to one third-party run, no batch-size or GPU-count term. Graded `published`. Swings ~100× with batch size. |
| **Tensor parallelism** | a modelling assumption. Both in-house measurements are single-GPU and cannot speak to it. (#35) |
| **KV architecture** | published for 16 of 55 models, estimated for 39 — and it drives fleet size directly. (#9) |
| **Staffing** | $3,000/month, nothing published it, and ~86% of the headline gap. Now graded `estimate` in the source registry (`ops-labour`) rather than absent from it, which does not make the number better. (#58) |
| **Amortisation** | `amortMonths: 36` is a *financing* assumption wearing a technical label, graded `estimate` alongside staffing. At the headline fleet, owning does not overtake renting until month 63. |
| **No cost of capital** | a dollar today counts as a dollar in month 36, which flatters owning. |
| **Never checked against a real bill** | the largest hole. Internally consistent is not the same as right. (#77) |
| **Branch protection** | not enforced — `observe` and `refresh-data` push to main and it would break them. (#61) |

---

## 8. If you are changing something

Read [`.github/REVIEW.md`](../.github/REVIEW.md) first — ten traps, each of which has
already cost this project something real.

The three that recur:

1. **Never commit a refreshed snapshot in a feature PR.** They are CI-maintained, and
   doing so fails CI on arithmetic your diff never touched.
2. **A changed golden transcript needs an explanation**, not a `test:update`. The test
   failing is the feature working.
3. **Load the page.** The build will not tell you that it renders blank — though now
   the browser suite will.
