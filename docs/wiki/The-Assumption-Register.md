# The Assumption Register

Everything in this project is computed. Most of it traces to a dated feed; some of it
traces to a **judgement**. This page lists the judgements.

Every entry is extracted from something the code or the paper already asserts —
nothing here is manufactured for the sake of a tidy list. Where an assumption is
load-bearing but thinly evidenced, that is said plainly, because that is rigour
rather than weakness.

**How to read the grades.** `measured` means **we** ran the experiment, on hardware we
rented, and published the artefact — nothing earns it by being fetched. `observed`
means fetched from a dated feed, pointing at an exact record: we read what someone
published, we did not measure it. `derived` means computed by us from a feed, with the
method published. `published` means a real figure from a named third party, not
machine-fetched. `estimate` means our own judgement, and is the weakest class.

Current spread across the fifteen data layers: **0 measured, 4 observed, 3 derived,
6 published, 2 estimate**. Those are the counts `GET /api/sources` returns; if this
line disagrees with it, the endpoint is right.

**Nothing is `measured`, and that is the honest number.** This paragraph previously
read "5 measured, 9 published, 4 derived, 4 estimate" — four grades summing to 22
across fourteen layers, naming a grade nothing holds, on a definition of `measured`
that meant "fetched from a feed" before that definition was retired as untrue. The
two throughput runs that exist are a 0.6B model on uncatalogued cards by one
operator, so they are not independently reproduced and the layer stays `published`.

---

## A-1 · Per-stream decode rate — 30 tokens/second

**The most load-bearing assumption in the project, and it is an assumption.**

Concurrency is derived from arrival rate and an assumed per-stream decode rate of 30
tok/s. Concurrency is *strictly proportional to its inverse*, so halving the rate
moves cost by roughly **22%** and replica VRAM by about **a third**.

An earlier draft claimed the error was partially self-cancelling. **That claim is
withdrawn.** It is not self-cancelling, and the correction is recorded in §10 rather
than quietly fixed.

**Grade:** `estimate`. **What would settle it:** a measured TTFT/ITL curve — the two
GPU sweeps in `data/benchmarks/` record inter-token latency and begin to constrain it.

## A-2 · What tensor parallelism does to latency

§6 makes a claim about what adding GPUs buys you, and states it as a *modelling
assumption, not a measurement*. Every multi-GPU figure flows through it.

(The exact wording is deliberately paraphrased here. §6 narrowed its original
phrasing, and `test/paper-consistency.test.js` fails anywhere the withdrawn version
survives — including this page, which is how it was caught. Adding an exemption
would defeat the test; paraphrasing is the correct response.)

Both measurements held so far are single-GPU, so neither tests it. `ingest-benchmarks.mjs`
says so explicitly rather than letting a one-degree sweep look like a confirmation:
*"only tp=1 was swept, so this run CANNOT speak to §6 either way."*

