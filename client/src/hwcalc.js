// Derives, per model on a chosen GPU: VRAM footprint, GPUs needed, capex, monthly
// opex, tokens/min capacity, self-host $/1M, and break-even vs that model's API
// price. Everything here is a pure function of hwdata.js inputs + the settings.

import { GPUS, precisionProfile, kvArchFor, CAPEX_AS_OF } from './hwdata.js'
import { throughputFor } from './throughput.js'

const HOURS_MO = 720
const SECS_MO = 30 * 86400

// Serving context assumed when a caller does not state one. A replica has to hold
// KV for every concurrent request, so concurrency and sequence length are inputs to
// VRAM, not decorations — which is exactly what the old flat 1.3 multiplier hid.
// These defaults match the benchmark configuration the throughput model is fitted
// to (256 concurrent, 512 in / 512 out), so sizing and throughput describe the same
// machine rather than two different ones.
export const DEFAULT_SERVING = { ctxTokens: 1024, concurrency: 256 }

// KV cache bytes per token, per replica.
//   standard attention: 2 (K and V) x layers x kv_heads x head_dim x bytes
//   MLA: one compressed latent per layer, not per head — roughly an order of
//        magnitude smaller, which is the entire point of the architecture.
// KV is held at the serving precision here. Some stacks keep KV at fp8 while
// serving weights lower, or vice versa; that is a refinement, not a correction.
export function kvBytesPerToken(model, precision, opts = {}) {
  const a = kvArchFor(model)
  // KV dtype is NOT the weight dtype. vLLM defaults kv_cache_dtype to the model
  // dtype, so the common 2026 production shape — fp8 weights with bf16 KV — holds
  // two bytes per element while the weights hold one. Tying them together halved KV
  // for every fp8-served model. Callers can state it; the default is the safer
  // assumption of 2 bytes rather than the flattering one.
  const bytes = opts.kvBytes ?? 2

  switch (a.kind) {
    case 'mla':
      // One compressed latent per layer, not per head — the point of the design.
      return a.layers * a.latentDim * bytes
    case 'mha':
      // No grouping: one K and V per attention head.
      return 2 * a.layers * (a.heads ?? a.kvHeads) * a.headDim * bytes
    case 'swa': {
      // Sliding-window layers cap their KV at the window regardless of context, so
      // the effective per-token cost is the full-attention share plus a fraction.
      const full = a.localRatio != null ? 1 - a.localRatio : 0.5
      return 2 * a.layers * a.kvHeads * a.headDim * bytes * full
    }
    case 'hybrid':
      // Only the attention layers hold a growing cache; linear/state layers do not.
      return 2 * (a.attentionLayers ?? a.layers) * a.kvHeads * a.headDim * bytes
    default:
      return 2 * a.layers * a.kvHeads * a.headDim * bytes
  }
}

// VRAM, decomposed. Replaces `weights x 1.3`, which was a constant chosen without
// a source, wrong at this tool's own anchor configuration, and — because it scaled
// with weight bytes — perversely shrank the KV budget when you quantised.
//
// Every term below is either arithmetic or a stated assumption:
//   weights    arithmetic
//   kv         arithmetic, given the architecture and the serving context
//   workspace  ASSUMED 8% of weights — activations, logits and engine scratch
//   comms      ASSUMED 4% of weights — collective buffers for tensor parallelism
//   headroom   ASSUMED 7% of the above — allocator fragmentation
export const VRAM_ASSUMPTIONS = {
  workspaceFrac: 0.08,
  commsFrac: 0.04,          // applied ONLY when a replica spans more than one GPU
  fragmentationFrac: 0.07,  // applied to weights and workspace, NOT to paged KV
  basis: 'assumption',
  note: 'Workspace, collective buffers and fragmentation are assumed fractions, not measured. Collectives are charged only at tensor-parallel degree > 1, since a single-card replica runs none. Fragmentation excludes KV, because paged allocation exists to remove exactly that waste.'
}

// Residual value of owned hardware at the end of the amortisation window.
//
// DEFAULTS TO ZERO, WHICH IS WRONG, AND IS LEFT WRONG ON PURPOSE FOR NOW.
//
// `capex / amortMonths` writes an H100 down to nothing over 36 months. It is not
// worthless at month 36 — there is an active second-hand market, and every
// buy-vs-rent model outside this project carries a resale term. Charging the full
// purchase price overstates the cost of owning on every figure here.
//
// It is also the mirror of a bias already disclosed: no cost of capital is
// modelled, which flatters owning. Two opposite errors that partly cancel are worse
// than either alone, because the total looks reasonable and neither is visible.
//
// So why zero? Because the honest fix changes the paper's published figures, and a
// DOI'd document's numbers must not move because somebody picked a plausible
// percentage on a Friday. Second-hand accelerator prices are volatile and depend on
// generation, condition and timing; any default would be an `estimate` of ours
// dressed as arithmetic.
//
// Zero is therefore the CONSERVATIVE and DISCLOSED position: it understates what
// owning is worth, it is stated here rather than hidden in a division, and callers
// who want to model resale can pass `residualPct`. Adopting a non-zero default is
// tracked in #84 and wants the real-purchase evidence of #77.
export const RESIDUAL_VALUE = {
  pct: 0,
  basis: 'estimate',
  note: 'Owned hardware is amortised to zero, which understates its worth at end of term. Second-hand accelerator prices are real but volatile, so no default is asserted. Pass residualPct to model it.'
}

const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

