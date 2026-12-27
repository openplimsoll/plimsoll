// THE SOURCE REGISTRY â€” single source of truth for where every number comes from.
//
// Both the Sources tab and GET /api/sources render from this list, so the public
// provenance claim and the machine-readable one cannot drift apart.
//
// Positioning, stated plainly because the tab states it publicly: this tool does
// not generate data. It aggregates public feeds and published figures, and its
// contribution is the *dimensions* â€” turning scattered per-token prices, GPU
// rental rates and hardware specs into a single comparable question. That is a
// presentation wedge, not a data moat, and pretending otherwise would fail the
// standard this page exists to hold everyone else to.
//
// `confidence` records WHERE A NUMBER CAME FROM, not how much to trust it:
//   measured  â€” we ran the experiment ourselves and published the artefact
//   observed  â€” fetched from a dated feed; we can point at the exact record
//   derived   â€” computed by us from a dated feed; method is published here
//   published â€” a real figure from a named third party, but not machine-fetched
//   estimate  â€” our own judgement. The weakest class; never presented as fact.
//
// Note what that means today: NO layer here is graded `measured`. Four of them were,
// until the word was checked against its own definition â€” "fetched from a dated feed"
// is `observed`, and calling it Measured told readers something untrue. The only
// figures anyone here has physically measured are the GPU sweeps in data/benchmarks/,
// and they are not yet anchors this model can use. That gap is the honest state of
// the project, and it is why issues #6 and #35 are pinned.
//
// `covers` names the economics constants a layer accounts for, spelled exactly as
// `ECONOMICS_DEFAULTS` in estimate.js spells them. It exists because this registry
// had FOURTEEN rows and none of them was ops labour: the page titled "where every
// number comes from" did not under-grade the largest single term in the published
// verdict, it did not know the term existed. A missing row is worse than a wrong
// grade, because a wrong grade is at least visible. `uncoveredInputs()` below is
// what test/input-provenance.test.js uses to refuse the next one.

// Dated because an estimate with no date is not reviewable â€” there is nothing to
// say has gone stale.
export const OPS_LABOUR_AS_OF = '2026-12-19'

