// Public, read-only JSON API over the same self-host-vs-neocloud economics engine
// the UI uses. Consumed by the web app and by other agents (see SKILL.md).
import { readFileSync } from 'node:fs'
import { GPUS, PRECISIONS, NEOCLOUDS, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { modelEconomics, deriveWorkload, deriveConcurrency, apiPricing, WORKLOAD_SHAPES, BINDING_CONSTRAINT } from '../client/src/hwcalc.js'
import { budgetPlan, cumulative, budgetVerdict } from '../client/src/budget.js'
import { frontierModels } from '../client/src/pricing.js'
import { getGpuPrices } from './gpuprices.js'
import { pricedGpus, CAPEX_AS_OF, QUALITY_BASIS } from '../client/src/hwdata.js'
import { SOURCE_LAYERS, KNOWN_GAPS, CREDITS, CONFIDENCE_META } from '../client/src/sources.js'
// Same formatter the UI and the OG card use, so a dollar figure quoted in prose
// here reads identically to the one on the page it describes.
import { money } from '../client/src/calc.js'
import { crossCheck, jurisdictions, freshness, servingPrecisionMap, disclosureSummary } from './openrouter.js'
import { analyseHistory } from './history.js'

const BASE = {
  amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
  personnelMonthly: 3000, spacePerKwMonth: 150
}
const round = (n) => (isFinite(n) ? Math.round(n * 100) / 100 : null)
// Per-1M-token prices are the one family of figures two decimal places cannot
// carry. A cheap model under a full cache hit and a batch discount is legitimately
// $0.0025/1M, which `round` reports as 0 — a free API, sitting beside the
// monthlyUSD that contradicts it, and a zero that budget.js reads as "not metered"
// and answers with a null capacity. Two decimals from a dollar up, because prices
// are quoted in cents; four significant figures below it, which is where the
// discounts land and where two decimals stop carrying a price at all.
const price = (n) => {
  if (!isFinite(n)) return null
  const a = Math.abs(n)
  if (a === 0 || a >= 1) return Math.round(n * 100) / 100
  const f = 10 ** (3 - Math.floor(Math.log10(a)))
  return Math.round(n * f) / f
}

// The boolean spellings a caller reasonably sends. `1` is not optional: the page's
// own parser takes `1` and `true` (urlState.js parseBool), so a shared estimate
// link carrying `sov=1` has to mean the same thing through the API as it does in
// the browser. Anything outside this set is a 400 — it used to be coerced to
// false, which answered a sovereign deployment with the non-sovereign verdict.
const BOOL_TRUE = ['true', '1', 'yes', 'y', 'on']
const BOOL_FALSE = ['false', '0', 'no', 'n', 'off']
// true, false, or null when the spelling is not one we accept.
function parseBool(raw) {
  if (typeof raw === 'boolean') return raw
  const v = String(raw).trim().toLowerCase()
  if (BOOL_TRUE.includes(v)) return true
  if (BOOL_FALSE.includes(v)) return false
  return null
}

// The price-decline caveat is computed from the series, not remembered. It used to
// read "~0.98x/yr for a fixed basket over 18 months ... cheapest available fell
// ~46%/yr" and name /api/history in the same sentence — an endpoint which, over the
// committed series, answers 0.964x over 20 months and 33.9%/yr (#102). A caller
// reading both got a switch rate 1.35x too fast from the one that was prose.
//
// Read once at import, like history.js's own cache: the file is rebuilt by CI
// between deployments, never during a process's life.
const PRICE_HISTORY = (() => {
  try {
    return analyseHistory(JSON.parse(readFileSync(new URL('./price-history.json', import.meta.url), 'utf8')))
  } catch {
    return null
  }
})()

// Without the series there is no rate to quote, so none is quoted. The alternative —
// falling back to a figure typed in here — is exactly the failure above.
const DECLINE_CAVEAT = PRICE_HISTORY
  ? `Reconstructed from the LiteLLM price history (see /api/history, graded \`derived\`): per-model list prices are STICKY (~${PRICE_HISTORY.fixedBasket.annualMultiple}x/yr for a fixed basket over ${PRICE_HISTORY.window.months} months). The fall comes from cheaper NEW models arriving (cheapest available went $${PRICE_HISTORY.cheapestAvailable.fromUSD.toFixed(3)} -> $${PRICE_HISTORY.cheapestAvailable.toUSD.toFixed(3)}/1M, ~${Math.round(PRICE_HISTORY.cheapestAvailable.annualDeclinePct)}%/yr). The widely-quoted ~10x/year is not supported for per-token list prices. The window slides as the series is rebuilt, so call /api/history for the current figures.`
  : 'Per-model list prices are STICKY; the fall comes from cheaper NEW models arriving, and the widely-quoted ~10x/year is not supported for per-token list prices. This deployment has no price history file, so no rate is quoted here — call /api/history.'

// Every query param /api/decide understands, with the range each one is answerable
// over. Written down rather than inferred, because the failure this prevents is the
// expensive one: `?requests=200000` used to be accepted, silently ignored, and
// answered against the 100k tok/min default — a fluent verdict 21x off, under HTTP
// 200, with nothing in the payload to reveal the substitution. A caller cannot
// detect that. A 400 naming the right spelling costs one round trip.
//
// Bounds are "what the model can answer", not "what is sensible". Above them the
// arithmetic still runs but stops meaning anything: dutyPct=100000 keeps a 3-GPU
// fleet and serves 4.3e12 tokens/month on it.
const NUM = (min, max, note) => ({ kind: 'number', min, max, note })
const DECIDE_PARAMS = {
  model: { kind: 'enum' },
  // The serving shape. Its absence is why this endpoint and the UI used to price
  // the same workload differently — see the note on `opts` below.
  shape: { kind: 'oneOf', values: WORKLOAD_SHAPES.map((s) => s.id) },
  precision: { kind: 'enum' },
  gpu: { kind: 'enum' },
  mode: { kind: 'oneOf', values: ['rent', 'own', 'auto'] },
  sovereign: { kind: 'bool' },
  dailyRequests: NUM(0, 1e11),
  avgTokensIn: NUM(0, 1e7, 'tokens per request'),
  avgTokensOut: NUM(0, 1e7, 'tokens per request'),
  peakiness: NUM(1, 100, 'peak-to-average ratio; 1 means perfectly flat'),
  peakTokPerMin: NUM(0, 1e11),
  dutyPct: NUM(0, 100, 'percent, 0-100'),
  outputShare: NUM(0, 1, 'fraction, 0-1 — not a percent'),
  cacheHitPct: NUM(0, 100, 'percent, 0-100'),
  batchPct: NUM(0, 100, 'percent, 0-100'),
  // Budget constraints. Optional on /api/decide; required-ish on /api/budget,
  // where leaving them out just means an unconstrained plan.
  capitalNow: NUM(0, 1e9, 'cash available up front, in dollars'),
  monthlyBudget: NUM(0, 1e8, 'what you can spend per month, in dollars'),
  horizonMonths: NUM(1, 240, 'how long the decision has to last, in months')
}

// Cheap closest-match so the 400 can name the param the caller probably meant.
function closest(name, candidates) {
  const d = (a, b) => {
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      let last = prev[0]
      prev[0] = i
      for (let j = 1; j <= b.length; j++) {
        const cur = prev[j]
        prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1))
        last = cur
      }
    }
    return prev[b.length]
  }
  const lower = name.toLowerCase()
  const ranked = candidates
    .map((c) => {
      const lc = c.toLowerCase()
      // Containment beats edit distance, and is the case that actually happens:
      // `requests` is five edits from `dailyRequests` but obviously means it.
      // Rank containment matches by how much extra the candidate carries.
      const contained = lc.includes(lower) || lower.includes(lc)
      return { c, score: contained ? Math.abs(lc.length - lower.length) / 100 : d(lower, lc) }
    })
    .sort((a, b) => a.score - b.score)[0]
  // Half the name's length is a loose-but-useful threshold for the typo case, and
  // declines to guess at genuine nonsense.
  return ranked && ranked.score <= Math.max(3, Math.ceil(name.length / 2)) ? ranked.c : null
}

