---
name: should-i-self-host
description: Decide whether to self-host an open-weight LLM or rent it from a neocloud API, with live-priced total cost of ownership. Use when a user or agent asks "is it cheaper to self-host model X or use an API?", "what GPUs does model X need?", "what's the break-even for self-hosting?", "how much does it really cost to serve open weights?", or needs self-host-vs-neocloud cost/TCO, break-even, provider price spread, or a model/provider catalog. Returns a verdict plus the underlying numbers.
---

# should-i-self-host

**Thesis:** open weights are not open inference. Publishing weights is not the same as being able to serve them; the serving work — batching, quantisation, kernels, keeping fleets hot — is a separate discipline that open-model discussions rarely price. This API prices it.

A public, read-only JSON API that answers **"which models should I use, and should I self-host any of them?"** It models the core asymmetry: self-host is a **fixed** cost (you provision for peak and pay 24×7), while a neocloud API is **variable** (pay per token, idle is free). The deciding variable is the **duty cycle** — how much of the time your hardware is actually busy.

- **Base URL:** `https://plimsoll.onrender.com`  *(the public deployment — replace with your own if self-deploying)*
- **Auth:** none. **Method:** `GET`. **CORS:** open (`*`).
- **Self-describing index:** `GET /api` returns all endpoints. This file is served at `GET /SKILL.md`.

## When to use this
Call the API instead of guessing whenever the task involves: self-host vs API cost, GPU/VRAM requirements for an open model, break-even analysis, TCO (capex + opex incl. personnel/idle), a data-sovereignty cost premium, or comparing open models/neocloud providers. Do **not** answer these from memory — prices and hardware move fast; this feed is dated.

## Primary endpoint — `GET /api/decide`
Verdict + full TCO for one model at a workload.

State the workload **either** the human way (`dailyRequests` + token sizes) **or** the fleet way
(`peakTokPerMin` + `dutyPct`). Both are exact translations of each other: duty = 1 / peakiness.