export const SOURCE_LAYERS = [
  {
    id: 'model-prices',
    layer: 'Model API prices',
    what: 'Per-token input, output and cache-read rates for every model in the catalog.',
    source: 'LiteLLM â€” model_prices_and_context_window.json',
    url: 'https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json',
    how: 'Fetched server-side (no CORS), cached 6h, normalized to $/1M tokens. Falls back to a bundled dated snapshot if the feed is unreachable, and says so.',
    confidence: 'observed',
    refresh: 'every 6 hours',
    limitation: 'Published list prices only â€” excludes negotiated enterprise rates, committed-use discounts and free tiers.',
    usedFor: ['Every API cost figure', 'the frontier comparison', 'the mix planner']
  },
  {
    id: 'provider-spread',
    layer: 'Provider price spread',
    what: 'The min / median / max rate across every provider serving the same open model.',
    source: 'Derived from the LiteLLM feed',
    url: 'https://github.com/BerriAI/litellm',
    how: 'Each catalog model is matched against all serving providers; the median becomes the headline price and the full range is shown. Matched keys are returned in the API so you can check the sample.',
    confidence: 'derived',
    refresh: 'every 6 hours',
    limitation: 'Hyperscaler managed offerings are excluded from the open-model sample â€” they publish one price per region, which would swamp the median.',
    usedFor: ['The spread shown under every verdict', 'price sanity-checking']
  },
  {
    id: 'gpu-rental',
    layer: 'GPU rental prices',
    what: 'Live $/GPU-hour for each card in the hardware catalog, as a min / median / max.',
    source: 'Vast.ai public marketplace API',
    url: 'https://vast.ai/',
    how: 'One query per GPU model for currently-rentable offers; bundle prices are divided by GPU count to give a true per-GPU rate. Cached 6h.',
    confidence: 'observed',
    refresh: 'every 6 hours',
    limitation: 'Community/spot capacity â€” the median sits BELOW contracted neocloud and hyperscaler pricing for the same card. Use the upper end of the spread if you are buying enterprise capacity.',
    usedFor: ['Self-host rental cost', 'the rent-vs-own comparison']
  },
  {
    id: 'price-history',
    layer: 'Price history & decline rate',
    what: '19 monthly observations of the whole price file, and the two decline rates derived from them.',
    source: 'Git history of the LiteLLM price file',
    url: 'https://github.com/BerriAI/litellm/commits/main/model_prices_and_context_window.json',
    how: 'Historical commits are fetched, normalized with the same code path as the live feed, and resolved through the same matcher â€” so a point in the series means the same thing as todayâ€™s number. Re-runnable via server/backfill-history.js.',
    confidence: 'derived',
    refresh: 'on demand (backfill script)',
    limitation: 'Some matchers span model generations, so a few individual series compare successive releases rather than one frozen model. The fixed basket is the reliable signal, not any single row.',
    usedFor: ['The measured decline rate', 'the sovereignty projection', 'replacing the unsupported â€œ~10Ã—/yearâ€ claim']
  },
  {
    id: 'openrouter',
    layer: 'Serving precision, uptime & jurisdiction',
    what: 'Which precision each provider actually serves a model at, their observed uptime, and where they are headquartered.',
    source: 'OpenRouter public API',
    url: 'https://openrouter.ai/docs/api-reference/overview',
    how: 'A weekly batch pulls the model list, the provider list and per-provider endpoint detail into a committed snapshot. The server only ever reads that snapshot, so the site keeps working when OpenRouter is unreachable.',
    confidence: 'observed',
    refresh: 'weekly (automated)',
    limitation: 'Throughput and latency are served only to authenticated callers; they are present when the snapshot was refreshed with an API key. They are measured on multi-tenant gateway traffic at an unknown batch size and context length, so they describe how fast the API side is â€” they are NOT a like-for-like substitute for a self-host throughput estimate. Uptime is as observed through their gateway, not a provider SLA.',
    usedFor: ['Like-for-like precision comparison', 'the second-source price cross-check', 'provider jurisdiction', 'observed API-side throughput and latency']
  },
  {
    id: 'cross-check',
    layer: 'Second-source price agreement',
    what: 'Whether two independent price feeds agree on what a model costs.',
    source: 'LiteLLM feed vs OpenRouter, compared by us',
    url: 'https://openrouter.ai/',
    how: 'Both medians are computed for the same model and the ratio reported. Disagreement beyond 1.5x is flagged in the verdict rather than averaged away.',
    confidence: 'derived',
    refresh: 'weekly (bounded by the OpenRouter snapshot)',
    limitation: 'The two feeds sample different provider sets, so some disagreement is expected. A large gap means the price is uncertain â€” not that one feed is wrong.',
    usedFor: ['Confidence flag on every model price']
  },
  {
    id: 'gpu-capex',
    layer: 'GPU purchase price & node cost',
    what: 'Street purchase price per card, plus the rest of the node attributable per GPU (CPU, RAM, chassis, NIC, storage).',
    source: 'Vendor and reseller street pricing',
    url: 'https://www.cloudzero.com/blog/h100-gpu-cost/',
    how: 'Dated constants, reviewed against public price guides. There is no open feed for hardware purchase prices, so this layer is not live and is labelled as a constant everywhere it appears.',
    confidence: 'published',
    refresh: 'manual, dated',
    limitation: 'Purchase prices vary hugely by volume, region and vendor relationship. Node cost is an allocation, not a quote. The term that capex is spread over is NOT part of this layer â€” street pricing says nothing about amortisation, so `amortMonths` is graded under Operations labour & own-fleet defaults instead.',
    usedFor: ['Owned-hardware capex', 'payback period']
  },
  {
    id: 'model-specs',
    layer: 'Model specifications',
    what: 'Parameter count, MoE active params, context window, licence, release year and knowledge cutoff.',
    source: 'Model cards, provider documentation and release announcements',
    url: 'https://huggingface.co/models',
    how: 'Hand-maintained per model and refreshed against the live feed â€” an entry is only priced from a feed key for the SAME model, so when the feed moves to a newer generation the catalog entry is refreshed rather than priced off its successor.',
    confidence: 'published',
    refresh: 'manual, per catalog review',
    limitation: 'A hand-maintained table goes stale between reviews. Knowledge cutoffs in particular are often unpublished and are best-effort.',
    usedFor: ['VRAM sizing', 'licence warnings', 'the mix plannerâ€™s candidate filter']
  },
  {
    id: 'throughput',
    layer: 'Serving throughput (tokens/sec)',
    what: 'How fast a model serves on a given GPU â€” which sets how many GPUs you need.',
    source: 'Published vLLM / SGLang serving benchmarks',
    url: 'https://www.spheron.network/blog/gpu-cost-per-token-benchmark-llm-inference-2026/',
    how: 'Fitted to third-party benchmarks (vLLM, 256 concurrent requests, 512 in / 512 out) across A100/H100/H200/B200 and 3B-70B active parameters. Scaling factors are derived from that data, not assumed: precision speedups come from a controlled same-hardware series, bandwidth scaling is sub-linear at ~0.75, and tensor parallelism adds NO throughput. Reproduces 9 of 10 benchmarks within 5%.',
    confidence: 'published',
    refresh: 'manual, dated',
    limitation: 'These are benchmarks someone else ran, not measurements we made â€” and throughput swings ~100x across batch sizes, so they assume a throughput-optimised configuration at high concurrency. Very large MoE models needing many GPUs purely to hold expert weights (DeepSeek V3) run far slower than this predicts; that case is flagged rather than fitted, on a single data point.',
    usedFor: ['GPU count', 'self-host $/1M', 'every break-even']
  },
  {
    id: 'capability',
    layer: 'Capability tier',
    what: 'The coarse 1â€“4 bucket used to decide which models clear a quality bar.',
    source: 'Editorial, informed by public benchmark reporting',
    url: 'https://artificialanalysis.ai/',
    how: 'Assigned by hand from published benchmark results and provider positioning.',
    confidence: 'estimate',
    refresh: 'manual, dated',
    limitation: 'NOT A BENCHMARK SCORE, and one of the two layers here with no dated feed behind it â€” the other being Operations labour & own-fleet defaults. The industry reference (Artificial Analysis Intelligence Index) is not openly redistributable, and the open HuggingFace leaderboard is archived and covers no closed models â€” so nothing available ranks this catalog end to end. Treat a one-tier gap as noise.',
    usedFor: ['The mix plannerâ€™s quality bar', 'catalog sorting']
  },
  {
    id: 'data-control',
    layer: 'Data-control options (ZDR, dedicated, in-region)',
    what: 'What each rung of data control gives you, and roughly what it costs relative to the standard per-token price.',
    source: 'Provider policies and documentation',
    url: 'https://openrouter.ai/docs/features/privacy-and-logging',
    how: 'Editorial summary, dated and reviewed. No feed publishes ZDR availability or terms in machine-readable form, so this layer cannot be fetched â€” provider privacy-policy URLs are pulled live from OpenRouter and linked so you can check the actual terms.',
    confidence: 'published',
    refresh: 'manual, dated',
    limitation: 'ZDR terms differ materially between providers, and between self-serve and negotiated agreements. This is a map of the options, not a compliance opinion â€” read the policy for the provider you would actually use.',
    usedFor: ['The walled-garden premium', 'the sovereignty decision']
  },
{
  id: 'operating-costs',
  layer: 'Regional power & colocation costs',
  what: 'Regional electricity prices ($/kWh) and colocation asking rents ($/kWÂ·month) for the United States, Germany, France and India.',
  source: 'IEA Electricity 2025; CBRE / CPG 2025; Cushman & Wakefield India H1 2025',
url: 'https://www.iea.org/data-and-statistics/charts/estimated-final-electricity-price-for-large-industrial-customers-in-energy-intensive-industries-2019-2024',
  how: 'Published regional benchmark sources. Preset values use published figures or range midpoints; users can edit both cost inputs.',
  confidence: 'published',
  refresh: 'manual, dated',
  limitation: 'Electricity benchmarks represent large industrial customers, not every local tariff. Colocation values are market asking-rent benchmarks; derived midpoints are not direct quotes. The shipped defaults are not themselves presets: $0.12/kWh and $150/kWÂ·month sit outside the regional table (US colocation is $200, Paris $167.5, Chennai $91.8), so a reader who never picks a region is priced on a round number rather than on a benchmark.',
  usedFor: ['Owned-hardware electricity cost', 'Owned-hardware colocation cost'],
  covers: ['kwhCost', 'spacePerKwMonth']
},
  {
    id: 'eia-electricity',
    layer: 'US industrial electricity (live EIA feed)',
    what: 'Latest monthly US industrial retail electricity price, normalized to USD/kWh.',
    source: 'US Energy Information Administration (EIA) Open Data API',
    url: 'https://www.eia.gov/opendata/',
    how: 'Fetched server-side from the EIA electricity retail-sales API when EIA_API_KEY is configured; cached for six hours. The API reports the source period separately.',
    confidence: 'observed',
    refresh: 'every 6 hours',
    limitation: 'US industrial-sector observation only. It is not a Chennai, India or global tariff, and does not replace the published regional benchmarks.',
    usedFor: ['Live US industrial electricity reference via GET /api/electricity']
  },
  {    id: 'ops-labour',
    layer: 'Operations labour & own-fleet defaults',
    what: 'What it costs to RUN the stack rather than to buy it: monthly staffing, the overhead percentage added on top, facility PUE, and the term capex is amortised over.',
    // No source exists to link, so this points at the issue tracking the gap rather
    // than at a feed â€” the one row here whose link is an admission, not a citation.
    source: 'None. Our own defaults, chosen by us.',
    url: 'https://github.com/openplimsoll/plimsoll/issues/58',
    how: `Picked by hand, dated ${OPS_LABOUR_AS_OF}, and editable in the Advanced assumptions panel. $3,000/month is one engineer at a round, deliberately conservative rate â€” not a salary survey. 15% overhead, PUE 1.3 and a 36-month term are the same kind of number: defensible, and nothing published them.`,
    confidence: 'estimate',
    refresh: 'manual, dated',
    // The limitation a reader most needs, because this layer decides the answer.
    limitation: 'ASSUMED, NOT MEASURED, and load-bearing. docs/architecture.md Â§7 records staffing as roughly 86% of the headline self-host-versus-API gap (#58); at this calculatorâ€™s own defaults it is nearer 2% of the self-host bill. Both can be true â€” they are different workloads â€” and that spread is the point: the term that can carry the verdict is the one with no evidence behind it. `amortMonths: 36` is a financing assumption wearing a technical label, and no cost of capital is modelled, so a dollar in month 36 counts as a dollar today. Put your own numbers in.',
    usedFor: ['Owned-hardware staffing cost', 'the overhead line on rent AND own', 'facility power draw', 'monthly capex amortisation'],
    covers: ['personnelMonthly', 'overheadPct', 'pue', 'amortMonths']
  },

  {
    id: 'routing',
    layer: 'Routing split defaults',
    what: 'How much of a workload is â€œhardâ€ enough to need the strong tier, per task type.',
    source: 'Published routing research (RouteLLM and successors)',
    url: 'https://github.com/lm-sys/RouteLLM',
    how: 'Starting points for the split slider, chosen from reported production mixes and routing papers.',
    confidence: 'published',
    refresh: 'manual, dated',
    limitation: 'Directional defaults, not a measurement of YOUR traffic. Reported hard-shares span roughly 14â€“40% depending on task and router. Routing cost itself is not modelled at all.',
    usedFor: ['The mix plannerâ€™s default split']
  },
  {
    id: 'discounts',
    layer: 'Cache & batch discounts',
    what: 'Prompt-cache read rates and the batch-API discount.',
    source: 'Provider published rates (via the LiteLLM feed) + provider documentation',
    url: 'https://platform.openai.com/docs/guides/batch',
    how: 'Cache-read prices come from the feed where a provider publishes one; where none exists we assume 10% of the input rate and flag it. Batch is modelled as a flat 50%, the rate the major providers converged on.',
    confidence: 'observed',
    refresh: 'every 6 hours',
    limitation: 'Cache modelling is simple: input tokens only, no cache-WRITE premium and no TTL expiry. Real savings depend on how much of your prompt is genuinely reused.',
    usedFor: ['Effective API rate', 'the discount sliders']
  }
]