// Returns an error object, or null when every param is understood and in range.
export function validateParams(q, spec) {
  const names = Object.keys(spec)
  for (const [k, raw] of Object.entries(q)) {
    const s = spec[k]
    if (!s) {
      const did = closest(k, names)
      return {
        error: `unknown query parameter '${k}'`,
        hint: did
          ? `Did you mean '${did}'? Unrecognised params are rejected rather than ignored, because a silently-dropped workload param returns a confident answer to a different question.`
          : 'Unrecognised params are rejected rather than ignored, because a silently-dropped workload param returns a confident answer to a different question.',
        acceptedParams: names,
        status: 400
      }
    }
    if (s.kind === 'oneOf' && !s.values.includes(String(raw))) {
      return { error: `invalid '${k}': '${raw}'`, accepts: s.values, status: 400 }
    }
    // `bool` had no branch at all, so every value passed validation and then fell
    // through to a `=== 'true'` test downstream: `sovereign=1` was answered as
    // `sovereign=false`, a different VERDICT under HTTP 200, with nothing in the
    // payload to show the substitution.
    if (s.kind === 'bool' && parseBool(raw) === null) {
      return {
        error: `'${k}' must be a boolean, got '${raw}'`,
        accepts: [...BOOL_TRUE, ...BOOL_FALSE],
        hint: 'An unparsed boolean used to be read as false, which answers a different question than the one asked.',
        status: 400
      }
    }
    if (s.kind === 'number') {
      const v = +raw
      if (raw === '' || !Number.isFinite(v)) {
        return {
          error: `'${k}' must be a finite number, got '${raw}'`,
          ...(s.note ? { expects: s.note } : {}),
          status: 400
        }
      }
      if (v < s.min || v > s.max) {
        return {
          error: `'${k}' is out of range: ${v} (accepted ${s.min}-${s.max})`,
          ...(s.note ? { expects: s.note } : {}),
          hint: 'Outside this range the cost model still computes but stops describing anything physical, so it refuses rather than answering.',
          status: 400
        }
      }
    }
  }
  return null
}

// Resolve a workload from EITHER the human-facing params (dailyRequests +
// avgTokensIn/Out + peakiness) or the original peakTokPerMin/dutyPct pair.
// The original pair keeps working unchanged — this is a published API.
//
// The per-request profile defaults to the SELECTED SHAPE's, not to a constant. A
// shape is five numbers — avgIn, avgOut, peakiness, ctxTokens, prefixReuse — and
// this endpoint applied two of them, hardcoding the other three. `shape=agentic`
// (12,000 in / 600 out) was therefore priced as 2,000/500, so `shape=chat` and
// `shape=agentic` returned byte-identical workload blocks: the parameter looked
// honoured while the traffic profile it names was discarded. The page sets all
// three from the shape (Decide.jsx's shape selector), and the two surfaces have to
// answer the same question with the same inputs.
const shapeFor = (q) => WORKLOAD_SHAPES.find((x) => x.id === (q.shape || 'chat')) || WORKLOAD_SHAPES[0]
const requestProfile = (q, shape) => ({
  avgTokensIn: q.avgTokensIn != null ? +q.avgTokensIn : shape.avgIn,
  avgTokensOut: q.avgTokensOut != null ? +q.avgTokensOut : shape.avgOut,
  peakiness: q.peakiness != null ? +q.peakiness : shape.peakiness
})

function resolveWorkload(q, shape = shapeFor(q)) {
  if (q.dailyRequests != null) {
    const w = deriveWorkload({
      dailyRequests: +q.dailyRequests,
      ...requestProfile(q, shape)
    })
    return { ...w, stated: 'requests' }
  }
  // `!= null`, not `||`: peakTokPerMin=0 is a real question ("what does idle cost?")
  // and used to be answered at the 100k default without saying so.
  const peakTokPerMin = q.peakTokPerMin != null ? +q.peakTokPerMin : 100000
  const dutyPct = q.dutyPct != null ? +q.dutyPct : 30
  const outputShare = q.outputShare != null ? +q.outputShare : 0.25
  return {
    peakTokPerMin, dutyPct, outputShare,
    dailyTokens: peakTokPerMin * (dutyPct / 100) * 1440,
    stated: 'peak-duty'
  }
}