**Grade:** assumption. **What would settle it:** a sweep across two or more
tensor-parallel degrees on identical cards, with the interconnect recorded — NVLink
and PCIe answer different questions. [Issue #35](https://github.com/openplimsoll/plimsoll/issues/35), roughly $2–6.

## A-3 · Throughput is fitted, not measured

Ten of eleven anchors come from one third-party benchmark run. The model has **no
batch-size term and no GPU-count term**. An independent costing implies the level is
roughly **4× optimistic**.

Two in-house sweeps now exist and show throughput spanning **11.0×** between
concurrency 1 and 32 on one GPU — a first number on the gap. They do not close it:
a 0.6B model on cards outside the catalogue, by one operator, so they are not anchors
the cost model can use.

**Grade:** `published`, deliberately not `measured`. Writing a measurement into the
paper is not the same as earning the grade.

## A-4 · KV-cache architecture for 39 of 55 models

KV is computed rather than assumed, which is an improvement — but the attention
parameters behind it are `published` for **16 of 55** models and estimated for the
remaining 39. They now drive fleet size directly, so an error there is no longer cosmetic.

**Grade:** `published` for 16, `estimate` for 39. (The `KV_ARCH` table has 18 rows, two of which — the DeepSeek pair — carry their own `estimate` basis, so counting rows would report 18 published and overstate the evidence. Count grades, not rows; an earlier version of this line counted rows and said 17.) **What would settle it:** one model
card, four numbers, one citation, per model. [Issue #9](https://github.com/openplimsoll/plimsoll/issues/9) — the highest-value contribution requiring no knowledge of the codebase.

## A-4b · A replica holds an even share of the fleet's concurrency

Concurrency is derived once, for the whole deployment (A-1). A fleet of `ρ` replicas
sizes each one's KV cache for `⌈N/ρ⌉` requests — its share, evenly divided. **Real
routing does not divide evenly.** Hash or least-loaded balancing skews, cache-aware
routing skews *deliberately* by sending a conversation back to the replica holding its
prefix (A-8 notes the same mechanism from the other side), and a replica receiving more
than its share needs more memory than this grants it. No headroom is added for that.

This entry exists because the previous assumption was worse and unstated: every replica
was sized for the **entire** fleet's concurrency, and the fleet then bought one such
replica per replica. It survived because it is identically zero at one replica, which
is five of the six rows in §5.1 and every row in §5's Table 1. The sixth cost twenty
GPUs where twelve serve the traffic, and the correction is recorded in §5.1 and §10
rather than quietly applied.

Two further things this sizing does not do. It does not enforce that a replica can
actually *decode* the streams it holds memory for — the bound is `τ/P` streams, it is
not imposed, and the catalogue's worst case sits at 99.6% of it, so the margin is real
but thin. And it assumes replicas are interchangeable: no spare, no draining replica,
no partial rollout holding two model versions at once.

**Grade:** `estimate`. **What would settle it:** a measured arrival-to-replica
distribution from a real load balancer — a p95:mean ratio of requests per replica is
enough to turn the even split into a sized headroom factor.

## A-5 · Facilities and staffing defaults are single global figures

`kwhCost: 0.12`, `pue: 1.3`, `overheadPct: 15`, `personnelMonthly: 3000`,
`spacePerKwMonth: 150`, `amortMonths: 36`.

Editable in the UI, which is why this is not a correctness bug. But $0.12/kWh is
roughly the US average and roughly **half** the German industrial rate, and
electricity is first-order at high duty.

Two of the six — `kwhCost` and `spacePerKwMonth` — trace to the regional benchmarks in
`regionalCosts.js`, though the shipped defaults are not themselves presets: $150/kW·month
is below every region in that table. The other four had **no row in the source registry
at all** until the `ops-labour` layer was added; the page titled "where every number
comes from" was silent about the largest single term in the verdict, which is worse
than grading it wrongly.

**Grade:** `estimate`. **What would settle it:** cited regional tariff data for the
facilities figures; for staffing, a published operations-cost figure from anyone
actually running a fleet. [Issue #25](https://github.com/openplimsoll/plimsoll/issues/25),
[Issue #58](https://github.com/openplimsoll/plimsoll/issues/58).

## A-6 · The capability tier is editorial

Which model counts as `frontier` versus `mid` versus `cheap` is a judgement, and it
is the input the model shortlist rests on. It is one of two `estimate` rows in the
provenance table, the other being the operations-labour block in A-5.

**Grade:** `estimate`. **What would settle it:** a cited public leaderboard, an
in-house eval suite, or removing the dependency entirely — letting the user state
which models they consider interchangeable, since in practice they have already
decided. [Issue #39](https://github.com/openplimsoll/plimsoll/issues/39).

## A-7 · No redundancy is provisioned

The default fleet is sized exactly to peak with nothing held back for a failed node.
At roughly **one interruption per 50,000 GPU-hours**, an eight-GPU node-year exceeds
that threshold — so any deployment with an availability target needs a spare the
default does not buy. Turning redundancy on roughly doubles the hardware line.

**Grade:** stated limitation. Every self-host figure is a lower bound on this axis.

## A-8 · The ledger is one-sided in favour of renting

Offline batch scheduling is absent on the self-host side, while the API side receives
batch discounts. Prefix reuse is no longer part of this imbalance: §5.1 credits it to
both sides at one figure, which is very likely generous to the self-hoster, and
Table 1 credits it to neither. Published list prices only —
negotiated rates, committed-use discounts and free tiers are excluded, **all three
favouring the buyer.**

**Grade:** stated limitation, and it cuts against the project's own thesis. Recorded
because a bias that favours the conclusion you did not reach is the one worth
disclosing loudest.

## A-9 · Prefill/decode disaggregation is not modelled

Standard in vLLM, SGLang and TensorRT-LLM. The tool models the phase *asymmetry* as a
single assumed scalar but not the *architecture*, and disaggregation changes the
achievable frontier rather than merely the accounting.

**Bounded, unusually.** A practitioner text advises reaching for it only above roughly
100M–1B tokens/day on models ≥100B parameters with prefill-heavy traffic. Inside that
regime the model is silent about a technique that would change the answer; outside it,
omitting it is correct.

**Grade:** stated limitation with a cited bound. [Issue #37](https://github.com/openplimsoll/plimsoll/issues/37).

## A-10 · There is no latency objective

The tool measures throughput and has **no TTFT or inter-token-latency term at all**,
so it cannot distinguish a fleet meeting its objectives from one missing them at the
same token rate. Goodput is the measure a modern scheduler optimises.

The measurements now price the trade-off directly: 11× the throughput cost roughly
**6× the time to first token**, with p99 degrading faster than the median.

**Grade:** stated gap. [Issue #38](https://github.com/openplimsoll/plimsoll/issues/38).

## A-13 · The published configuration does not exercise the weakest layer

Not an assumption but a property of the ones above, and it belongs here because it
changes how much A-3 should worry a reader.

A fleet is `replicas × GPUs per replica`. VRAM fit sets the second factor; the fitted
throughput model of A-3 sets the first. At the configuration the paper publishes —
Llama 3.3 70B at fp8, **1,024 tokens of context and 256 concurrent requests across
the fleet**, which is the serving context behind every row of Table 1 —
**every row of Table 1 runs a single replica**. The fleet is exactly its VRAM floor,
and the regime changes at **230,543 requests a day**, 1.15× the published volume.
The boundary is as much a figure about that context and that concurrency as about
throughput: both set the VRAM floor, so a reader serving longer contexts or more
streams is not reading their own boundary off this entry.

The consequence runs one way. A fleet on its VRAM floor cannot shrink, so a
throughput model that *understates* the hardware costs nothing, and one that
*overstates* it has **15.3%** of headroom before a second replica appears. The
directions this project already suspects — the ~4× optimism in A-3, the batch-size
gap — are therefore the directions in which the published numbers understate the
paper's own argument. Above the boundary the ordering inverts and throughput sets
the whole fleet in both directions.

Crossing the boundary costs **one GPU, not a doubling**: `1×3` becomes `2×2`, because
the 256 requests are the fleet's and two replicas hold 128 each, so each replica
fits in two cards rather than three. The doubling intuition is what A-4b's
correction removed from the model — a second replica is not a second copy of the
KV cache — and this entry would have reported it if it had been written a commit
earlier.

**Grade:** `derived` — arithmetic on the model, regenerated as Table 9 by
`npm run paper:figures` and asserted in `test/hwcalc.test.js`. **It does not improve
A-3's grade, and must not be read as doing so.** A layer whose error is bounded in one
regime is still fitted to ten of eleven anchors from one third-party run; this says
where that matters, not that it has stopped mattering. **What would settle the
remaining half:** the throughput experiment A-3 already asks for, which is also the
only way to know whether 15.3% of headroom is enough.

---

## Two meta-assumptions

**A-11 · Prices move faster than this document.** Inference cost has fallen roughly
10×/year. Every figure carries an as-of date for that reason, and the paper's feeds
are *pinned* so its published numbers stay reproducible — which means they go stale by
design. A weekly job measures the gap and files it as an issue rather than silently
fixing it.

**A-12 · One maintainer.** Named in `GOVERNANCE.md` as the project's largest
structural risk rather than hidden. It is also the binding constraint on every other
goal, including a neutral foundation home.

---

## What this register is for

An assumption that is written down can be argued with, tested, or priced. One that
lives in a constant nobody has read is a liability that looks like a fact.

If you find an assumption operating here that is **not** on this page, that is a bug
in this page — please open an issue.