// Which economics constants no layer claims. Returned, not asserted, so that the
// test can also check the reverse direction â€” a `covers` entry naming a constant
// that no longer exists is a provenance claim about nothing, and it would let the
// registry look complete while the real constant went ungraded.
//
// Written as a function over its inputs rather than over the module's own two
// exports so the suite can hand it a constant set it controls. A checker that can
// only ever be run against the passing case cannot be shown to fail.
export function uncoveredInputs(defaults, layers) {
  const claimed = new Set(layers.flatMap((l) => l.covers || []))
  const keys = Object.keys(defaults)
  return {
    ungraded: keys.filter((k) => !claimed.has(k)),
    stale: [...claimed].filter((k) => !keys.includes(k))
  }
}

// Things we deliberately do NOT have. Listed publicly because a transparency page
// that only lists strengths is marketing.
export const KNOWN_GAPS = [
    {
    gap: 'Measured throughput',
    detail: 'Nobody publishes self-host tokens/sec per GPU as an open feed. Artificial Analysis measures per-provider API speed; APXML models memory bandwidth. Closing this means benchmarking on real hardware â€” the single biggest quality gap in this tool.'
  },
  {
    gap: 'A benchmark-backed capability score',
    detail: 'Would require licensing Artificial Analysis, or running a fixed eval suite in-house for every model in the catalog.'
  },
  {
    gap: 'Enterprise and contracted GPU pricing',
    detail: 'The live rental feed is a community marketplace. Contracted neocloud and hyperscaler rates are not openly published, so the upper end of the spread is the best proxy we can show.'
  },
  {
    gap: 'Your actual traffic',
    detail: 'Every workload figure is something you typed. Importing real usage from a gateway or observability tool (LiteLLM, Helicone, Langfuse) would ground the whole calculation â€” and no planning tool in this space does it yet.'
  },
  {
    gap: 'Regional cost variation',
    detail: 'Electricity, colocation and salary defaults are single global figures. They are editable, but they are not localised.'
  }
]