// One model's full decision at a given workload.
// `slim` skips frontierAPI, secondSource and caveat assembly for callers like
// /api/compare that discard them; `cache` lets batch callers resolve the model
// catalogue, GPU list and OpenRouter precision map once per request.
export function computeDecision(q, feed, gpuFeed, orSnap, { validate = true, slim = false, cache = null } = {}) {
  if (validate) {
    const bad = validateParams(q, DECIDE_PARAMS)
    if (bad) return bad
  }
  const modelId = q.model || 'llama-70b'
  const shape = shapeFor(q)
  const w = resolveWorkload(q, shape)
  const { peakTokPerMin, dutyPct, outputShare } = w
  const cacheHitPct = q.cacheHitPct != null ? +q.cacheHitPct : 0
  const batchPct = q.batchPct != null ? +q.batchPct : 0
  const gpuId = q.gpu || 'h100'
  // Every spelling validateParams accepts, not just the literal `true`.
  const sovereign = q.sovereign != null && parseBool(q.sovereign) === true
  const modeReq = q.mode || 'auto' // 'rent' | 'own' | 'auto'

  const priced = cache?.priced || pricedModels(feed)
  const m = priced.find((x) => x.id === modelId)
  if (!m) return { error: `unknown model '${modelId}'`, availableModels: priced.map((x) => x.id), status: 400 }
  // Default to the precision this model's weights were RELEASED in, not fp16.
  // Scoring a model at a precision it never shipped in penalises exactly the
  // quantisation-aware work that gets it under a VRAM boundary — and VRAM fit is
  // the thing this whole API argues decides the answer. Callers can override.
  const precisionMap = cache?.precisionMap || servingPrecisionMap(orSnap)
  const nat = servingPrecisionFor(m, precisionMap[m.id])
  const precision = q.precision || nat.id
  if (!PRECISIONS.some((p) => p.id === precision)) return { error: `unknown precision '${precision}'`, availablePrecisions: PRECISIONS.map((p) => p.id), status: 400 }
  const gpusList = cache?.gpus || pricedGpus(gpuFeed)
  const g = gpusList.find((x) => x.id === gpuId)
  if (!g) return { error: `unknown gpu '${gpuId}'`, availableGpus: GPUS.map((x) => x.id), status: 400 }

  // THE SERVING SHAPE HAS TO BE PASSED. Without it this endpoint fell back to
  // DEFAULT_SERVING (1024 ctx, no prefix reuse) while the UI used the selected
  // shape, so the same workload priced differently on the two surfaces — by 2x on
  // capex at a chat shape, because context length drives KV, which drives GPUs.
  //
  // That was tolerable while the divergence was only a number. It stopped being
  // tolerable when /api/budget began returning a different *verdict* from the page:
  // "rent" on one surface and "neocloud" on the other, for identical inputs. The
  // project's claim is one engine and many surfaces, and a surface that re-derives
  // its own inputs is the same failure as one that re-derives its own arithmetic.
  // (`shape` is resolved above, because the workload is derived from it too.)
  //
  // Concurrency is DERIVED from the traffic, not a constant. Leaving it at
  // DEFAULT_SERVING's 256 was the second half of the divergence: concurrency
  // multiplies KV, KV decides how many GPUs a replica needs, and the fleet is the
  // cost. Between this and the context length the two surfaces differed by 2x on
  // capex for identical inputs.
  const concurrency = deriveConcurrency({
    peakTokPerMin,
    ...requestProfile(q, shape)
  })
  const opts = {
    ...BASE, peakTokPerMin, dutyPct, outputShare, cacheHitPct, batchPct,
    ctxTokens: shape.ctxTokens, prefixReuse: shape.prefixReuse, concurrency,
    haFactor: sovereign ? 2 : 1
  }
  const eRent = modelEconomics(m, g, precision, { ...opts, mode: 'rent' })
  const eOwn = modelEconomics(m, g, precision, { ...opts, mode: 'own' })
  const basis = modeReq === 'rent' ? 'rent' : modeReq === 'own' ? 'own'
    : (eOwn.selfHostMonthly < eRent.selfHostMonthly ? 'own' : 'rent')
  const e = basis === 'own' ? eOwn : eRent

  let verdict, recommendation
  // A derived duty cycle is rarely round, and the prose used the raw value:
  // "at 33.333333333333336% duty" in a sentence meant to be read aloud.
  const dutyText = round(dutyPct)
  // The multiple is quoted AGAINST the neocloud bill, so it only exists when
  // there is one. modelEconomics returns Infinity for `ratio` when apiMonthly is
  // 0, and that is not bad input — `peakTokPerMin=0` ("what does idle cost?") is
  // a question this endpoint answers on purpose, see resolveWorkload above. It
  // became a bug only here, where toFixed() renders Infinity as the literal
  // string: four in-range parameter sets answered HTTP 200 with "~Infinity× the
  // neocloud bill" while `selfHost.per1MUSD` beside it was correctly null,
  // because round() already treats a non-finite figure as absent. The prose now
  // gets the same treatment: state the fixed cost, do not quote a missing ratio.
  const hasNeocloudBill = e.apiMonthly > 0
  const noBillClause = 'this workload serves no billable tokens, so there is no neocloud bill to compare against and no multiple to quote'
  if (sovereign) {
    verdict = 'self-host-required'
    recommendation = hasNeocloudBill
      ? `Data must stay in-house, so a neocloud API is off the table. Self-host (${basis}) at roughly ${e.ratio.toFixed(1)}× the neocloud cost — the price of control.`
      : `Data must stay in-house, so a neocloud API is off the table. At ${dutyText}% duty ${noBillClause}. Self-host (${basis}) is a fixed ${money(e.selfHostMonthly)}/mo, paid whether or not it serves anything.`
  } else if (e.winsSelfHost) {
    verdict = 'self-host'
    // Unguarded on purpose: winsSelfHost is `selfHostMonthly < apiMonthly`, and
    // selfHostMonthly is never below the personnel line, so reaching here means
    // apiMonthly > selfHostMonthly > 0 and the inverse ratio is finite.
    recommendation = `Self-host (${basis} the GPUs) — at ${dutyText}% duty its fixed cost beats pay-per-token; neocloud would cost ~${(1 / e.ratio).toFixed(1)}× more.`
  } else {
    verdict = 'neocloud'
    recommendation = hasNeocloudBill
      ? `Use a neocloud API — self-host (${basis}, the cheaper basis) would still cost ~${e.ratio.toFixed(1)}× the neocloud bill at ${dutyText}% duty.`
      : `Use a neocloud API — at ${dutyText}% duty ${noBillClause}. Self-host (${basis}, the cheaper basis) is a fixed ${money(e.selfHostMonthly)}/mo whether or not it serves anything.`
  }

  // What the SAME workload would cost on a frontier closed API — the baseline a
  // team is really choosing against when they consider self-hosting an open model.
  // Skipped on slim calls (/api/compare discards frontierAPI, secondSource, caveats).
  const frontier = slim ? null : frontierModels(feed).map((f) => {
    const fp = apiPricing(f.price, { monthlyTokens: e.monthlyTokens, outputShare, cacheHitPct, batchPct })
    return {
      id: f.id, label: f.label, org: f.org, tier: f.tier,
      inPer1MUSD: f.price.in, outPer1MUSD: f.price.out,
      effectivePer1MUSD: price(fp.effectivePer1M), monthlyUSD: round(fp.monthly),
      vsSelfHost: e.selfHostMonthly > 0 ? round(fp.monthly / e.selfHostMonthly) : null,
      feedKey: f.price.keys[0]
    }
  })
  const secondSource = slim ? null : crossCheck(m.id, m.price.in, orSnap)

  return {
    model: { id: m.id, label: m.label, params: m.params, active: m.active, license: m.license, commercial: m.commercial, modality: m.modality, contextK: m.ctx, cutoff: m.cutoff, org: m.org, country: m.country },
    workload: {
      peakTokPerMin: Math.round(peakTokPerMin), dutyPct: round(dutyPct),
      outputShare: round(outputShare), monthlyTokens: Math.round(e.monthlyTokens),
      dailyTokens: Math.round(w.dailyTokens), statedAs: w.stated,
      cacheHitPct, batchPct, precision, gpu: g.id,
      // `mode` was the one input with no echo, so a caller could not tell whether
      // their request was honoured or substituted.
      mode: modeReq,
      shape: shape.id,
      precisionBasis: q.precision ? 'caller-specified' : `${nat.basis} — ${nat.label}`
    },
    gpuPricing: {
      id: g.id, name: g.name, rentHrUSD: g.rentHr, source: g.rentSource, asOf: g.rentAsOf,
      spread: g.rentSpread, capexUSD: g.capex, capexAsOf: CAPEX_AS_OF,
      note: g.rentSource === 'live'
        ? 'Rental price is the live median across currently-rentable community-marketplace offers; enterprise/contracted capacity costs more. Capex is a dated constant.'
        : 'Live GPU feed unavailable — rental price is a dated constant.'
    },
    verdict,
    recommendation,
    sovereign,
    selfHost: {
      basis, gpus: e.numGpus, vramGB: e.vram, capexUSD: round(e.capex),
      // WHAT CHOSE `gpus` ABOVE. The fleet is replicas × GPUs-per-replica, and
      // those come from two different layers — VRAM fit and the fitted
      // throughput model. A caller reading "2" cannot tell which, and the two
      // behave differently under error: on the VRAM floor a better-than-modelled
      // throughput cannot shrink the fleet, so the throughput layer — the one
      // with the fewest anchors behind it — is one-sided there and dominant
      // above it. Read off the engine object that sized the fleet, not
      // re-derived here from `gpus` and `replicas`.
      boundBy: e.binding,
      boundByNote: BINDING_CONSTRAINT[e.binding].note,
      replicas: e.replicas,
      gpusPerReplica: e.gpusPerReplica,
      // Redundancy is applied on top of the sized fleet, so `boundBy` describes
      // the usable GPUs rather than the ones a sovereign deployment also buys.
      redundantGpus: e.numGpus - e.usableGpus,
      monthlyUSD: round(e.selfHostMonthly), per1MUSD: price(e.selfHostPer1M),
      // What this fleet can physically deliver in a day. It is NOT
      // breakEvenTokensPerDay, which is a cost crossover and not a capacity at
      // all — /api/budget read the crossover into budget.js's `ceilingPerDay`
      // ("what this option can serve for the money") and published 787M where the
      // page, reading this field, showed 1.83B for the same inputs. It was
      // reachable only because this block did not expose the right quantity.
      fleetCeilingPerDay: Number.isFinite(e.fleetCeilingPerDay) ? Math.round(e.fleetCeilingPerDay) : null,
      // `breakEvenDutyPct` is on the SAME 0-100 scale as the dutyPct input, so
      // `dutyPct > breakEvenDutyPct` is a valid read. `breakEvenDuty` is the old
      // 0-1 fraction, kept because it is published, and deprecated because it sat
      // next to a percent under a name that implied the same unit — a reader
      // comparing duty 33 against break-even 0.47 reached the opposite of the
      // verdict two keys away.
      breakEvenDutyPct: e.breakEvenDuty > 1 ? null : round(e.breakEvenDuty * 100),
      breakEvenDuty: e.breakEvenDuty > 1 ? null : round(e.breakEvenDuty),
      breakEvenDutyDeprecated: 'breakEvenDuty is a 0-1 fraction; use breakEvenDutyPct (0-100), which matches the dutyPct input.',
      breakEvenTokensPerDay: Number.isFinite(e.breakEvenTokensPerDay) ? Math.round(e.breakEvenTokensPerDay) : null,
      // Explains a null above: the crossover exists arithmetically but lies beyond
      // what this fleet can physically serve, so quoting it would be misleading.
      breakEvenBeyondFleetCapacity: !!e.breakEvenExceedsCapacity,
      paybackMonths: e.paybackMonths != null ? round(e.paybackMonths) : null,
      rent: { monthlyUSD: round(eRent.selfHostMonthly), per1MUSD: price(eRent.selfHostPer1M), gpus: eRent.numGpus },
      own: {
        monthlyUSD: round(eOwn.selfHostMonthly), per1MUSD: price(eOwn.selfHostPer1M), gpus: eOwn.numGpus,
        // The same monthly with the amortised purchase price taken back out, for
        // anyone charging the capex on day one instead (see computeBudget).
        // `monthlyUSD` contains (capex - residual)/amortMonths plus the overhead
        // levied on it; adding capex beside it pays for the hardware twice.
        //
        // Read off the engine (hwcalc's `opexExCapex`), not rebuilt here. The
        // budget page answers the same question from the same quantity, and the
        // whole point of #93 is that a surface re-deriving an input is the same
        // failure as one re-deriving an arithmetic.
        monthlyExCapexUSD: round(eOwn.opexExCapex)
      }
    },
    neocloud: {
      // Same model, served per-token. Priced from real input/output rates.
      source: m.price.source,
      inPer1MUSD: m.price.in, outPer1MUSD: m.price.out,
      // Machine-readable answer to "was my cacheHitPct actually used?". On a
      // curated blended price it is not, and until now only a prose caveat said so.
      cacheApplied: !!e.api.cacheApplied,
      batchFactor: round(e.api.batchFactor),
      splitPricing: !!e.api.splitPricing,
      cacheReadPer1MUSD: e.api.cacheReadRate != null ? price(e.api.cacheReadRate) : null,
      listPer1MUSD: price(e.api.listPer1M),
      effectivePer1MUSD: price(e.apiPer1M),
      monthlyUSD: round(e.apiMonthly),
      livePrice: !!m.livePrice,
      // The provider spread is the biggest single source of error in this whole
      // comparison — surfaced, not hidden behind a median.
      providerSpread: m.price.spread
        ? { providers: m.price.spread.n, inMin: m.price.spread.inMin, inMax: m.price.spread.inMax, outMin: m.price.spread.outMin, outMax: m.price.spread.outMax, servedBy: m.price.spread.providers }
        : null,
      feedKeys: m.price.keys.slice(0, 8)
    },
    frontierAPI: frontier,
    // Second, independent source. Agreement raises confidence; disagreement is
    // reported rather than smoothed away, and serving precision is disclosed so
    // the self-host precision you picked is compared like for like. It carries its
    // own `asOf`/`ageDays`/`stale`, because it is a different feed on a different
    // cadence from the one `pricesAsOf` below dates.
    secondSource,
    // Dates the LiteLLM feed, which priced `neocloud` above — and nothing else in
    // this payload. One date held over two feeds of different vintages is the §3
    // failure of docs/architecture.md, and `secondSource` is a second vintage.
    pricesAsOf: feed?.asOf || null,
    caveats: slim ? [] : [
      'Throughput (tokens/sec) is fitted to third-party vLLM serving benchmarks at batch 256, not measured in-house; it has no batch-size or context-length term.',
      DECLINE_CAVEAT,
      'Different models use different tokenizers, so token-based price comparisons across models are approximate.',
      m.price.source === 'curated'
        // This read "cache and batch discounts are not applied" and was wrong about
        // batch: a curated price is blended, so the flat batch factor multiplies it
        // perfectly well. Only cache needs the input/output split, so only cache is
        // dropped. Stating it the other way under-reported a real 50% discount.
        ? `${m.label} has no per-token match in the live feed — its price is a curated, directional blended figure with no input/output split. Cache savings therefore cannot be applied to it (any cacheHitPct you passed is ignored — see neocloud.cacheApplied); the batch discount still applies, since it multiplies the blended rate.`
        : `Price is the MEDIAN across ${m.price.spread.n} live provider listings; the spread is in neocloud.providerSpread.`,
      e.api.cacheApplied && e.api.cacheReadIsEstimate
        ? 'No provider cache-read rate in the feed for this model — cache savings assume 10% of the input rate.'
        : null,
      batchPct > 0 ? 'Batch discount modeled as a flat 50% (the rate OpenAI, Anthropic and Gemini all charge); batch trades latency for price.' : null,
      cacheHitPct > 0 ? 'Cache savings apply to INPUT tokens only, and ignore cache-write premiums and TTL expiry.' : null,
      (() => {
        if (!secondSource) return null
        const bits = []
        if (secondSource.agrees === false) bits.push(secondSource.note)
        if (secondSource.quantization?.mixed) {
          bits.push(`Providers serve ${m.label} at ${secondSource.quantization.distinctPrecisions} different precisions (${Object.keys(secondSource.quantization.byPrecision).filter((k) => k !== 'unknown').join(', ')}). You selected ${precision} for self-hosting, so the API median is NOT a like-for-like comparison — a cheap listing may be a heavily quantized one.`)
        }
        if (secondSource.uptime && secondSource.uptime.min < 95) bits.push(`Observed provider uptime on this model ranges ${secondSource.uptime.min}%-${secondSource.uptime.max}%. The API side of this comparison assumes availability; the cheapest provider is not always the reliable one.`)
        return bits.length ? bits.join(' ') : null
      })(),
      m.commercial ? null : `${m.label} is non-commercial (${m.license}) — a paid license is required to self-host it in a product.`
    ].filter(Boolean)
  }
}