export function vramBreakdown(model, precision, serving = {}) {
  const { ctxTokens, concurrency, gpuVram } = { ...DEFAULT_SERVING, ...serving }
  // precisionProfile is the same lookup this line used to inline, widened to see
  // WEIGHT_FORMATS — bytes-per-weight read off real files for the quantisation formats
  // people actually download, which run 12% to 42% heavier than `int4`'s nominal 0.5.
  // Unknown ids still fall back to PRECISIONS[0], so nothing that worked changes.
  const prec = precisionProfile(precision)
  const weights = model.params * prec.bytesPerParam            // GB (params in B)
  const kv = (kvBytesPerToken(model, precision, serving) * ctxTokens * concurrency) / 1e9
  const workspace = weights * VRAM_ASSUMPTIONS.workspaceFrac

  // Collective buffers exist to move activations BETWEEN GPUs. A replica on one
  // card runs no collectives and should not be charged for them — 22 catalogue
  // models were paying a tensor-parallel allowance at tensor-parallel degree one,
  // and for gpt-oss-120b that charge is part of what pushed a model designed for a
  // single 80GB card onto two.
  //
  // The dependency is circular (GPU count depends on VRAM depends on GPU count), so
  // it is resolved in two passes: size without collectives, and only add them if the
  // provisional answer is already more than one card.
  const vram = gpuVram || 80
  const frag = VRAM_ASSUMPTIONS.fragmentationFrac
  // Fragmentation applies to weights and workspace, NOT to KV. Paged allocation
  // exists precisely to eliminate KV fragmentation [PagedAttention], which this
  // paper cites as the fix; charging for the waste your own citation removes is
  // not defensible.
  const provisional = (weights + workspace) * (1 + frag) + kv
  const multiGpu = provisional > vram
  const comms = multiGpu ? weights * VRAM_ASSUMPTIONS.commsFrac : 0
  const fragmentation = (weights + workspace + comms) * frag
  const total = weights + kv + workspace + comms + fragmentation

  return {
    weights, kv, workspace, comms, fragmentation, total,
    ctxTokens, concurrency, multiGpu,
    kvBytesPerToken: kvBytesPerToken(model, precision, serving),
    kvShare: total > 0 ? kv / total : 0,
    // What the old model would have said, so the change is auditable rather than silent.
    legacyFlat13: weights * 1.3,
    archBasis: kvArchFor(model).basis
  }
}

// Total VRAM (GB) for one replica at the given serving context.
export function vramNeed(model, precision, serving) {
  return Math.ceil(vramBreakdown(model, precision, serving).total)
}

// GPUs per replica — set by VRAM fit. A model that does not fit cannot run,
// regardless of how much throughput you would like from it.
export function gpusNeeded(model, gpu, precision, serving) {
  return Math.max(1, Math.ceil(vramNeed(model, precision, { ...serving, gpuVram: gpu.vram }) / gpu.vram))
}

// Aggregate serving throughput (tokens/sec) for the fleet.
//
// Now sourced from published benchmarks rather than a step function — see
// throughput.js. The important behavioural change: this NO LONGER multiplies by
// GPU count. Published benchmarks show aggregate throughput scaling far less than
// GPU count, so eight GPUs deliver roughly what one does. Not "measured": the
// anchors are third-party, and the no-GPU-count behaviour is the modelling
// assumption §6 defends rather than a result this project ran (#35).
export function aggTokPerSec(model, gpu, precision, numGpus) {
  return throughputFor({
    activeB: model.active,
    totalB: model.params,
    gpuId: gpu.id,
    precision,
    numGpus
  }).totalTokPerSec
}

// Full economics for one model on one GPU choice.
// Self-host capex = (GPU + rest-of-node incl. system RAM) × GPUs.
// Self-host opex buckets:
//   compute  — GPU rental (rent) OR node capex amortized (own)
//   power    — energy metered at kWh × PUE (own only; rental bundles it)
//   space    — colo/rack rent per provisioned kW (own only; rental bundles it)
//   people   — engineer time to run the serving stack — applies to BOTH rent and
//              own, because you self-manage the stack either way. It is ZERO only
//              on the neocloud-API side, which is the whole point of the compare.
const MIN_MO = 30 * 24 * 60 // 43,200 minutes per month
const MIN_DAY = 1440

// Batch APIs (OpenAI, Anthropic, Gemini) trade latency for a 50% discount. One
// number because all three major providers landed on the same 50%.
const BATCH_DISCOUNT = 0.5
// Where a provider publishes no cache-read rate, assume 10% of the input rate —
// the ratio the providers that DO publish one cluster around. Always flagged as
// an estimate so it never passes for a quoted price.
const CACHE_READ_FALLBACK_RATIO = 0.1

const clampPct = (n) => Math.min(100, Math.max(0, Number(n) || 0))

// Translate a workload stated the way humans state it (requests/day and average
// prompt/response sizes) into the peak-and-duty pair the fleet math needs.
//
// The mapping is exact, not a fudge. If daily tokens are spread over 24h with a
// peak-to-average ratio R:
//   avg tokens/min = dailyTokens / 1440
//   peak           = avg × R
//   duty           = M / (peak × 43200) = 1/R
// So peakiness and duty cycle are the same knob viewed from two ends: a perfectly
// flat batch pipeline (R=1) runs at 100% duty; consumer-spiky traffic (R=4) at 25%.
// Traffic shapes, expressed as peak-to-average ratios. Shared by every view that
// asks for a workload so the vocabulary stays consistent.
export const TRAFFIC_SHAPES = [
  { id: 1, label: 'Flat — batch/offline', hint: 'runs 24×7 at a steady rate' },
  { id: 2.5, label: 'Business hours', hint: 'weekday working-hours peak' },
  { id: 4, label: 'Consumer-spiky', hint: 'sharp evening/launch peaks' }
]