// Upstream projects this tool stands on, credited by name.
export const CREDITS = [
  { name: 'LiteLLM', url: 'https://github.com/BerriAI/litellm', for: 'the open price feed this entire tool depends on' },
  { name: 'Vast.ai', url: 'https://vast.ai/', for: 'a public GPU marketplace API with no auth wall' },
  { name: 'Artificial Analysis', url: 'https://artificialanalysis.ai/', for: 'the reference standard for measured model speed and capability' },
  { name: 'gpu_poor / selfhostllm', url: 'https://github.com/RahulSChand/gpu_poor', for: 'the VRAM and throughput heuristics this borrows from' },
  { name: 'RouteLLM', url: 'https://github.com/lm-sys/RouteLLM', for: 'the routing research behind the mix plannerâ€™s defaults' },
  { name: 'simonw/llm-prices', url: 'https://github.com/simonw/llm-prices', for: 'demonstrating that dated price validity ranges matter' }
]

// Evidence type, not reliability. These say where a number CAME FROM; how much to
// trust it is a separate question, and a feed reading can be more trustworthy than a
// noisy single experiment.
//
// `measured` used to mean "fetched from a dated feed", which is what `observed` means
// now. That was a real problem rather than a wording quibble: four layers read
// straight off a JSON feed were labelled Measured, while the only figures anyone here
// has physically measured â€” the GPU sweeps in data/benchmarks/ â€” sat under a layer
// graded `published`, because its anchors are third-party. A reader seeing "Measured"
// on a marketplace price concluded something untrue, and the project's whole claim is
// that its grades mean what they say.
//
// The word `observed` was already used correctly elsewhere in this codebase for
// serving-precision basis, so this aligns the vocabulary rather than inventing one.
export const CONFIDENCE_META = {
  measured: {
    label: 'Measured',
    note: 'We ran the experiment ourselves on hardware we rented, and published the artefact. Reserved for that â€” nothing earns it by being fetched.'
  },
  observed: {
    label: 'Observed',
    note: 'Fetched from a dated feed â€” we can point at the exact record. We did not measure the underlying thing; we read what someone published.'
  },
  derived: { label: 'Derived', note: 'Computed by us from a dated feed; the method is published above.' },
  published: { label: 'Published', note: 'A real figure from a named third party, but not machine-fetched.' },
  estimate: { label: 'Estimate', note: 'Our own judgement. The weakest class â€” never present it as fact.' }
}