// The inverse question: given a budget, what can this team actually do?
//
// Built ON TOP of computeDecision rather than beside it. Every cost here is one the
// decision endpoint already returns; this only filters, ranks and projects them. A
// second place that computes a price is a second place that disagrees with the
// paper.
export function computeBudget(q, feed, gpuFeed, orSnap) {
  const d = computeDecision(q, feed, gpuFeed, orSnap)
  if (d && d.error) return d

  const capitalNow = q.capitalNow != null ? +q.capitalNow : 0
  const monthlyBudget = q.monthlyBudget != null ? +q.monthlyBudget : 0
  const horizonMonths = q.horizonMonths != null ? +q.horizonMonths : 36

  // Renting has no capex: you are paying for someone else's. Owning does, and that
  // single asymmetry is what the amortised monthly figure erases.
  //
  // `ceilingPerDay` is what budget.js turns into `servesPerDay`, and its own
  // comment defines that as "what this option can serve for the money". It was
  // fed breakEvenTokensPerDay — a cost crossover, not a capacity — so the endpoint
  // answered 787M tokens/day where the page answered 1.83B for identical inputs,
  // and ranked the metered API above a fleet that in fact serves more. The guard
  // is the page's own (BudgetView), kept so the two surfaces null in the same
  // cases rather than in different ones.
  const options = [
    {
      id: 'own',
      label: 'Own the GPUs',
      upfront: d.selfHost.capexUSD ?? 0,
      // NOT own.monthlyUSD: that figure already carries the amortised purchase
      // price, and budgetPlan computes totalOverHorizon = upfront + monthly x T,
      // so charging both pays for the hardware twice — 7.7 times over at the
      // 240-month horizon the input accepts. Capex belongs in `upfront`, where
      // the cashflow test can see it, and nowhere else.
      monthly: d.selfHost.own.monthlyExCapexUSD,
      ceilingPerDay: d.selfHost.breakEvenBeyondFleetCapacity ? null : d.selfHost.fleetCeilingPerDay
    },
    {
      id: 'rent',
      label: 'Rent the GPUs',
      upfront: 0,
      monthly: d.selfHost.rent.monthlyUSD,
      ceilingPerDay: d.selfHost.breakEvenBeyondFleetCapacity ? null : d.selfHost.fleetCeilingPerDay
    },
    {
      id: 'api',
      label: `Neocloud API (${d.model.label})`,
      upfront: 0,
      monthly: d.neocloud.monthlyUSD,
      meteredPer1M: d.neocloud.effectivePer1MUSD
    }
  ]

  const plan = budgetPlan({ options, capitalNow, monthlyBudget, horizonMonths })

  return {
    model: d.model,
    workload: d.workload,
    budget: { capitalNow, monthlyBudget, horizonMonths, totalBudget: plan.totalBudget },
    options: plan.options.map((o) => ({
      id: o.id, label: o.label,
      upfrontUSD: round(o.upfront), monthlyUSD: round(o.monthly),
      totalOverHorizonUSD: round(o.totalOverHorizon),
      reachable: o.cashflowFeasible,
      affordableInTotal: o.totalFeasible,
      blockedBy: o.blockedBy,
      capitalShortUSD: round(o.capitalShort),
      runRateShortUSD: round(o.runRateShort),
      servesPerDay: o.servesPerDay != null ? Math.round(o.servesPerDay) : null
    })),
    best: plan.best ? plan.best.id : null,
    outOfReach: plan.outOfReach.map((o) => o.id),
    crossovers: plan.crossovers,
    cumulative: cumulative(plan.options, horizonMonths),
    verdict: budgetVerdict(plan),
    pricesAsOf: d.pricesAsOf,
    caveats: [
      ...d.caveats,
      'Owning is charged as its purchase price up front plus its running cost per month, so this option\'s monthlyUSD is lower than /api/decide\'s selfHost.own.monthlyUSD, which amortises the purchase into the month instead. The horizon total therefore carries the hardware exactly once, at full price and with no resale credit.',
      'Capex is a dated constant, not a live feed, and a real purchase is negotiated.',
      'No cost of capital is modelled. Money spent up front is treated as worth the same as money spent in month 36, which favours owning.',
      'The amortisation period the cost model uses is a financing assumption, not a technical one. Compare it against the crossover month below before trusting either.'
    ]
  }
}

