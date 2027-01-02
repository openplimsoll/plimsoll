# plimsoll — open weights are not open inference

**What does it actually cost to serve an open-weight model yourself, versus renting
the identical weights from a neocloud?** plimsoll answers that for your workload,
and shows every number's source and confidence.

**[Try it → plimsoll.onrender.com](https://plimsoll.onrender.com)** · **[Read the paper → PDF](https://plimsoll.onrender.com/paper.pdf)** · [DOI](https://doi.org/10.5281/zenodo.24516237)

[![CI](https://github.com/openplimsoll/plimsoll/actions/workflows/ci.yml/badge.svg)](https://github.com/openplimsoll/plimsoll/actions/workflows/ci.yml)
[![CodeQL](https://github.com/openplimsoll/plimsoll/actions/workflows/codeql.yml/badge.svg)](https://github.com/openplimsoll/plimsoll/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/openplimsoll/plimsoll/badge)](https://scorecard.dev/viewer/?uri=github.com/openplimsoll/plimsoll)
[![Weekly data refresh](https://github.com/openplimsoll/plimsoll/actions/workflows/refresh-data.yml/badge.svg)](https://github.com/openplimsoll/plimsoll/actions/workflows/refresh-data.yml)
[![DOI](https://img.shields.io/badge/DOI-10.5281%2Fzenodo.24516237-blue)](https://doi.org/10.5281/zenodo.24516237)
[![License: Apache 2.0](https://img.shields.io/badge/code-Apache%202.0-blue.svg)](LICENSE)
[![Content: CC BY 4.0](https://img.shields.io/badge/paper%20%26%20data-CC%20BY%204.0-lightgrey.svg)](LICENSE-CONTENT)

> **Why trust the numbers?** Prices come from dated public feeds, refreshed weekly by
> CI. Every input carries one of five confidence grades — `measured`, `observed`,
> `derived`, `published`, `estimate` — and [METHODOLOGY.md](METHODOLOGY.md) states
> each one with its source and its limits. Where the model is weakest, it says so.
>
> **Nothing here is graded `measured`, and that is the honest number.** `measured` is
> reserved for experiments this project ran itself on hardware it rented. Two exist,
> but they are a 0.6B model on cards outside the catalogue by a single operator, so
> they are not independently reproduced and the throughput layer stays `published`.
> The grade is not awarded for fetching something from a feed — that is `observed`,
> and relabelling it was a correction this project had to make against itself.

![plimsoll walking through a workload to a self-host-versus-rent verdict](docs/figures/demo.gif)

## Why this exists

**Inference at demo scale and inference at rollout scale are different disciplines,
and almost nobody prices the gap.**

A laptop demonstration exercises one layer of ten and measures latency for a single
user. A production bill is set by throughput for many — by batching, by KV cache, by
capacity provisioned for peak and paid for during the quiet hours, and by demand
pooled across tenants you do not have. Those are different quantities, and the
demonstration measures the one that does not scale.

So the question "should we self-host this model?" gets answered from the wrong
arithmetic, usually by someone selling one side of it. This tool does the other
arithmetic, shows its working, and labels every input with how much it can be
trusted.

When a lab publishes weights, the conversation moves from frontier to open as
though the hard part had shipped. **What shipped is the weights.** Turning them
into tokens at scale — continuous batching, quantisation that doesn't cost
quality, attention kernels, keeping thousands of GPUs hot across uncorrelated
demand — is a separate discipline. Frontier labs and neoclouds do that work, and
almost nobody prices it.

**This is a calculator for that gap:** what an open model costs to run yourself,
against what a neocloud charges for the identical weights — with the difference
decomposed into serving efficiency, facilities, people and idle capacity.

The finding that gives the tool its shape, after re-deriving it against published
serving benchmarks: **the split falls on whether the model fits in one GPU's
memory.** Aggregate throughput scales far less than GPU count — a modelling assumption
that fits the benchmark data but is not independently measured; eight GPUs
serve roughly what one does — so a model needing four GPUs to fit costs about
four times as much for the same tokens.

At the paper's published workload, all five priced models beat the neocloud on
BARE COMPUTE, at 0.07x to 0.48x, and all five lose fully loaded, at 1.7x to 3.0x.
Only Qwen3 30B-A3B fits a single H100; Gemma 4 31B and gpt-oss-120b need two and
Llama 3.3 70B three
— the gap is not the silicon, it is idle time, people and overhead. Earlier
versions of this tool put the gap at 4-6x, then quoted the compute floor as if it
were the cost;
measuring it showed the hardware bill had been overstated by about 2.4x, because
the model assumed adding GPUs added throughput.


## Cite this work

Archived on Zenodo with a versioned DOI. Cite the DOI rather than a URL — the DOI is
permanent and version-specific, the deployment host is neither.

**What the archived record actually holds, as of 2026-12-19: one PDF of the paper.**
It does not hold the calculator or the price dataset, and four files in this
repository used to say it did. Depositing the software and the dataset is tracked in
[`docs/foundation-readiness.md`](docs/foundation-readiness.md); until it happens,
reproducing the figures means cloning this repository, which takes about ten seconds
and needs no credentials.

```
Sudharshan, H. (2026). From Free Weights to Reliable Tokens: the ten layers of
open-model inference, and the discipline forming around them. Zenodo.
https://doi.org/10.5281/zenodo.24516237
```

Also on [ResearchGate](https://www.researchgate.net/publication/418182462) ·
ORCID [0009-0002-7037-1408](https://orcid.org/0009-0002-7037-1408).

Full paper: [`docs/from-free-weights-to-reliable-tokens.md`](docs/from-free-weights-to-reliable-tokens.md) · one-page canvas: [`docs/serving-chain-canvas.md`](docs/serving-chain-canvas.md) · talk abstract: [`docs/talk-abstract.md`](docs/talk-abstract.md) · machine-readable
metadata in [`CITATION.cff`](CITATION.cff).

## Contributing

Contributions are welcome — including ones that prove the numbers wrong.

The most useful thing you can do needs no knowledge of this codebase: **supply the
KV-cache architecture for a model**. Those four numbers drive fleet sizing, and 40 of
55 catalogue models are still estimated. See
[`docs/kv-architecture-wanted.md`](docs/kv-architecture-wanted.md) for the list and
how to read them off a model card.

Have a GPU, even one from a free tier? The model has **no batch-size term at all**,
and a single-GPU concurrency sweep closes that gap — see
[`docs/credentials.md`](docs/credentials.md) for what each tier of hardware can
contribute, and which keys are free.

**How it is built:** [`docs/architecture.md`](docs/architecture.md) — the data
pipeline and backend as they actually are, with diagrams. It leads with the part
that matters: this is a provenance system that happens to do arithmetic, and the
hard problem is keeping a number's source true as the number travels. It also
records the time that failed silently for months.

Start with [CONTRIBUTING.md](CONTRIBUTING.md) — particularly the part about the
golden-transcript test, which is how a change to the model tells you which published
figures it moves. Questions and arguments belong in
[Discussions](https://github.com/openplimsoll/plimsoll/discussions); specific
actionable things in [Issues](https://github.com/openplimsoll/plimsoll/issues).

**Who decides, and the risk in that.** One maintainer, which is this project's
largest structural risk: if that person stops, nothing here has a second pair of
hands. [`GOVERNANCE.md`](GOVERNANCE.md) says how decisions are made, what the
conflict-of-interest disclosures are, and how to become a co-maintainer — a path
that exists because it is wanted, not tolerated. Two of those statements used to
say the risk was "named in the README" when the README said nothing of the kind.
It says it now.

**Licensing.** Source code is Apache 2.0 ([`LICENSE`](LICENSE), with
[`NOTICE`](NOTICE)). The paper and the reconstructed price series are CC BY 4.0
([`LICENSE-CONTENT`](LICENSE-CONTENT)), and so is everything under
[`data/`](data/LICENSE) — the price CSV, the observation log and the contributed
measurements — which until December 2026 sat under the code licence by default.
The name itself is unregistered and uncleared; [`TRADEMARKS.md`](TRADEMARKS.md)
says what that means for a fork. Released under MIT until December 2026;
[`LICENSE-MIT-HISTORICAL`](LICENSE-MIT-HISTORICAL) explains what that means for
earlier revisions.

### How to credit this work

Use it — that is what the licences are for. What is asked in return differs by what
you take, and the stricter half is not the code.

**Taking the code?** Apache 2.0. Keep the copyright notice, carry
[`NOTICE`](NOTICE) forward in anything you redistribute, and state that you changed
the files if you did. In exchange you get an explicit patent grant, which MIT did not
offer. Pre-December-2026 revisions remain available under MIT if you prefer them.

**Taking the argument, a figure, a table, or the price series?** That is CC BY 4.0,
which *requires* attribution: credit the author, link the licence, and say if you
changed anything. Please cite the archived record rather than linking the site — a
DOI survives the URL moving, which a deployment host does not:

> Sudharshan, H. *From Free Weights to Reliable Tokens: the ten layers of
> open-model inference, and the discipline forming around them.* Working paper.
> DOI: [10.5281/zenodo.24516237](https://doi.org/10.5281/zenodo.24516237)

[`CITATION.cff`](CITATION.cff) carries machine-readable metadata, and GitHub's
"Cite this repository" button generates BibTeX and APA from it.

**Writing a tool that reads the API?** No obligation at all, but a link back is
appreciated and helps the next person find where the numbers came from.

**One thing worth saying plainly.** The decomposition — the ten layers, the
confidence grading, the separation of bare compute from loaded cost — is the
contribution here, more than any line of code. If it shapes how you think about
serving economics, the citation is the acknowledgment that matters.

---

## What it does

1. **Define workload** — either the way you know it (requests/day, avg input and
   output tokens, traffic shape) or the way a fleet is sized (peak tokens/min +
   duty cycle). The two are exact translations: **duty = 1 / peak-to-average ratio**.
3. **Self-host vs neocloud, per model** — API cost vs. self-host TCO (rent/own GPU,
   power, colo, utilization, overhead, ops labor, HA), with break-even expressed
   three ways: **duty cycle**, **tokens/day**, and **months to payback**.
4. **Versus the frontier** — what the same workload costs on GPT / Claude / Gemini,
   priced live. Self-hosting an open model is really being weighed against this.
5. **Sovereignty premium** — the cost of full control, and how it widens as
   neocloud prices fall (LLMflation drift scenario).

Differentiators vs. the field: **nobody else plans the mix and the hosting
decision together** — price tables cost one model, self-host calculators size one
model, and routers execute a split at runtime without ever asking whether to own
the hardware. Plus the **duty-cycle / idle-cliff** framing, ops labour priced into
*both* rent and own, node cost (not just the GPU) in capex, prompt-cache and
batch-discount modelling on the API side, the **provider price spread** shown
rather than hidden behind a median, and an agent-facing JSON API.

## Data

Most of what the calculator reads, it borrows: per-token prices, GPU rental rates
and hardware specs come from public feeds, and turning them into one comparable
question is a *dimensional* contribution rather than a data moat. The **Sources**
tab says so publicly, every layer is dated and graded, and the layers that are our
own estimates are flagged everywhere they appear, including in the API.

**But the project now produces data of its own, and that is the part worth citing.**
An earlier version of this section said "this tool doesn't generate data." That
stopped being true:

| Asset | What it is | Where |
|---|---|---|
| **Price series** | 21 monthly points for a fixed model basket, reconstructed from the price feed's own git history. We have not found this published anywhere else. | [`/api/history`](https://plimsoll.onrender.com/api/history) |
| **Observation log** | Append-only, committed daily by CI — 117 rows so far across token prices, GPU prices and provider endpoints. Change-only, so the file records what moved rather than what was checked. | [`data/observations/`](data/observations) |
| **Measurements** | Throughput runs on rented GPUs, published with their cost, their failures and their refusals to generalise. | [`data/benchmarks/`](data/benchmarks), [`docs/measurement-log.md`](docs/measurement-log.md) |
| **The corrections** | Every figure this project has had to walk back, kept in the text rather than quietly edited. | the paper's §13 and Appendix C |

Datasets get cited. Calculators get bookmarked.

| Layer | Source | Live? |
|---|---|---|
| Model API prices | LiteLLM `model_prices_and_context_window.json` | live, 6h cache |
| GPU rental | Vast.ai public marketplace, min/median/max per card | live, 6h cache |
| Price history | git history of the LiteLLM price file (21 monthly points, 2025-03 to 2026-11) | backfilled, re-runnable |
| Serving precision, uptime, jurisdiction | OpenRouter public API | **weekly**, automated |
| Second-source price check | LiteLLM vs OpenRouter, compared | weekly |
| GPU purchase price | dated constants — no open feed exists | constant, dated |
| Throughput | fitted to third-party vLLM serving benchmarks | **published** (not measured in-house) |
| Capability tier | editorial 1–4 | **not a benchmark** |

Full provenance — source, method, refresh cadence, confidence class, limitations,
known gaps and upstream credits — is on the **Sources** tab and at
`GET /api/sources`. Both render from the same registry (`client/src/sources.js`),
so the public claim and the machine-readable one cannot drift apart.

- **Fallback:** a bundled dated snapshot (`server/snapshot.json`) so the tool
  never shows a blank. Every result carries a visible **prices-as-of** date.

### Reconstructed price history — and why "~10×/year" is wrong

The tool used to repeat the industry line that inference prices fall ~10×/year.
`server/backfill-history.js` recovers the real series from the price feed's own
git history, and it does not support that claim:

- **Fixed basket** (the same 19 models, 2025-03 → 2026-11): **0.96×/year.**
  Per-model list prices are essentially *flat*. A model you picked 20 months ago
  costs about what it cost then, and several rose.
- **Cheapest available**: $0.100 → $0.050/1M, about **34%/year** — but that fall
  comes entirely from *cheaper new models arriving*, not from existing prices
  dropping. It is not even monotone: the minimum sat at $0.040 for eleven months
  and *rose* to $0.050 when the model holding it left the feed.

Those two rates differ by roughly 9× and mean different things. Which one applies
to you depends on whether you actually re-platform every time something cheaper
ships. Quoting the fast rate while staying on one model overstates the case
against buying hardware — the Sovereign view now makes you pick.

The window **slides**: the series is rebuilt from git each time, so old points
drop off the front and these figures move with it. `GET /api/history` is the
authoritative copy; the paper reads a pinned snapshot
(`server/paper-price-history.json`, 2025-01 → 2026-09) which gives 0.95×/year and
34%/year over the same 20-month span — a ratio of about 7×. Neither reading is
anywhere near 10×/year.

### How models are priced

The same open model is served by a dozen providers at wildly different rates —
Llama 3.3 70B spanned **$0.12–$0.72** input and **$0.20–$2.25** output in one
feed snapshot. Picking any single provider's key silently picks a winner, so:

- Each catalog model is matched against every serving provider in the feed, and
  the **median** becomes the headline price; **min/median/max** are shown.
- Input, output and cache-read rates are carried separately and blended at *your*
  workload's actual in:out ratio — not a hardcoded 75/25.
- **49 of 55** models resolve live this way. The rest have no per-token match
  and keep a curated blended figure **badged `curated`**. Live and curated
  figures are never mixed or presented as equivalent.
- An entry is only ever priced from a feed key for the **same** model. Where the
  feed has moved to a newer generation, the catalog entry is refreshed rather
  than priced off its successor — a 2024 model must not inherit 2026 prices.

### Connectors and refresh cadence

The app reads **committed snapshots**; it never calls a third-party API on the
request path. That keeps it working when an upstream is down or the host has
slept — and it means snapshots refresh on a schedule.

```bash
npm run refresh:openrouter   # weekly — models, providers, per-provider endpoints
npm run refresh:history      # occasional — rebuild the price-history series
```

`.github/workflows/refresh-data.yml` runs the OpenRouter refresh **every Sunday
06:00 UTC**, sanity-checks the result (minimum model/provider/match counts) and
commits it only if something changed. It can also be triggered by hand from the
Actions tab. A stale snapshot still serves — the UI and `/api/openrouter` report
its age rather than hiding it.

Alongside that, the free feeds are **observed daily** into an append-only log that
lives in this repository, so there is a trend to read a year from now:

```bash
npm run observe          # append today's readings to data/observations/
npm run observe:check    # validate the log (also runs in CI)
npm run paper:drift      # has the paper fallen behind the live feeds?
```

The governing rule is that **cadence follows cost**: free sources run on a timer,
and anything that spends money runs only when a human dispatches it. The full
design — what runs when, why rows are change-only, how provenance is recorded, and
the ritual for moving the paper — is in **[docs/data-pipeline.md](docs/data-pipeline.md)**.

Measurements are the one category that cannot be re-derived: they happened once, on a
machine that no longer exists. So every run that spent money is logged with its cost,
its finding and the commits that followed, failures included, in
**[docs/measurement-log.md](docs/measurement-log.md)**. What changed across the
project and why is in **[CHANGELOG.md](CHANGELOG.md)**, including the claims that were
withdrawn or weakened.

**What OpenRouter gives us that LiteLLM doesn't:**

- **Serving precision per provider.** The same model is served at anything from
  fp4 to fp16. You choose a precision for self-hosting, so comparing against an
  API median that blends precisions is not like-for-like — now disclosed.
- **Provider jurisdiction.** Stated headquarters for 92 of 103 providers, which
  is the data the sovereignty argument actually needs.
- **Observed uptime.** On some models providers range from ~45% to 100%. The API
  side of the comparison previously assumed availability.
- **An independent price.** Where the two feeds disagree by more than 1.5×, that
  is flagged on the verdict rather than averaged away. 8 of 37 comparable models
  currently disagree at that threshold.

## Using it

Three ways, in the order most people want them.

**1. Hosted.** [plimsoll.onrender.com](https://plimsoll.onrender.com) — nothing to
install. Free tier, so it sleeps after ~15 minutes idle and takes 30–50 seconds to
wake.

**2. Local**, for reading, testing or changing the calculations:

```bash
npm install
npm test           # ~0.5s, no network, no credentials
npm start          # http://localhost:3001
```

Dev with hot reload, two terminals:

```bash
npm run dev:server   # Express API on :3001
npm run dev:web      # Vite on :5173, proxies /api -> :3001
```

**3. Your own instance**, if you want your own host or your own data cadence.
`render.yaml` is a Blueprint — **New → Blueprint**, point it at your fork, deploy.
A `Dockerfile` is there too, and it runs the test suite during build, so a green
build proves the suite passes on a clean machine from the lockfile alone.

**Serving the app and running the data pipeline are separate.** An instance serves
fine without ever refreshing a feed, and nothing about deploying it can spend money:
the paid benchmark is `workflow_dispatch` only, needs a key you supplied, and needs
an explicit `--yes`. The server contains no code path that can rent hardware.

Every environment variable is optional. The calculator, the tests and every table in
the paper run from committed snapshots with no network at all.

→ **[`docs/interfaces.md`](docs/interfaces.md)** for what this drives and every
surface it reaches you through — web app, shareable artefacts, JSON API, agent skill,
and the research artefacts underneath them all.

→ **[`docs/deployment.md`](docs/deployment.md)** for environment variables, scheduled
jobs, what will and will not run on your copy, the security posture, and how to verify
a deployment computes what the paper claims.

## API (for other agents / programmatic use)

A public, read-only JSON API wraps the same economics engine. No auth, CORS open.
See [`SKILL.md`](./SKILL.md) for the agent-facing skill definition (also served at `/SKILL.md`).

- `GET /api` — self-describing endpoint index
- `GET /api/decide?model=…` — verdict + full TCO for one model. Workload either as
  `dailyRequests`+`avgTokensIn`+`avgTokensOut`+`peakiness`, or as
  `peakTokPerMin`+`dutyPct`+`outputShare`. Plus `cacheHitPct`, `batchPct`,
  `mode=auto`, `sovereign`.
- `GET /api/compare?limit=10&…` — verdict + $/1M across the first N models
- `GET /api/models` — open-model catalog with dimensions (size, context, license, modality, cutoff) and live in/out pricing with provider spread
- `GET /api/frontier` — frontier closed-model prices (GPT / Claude / Gemini) from the feed
- `GET /api/history` — `derived` price history: fixed-basket vs cheapest-available decline rates
- `GET /api/sources` — full provenance for every data layer, plus known gaps and credits
- `GET /api/openrouter` — connector freshness, provider jurisdictions, and which models are served at more than one precision
- `GET /api/gpus` — GPU catalog with **live** rental prices (min/median/max) and dated capex
- `GET /api/providers` · `GET /api/precisions` · `GET /api/prices`

```bash
# by traffic, with a 50% prompt-cache hit rate
curl "http://localhost:3001/api/decide?model=llama-70b&dailyRequests=200000&avgTokensIn=2000&avgTokensOut=500&cacheHitPct=50"

# the original peak/duty form still works unchanged
curl "http://localhost:3001/api/decide?model=llama-70b&dutyPct=85&mode=auto"
```

## Caveats (also shown in the UI)

Per-model prices are stickier than the folklore suggests (see the measured history
above) — but the cheapest *available* option does move fast, so check the as-of date.
Throughput is fitted to third-party vLLM benchmarks at batch 256 — it has no batch-size or context-length term; caching is modelled simply (input tokens only,
no write-premium or TTL); batch is a flat 50%.
GPU rental is live but sampled from a community/spot marketplace, so enterprise
contracts cost more — the full spread is shown. GPU purchase price, throughput and
the capability tier remain estimates and are labelled as such wherever they appear.
Every number traces to an input, a dated feed, or an explicitly-flagged constant.
Not financial advice.