// WORKLOAD SHAPES.
//
// Until v6 this tool answered one workload and generalised from it, which produced
// a single break-even and implied a universality the data does not support. Modern
// workloads differ in the two properties that now drive the answer:
//
//   PREFILL:DECODE RATIO — prefill is compute-bound and processes a prompt in
//   parallel; decode is bandwidth-bound and strictly sequential. A workload that
//   is 95% prompt is a different machine from one that is 80% generation.
//
//   PREFIX REUSE — an agent resending a system prompt and conversation history on
//   every turn is not re-prefilling it if the serving stack keeps the prefix. This
//   is available to a self-hoster (a vLLM/SGLang flag) and previously the tool
//   credited it only to the API side, which was a one-sided ledger.
//
// These six shapes are ILLUSTRATIVE DEFAULTS, not measurements of anyone's traffic.
// They exist so the answer can be stated as a range across realistic workloads
// instead of a point estimate from one. Every field is user-editable.
export const WORKLOAD_SHAPES = [
  { id: 'chat', label: 'Interactive chat', avgIn: 1000, avgOut: 400, ctxTokens: 2000,
    prefixReuse: 0.20, peakiness: 2.5,
    note: 'Short prompts, short replies, human-paced and peaky. Little to reuse between turns beyond a system prompt.' },
  { id: 'rag', label: 'RAG / search', avgIn: 6000, avgOut: 400, ctxTokens: 8000,
    prefixReuse: 0.35, peakiness: 2.5,
    note: 'Large retrieved context per call. The system prompt reuses; the retrieved documents do not.' },
  { id: 'agentic', label: 'Agentic / tool loops', avgIn: 12000, avgOut: 600, ctxTokens: 16000,
    prefixReuse: 0.70, peakiness: 2.5,
    note: 'Long and growing context resent every turn — the workload where prefix reuse matters most, and where ignoring it overstates cost badly.' },
  { id: 'coding', label: 'Coding assistant', avgIn: 8000, avgOut: 1500, ctxTokens: 12000,
    prefixReuse: 0.50, peakiness: 2.5,
    note: 'Large repository context, substantial generation, and latency-sensitive.' },
  { id: 'reasoning', label: 'Reasoning / long generation', avgIn: 1500, avgOut: 4000, ctxTokens: 6000,
    prefixReuse: 0.15, peakiness: 2.5,
    note: 'Decode-dominated. Almost all of the work is sequential, so this is the shape least helped by prefill optimisation.' },
  { id: 'batch', label: 'Batch / offline', avgIn: 2000, avgOut: 500, ctxTokens: 3000,
    prefixReuse: 0.25, peakiness: 1,
    note: 'Latency-tolerant and schedulable, so it runs flat at 100% duty — the only shape where a self-hoster can manufacture the utilisation a provider gets from many tenants.' }
]

// Prefill runs roughly an order of magnitude faster per token than decode: it is
// compute-bound and processes the whole prompt in parallel, where decode is
// bandwidth-bound and emits one token at a time.
//
// ASSUMPTION, not a measurement. Published figures for this ratio vary widely with
// hardware, sequence length and implementation, and this tool has no benchmark of
// its own for it. It is applied as a single scalar, which is why full prefill/decode
// disaggregation — separate pools, separately parallelised — is NOT modelled here
// and is named as a limitation instead.
export const PREFILL_SPEEDUP = { value: 10, basis: 'assumption' }


// Concurrency is not a free parameter — it follows from the arrival rate and how
// long a request occupies a slot. Holding it fixed while varying prompt size (as
// v6 first did) badly overstates KV for long-context workloads: the same token
// volume delivered in 12K-token agentic requests is far FEWER simultaneous
// requests than the same volume delivered in 1K-token chat turns.
//
//   peak requests/min = peak tokens/min / tokens per request
//   residency (min)   = output tokens / per-stream decode rate / 60
//   concurrency       = peak requests/min x residency
//
// PER_STREAM_DECODE is an assumption: the tokens/sec a single user perceives.
// ~30/s is a common interactive target, and it is load-bearing rather than robust.
// Residency divides by it and nothing else in the chain does, so concurrency is
// strictly proportional to 1/P: halve the assumed rate and the slots in flight
// double, cost moves by roughly 22% and replica VRAM by about a third. An earlier
// reading of this constant claimed the error largely took care of itself; §10 and
// Appendix B-3b of the paper withdrew that, and the arithmetic above is why. If one
// assumption in the memory model deserves an argument before the rest, it is this one.
export const PER_STREAM_DECODE = { tokPerSec: 30, basis: 'assumption' }

export function deriveConcurrency({ peakTokPerMin, avgTokensIn, avgTokensOut }) {
  const perRequest = Math.max(1, (avgTokensIn || 0) + (avgTokensOut || 0))
  const peakReqPerMin = peakTokPerMin / perRequest
  const residencyMin = Math.max(0, avgTokensOut || 0) / PER_STREAM_DECODE.tokPerSec / 60
  return Math.max(1, Math.ceil(peakReqPerMin * residencyMin))
}



// THE FOUR KEYS OF SERVING.
//
// Proposed, by analogy with DORA's four keys for delivery. The argument for a small
// comparable set rather than a category label: MTTR outlived every methodology it
// was attached to because it was a number two organisations could compare. "DevOps"
// survived because it named a conflict. Category labels without measures decay into
// job-ad vocabulary within a cycle.
//
// Two of these are computed here. One is an operational fact this tool cannot see.
// One is named and explicitly NOT modelled, which is stated rather than hidden.
//
//   1. TIME TO ADOPT      days from a model's public release to it serving
//                         production traffic. The refresh cycle's headline number
//                         and the closest analogue to DORA's lead time. NOT
//                         computable here — it is a property of an organisation,
//                         not of a workload.
//
//   2. CORRELATION TAX    (1/duty) - 1. Capacity bought and idled per unit
//                         consumed. COMPUTED.
//
//   3. STEP HEADROOM      share of the current fleet step consumed before the next
//                         fit cliff. COMPUTED.
//
//   4. GOODPUT RATIO      share of tokens delivered WITHIN the latency objective.
//                         NOT MODELLED here: this tool has no TTFT or inter-token
//                         latency term, which is a stated limitation. Included
//                         because a set of keys that omits the quality of service
//                         would measure only cost, and cost alone is what got the
//                         field into arguing about hardware.
//
// Reported together they answer four different questions: can we keep up, what does
// single tenancy cost us, how close are we to a cliff, and are we actually serving
// anyone well.
export const FOUR_KEYS = [
  { id: 'timeToAdopt', label: 'Time to adopt', unit: 'days', computed: false,
    question: 'How long from a model shipping to it serving our traffic?',
    why: 'The refresh cycle is where the durable discipline sits. A cadence you cannot sustain is a capability ceiling, not a schedule.',
    good: 'weeks, not quarters' },
  { id: 'correlationTax', label: 'Correlation tax', unit: 'x', computed: true,
    question: 'How much capacity do we buy and idle per unit consumed?',
    why: 'The one layer no amount of engineering closes. Zero only for flat, schedulable work.',
    good: 'below 1x, or a reason why not' },
  { id: 'stepHeadroom', label: 'Step headroom', unit: '% consumed',  computed: true,
    question: 'How close are we to the next fit cliff?',
    why: 'Cost is piecewise constant. Mid-step, growth is free; at the edge it buys a GPU without warning.',
    good: 'known — the failure is not knowing' },
  { id: 'goodputRatio', label: 'Goodput ratio', unit: '%', computed: false,
    question: 'What share of tokens arrive inside our latency objective?',
    why: 'A fleet with higher throughput that misses its objective is worse than a slower one that meets it. Cost without service quality is half a measurement.',
    good: 'stated at all — most teams have no objective to miss' }
]