// "Which model can I afford?" — the question the per-model budget view cannot ask.
//
// Every competing budget tool ranks the whole catalogue; ours ranked one model at a
// time, which answers "can I afford THIS" and leaves the user to try them in turn.
// Walks the catalogue at one workload and one budget, and reports the best model
// reachable rather than the cheapest option for a model already chosen.
export function computeAffordable(q, feed, gpuFeed, orSnap) {
  const { limit: _ignored, ...rest } = q
  const bad = validateParams(q, { ...DECIDE_PARAMS, limit: { kind: 'number', min: 1, max: 100, note: 'models to consider; the default is the whole catalogue' } })
  if (bad) return bad

  const priced = pricedModels(feed)
  // THE WHOLE CATALOGUE BY DEFAULT. This took the first 20 of a largest-first
  // catalogue, which silently dropped the 35 SMALLEST models — precisely the ones
  // a small budget can afford — and then computed `cheapestAffordable` over what
  // survived: a $500/month budget was told its cheapest option was a model 23
  // cheaper ones beat, under HTTP 200 with nothing saying the set was cut.
  //
  // When a caller does cap it, the cap takes the SMALL end first. This endpoint's
  // question is "what can I afford?", and the answer lives at the cheap end; the
  // largest-first order the catalogue ships in is the right one for /api/compare
  // and the wrong one here.
  const limit = q.limit != null ? Math.min(+q.limit, priced.length) : priced.length
  const considered = [...priced]
    .sort((a, b) => (a.params || 0) - (b.params || 0))
    .slice(0, limit)
  const capitalNow = q.capitalNow != null ? +q.capitalNow : 0
  const monthlyBudget = q.monthlyBudget != null ? +q.monthlyBudget : 0
  const horizonMonths = q.horizonMonths != null ? +q.horizonMonths : 36

  const rows = considered.map((m) => {
    const b = computeBudget({ ...rest, model: m.id }, feed, gpuFeed, orSnap)
    if (b.error) return null
    const reachable = b.options.filter((o) => o.reachable)
    const cheapest = reachable.length
      ? reachable.reduce((a, c) => (c.totalOverHorizonUSD < a.totalOverHorizonUSD ? c : a))
      : null
    return {
      id: m.id, label: m.label, params: m.params, quality: m.quality,
      // Null means nothing fits, which is a result rather than a missing value.
      bestOption: cheapest ? cheapest.id : null,
      monthlyUSD: cheapest ? cheapest.monthlyUSD : null,
      upfrontUSD: cheapest ? cheapest.upfrontUSD : null,
      totalOverHorizonUSD: cheapest ? cheapest.totalOverHorizonUSD : null,
      affordable: !!cheapest,
      // What it would take, so a near miss is actionable rather than just a no.
      shortBy: cheapest ? null : b.options.reduce((a, c) =>
        (c.capitalShortUSD + c.runRateShortUSD < a.capitalShortUSD + a.runRateShortUSD ? c : a))
    }
  }).filter(Boolean)

  const affordable = rows.filter((r) => r.affordable)

  return {
    budget: { capitalNow, monthlyBudget, horizonMonths },
    catalogueTotal: priced.length,
    considered: rows.length,
    limit,
    // Same contract /api/compare carries: `considered` is what was ranked,
    // `truncated` says whether that was everything. Without it the two headline
    // fields below read as answers about the catalogue when they are answers
    // about a slice of it.
    //
    // `truncated` is "I CAPPED this" and nothing else. Deriving it from
    // rows.length would conflate it with "a model failed to price": an uncapped
    // run with one bad row would report truncated:true with no limit in play,
    // pointing the caller at a `limit` they never set while saying nothing about
    // the model that actually went missing. The two are separate facts, so they
    // are separate fields.
    truncated: considered.length < priced.length,
    // Models that were in scope and could not be priced. Zero in normal
    // operation; named rather than silently absent, because the headline fields
    // below are computed over what survived.
    unpriceable: considered.length - rows.length,
    affordableCount: affordable.length,
    // Biggest model that fits, which is the proxy a team actually reasons with.
    largestAffordable: affordable.length
      ? affordable.reduce((a, c) => (c.params > a.params ? c : a)).id
      : null,
    cheapestAffordable: affordable.length
      ? affordable.reduce((a, c) => (c.totalOverHorizonUSD < a.totalOverHorizonUSD ? c : a)).id
      : null,
    models: rows.sort((a, b2) => {
      if (a.affordable !== b2.affordable) return a.affordable ? -1 : 1
      return (b2.params || 0) - (a.params || 0)
    }),
    pricesAsOf: feed?.asOf || null,
    caveats: [
      considered.length < priced.length
        ? `Showing ${considered.length} of ${priced.length} models, smallest first. largestAffordable and cheapestAffordable are computed over the models considered, not over the catalogue — drop 'limit' to rank all of them.`
        : null,
      considered.length > rows.length
        ? `${considered.length - rows.length} of the ${considered.length} models considered could not be priced at this workload and were dropped. That is a gap in the answer, not a cap on it.`
        : null,
      'Quality is an editorial tier, not a benchmark. A bigger model that fits your budget is not automatically the better choice.',
      'Owned hardware is amortised to zero: no resale value is modelled, which overstates what owning costs. See RESIDUAL_VALUE.',
      'No cost of capital is modelled, which flatters owning. It partly offsets the line above, and neither is measured.'
    ].filter(Boolean)
  }
}

