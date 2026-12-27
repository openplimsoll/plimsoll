# Methodology

How every number in plimsoll is produced, where it comes from, and how far it can
be trusted. This is generated from the running model by `npm run docs:methodology`,
so it cannot drift from the code it describes.

Companion to the paper, [*From Free Weights to Reliable Tokens*](https://doi.org/10.5281/zenodo.24516237),
whose appendices A and B cover the same ground in argument form.

---

## 1. The confidence scale

Every input carries one of 5 grades. The grade records **where a number came
from**, not how much to trust it — a feed reading can be more reliable than a noisy
single experiment. It is not decoration: it is the difference between a figure you
can cite and one you can only consider.

| Grade | Meaning | Count |
|---|---|---|
| `measured` | We ran the experiment ourselves on hardware we rented, and published the artefact. Reserved for that — nothing earns it by being fetched. | 0 |
| `observed` | Fetched from a dated feed — we can point at the exact record. We did not measure the underlying thing; we read what someone published. | 5 |
| `derived` | Computed by us from a dated feed; the method is published above. | 3 |
| `published` | A real figure from a named third party, but not machine-fetched. | 6 |
| `estimate` | Our own judgement. The weakest class — never present it as fact. | 2 |

**The rule enforced throughout.** Layers marked `estimate` are our own judgement and are flagged wherever they appear. Do not present them as measurements.

**2 of 16 layers are `estimate`s.** Anything resting on them should be
read as directional. The live machine-readable form of this table is at
[`GET /api/sources`](https://plimsoll.onrender.com/api/sources).

---

## 2. The 16 data layers

| # | Layer | Source | Grade | Refresh | Principal limitation |
|---|---|---|---|---|---|
| 1 | Model API prices | LiteLLM — model_prices_and_context_window.json | `observed` | every 6 hours | Published list prices only — excludes negotiated enterprise rates, committed-use discounts and free tiers. |
| 2 | Provider price spread | Derived from the LiteLLM feed | `derived` | every 6 hours | Hyperscaler managed offerings are excluded from the open-model sample — they publish one price per region, which would swamp the median. |
| 3 | GPU rental prices | Vast.ai public marketplace API | `observed` | every 6 hours | Community/spot capacity — the median sits BELOW contracted neocloud and hyperscaler pricing for the same card. Use the upper end of the spread if you are buying enterprise capacity. |
| 4 | Price history & decline rate | Git history of the LiteLLM price file | `derived` | on demand (backfill script) | Some matchers span model generations, so a few individual series compare successive releases rather than one frozen model. The fixed basket is the reliable signal, not any single row. |
| 5 | Serving precision, uptime & jurisdiction | OpenRouter public API | `observed` | weekly (automated) | Throughput and latency are served only to authenticated callers; they are present when the snapshot was refreshed with an API key. They are measured on multi-tenant gateway traffic at an unknown batch size and context length, so they describe how fast the API side is — they are NOT a like-for-like substitute for a self-host throughput estimate. Uptime is as observed through their gateway, not a provider SLA. |
| 6 | Second-source price agreement | LiteLLM feed vs OpenRouter, compared by us | `derived` | weekly (bounded by the OpenRouter snapshot) | The two feeds sample different provider sets, so some disagreement is expected. A large gap means the price is uncertain — not that one feed is wrong. |
| 7 | GPU purchase price & node cost | Vendor and reseller street pricing | `published` | manual, dated | Purchase prices vary hugely by volume, region and vendor relationship. Node cost is an allocation, not a quote. The term that capex is spread over is NOT part of this layer — street pricing says nothing about amortisation, so `amortMonths` is graded under Operations labour & own-fleet defaults instead. |
| 8 | Model specifications | Model cards, provider documentation and release announcements | `published` | manual, per catalog review | A hand-maintained table goes stale between reviews. Knowledge cutoffs in particular are often unpublished and are best-effort. |
| 9 | Serving throughput (tokens/sec) | Published vLLM / SGLang serving benchmarks | `published` | manual, dated | These are benchmarks someone else ran, not measurements we made — and throughput swings ~100x across batch sizes, so they assume a throughput-optimised configuration at high concurrency. Very large MoE models needing many GPUs purely to hold expert weights (DeepSeek V3) run far slower than this predicts; that case is flagged rather than fitted, on a single data point. |
| 10 | Capability tier | Editorial, informed by public benchmark reporting | `estimate` | manual, dated | NOT A BENCHMARK SCORE, and one of the two layers here with no dated feed behind it — the other being Operations labour & own-fleet defaults. The industry reference (Artificial Analysis Intelligence Index) is not openly redistributable, and the open HuggingFace leaderboard is archived and covers no closed models — so nothing available ranks this catalog end to end. Treat a one-tier gap as noise. |
| 11 | Data-control options (ZDR, dedicated, in-region) | Provider policies and documentation | `published` | manual, dated | ZDR terms differ materially between providers, and between self-serve and negotiated agreements. This is a map of the options, not a compliance opinion — read the policy for the provider you would actually use. |
| 12 | Regional power & colocation costs | IEA Electricity 2025; CBRE / CPG 2025; Cushman & Wakefield India H1 2025 | `published` | manual, dated | Electricity benchmarks represent large industrial customers, not every local tariff. Colocation values are market asking-rent benchmarks; derived midpoints are not direct quotes. The shipped defaults are not themselves presets: $0.12/kWh and $150/kW·month sit outside the regional table (US colocation is $200, Paris $167.5, Chennai $91.8), so a reader who never picks a region is priced on a round number rather than on a benchmark. |
| 13 | US industrial electricity (live EIA feed) | US Energy Information Administration (EIA) Open Data API | `observed` | every 6 hours | US industrial-sector observation only. It is not a Chennai, India or global tariff, and does not replace the published regional benchmarks. |
| 14 | Operations labour & own-fleet defaults | None. Our own defaults, chosen by us. | `estimate` | manual, dated | ASSUMED, NOT MEASURED, and load-bearing. docs/architecture.md §7 records staffing as roughly 86% of the headline self-host-versus-API gap (#58); at this calculator’s own defaults it is nearer 2% of the self-host bill. Both can be true — they are different workloads — and that spread is the point: the term that can carry the verdict is the one with no evidence behind it. `amortMonths: 36` is a financing assumption wearing a technical label, and no cost of capital is modelled, so a dollar in month 36 counts as a dollar today. Put your own numbers in. |
| 15 | Routing split defaults | Published routing research (RouteLLM and successors) | `published` | manual, dated | Directional defaults, not a measurement of YOUR traffic. Reported hard-shares span roughly 14–40% depending on task and router. Routing cost itself is not modelled at all. |
| 16 | Cache & batch discounts | Provider published rates (via the LiteLLM feed) + provider documentation | `observed` | every 6 hours | Cache modelling is simple: input tokens only, no cache-WRITE premium and no TTL expiry. Real savings depend on how much of your prompt is genuinely reused. |

### Declared gaps

Things the tool does **not** know, stated so nobody infers them:

- **Measured throughput** — Nobody publishes self-host tokens/sec per GPU as an open feed. Artificial Analysis measures per-provider API speed; APXML models memory bandwidth. Closing this means benchmarking on real hardware — the single biggest quality gap in this tool.
- **A benchmark-backed capability score** — Would require licensing Artificial Analysis, or running a fixed eval suite in-house for every model in the catalog.
- **Enterprise and contracted GPU pricing** — The live rental feed is a community marketplace. Contracted neocloud and hyperscaler rates are not openly published, so the upper end of the spread is the best proxy we can show.
- **Your actual traffic** — Every workload figure is something you typed. Importing real usage from a gateway or observability tool (LiteLLM, Helicone, Langfuse) would ground the whole calculation — and no planning tool in this space does it yet.
- **Regional cost variation** — Electricity, colocation and salary defaults are single global figures. They are editable, but they are not localised.

---

## 3. Pinned feed state

The calculator reads live feeds; the **paper** reads pinned snapshots, so its
published figures stay reproducible while the live tool moves. Re-pinned
deliberately with `npm run refresh:paper`, never automatically.

| Snapshot | As of | Size |
|---|---|---|
| `server/paper-prices.json` | 2026-10-01 | 3253 price keys |
| `server/paper-gpu-prices.json` | 2026-10-01 | 6 GPU families |
| `server/paper-openrouter.json` | 2026-11-29 | 439 models, 124 providers |
| `server/price-history.json` | 2026-12-02 | 21 points, 2025-03-13 → 2026-11-14 |

---

## 4. Constants that are assumed, not measured

These are the load-bearing assumptions. Each is a number somebody chose, and each
is flagged in the code where it is defined.

### 4.1 Replica memory

```
VRAM = weights + KV + workspace + collective buffers + fragmentation
KV   = 2 × layers × kv_heads × head_dim × bytes × context × concurrency
```

Weights and KV are arithmetic on published architecture parameters. The remaining
three terms are **assumed fractions of weight size**:

| Term | Value | Basis |
|---|---|---|
| Workspace | 8% | `assumption` |
| Collective buffers | 4% | `assumption`, charged only at tensor-parallel degree > 1 |
| Fragmentation | 7% | `assumption`, excludes KV |

Workspace, collective buffers and fragmentation are assumed fractions, not measured. Collectives are charged only at tensor-parallel degree > 1, since a single-card replica runs none. Fragmentation excludes KV, because paged allocation exists to remove exactly that waste.

These three decide whether a model fits one card, which decides fleet size, which
decides cost. The paper's §8 works through a case — gpt-oss-120b — where they alone
move the answer, and an independent costing served it on a single card where this
tool will not.

### 4.2 KV-cache architecture

Attention parameters are `published` for **16 of 55** catalogue models and
estimated for the remaining 39. Because KV now drives fleet size directly, an error here is
not cosmetic. The list of models still needing them is
[`docs/kv-architecture-wanted.md`](docs/kv-architecture-wanted.md) — the cheapest
useful contribution anyone can make.

### 4.3 Workload derivation

| Quantity | Rule | Basis |
|---|---|---|
| Duty cycle | `duty = 1 / peak-to-average ratio` | exact identity |
| Per-stream decode | 30 tokens/second | `assumption` — concurrency is strictly proportional to its inverse |
| Prefill discount | prefill counted at 1/10 of a decode token | `assumption` — a single scalar, not a disaggregation model |

Halving the assumed decode rate moves cost by roughly 22% and replica VRAM by about
a third. It is load-bearing, not robust.

### 4.4 Throughput — the weakest layer

**Confidence: `published`.** Third-party published benchmarks (vLLM/SGLang, batch 256, 512/512), not measurements we ran.

Throughput swings roughly 100x across batch sizes on identical hardware. These figures assume a throughput-optimised serving configuration at high concurrency — which is itself a demand-density assumption, not a hardware property. At low concurrency you will not reach these numbers.

Precision speedups, fitted from one controlled same-hardware series:

| Precision | Multiplier |
|---|---|
| fp16 | 1.0× |
| fp8 | 2.0× |
| int4 | 3.0× |

**There is no GPU-count term and no batch-size term.** The model assumes tensor
parallelism buys capacity rather than speed — a modelling assumption the paper
defends in §6 rather than demonstrating. 0 of 11 anchors are measurements
we ran; the rest are third-party.

Anchor sources:

- `spheron-2026` — Spheron GPU cost-per-token benchmark (2026). vLLM, continuous batching, 256 concurrent requests, 512 in / 512 out
- `cerebrium-2026` — Cerebrium — vLLM vs SGLang vs TensorRT-LLM. SGLang, batch 64, 256 in / 512 out

**This is the gap to close.** The harness exists: see
[`docs/benchmark-protocol.md`](docs/benchmark-protocol.md). A full sweep costs
about four dollars of rented hardware, and anyone can run it.

---

## 5. Workload shapes

Cost depends more on the *shape* of a workload than on the model. The six defaults
span the space; they are illustrative, not measurements of anyone's traffic.

| Shape | Context | Prefix reuse | In / out |
|---|---|---|---|
| Interactive chat | 2,000 | 20% | 1000 / 400 |
| RAG / search | 8,000 | 35% | 6000 / 400 |
| Agentic / tool loops | 16,000 | 70% | 12000 / 600 |
| Coding assistant | 12,000 | 50% | 8000 / 1500 |
| Reasoning / long generation | 6,000 | 15% | 1500 / 4000 |
| Batch / offline | 3,000 | 25% | 2000 / 500 |

---

## 6. Reproducing any number

```bash
npm run paper:figures    # every table in the paper, from the pinned snapshots
npm test                 # 31 tests, including a golden transcript of the above
npm start                # the calculator, with every input graded
```

`npm run paper:figures` prints its complete configuration before any table:
workload, duty cycle, GPU price and basis, amortisation, staffing and overhead. Any
discrepancy between a published figure and that script's output is an error, and
should be reported as one.

---

## 7. What this methodology cannot tell you

- **Throughput you will actually get.** It varies ~100× with batch size, and the
  model has no batch term.
- **Whether a price is subsidised.** Marketplace GPU rates reflect community and
  spot supply; some neocloud pricing is likely below cost.
- **Latency.** There is no time-to-first-token or inter-token term anywhere, so
  goodput — the measure a modern scheduler optimises — cannot be computed.
- **Your traffic.** Every workload number is typed in, not observed.

Each of these is a stated gap rather than an oversight, and each is an open issue.

---

## 8. How to challenge an assumption

Every number here is meant to be arguable. The project has been corrected by readers
several times, and each correction is in git.

**If you think a constant is wrong**, open an issue with the number, what you believe
it should be, and how you know. "We run this in production and see X" is a complete
argument — you do not need a benchmark harness to be taken seriously.

**If you can measure it**, that settles it. `npm run bench:validate` checks a
submission; [`data/benchmarks/README.md`](data/benchmarks/README.md) explains how to
submit one. A single GPU is enough to close the missing batch-size term.

**If you want to change the model itself**, the test suite is built for exactly this
moment: `npm test` runs a golden transcript of every published figure, so a change
to a constant tells you which numbers in the paper it moves. Accept them deliberately
with `npm run test:update` and say in the pull request which moved and why.

**What will not be accepted** is an unsourced constant. If a number cannot say where
it came from, it is an estimate, and it has to be labelled one — that rule is the
only reason anything else here is trustworthy.

The assumptions most worth attacking, in order: the three VRAM fractions in §4.1,
because they decide whether a model fits one card; the 30 tokens/second decode rate
in §4.3, because concurrency is strictly proportional to its inverse; and the
tensor-parallelism claim in §4.4, because it is an assumption the paper defends
rather than demonstrates.

---

*Generated by `npm run docs:methodology` from the live model. Do not edit by hand.*