// CORRELATION TAX.
//
// What single tenancy costs, as a multiple of the capacity you actually consume.
//
// CORRECTED after review found the first definition refuted by the tool's own
// output. It was `(1/duty) - 1`, computed from a three-valued traffic-shape
// dropdown, and it disagreed in DIRECTION with `fleetUtil`, which the same model
// already computes from the sized fleet: batch work scored a perfect 0.00x tax
// while running at 27% fleet utilisation. Two numbers in one tool claiming to
// measure the same thing and contradicting each other is worse than either alone,
// and it was graded `computed` while being arithmetic on an input.
//
// Idle capacity has two independent sources and the old definition saw only one:
//
//   TEMPORAL   you provision for peak and run at duty d          -> (1/d) - 1
//   GRANULAR   GPUs are integers, so a replica is rarely full    -> the ceil() slack
//
// A flat batch pipeline pays no temporal tax and can still waste most of a card.
// The honest total is measured against realised fleet utilisation, which captures
// both, and which the model already produces.
export function correlationTax(fleetUtil) {
  const u = Math.min(1, Math.max(0.0001, Number(fleetUtil) || 0))
  return (1 / u) - 1
}

// The temporal component alone, for when the two need separating. This is the
// quantity the earlier definition reported in full.
export function temporalTax(dutyPct) {
  const d = Math.min(1, Math.max(0.0001, (Number(dutyPct) || 0) / 100))
  return (1 / d) - 1
}

// The provider's side: the share of capacity that pooling saves relative to a
// single tenant at this realised utilisation.
export function tenancyDividend(fleetUtil) {
  const t = correlationTax(fleetUtil)
  return t / (1 + t)
}

// Convert a token mix into the DECODE-EQUIVALENT work a fleet must actually do,
// after prefix reuse and after discounting prefill for being cheaper per token.
export function decodeEquivalentTokens({ inTokens, outTokens, prefixReuse = 0 }) {
  const freshPrefill = Math.max(0, inTokens) * (1 - Math.min(1, Math.max(0, prefixReuse)))
  return outTokens + freshPrefill / PREFILL_SPEEDUP.value
}

export function deriveWorkload({ dailyRequests, avgTokensIn, avgTokensOut, peakiness = 3 }) {
  const perRequest = Math.max(0, avgTokensIn) + Math.max(0, avgTokensOut)
  const dailyTokens = Math.max(0, dailyRequests) * perRequest
  const R = Math.max(1, peakiness)
  const avgTokPerMin = dailyTokens / MIN_DAY
  return {
    dailyTokens,
    perRequest,
    avgTokPerMin,
    peakTokPerMin: avgTokPerMin * R,
    dutyPct: 100 / R,
    outputShare: perRequest > 0 ? Math.max(0, avgTokensOut) / perRequest : 0
  }
}

// What the API side ACTUALLY costs, given real input/output rates plus the two
// discounts every serious team uses and no competitor models: prompt caching
// (priced per the feed's cache_read rate) and batch submission.
//
// Curated models only ever had a single blended figure, so cache/batch modeling
// is skipped for them rather than applied to an invented input/output split.
export function apiPricing(price, { monthlyTokens, outputShare, cacheHitPct = 0, batchPct = 0 }) {
  const share = Math.min(1, Math.max(0, outputShare))
  const outTokens = monthlyTokens * share
  const inTokens = monthlyTokens - outTokens
  const batchFactor = 1 - BATCH_DISCOUNT * (clampPct(batchPct) / 100)

  const hasSplit = price && typeof price.in === 'number' && typeof price.out === 'number'
  if (!hasSplit) {
    const listPer1M = price?.blendedOnly ?? 0
    const monthly = (monthlyTokens / 1e6) * listPer1M * batchFactor
    return {
      monthly, listPer1M,
      effectivePer1M: monthlyTokens > 0 ? monthly / (monthlyTokens / 1e6) : 0,
      cacheApplied: false, cacheReadRate: null, cacheReadIsEstimate: true,
      batchFactor, splitPricing: false
    }
  }

  const hit = clampPct(cacheHitPct) / 100
  const cachedIn = inTokens * hit
  const freshIn = inTokens - cachedIn
  const cacheReadRate = typeof price.cacheRead === 'number'
    ? price.cacheRead
    : price.in * CACHE_READ_FALLBACK_RATIO

  const gross = (freshIn * price.in + cachedIn * cacheReadRate + outTokens * price.out) / 1e6
  const monthly = gross * batchFactor

  return {
    monthly,
    // List price blended at THIS workload's real in:out ratio — not a hardcoded 75/25.
    listPer1M: price.in * (1 - share) + price.out * share,
    effectivePer1M: monthlyTokens > 0 ? monthly / (monthlyTokens / 1e6) : 0,
    cacheApplied: hit > 0,
    cacheReadRate,
    cacheReadIsEstimate: !!price.cacheReadIsEstimate || typeof price.cacheRead !== 'number',
    batchFactor,
    splitPricing: true
  }
}