// Compare a paginated slice of models at one workload (drives the top-10 view).
export function computeCompare(q, feed, gpuFeed, orSnap) {
  // `model` is set per row here, so accepting it would be a lie about what happens
  // to it. `limit` and `offset` are this endpoint's own.
  const { model: _ignored, ...rest } = DECIDE_PARAMS
  const bad = validateParams(q, {
    ...rest,
    limit: { kind: 'number', min: 1, max: 50, note: 'rows to return, 1-50' },
    offset: { kind: 'number', min: 0, max: 1000, note: 'integer rows to skip for pagination, default 0' }
  })
  if (bad) return bad

  const offset = q.offset != null ? +q.offset : 0
  if (!Number.isInteger(offset)) {
    return {
      error: `'offset' must be an integer, got '${q.offset}'`,
      expects: 'non-negative integer row offset',
      status: 400
    }
  }

  // Resolve catalogue, GPU pricing, and OpenRouter precision map once per request
  // rather than rebuilding all three for every row, and pass slim:true so
  // frontierAPI, secondSource and caveats are never computed only to be dropped.
  const priced = pricedModels(feed)
  const cache = {
    priced,
    gpus: pricedGpus(gpuFeed),
    precisionMap: servingPrecisionMap(orSnap)
  }
  const limit = Math.min(+q.limit || 10, 50)
  const results = priced.slice(offset, offset + limit).map((m) => {
    // Already validated above; re-validating per row would reject `limit`/`offset`.
    const d = computeDecision({ ...q, model: m.id }, feed, gpuFeed, orSnap, { validate: false, slim: true, cache })
    if (d.error) return d
    return {
      id: m.id, label: m.label, verdict: d.verdict, selfHostBasis: d.selfHost.basis,
      selfHostPer1MUSD: d.selfHost.per1MUSD,
      neocloudPer1MUSD: d.neocloud.effectivePer1MUSD,
      priceSource: d.neocloud.source,
      breakEvenDutyPct: d.selfHost.breakEvenDutyPct,
      breakEvenDuty: d.selfHost.breakEvenDuty,
      breakEvenTokensPerDay: d.selfHost.breakEvenTokensPerDay,
      paybackMonths: d.selfHost.paybackMonths
    }
  })
  const firstErr = results.find((r) => r && r.error)
  if (firstErr) return firstErr
  const w = resolveWorkload(q)
  const truncated = offset + results.length < priced.length
  const windowCaveat = results.length === 0 && offset > 0
    ? `Offset ${offset} is past the end of the ${priced.length}-model catalogue; returned 0 rows.`
    : offset > 0
      ? `Showing models ${offset + 1}-${offset + results.length} of ${priced.length} (limit ${limit}, offset ${offset}).`
      : truncated
        ? `Showing ${results.length} of ${priced.length} models. Pass offset=${offset + results.length} to page through the rest (max 50 rows per call).`
        : null
  return {
    workload: {
      peakTokPerMin: Math.round(w.peakTokPerMin), dutyPct: round(w.dutyPct),
      outputShare: round(w.outputShare), statedAs: w.stated,
      precision: q.precision || 'per-model serving precision (see each row)'
    },
    // `count` is what was returned; `catalogTotal`/`offset`/`truncated` say where
    // this page sits in the catalogue and whether more rows remain.
    count: results.length,
    catalogTotal: priced.length,
    limit,
    offset,
    truncated,
    results,
    pricesAsOf: feed?.asOf || null,
    // /api/decide carries its caveats and this endpoint carried none, while
    // emitting two throughput-derived figures per row.
    caveats: [
      'selfHostPer1MUSD and breakEvenTokensPerDay are both throughput-derived. Throughput is graded `published` (fitted to third-party vLLM benchmarks at batch 256, no batch-size or context-length term) — see /api/sources.',
      'breakEvenDuty is a 0-1 fraction and is deprecated; breakEvenDutyPct is on the same 0-100 scale as the dutyPct input.',
      windowCaveat
    ].filter(Boolean)
  }
}