| Param | Default | Meaning |
|---|---|---|
| `model` | `llama-70b` | Model id (see `GET /api/models`) |
| `shape` | `chat` | Workload shape: `chat` \| `rag` \| `agentic` \| `coding` \| `reasoning` \| `batch`. **A shape is a whole traffic profile**, not just a context length: it sets `avgTokensIn`, `avgTokensOut` and `peakiness` as well as resident context and prefix reuse. |
| **Workload A — by traffic** | | *preferred; state it the way you know it* |
| `dailyRequests` | — | Requests per day. Presence of this switches to traffic mode. |
| `avgTokensIn` | *the `shape`'s* | Avg input tokens per request (prompt + context). `chat` is 1000, `agentic` 12000. |
| `avgTokensOut` | *the `shape`'s* | Avg output tokens per request. `chat` is 400, `reasoning` 4000. |
| `peakiness` | *the `shape`'s* | Peak-to-average ratio. `1` = flat/batch, `2.5` = business hours, `4` = consumer-spiky. Every shape but `batch` is 2.5; `batch` is 1. |
| **Workload B — by fleet** | | *original params, unchanged* |
| `peakTokPerMin` | `100000` | Peak tokens/min — sizes the self-host fleet |
| `dutyPct` | `30` | % of the time you actually need peak (the key variable) |
| `outputShare` | `0.25` | Output share of tokens — sets how input/output rates blend |
| **API-side discounts** | | |
| `cacheHitPct` | `0` | % of **input** tokens served from prompt cache (priced at the feed's cache-read rate) |
| `batchPct` | `0` | % of traffic via batch API (flat 50% discount) |
| **Hardware** | | |
| `precision` | *observed serving precision for the model* | `fp16` \| `fp8` \| `int4` — omit to get what providers actually serve it at; the response reports `precisionBasis` |
| `gpu` | `h100` | GPU id (see `GET /api/gpus`) |
| `mode` | `auto` | `rent` \| `own` \| `auto` (auto = cheaper of the two) |
| `sovereign` | `false` | Data must stay in-house → self-host is forced, and the response states the premium. Accepts `true`/`1`/`yes`/`y`/`on` and `false`/`0`/`no`/`n`/`off`, case-insensitively; anything else is a `400` naming that set. It used to be read as `false` whatever you wrote, which answered the opposite question — half the fleet, half the capex — under HTTP `200`. |

**The parameter list above is exhaustive, and the API enforces that.** Anything not in
it is a `400`, not a silent default — `?requests=200000` used to be accepted, ignored,
and answered at the `peakTokPerMin` default instead: a fluent verdict against 43.2M
tokens/day when 500M was asked for. Nothing in the response revealed the substitution.
The error names the closest accepted spelling.

Numbers must be finite and in range (`dutyPct` 0–100, `outputShare` 0–1, `peakiness`
1–100). Out of range is a `400` rather than an answer, because above those bounds the
arithmetic still runs and stops meaning anything — `dutyPct=100000` kept a 3-GPU fleet
and served 4.3e12 tokens/month on it.

So: **check the status code, not just for an `error` key.** `400` bodies carry `error`,
`hint`, and the accepted set (`acceptedParams` / `availableModels` / `availableGpus` /
`availablePrecisions` / `accepts`), which is enough to retry without reading this file
again. Only an unreachable upstream feed returns `5xx`.

**Example**
```bash
curl "https://plimsoll.onrender.com/api/decide?model=llama-70b&dailyRequests=200000&avgTokensIn=2000&avgTokensOut=500&peakiness=3&cacheHitPct=50"
```
**Response** (shape — values are illustrative; call the API for live numbers)
```json
{
  "model": { "id": "llama-70b", "label": "Llama 3.3 70B", "params": 70, "license": "Llama", "commercial": true, "cutoff": "Dec 2023" },
  "workload": { "peakTokPerMin": 1041667, "dutyPct": 33.33, "outputShare": 0.2, "monthlyTokens": 15000000000,
                "dailyTokens": 500000000, "statedAs": "requests", "shape": "chat", "cacheHitPct": 50, "batchPct": 0, "precision": "fp8", "gpu": "h100" },
  "verdict": "neocloud",
  "recommendation": "Use a neocloud API — self-host (own, the cheaper basis) would still cost ~2.3× the neocloud bill at 33.33% duty.",
  "sovereign": false,
  "selfHost": { "basis": "own", "gpus": 2, "vramGB": 160, "capexUSD": 74000, "monthlyUSD": 6236.22, "per1MUSD": 0.4157,
                "boundBy": "vram", "boundByNote": "The replica has to fit before it can serve, and one replica already covers peak demand ...",
                "replicas": 1, "gpusPerReplica": 2, "redundantGpus": 0,
                "fleetCeilingPerDay": 1833862863,
                "breakEvenDutyPct": 76.48, "breakEvenDuty": 0.76, "breakEvenTokensPerDay": 1147208258, "breakEvenBeyondFleetCapacity": false, "paybackMonths": null,
                "rent": {"monthlyUSD": 7316.76, "per1MUSD": 0.4878, "gpus": 2},
                "own": {"monthlyUSD": 6236.22, "per1MUSD": 0.4157, "gpus": 2, "monthlyExCapexUSD": 3872.34} },
  "neocloud": {
    "source": "live", "inPer1MUSD": 0.23, "outPer1MUSD": 0.4, "cacheReadPer1MUSD": 0.02,
    "cacheApplied": true, "batchFactor": 1, "splitPricing": true,
    "listPer1MUSD": 0.26, "effectivePer1MUSD": 0.18, "monthlyUSD": 2718, "livePrice": true,
    "providerSpread": { "providers": 13, "inMin": 0.12, "inMax": 0.9, "outMin": 0.2, "outMax": 1.2,
                        "servedBy": ["deepinfra", "groq", "together_ai", "..."] },
    "feedKeys": ["deepinfra/meta-llama/Llama-3.3-70B-Instruct", "..."]
  },
  "frontierAPI": [
    { "id": "claude-opus-5", "label": "Claude Opus 5", "org": "Anthropic", "tier": "frontier",
      "inPer1MUSD": 5, "outPer1MUSD": 25, "effectivePer1MUSD": 6.3, "monthlyUSD": 94500, "vsSelfHost": 1.25 }
  ],
  "pricesAsOf": "2026-07-31",
  "caveats": ["Throughput is a heuristic ...", "Price is the MEDIAN across 13 live provider listings ..."]
}
```
(At neocloud's low per-token prices, the verdict is usually `neocloud` unless duty is very high or the workload is huge; `breakEvenDutyPct: null` means self-host never wins within 0–100% at this workload.)

**`boundBy` says which layer chose `gpus`, and it decides how much the weakest input
matters.** A fleet is `replicas × gpusPerReplica`, and those two come from different
layers: VRAM fit sets the width, the fitted throughput model sets the count. `"vram"`
means one replica that does not fit on one card, `"throughput"` means peak demand needed
more than one replica, `"demand"` means one replica on one card. The distinction is not
cosmetic. On a VRAM floor the fleet cannot shrink, so a throughput model that understates
the hardware changes nothing and one that overstates it costs a whole replica once the
headroom runs out — error is one-sided. Above the floor it passes through in both
directions. Throughput is the least-evidenced input in this project (fitted to ten of
eleven anchors from one third-party run, with no batch-size and no GPU-count term), so an
agent quoting a `"throughput"`-bound fleet should say so. See §6.1 of the paper.

**`fleetCeilingPerDay` is a capacity; `breakEvenTokensPerDay` is a price crossover.** The
first is what the sized fleet can physically deliver in a day — roughly `peakTokPerMin`
sustained for 1,440 minutes, which is the figure above. The second is the daily volume at
which the self-host bill equals the API bill, and it is `null` when that volume is beyond
what the fleet can serve (`breakEvenBeyondFleetCapacity`). They are different quantities;
`/api/budget` used to publish the second where the page shows the first, understating a
fleet by more than 2×.

**`own.monthlyExCapexUSD` is what the fleet costs to RUN.** `own.monthlyUSD` has the
purchase price amortised into it, which is right for a cost per token and wrong beside a
day-one capex charge: `capexUSD + monthlyUSD × months` pays for the hardware twice. Use
`capexUSD` up front plus `monthlyExCapexUSD` per month — which is exactly what
`/api/budget` does.

**Read break-even off `breakEvenDutyPct`, not `breakEvenDuty`.** `breakEvenDutyPct` is on
the same 0–100 scale as the `dutyPct` input, so `workload.dutyPct > selfHost.breakEvenDutyPct`
agrees with `verdict`. `breakEvenDuty` is the original 0–1 fraction; it still ships, and it
sat beside a percent under a name implying the same unit, which made `duty 33 vs break-even
0.47` read as the opposite of the verdict two keys away. Treat it as deprecated.

**Three numbers matter most in the response:**
- `neocloud.providerSpread` — the same open model can cost **5× more** at one provider than another. This spread swamps every other input; quote it, don't hide behind the median.
- `neocloud.source` — `live` (median of real feed listings) or `curated` (no feed match; a directional blended figure with no input/output split). On a `curated` price, **cache savings are silently dropped** — check `neocloud.cacheApplied` rather than assuming your `cacheHitPct` was used — while the **batch discount still applies**, because it multiplies the blended rate. Never present the two sources as equivalent.
- `frontierAPI` — what the same workload costs on GPT/Claude/Gemini. Self-hosting an open model is usually being weighed against *this*, not against the same model on a neocloud.

**Interpreting `verdict`:**
- `neocloud` — pay-per-token is cheaper; recommend the API. (Common at low duty cycle.)
- `self-host` — sustained load high enough that fixed cost wins; `selfHost.basis` says rent or own.
- `self-host-required` — sovereignty forces self-host; `recommendation` states the cost premium.

Always surface `pricesAsOf` and the relevant `caveats` to the user; never present figures as exact.


## Other endpoints
- `GET /api/compare?limit=10&…` — verdict + $/1M for the first N models at one workload (leaderboard style). Accepts any `/api/decide` workload param.
- `GET /api/budget?capitalNow=…&monthlyBudget=…&horizonMonths=36&…` — the inverse question. Which options are actually reachable on that money, which is cheapest over the horizon, and which is cheaper but unaffordable because the cash is needed on day one. Takes every `/api/decide` param. `servesPerDay` is physical capacity for `own`/`rent` and what the budget buys for `api`.
- `GET /api/affordable?monthlyBudget=…&…` — "which model can I afford?" Ranks the **whole** catalogue smallest-first against one budget and one workload. `limit` caps it from the cheap end and sets `truncated`; `unpriceable` counts models that were in scope and could not be priced. `largestAffordable` and `cheapestAffordable` are computed over `considered`, so check `truncated` before quoting them.
- `GET /api/models` — open-model catalog with dimensions: `params`, `active` (MoE), `ctx` (context K), `license` + `commercial`, `modality`, `org`/`country`, `quality` tier, `cutoff` (knowledge cutoff), plus `price` (`in`/`out`/`cacheRead`, `spread`, `keys`, `source`) and `livePrice`. Also returns `priceCoverage` — how many entries are feed-priced vs curated.
- `GET /api/frontier` — frontier closed-model prices (GPT / Claude / Gemini) from the live feed.
- `GET /api/openrouter` — connector snapshot: freshness (weekly cadence), provider jurisdictions (HQ + datacenters), and models served at more than one precision.
- `GET /api/sources` — **full provenance**: every data layer with its source, refresh cadence, confidence class (`measured` / `observed` / `derived` / `published` / `estimate`) and limitations, plus known gaps and upstream credits. Call this when asked where a number came from. There are five classes, not four: `observed` means fetched from a dated feed, and 4 of the 14 layers hold it. Nothing currently holds `measured`.
- `GET /api/history` — `derived` price history from the price feed's own git history. Returns `fixedBasket` (same models over time) and `cheapestAvailable` (includes new entrants). Use this instead of repeating the "~10x/year" figure, which the data does not support.
- `GET /api/gpus` — GPU catalog with **live** rental prices: `rentHr` plus a `rentSpread` of min/median/max across currently-rentable offers, and `rentSource` of `live` or `constant`.
- `GET /api/providers` — neocloud providers (DeepInfra, Together, Fireworks, Groq…) with reference $/1M.
- `GET /api/gpus` — GPU catalog (VRAM, rent $/hr, capex, power).
- `GET /api/precisions` — serving precisions.
- `GET /api/prices` — the dated live LiteLLM pricing feed.

## Guardrails for agents
- **License:** if `model.commercial` is `false`, self-hosting in a product needs a paid license — warn the user before recommending it.
- **Tokenizers differ:** the same text is a different token count per model, so cross-model `$/1M` comparisons are approximate.
- **It's a planner, not a router:** it recommends; it does not route live traffic or provision anything.
- Numbers are **directional** (throughput fitted to third-party benchmarks at one batch size, prices dated). Do not present as precise quotes.
- **Do not repeat "prices fall ~10x/year."** Call `/api/history` and quote what it returns rather than a figure from here: at the time of writing a fixed basket of the same models moved ~0.96x/year over 20 months, and only the *cheapest available* option fell fast (~34%/year), which capturing requires re-platforming. Which rate applies depends on whether the user will switch models. The window slides as the series is rebuilt, so these two numbers move — the endpoint is authoritative, this line is not.
- **GPU rental is community-marketplace pricing.** `rentSpread.median` is below enterprise/contracted rates; quote the spread, not just the median.
- **Check `secondSource` on `/api/decide`.** It compares our LiteLLM price against OpenRouter. If `agrees` is `false`, the two independent feeds disagree materially — say the cost is uncertain rather than quoting a point estimate. If `quantization.mixed` is true, the API median blends different serving precisions, so it is not like-for-like against a self-host precision.
- **Cite provenance, don't assert authority.** This API aggregates public feeds; it does not measure. `/api/sources` grades every layer — quote the confidence class when a number matters.
- **The capability tier is editorial, not measured** (`qualityBasis` on `/api/models`). It is one of two things in the API with no dated feed behind it; the other is the operations-labour block (`/api/sources` → `ops-labour`), which carries the staffing, overhead, PUE and amortisation defaults. Never present it as a benchmark score.

## Human UI
The same engine powers an interactive site (3D self-host-vs-neocloud-over-time view, break-even, sovereignty premium, open-model catalog) at the base URL.