// GPUs to MEET PEAK demand.
//
// Restructured once the published benchmarks showed aggregate throughput scaling
// far less than GPU count. You scale a serving fleet in two independent directions:
//
//   WIDTH    — GPUs per replica, set by VRAM fit. Splitting a model across more
//              GPUs does make each user's tokens arrive faster, because decode is
//              bandwidth-bound and the weight read is shared (§6, narrowed) — but
//              the replica's AGGREGATE tokens/sec barely moves, so width is not
//              how you serve more traffic.
//   REPLICAS — full copies of the model. THIS is how aggregate throughput scales.
//              Each replica adds its own tokens/sec and its own GPU bill.
//
// The old code grew a single fleet until it was fast enough, which silently assumed
// width bought aggregate throughput. It does not, and modelling it that way
// understated the hardware a real deployment needs.
//
// CONCURRENCY IS A PROPERTY OF THE FLEET, NOT OF EACH REPLICA.
//
// deriveConcurrency() answers "how many requests are in flight across the whole
// deployment at peak". A request is in flight on exactly ONE replica, so its KV
// is held once, by that replica. This code used to divide throughput across
// replicas while charging every replica the FULL fleet concurrency, then
// multiply the two together — so a two-replica fleet provisioned KV for twice
// the requests that ever exist. The over-provisioning was proportional to the
// replica count, and since replicas grow with demand, total GPUs grew with
// demand squared.
//
// What a replica holds is the share routed to it: ceil(fleet concurrency /
// replicas). That is a perfect-balance assumption — real load balancers skew,
// and a replica that receives more than its share needs more KV than this gives
// it. Stated here rather than modelled, and recorded in the assumption register.
//
// The sizing is a fixed point — GPUs per replica depends on how many requests a
// replica holds, which depends on the replica count, which depends on how fast a
// replica is. Today it settles after one step, because throughputFor() carries no
// GPU-count term (that is §6's finding), so replicaTokMin does not move when the
// replica is resized. It is written as a fixed point anyway so that it stays
// correct if throughput ever gains such a term.
//
// The walk is capped, and a cap has to err in SOME direction. It errs HIGH. If
// the passes run out while the last sizing still asks for more replicas than it
// was sized at, the fleet is DEPLOYED at that larger, asked-for count rather than
// at the smaller count it was sized at. Both of the resulting errors then point
// the same way: each replica was sized to hold ceil(C/sized) requests, which is
// MORE than the ceil(C/deployed) it would actually be routed, and the deployed
// count covers peak demand by the definition of `needed`. Erring the other way
// would print a fleet that cannot serve the traffic it is costed for, and a $/1M
// computed from it would read as a bargain.
const FLEET_FIXED_POINT_PASSES = 8

// WHICH LAYER CHOSE THE FLEET.
//
// `numGpus` is `gpusPerReplica × replicas`, and those two factors come from two
// different layers: VRAM fit sets the first, the throughput model sets the
// second. The product alone does not say which one moved it, and a reader
// looking at "2 GPUs" has no way to tell. That matters because the two layers
// have different error behaviour, and the throughput layer is the one this
// project calls its weakest (§6).
//
// `binding` is derived from the same `replicas` and `gpusPerReplica` that
// multiply into `numGpus` immediately above — not recomputed from the inputs. A
// second derivation of a quantity the first one has already decided is how two
// figures on one page come to disagree. Since the two factors now settle
// together in the fixed point below, recomputing either from the inputs would
// mean replaying that walk, and a replay that drifted would print a constraint
// belonging to a fleet nobody was quoted.
//
//   'throughput'  more than one replica. The throughput model set the size, and
//                 the fleet moves with it in BOTH directions.
//   'vram'        one replica, spanning more than one card. The fleet sits on
//                 its VRAM floor, so throughput error is ONE-SIDED here: a
//                 better-than-modelled throughput cannot shrink the fleet below
//                 the floor, while a worse one eventually adds a whole replica.
//   'demand'      one replica on one card — the smallest fleet that can serve
//                 anything at all. Neither layer binds; the demand fits under
//                 both floors, and would at any smaller volume too.
//
// This describes the USABLE fleet. modelEconomics multiplies it by haFactor
// afterwards, and redundancy is a policy choice rather than a layer, so it does
// not appear here.
// A scenario multiplier changes only the fitted replica throughput, never the
// demand, API price, VRAM capacity, or confidence grade. Default is unchanged.
export function gpusForDemand(model, gpu, precision, peakTokPerMin, serving, throughputMultiplier = 1) {
  if (!Number.isFinite(throughputMultiplier) || throughputMultiplier <= 0) {
    throw new RangeError('throughputMultiplier must be finite and positive')
  }
  const asked = { ...DEFAULT_SERVING, ...serving }.concurrency
  const fleetConcurrency = Math.max(1, Number.isFinite(asked) ? asked : DEFAULT_SERVING.concurrency)
  const sizeFor = (replicas) => {
    const concurrencyPerReplica = Math.max(1, Math.ceil(fleetConcurrency / replicas))
    const gpusPerReplica = gpusNeeded(model, gpu, precision, { ...serving, concurrency: concurrencyPerReplica })
    const replicaTokMin = aggTokPerSec(model, gpu, precision, gpusPerReplica) * 60 * throughputMultiplier
    const needed = replicaTokMin > 0
      ? Math.max(1, Math.ceil(peakTokPerMin / replicaTokMin))
      : 1
    return { concurrencyPerReplica, gpusPerReplica, replicaTokMin, needed }
  }

  // The walk only ever goes up: giving a replica a smaller share of the
  // concurrency can only make it smaller, and a smaller replica is never faster,
  // so `needed` never falls as `sizedAt` rises.
  let sizedAt = 1
  let fleet = sizeFor(sizedAt)
  for (let pass = 0; pass < FLEET_FIXED_POINT_PASSES && fleet.needed > sizedAt; pass++) {
    sizedAt = fleet.needed
    fleet = sizeFor(sizedAt)
  }

  const { concurrencyPerReplica, gpusPerReplica, replicaTokMin } = fleet
  // Settled when the two agree. If they do not — the passes ran out — deploy the
  // count the last sizing ASKED for, not the smaller one it was sized at, so the
  // fleet still covers peak demand. See the note above on which way to err.
  const replicas = Math.max(sizedAt, fleet.needed)
  const numGpus = gpusPerReplica * replicas
  const binding = replicas > 1 ? 'throughput' : gpusPerReplica > 1 ? 'vram' : 'demand'
  return {
    numGpus,
    replicas,
    gpusPerReplica,
    replicaTokMin,
    // What ONE replica was sized to hold. Where the sizing settled — which is
    // every case the catalogue produces — this times `replicas` comes back to the
    // concurrency that went in, give or take ceiling. Where it did not settle,
    // `replicas` is the larger deployed count, so the product overshoots: the
    // deliberate direction, since each replica is then routed less than it holds.
    concurrencyPerReplica,
    fleetConcurrency,
    binding,
    floorVram: gpusPerReplica,
    gpusForTput: numGpus,
    perGpuTokMin: replicaTokMin / gpusPerReplica
  }
}