export function catalog(feed) {
  const models = pricedModels(feed)
  const live = models.filter((m) => m.livePrice).length
  return {
    asOf: feed?.asOf || null, live: !!feed?.live, count: models.length,
    // Honest provenance: how much of this catalog is actually feed-priced.
    priceCoverage: { live, curated: models.length - live, livePct: Math.round((live / models.length) * 100) },
    qualityBasis: QUALITY_BASIS,
    models
  }
}

// Provenance for machines — rendered from the SAME registry as the Sources tab,
// so the public claim and the machine-readable one cannot drift.
export function sources() {
  const byConfidence = SOURCE_LAYERS.reduce((a, l) => ({ ...a, [l.confidence]: (a[l.confidence] || 0) + 1 }), {})
  return {
    positioning: 'This tool aggregates public feeds and published figures; it does not generate data. Its contribution is dimensional — making scattered prices, GPU rates and hardware specs comparable in one question.',
    confidenceScale: CONFIDENCE_META,
    summary: byConfidence,
    layers: SOURCE_LAYERS,
    knownGaps: KNOWN_GAPS,
    credits: CREDITS,
    rule: 'Layers marked `estimate` are our own judgement and are flagged wherever they appear. Do not present them as measurements.'
  }
}

// The OpenRouter connector's own surface: freshness, jurisdiction, coverage.
export function openrouter(snap) {
  const fresh = freshness(snap)
  if (!snap) return { ...fresh, refreshWith: 'npm run refresh:openrouter' }
  return {
    ...fresh,
    source: snap.source,
    counts: snap.counts,
    jurisdictions: jurisdictions(snap),
    // Per-catalog-model detail the UI looks up. Deliberately feed-independent:
    // the client computes the LiteLLM-vs-OpenRouter ratio from its own price, so
    // this endpoint stays cacheable and doesn't need the price feed.
    byModel: Object.fromEntries(
      Object.entries(snap.endpoints || {}).map(([id, e]) => {
        const ins = e.providers.map((p) => p.in).filter((v) => v != null).sort((a, b) => a - b)
        const outs = e.providers.map((p) => p.out).filter((v) => v != null).sort((a, b) => a - b)
        const ups = e.providers.map((p) => p.uptime30m).filter((v) => v != null)
        const mid = (a) => (a.length ? (a.length % 2 ? a[a.length >> 1] : (a[(a.length >> 1) - 1] + a[a.length >> 1]) / 2) : null)
        const r4 = (n) => (n == null ? null : Math.round(n * 1e4) / 1e4)
        // Observed serving speed, when the snapshot was taken with an API key.
        // OpenRouter serves these only to authenticated callers, which is why the
        // paper first reported them missing.
        //
        // The SPREAD is the finding, not the median: the same weights served by
        // different providers differ severalfold, so "the tokens/sec of model X" is
        // not a property of the model. Min and max are kept for that reason.
        const tps = e.providers.map((p) => p.throughput30m).filter((v) => v != null).sort((a, b) => a - b)
        const lats = e.providers.map((p) => p.latency30m).filter((v) => v != null).sort((a, b) => a - b)
        return [id, {
          openrouterId: e.orId,
          providers: e.providers.length,
          medianIn: r4(mid(ins)),
          medianOut: r4(mid(outs)),
          quantization: e.quantization,
          uptime: ups.length ? { min: r4(Math.min(...ups)), max: r4(Math.max(...ups)), sampled: ups.length } : null,
          throughput: tps.length
            ? { median: r4(mid(tps)), min: r4(tps[0]), max: r4(tps[tps.length - 1]), sampled: tps.length, unit: 'tokens/sec' }
            : null,
          latency: lats.length
            ? { median: r4(mid(lats)), min: r4(lats[0]), max: r4(lats[lats.length - 1]), sampled: lats.length, unit: 'ms to first token' }
            : null
        }]
      })
    ),
    // Observed serving precision per model — the evidence behind the tool's
    // default precision, shipped to the client so it computes the same answer.
    servingPrecision: servingPrecisionMap(snap),
    // What providers disclose about their own serving — the parity benchmark.
    disclosure: disclosureSummary(snap),
    mixedPrecisionModels: Object.entries(snap.endpoints || {})
      .filter(([, e]) => e.quantization?.mixed)
      .map(([id, e]) => ({
        id, openrouterId: e.orId, providers: e.providers.length,
        precisions: Object.keys(e.quantization.byPrecision).filter((k) => k !== 'unknown'),
        byPrecision: e.quantization.byPrecision
      })),
    unmatched: snap.unmatched || [],
    refreshWith: 'npm run refresh:openrouter',
    caveats: [
      'Weekly batch, not a live call — the server reads a committed snapshot so it keeps working when OpenRouter is unreachable.',
      'Throughput and latency are served only to authenticated callers. They are present when the snapshot was refreshed with an OPENROUTER_API_KEY and null otherwise.',
      'Observed throughput is measured on multi-tenant gateway traffic at an unknown batch size and context length. It is evidence about how fast the API side actually is — NOT a substitute for a self-host throughput estimate, and the two are not like-for-like.',
      'Uptime and quantization are as reported by OpenRouter for traffic routed through their gateway.'
    ]
  }
}

export function frontier(feed) {
  return { asOf: feed?.asOf || null, count: frontierModels(feed).length, models: frontierModels(feed) }
}

// GPU catalog with LIVE rental prices where the marketplace feed reached us.
export async function gpus() {
  const feed = await getGpuPrices()
  return {
    asOf: feed.asOf, live: feed.live, source: feed.source, tier: feed.tier,
    covered: feed.covered,
    capexAsOf: CAPEX_AS_OF,
    capexNote: 'Purchase prices are dated constants, not a live feed — no comparable open feed exists.',
    gpus: pricedGpus(feed),
    caveats: feed.caveats
  }
}
export function providers() { return { neoclouds: NEOCLOUDS } }
export function precisions() { return { precisions: PRECISIONS } }

export const API_INDEX = {
  name: 'should-i-self-host API',
  description: 'Decide whether to self-host an open LLM or use a neocloud API, with live-priced TCO.',
  skill: '/SKILL.md',
  // Unknown and out-of-range params are rejected, not ignored. Stated here because
  // a caller cannot discover it any other way, and because the alternative — a
  // confident answer to a question nobody asked — is undetectable from the payload.
  errors: {
    status: 'Validation failures return 400 with { error, hint, and the accepted set }. Only an unreachable upstream returns 5xx.',
    strictParams: 'Any query param not listed for an endpoint is a 400, with the closest accepted name suggested.',
    acceptedDecideParams: Object.fromEntries(Object.entries(DECIDE_PARAMS).map(([k, v]) =>
      [k, v.kind === 'number' ? `number ${v.min}-${v.max}${v.note ? ` (${v.note})` : ''}` : v.kind === 'oneOf' ? v.values.join('|') : v.kind]))
  },
  // EVERY ROUTE THIS SERVER SERVES UNDER /api, because the 404 body tells callers
  // "GET /api lists every available endpoint" and that sentence has to be true.
  //
  // It was not. /api/benchmarks — the two measured runs this project spent $7.86 to
  // obtain, the only `measured` evidence it owns — was missing, so an agent following
  // SKILL.md could not discover the data the paper most wants read, and a caller who
  // typo'd the path got a 404 claiming completeness next to a list that omitted the
  // route they were reaching for. health, stats and subscribe were missing with it.
  //
  // test/api-index.test.js derives the route list from server/index.js and fails on
  // any route this object does not name, so the next route added cannot quietly fall
  // out of the index the way these four did.
  endpoints: {
    'GET /api': 'This index: every endpoint, the accepted /api/decide params, and how validation failures are reported.',
    'GET /api/decide': `Verdict + full TCO for one model. Workload EITHER as dailyRequests + avgTokensIn + avgTokensOut + peakiness, OR as peakTokPerMin + dutyPct + outputShare. avgTokensIn, avgTokensOut and peakiness default to the selected shape's own profile, so shape is a traffic profile and not just a context length. Also: model, precision, gpu, mode(rent|own|auto), sovereign(${BOOL_TRUE.join('|')} / ${BOOL_FALSE.join('|')}), cacheHitPct, batchPct. Break-even comes back as breakEvenDutyPct (0-100, same scale as dutyPct); breakEvenDuty is the deprecated 0-1 form. selfHost.fleetCeilingPerDay is what the fleet can serve; breakEvenTokensPerDay is a cost crossover and not a capacity. selfHost.boundBy says which layer chose the fleet — 'vram' (one replica, sized to fit), 'throughput' (several replicas, sized by the fitted throughput model) or 'demand' (one replica on one card). On a VRAM floor a better-than-modelled throughput cannot shrink the fleet, so an error in that layer is one-sided there and two-sided above it.`,
    'GET /api/affordable': 'Which model can I afford? Walks the catalogue at one workload and one budget and returns, per model, the cheapest reachable option — or what it would take. Ranks the whole catalogue unless limit says otherwise, and says so via truncated + catalogueTotal; `truncated` means a cap was in play, and `unpriceable` counts models that were in scope and could not be priced. Takes every /api/decide param plus capitalNow, monthlyBudget, horizonMonths and limit.',
    'GET /api/budget': 'The inverse question: given capitalNow + monthlyBudget + horizonMonths, which options are actually reachable, which is cheapest over the horizon, and which is cheaper but unaffordable. Takes every /api/decide param plus those three. Owning needs its capex on day one; an amortised monthly figure hides that, so owning is charged as upfrontUSD plus a running monthlyUSD that excludes the amortisation. servesPerDay is physical capacity for the two self-host options and what the monthly budget buys for the metered one.',
    'GET /api/compare': 'Compare a slice of models at a workload. Query: limit (1-50), offset (integer, default 0), plus any /api/decide workload param except model. Uses slim row computation and reports offset + truncated + catalogTotal so the entire catalogue is reachable.',
    'GET /api/models': 'The full model catalog with dimensions (size, context, license, modality, cutoff) and live input/output pricing with provider spread. Count is in the response, not in this description — it changes.',
    'GET /api/history': 'Price history reconstructed from the price feed\'s own git history: fixedBasket (the same models over time) and cheapestAvailable (includes new entrants). Call this instead of repeating "~10x/year", which the data does not support.',
    'GET /api/openrouter': 'OpenRouter connector: snapshot freshness, provider jurisdictions (HQ + datacenters), and which models are served at more than one precision.',
    'GET /api/sources': 'Full provenance: every data layer with its source, refresh cadence, confidence class and limitations, plus known gaps and upstream credits.',
    'GET /api/frontier': 'Frontier closed-model API prices (GPT / Claude / Gemini) from the live feed — the baseline self-hosting is judged against.',
    'GET /api/providers': 'Neocloud providers + reference pricing.',
    'GET /api/gpus': 'GPU catalog (VRAM, rent/own price, power).',
    'GET /api/precisions': 'Serving precisions (fp16/fp8/int4).',
    'GET /api/prices': 'The dated live pricing feed (LiteLLM).',
    'GET /api/benchmarks': 'Every submitted throughput measurement: one entry per run, with hardware, model, precision, the tokens/sec observed and the confidence grade it was awarded. These are the only measured numbers in the project; everything else on this index is published, derived or estimated. 503 rather than 500 on a deployment that shipped without data/.',
    'GET /api/benchmarks/:filename': 'One run in full, exactly as committed under data/benchmarks, including the sweep points the summary reduces. Filename as listed by GET /api/benchmarks.',
    'GET /api/stats': 'First-party request counts — surface, caller class, endpoint, and how many analytics forwards were dropped at the per-minute ceiling. Counts only: no IPs, no cookies, no identifiers, no per-request records.',
    'GET /api/health': 'Liveness. { ok: true } and nothing else; exempt from the redirect the legacy hostname applies.',
    'GET /api/subscribe': 'What POST /api/subscribe expects, so the contract is discoverable without sending an address.',
    'POST /api/subscribe': 'Mailing-list signup. Body { email }. Anything that is not a usable address — including a non-string — is a 400 with JSON, never an error page. 503 when the deployment has no webhook configured, because losing an address silently is worse than refusing it.'
  }
}