// How the fleet reads in prose, for a surface that has the constraint but not
// the derivation. Kept beside gpusForDemand so the wording cannot describe a
// branch that no longer exists.
export const BINDING_CONSTRAINT = {
  vram: {
    label: 'VRAM-floored',
    short: 'sized by VRAM fit',
    note: 'The replica has to fit before it can serve, and one replica already covers peak demand. Throughput error is one-sided here: a better-than-modelled throughput cannot shrink this fleet.'
  },
  throughput: {
    label: 'throughput-bound',
    short: 'sized by throughput',
    note: 'Peak demand needs more than one replica, so the fitted throughput model sets the fleet — and moves it in both directions. This is the layer with the fewest anchors behind it (§6).'
  },
  demand: {
    label: 'one card',
    short: 'the smallest fleet that serves',
    note: 'One replica on one GPU: neither VRAM fit nor throughput binds, and a smaller workload would buy the same hardware.'
  }
}

// Demand-aware economics. The core asymmetry:
//   Self-host cost is FIXED — you provision for PEAK and pay 24×7 regardless of
//   idle. API cost is VARIABLE — you pay only for tokens actually consumed.
//
//   peak p  = tokens/min you must be able to serve  (sizes the fleet)
//   duty d  = fraction of time you actually need peak (0..1)  → average = p·d
//   tokens actually served  M = p · d · 43200  (min/month)
//   self-host TCO  C_self = amortized capex + power + space + people + overhead   (FIXED)
//   neocloud bill  C_api  = (M / 1e6) · price_per_1M                              (VARIABLE)
//   fleet utilization  U  = M / capacity  ≈ d      (idle cliff when d is low)
//   $/1M self-host = C_self / (M/1e6)      (explodes as d → 0)
//   break-even duty d* where C_api == C_self
export function modelEconomics(model, gpu, precision, opts) {
  const {
    mode, amortMonths, kwhCost, pue, overheadPct,
    // Residual value at the end of the amortisation window. See RESIDUAL_VALUE.
    residualPct = RESIDUAL_VALUE.pct,
    personnelMonthly = 0, spacePerKwMonth = 0,
    peakTokPerMin = 100000, dutyPct = 100, haFactor = 1,
    // Pricing shape: output share of tokens, plus the API-side discounts.
    outputShare = 0.25, cacheHitPct = 0, batchPct = 0,
    // Serving context — drives KV, and therefore GPUs per replica.
    ctxTokens = DEFAULT_SERVING.ctxTokens, concurrency = DEFAULT_SERVING.concurrency,
    // Prefix reuse available to the SELF-HOST side. A vLLM/SGLang flag. One figure is
    // applied to both sides, which is simple and probably generous to the self-hoster:
    // hit rate depends on surviving eviction, on cache-aware routing back to the
    // replica holding the prefix, and on caches outliving autoscaling churn — all of
    // which a large fleet does better than two replicas. See the paper, §5.1.
    prefixReuse = 0, throughputMultiplier = 1
  } = opts
  const serving = { ctxTokens, concurrency }

  // The fleet does DECODE-EQUIVALENT work: prefill is cheaper per token and reused
  // prefixes are not prefilled at all. Billing is still on raw tokens, so the two
  // quantities are tracked separately rather than conflated.
  const workFactor = decodeEquivalentTokens({
    inTokens: 1 - outputShare, outTokens: outputShare, prefixReuse
  })
  const peakWorkPerMin = peakTokPerMin * workFactor
  const { numGpus: usableGpus, floorVram, replicas, gpusPerReplica, replicaTokMin,
          concurrencyPerReplica, binding } =
    gpusForDemand(model, gpu, precision, peakWorkPerMin, serving, throughputMultiplier)
  // VRAM is a per-REPLICA figure, so it has to describe the replica the fleet was
  // actually sized from — the one holding its share of the concurrency, not all of
  // it. Reporting the fleet-concurrency footprint here would print a VRAM number
  // that does not reconcile with numGpus.
  const replicaServing = { ctxTokens, concurrency: concurrencyPerReplica }
  const vram = vramNeed(model, precision, replicaServing)
  // Redundant/standby GPUs add cost but NOT usable capacity (HA for sovereign etc.)
  const numGpus = Math.ceil(usableGpus * haFactor)
  // Capacity expressed back in BILLABLE tokens, so it is comparable with demand.
  const capacityTokMin = workFactor > 0 ? (replicaTokMin * replicas) / workFactor : 0

  const capex = (gpu.capex + (gpu.nodePerGpu || 0)) * numGpus
  const itKw = (gpu.powerW * numGpus) / 1000

  // AMORTISE THE DEPRECIATION, NOT THE PURCHASE PRICE.
  //
  // This was `capex / amortMonths`, which writes an H100 down to zero over 36
  // months. It is not worthless at month 36 — there is a second-hand market and
  // every buy-vs-rent model outside this project carries a resale term. Charging
  // the full purchase price overstated the cost of owning on every estimate this
  // project has produced.
  //
  // It is also the mirror of a bias already disclosed: no cost of capital is
  // modelled, which flatters owning. Two opposite errors that partially cancel are
  // worse than either alone, because the total looks reasonable and neither shows.
  // Fixing one and declaring the other is the honest state.
  const residual = mode === 'own' ? capex * clamp01(residualPct) : 0
  const computeMonthly = mode === 'rent'
    ? gpu.rentHr * numGpus * HOURS_MO
    : (capex - residual) / amortMonths
  const powerMonthly = mode === 'rent' ? 0 : itKw * pue * HOURS_MO * kwhCost
  const spaceMonthly = mode === 'rent' ? 0 : itKw * spacePerKwMonth
  const baseOpex = computeMonthly + powerMonthly + spaceMonthly + personnelMonthly
  const overheadMonthly = baseOpex * (overheadPct / 100)
  // FIXED monthly self-host cost — independent of how many tokens you actually use.
  const selfHostMonthly = baseOpex + overheadMonthly
  const breakdown = {
    compute: computeMonthly, power: powerMonthly, space: spaceMonthly,
    personnel: personnelMonthly, overhead: overheadMonthly
  }

  const duty = dutyPct / 100
  const monthlyTokens = peakTokPerMin * duty * MIN_MO          // M
  const fleetUtil = capacityTokMin > 0 ? (peakTokPerMin * duty) / capacityTokMin : 0
  const selfHostPer1M = monthlyTokens > 0 ? selfHostMonthly / (monthlyTokens / 1e6) : Infinity

  // Neocloud API side — VARIABLE, scales with actual usage; idle is free.
  // Priced from real input/output rates at this workload's ratio, after cache
  // and batch discounts. `price` falls back to the legacy scalar for old callers.
  const price = model.price || { in: null, out: null, blendedOnly: model.apiPer1M }
  const api = apiPricing(price, { monthlyTokens, outputShare, cacheHitPct, batchPct })
  const apiMonthly = api.monthly
  const apiPer1M = api.effectivePer1M

  // Break-even duty: the duty cycle at which the two costs meet (fleet size fixed).
  const apiPerMonthAtFullDuty = duty > 0 ? apiMonthly / duty : 0
  const breakEvenDuty = apiPerMonthAtFullDuty > 0 ? selfHostMonthly / apiPerMonthAtFullDuty : Infinity

  // Same crossover said two other ways, because "duty cycle" is the right model
  // but "tokens/day" and "months to payback" are what people quote to a CFO.
  //   tokens/day  — sustained volume at which the API bill equals fixed self-host cost
  //   payback     — months for the API savings to repay the hardware (own basis only;
  //                 renting has no capex to repay, so it is null there)
  //
  // The tokens/day figure holds selfHostMonthly fixed while scaling volume, which
  // silently assumes this fleet can serve any number of tokens. It cannot: it was
  // sized for peakTokPerMin. Reporting a break-even the hardware physically cannot
  // reach is worse than reporting none, because it looks actionable — so cap it at
  // what the fleet can actually deliver and return null beyond that, matching how
  // breakEvenDuty already reports "never" above 100%.
  const fleetCeilingPerDay = capacityTokMin * 60 * 24
  const rawBreakEvenTokensPerDay = apiPer1M > 0 ? (selfHostMonthly / apiPer1M) * 1e6 / 30 : Infinity
  const breakEvenTokensPerDay =
    isFinite(rawBreakEvenTokensPerDay) && rawBreakEvenTokensPerDay <= fleetCeilingPerDay
      ? rawBreakEvenTokensPerDay
      : null
  // Kept so the UI can explain WHY there is no break-even rather than just omitting it.
  const breakEvenExceedsCapacity = breakEvenTokensPerDay === null && isFinite(rawBreakEvenTokensPerDay)
  // What the fleet costs to RUN, with the amortised purchase and the overhead
  // charged on it taken back out. Returned as well as used: the budget page needs
  // exactly this number to charge capex once, and a second surface re-deriving it
  // from `breakdown` by an algebraically identical formula is how two surfaces
  // silently drift apart.
  const opexExCapex = selfHostMonthly - (mode === 'own' ? breakdown.compute + breakdown.compute * (overheadPct / 100) : 0)
  const monthlySaving = apiMonthly - opexExCapex
  // Same defect class as breakEvenTokensPerDay: a payback longer than the
  // amortisation window is not a payback, it is hardware you replace before it
  // repays. Null it rather than quoting 97 months on a 36-month asset.
  const rawPayback = mode === 'own' && monthlySaving > 0 ? capex / monthlySaving : null
  const paybackMonths = rawPayback != null && rawPayback <= amortMonths ? rawPayback : null
  const paybackBeyondAmortisation = rawPayback != null && rawPayback > amortMonths

  return {
    vram, numGpus, usableGpus, floorVram, capacityTokMin, capex,
    // Which layer chose the fleet — see gpusForDemand. Passed through rather
    // than re-derived from `numGpus` and `floorVram`, which are equal in two
    // different situations (a VRAM floor above one card, and a single card
    // serving everything) that a surface should not have to tell apart.
    binding,
    // One replica's aggregate tokens/min, beside the replica count and width
    // already returned below, so a caller can see the three quantities the
    // binding was read off rather than inferring them.
    replicaTokMin,
    // The date of the purchase prices this capex is built from, returned beside the
    // figure rather than left for a surface to look up. Every other price here has a
    // feed; capex has none, so hwdata.js says in as many words that it must not be
    // presented as live — and a surface holding a dated capex and no date reaches
    // for whichever date is in scope, which on the budget page was the LiteLLM
    // model-price feed's. A label and the number it labels have to come off the same
    // object (docs/architecture.md §3). It falls back to the catalogue's own date
    // only because that catalogue is where an undated `gpu.capex` came from too.
    capexAsOf: gpu.capexAsOf || CAPEX_AS_OF,
    residual, residualPct: mode === 'own' ? clamp01(residualPct) : 0,
    vramDetail: vramBreakdown(model, precision, replicaServing),
    workFactor,            // decode-equivalent work per billable token
    // `concurrency` is the fleet-wide figure that went in; `concurrencyPerReplica`
    // is the share one replica holds, and is what vram/vramDetail describe.
    prefixReuse, ctxTokens, concurrency, concurrencyPerReplica, replicas, gpusPerReplica,
    selfHostMonthly, apiMonthly, monthlyTokens, fleetUtil, breakdown,
    // selfHostMonthly with the amortised purchase — and the overhead levied on
    // that share — taken back out: what the fleet costs to RUN once the hardware
    // is paid for. It is computed above for the payback figure, and returned
    // because any surface that charges capex on day one needs exactly this number
    // for the month. A second surface rebuilding it from `breakdown`, even by an
    // identical formula, is how two surfaces drift apart. See #89.
    opexExCapex,
    // The window the purchase is written down over, and therefore the span this
    // fleet is assumed to last. A horizon longer than it is a horizon in which the
    // hardware has to be bought again, which nothing here models.
    amortMonths,
    selfHostPer1M, apiPer1M,
    api,                    // full API-side detail: list vs effective, cache, batch
    breakEvenDuty,          // duty (0..1); if >1, self-host never wins even at 100% duty
    breakEvenTokensPerDay,  // null when unreachable by this fleet — see above
    breakEvenExceedsCapacity,
    fleetCeilingPerDay,
    paybackMonths,          // null when renting, never repays, or repays after the asset is retired
    paybackBeyondAmortisation,
    winsSelfHost: selfHostMonthly < apiMonthly,
    ratio: apiMonthly > 0 ? selfHostMonthly / apiMonthly : Infinity
  }
}

// COST DECOMPOSITION — why running it yourself costs what it costs.
//
// The thesis this exists to make visible: open weights are free, open INFERENCE
// is not. A calculator that only reports "the neocloud is cheaper" teaches the
// conclusion and hides the mechanism. This walks the gap, term by term.
//
// The construction matters. We build YOUR cost up from the floor rather than
// discounting theirs down:
//
//   1. Bare compute at FULL TILT — your GPUs running flat out, paying only for
//      the hardware. No people, no power, no overhead, no idle. The physical
//      floor of what tokens cost you.
//   2. + facility  — power, cooling, space.
//   3. + operations — the engineers who keep the serving stack alive, plus overhead.
//   4. ÷ utilisation — you provisioned for peak and run at your duty cycle.
//
// Step 1 is the load-bearing one. If a neocloud sells tokens BELOW your bare
// compute cost at perfect utilisation, no amount of operational discipline on
// your side closes that gap, because everything else has already been stripped
// out. What remains is exactly two things — tokens per GPU-hour (serving
// engineering) and dollars per GPU-hour (scale) — plus, honestly, whatever
// portion is being subsidised. That residual is the part of the stack the
// weights do not include and the discourse does not price.
export function decomposeCost(e) {
  if (!e || !isFinite(e.selfHostPer1M)) return null

  const MILLIONS_AT_FULL_TILT = (e.capacityTokMin * MIN_MO) / 1e6
  if (!(MILLIONS_AT_FULL_TILT > 0)) return null

  const b = e.breakdown
  const per = (usd) => usd / MILLIONS_AT_FULL_TILT

  const bareCompute = per(b.compute)
  const withFacility = per(b.compute + b.power + b.space)
  const fullyLoaded = per(b.compute + b.power + b.space + b.personnel + b.overhead)
  const actual = e.selfHostPer1M // fully loaded, divided by real utilisation

  const neo = e.apiPer1M
  const steps = [
    { id: 'compute', label: 'Bare GPU compute', sub: 'hardware only, running flat out', value: bareCompute, delta: bareCompute },
    { id: 'facility', label: 'Power, space, cooling', sub: 'energy metered at PUE, colo rent', value: withFacility, delta: withFacility - bareCompute },
    { id: 'ops', label: 'Operations', sub: 'engineers to run the stack, plus overhead', value: fullyLoaded, delta: fullyLoaded - withFacility },
    { id: 'idle', label: 'Idle capacity', sub: `provisioned for peak, running at ${(e.fleetUtil * 100).toFixed(0)}% utilisation`, value: actual, delta: actual - fullyLoaded }
  ]

  return {
    neocloudPer1M: neo,
    selfHostPer1M: actual,
    multiple: neo > 0 ? actual / neo : Infinity,
    steps,
    utilisation: e.fleetUtil,
    // The residual after every operational excuse is removed. This is the number
    // the thesis rests on.
    floor: {
      per1M: bareCompute,
      multipleOfNeocloud: neo > 0 ? bareCompute / neo : Infinity,
      // True when bare metal at perfect utilisation still loses. When this holds,
      // the gap is structural, not a matter of running your fleet better.
      losesEvenAtPerfectUtilisation: bareCompute > neo
    },
    // How much of the total gap each cause is responsible for.
    //
    // The compute term is signed on purpose. When a sparse model lets your bare
    // metal beat the neocloud's price, that term is NEGATIVE — a genuine
    // advantage — and clamping it to zero would push the other shares past 100%
    // and hide the most interesting case the tool can find.
    shareOfGap: (() => {
      const total = actual - neo
      if (!(total > 0)) return null
      return {
        compute: (bareCompute - neo) / total,
        facility: (withFacility - bareCompute) / total,
        ops: (fullyLoaded - withFacility) / total,
        idle: (actual - fullyLoaded) / total
      }
    })()
  }
}

// Project sovereign $/1M (fixed) against the neocloud price falling at driftPct/yr
// (LLMflation). Returns a monthly series and the premium multiple over time.
export function sovereignProjection({ sovPer1M, neoPer1M0, driftPctPerYear, months }) {
  const monthlyFactor = Math.pow(1 - driftPctPerYear / 100, 1 / 12)
  const series = []
  for (let m = 0; m <= months; m++) {
    const neo = neoPer1M0 * Math.pow(monthlyFactor, m)
    series.push({ month: m, sovereign: sovPer1M, neocloud: neo, premium: neo > 0 ? sovPer1M / neo : Infinity })
  }
  return series
}

export function fmtGB(n) { return n >= 1000 ? (n / 1000).toFixed(1) + ' TB' : n + ' GB' }
export function fmtTokMin(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M/min'
  if (n >= 1e3) return (n / 1e3).toFixed(0) + 'K/min'
  return Math.round(n) + '/min'
}
