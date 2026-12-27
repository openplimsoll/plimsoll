import { GPUS, MODELS, PRECISIONS } from './hwdata.js'
import { TRAFFIC_SHAPES, WORKLOAD_SHAPES } from './hwcalc.js'

// The landing workload IS a workload shape, read out of the shape table rather
// than retyped beside it. Decide's shape control only applies avgIn/avgOut/
// peakiness when it is clicked, so a default that merely claimed shapeId 'chat'
// while carrying other token sizes gave the landing page an answer belonging to
// no shape: clicking the already-highlighted "Interactive chat" moved the
// neocloud bill 41% and flipped break-even from 63% to never, and every
// unparameterised share link and screenshot carried the orphan figure.
const DEFAULT_SHAPE = WORKLOAD_SHAPES.find((w) => w.id === 'chat')

// Default Estimate view inputs, matching Decide.jsx's initial landing state.
export const ESTIMATE_DEFAULTS = {
  // The landing model. This used to be deepseek-v3 — a 671B MoE needing >100 GPUs,
  // and the one model the paper flags as a known blind spot (over-predicted ~5x).
  // Opening on the pathological case made the tool's most extreme number its first
  // impression and hid the actual finding, which is that VRAM fit decides the answer
  // and the answer therefore differs enormously by model.
  modelId: 'llama-70b',
  shapeId: DEFAULT_SHAPE.id,
  inputMode: 'requests',
  dailyRequests: 200000,
  avgIn: DEFAULT_SHAPE.avgIn,
  avgOut: DEFAULT_SHAPE.avgOut,
  peakiness: DEFAULT_SHAPE.peakiness,
  rawPeak: 100000,
  rawDuty: 30,
  cacheHitPct: 0,
  batchPct: 0,
  sovereign: false,
  precisionOverride: null,
  // Budget constraints. Zero capital is the honest default for a small team, and
  // it is the case the cost model previously could not express at all.
  capitalNow: 0,
  monthlyBudget: 0,
  horizonMonths: 36
}

const MODEL_IDS = new Set(MODELS.map((m) => m.id))
const SHAPE_IDS = new Set(WORKLOAD_SHAPES.map((w) => w.id))
const PRECISION_IDS = new Set(PRECISIONS.map((p) => p.id))
const PEAKINESS_VALUES = new Set(TRAFFIC_SHAPES.map((s) => s.id))

function parseNum(raw, fallback, { min = 0, max = Infinity } = {}) {
  if (raw == null || raw === '') return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function parseBool(raw, fallback) {
  if (raw === '1' || raw === 'true') return true
  if (raw === '0' || raw === 'false') return false
  return fallback
}

// Parse a URL query string (e.g. window.location.search) into validated Decide state.
export function decodeEstimateSearch(search) {
  const params = new URLSearchParams(search || '')
  const d = ESTIMATE_DEFAULTS

  const rawModel = params.get('model')
  const modelId = rawModel && MODEL_IDS.has(rawModel) ? rawModel : d.modelId

  const rawShape = params.get('shape')
  const shapeId = rawShape && SHAPE_IDS.has(rawShape) ? rawShape : d.shapeId

  const rawMode = params.get('mode')
  const inputMode = rawMode === 'requests' || rawMode === 'peak' ? rawMode : d.inputMode

  const rawPeakiness = params.get('peakiness')
  const parsedPeakiness = rawPeakiness != null && rawPeakiness !== '' ? Number(rawPeakiness) : NaN
  const peakiness = PEAKINESS_VALUES.has(parsedPeakiness) ? parsedPeakiness : d.peakiness

  const rawPrec = params.get('prec')
  const precisionOverride = rawPrec && PRECISION_IDS.has(rawPrec) ? rawPrec : d.precisionOverride

  return {
    modelId,
    shapeId,
    inputMode,
    dailyRequests: parseNum(params.get('req'), d.dailyRequests, { min: 0 }),
    avgIn: parseNum(params.get('in'), d.avgIn, { min: 0 }),
    avgOut: parseNum(params.get('out'), d.avgOut, { min: 0 }),
    peakiness,
    rawPeak: parseNum(params.get('peak'), d.rawPeak, { min: 0 }),
    rawDuty: parseNum(params.get('duty'), d.rawDuty, { min: 1, max: 100 }),
    cacheHitPct: parseNum(params.get('cache'), d.cacheHitPct, { min: 0, max: 95 }),
    batchPct: parseNum(params.get('batch'), d.batchPct, { min: 0, max: 100 }),
    sovereign: parseBool(params.get('sov'), d.sovereign),
    capitalNow: parseNum(params.get('cap'), d.capitalNow, { min: 0, max: 1e9 }),
    monthlyBudget: parseNum(params.get('mo'), d.monthlyBudget, { min: 0, max: 1e8 }),
    horizonMonths: parseNum(params.get('hz'), d.horizonMonths, { min: 1, max: 240 }),
    precisionOverride
  }
}

// Serialize Decide state to a readable query string, omitting default values so
// the landing URL stays clean and shared links stay short and hand-editable.
//
// ONE RULE, APPLIED TO EVERY FIELD: a field is in the URL when it differs from the
// default, and the comparison is against the default — never against zero, never
// against truthiness, and never conditional on another field. The guards used to
// be a mixture (`> 0` for the budget fields, bare truthiness for sovereign and
// precision, and an `hz` that rode on the monthly budget), and each variant loses
// a value the sharer deliberately chose: a capital-only budget with a 240-month
// horizon shared as "?cap=250000" and reconstructed at 36 months, changing every
// total, the table header and whether the crossover is reported at all.
//
// Fields the current input mode does not price are carried too. They cost nothing
// when untouched, and `mode` itself is in the URL, so a recipient who flips the
// toggle must land on the sharer's other-mode inputs rather than on the defaults.
export function encodeEstimateSearch(state) {
  const d = ESTIMATE_DEFAULTS
  const params = new URLSearchParams()

  if (state.modelId !== d.modelId) params.set('model', state.modelId)
  if (state.inputMode !== d.inputMode) params.set('mode', state.inputMode)
  if (state.rawPeak !== d.rawPeak) params.set('peak', String(state.rawPeak))
  if (state.rawDuty !== d.rawDuty) params.set('duty', String(state.rawDuty))
  if (state.dailyRequests !== d.dailyRequests) params.set('req', String(state.dailyRequests))
  if (state.peakiness !== d.peakiness) params.set('peakiness', String(state.peakiness))
  if (state.avgIn !== d.avgIn) params.set('in', String(state.avgIn))
  if (state.avgOut !== d.avgOut) params.set('out', String(state.avgOut))
  if (state.shapeId !== d.shapeId) params.set('shape', state.shapeId)
  // Only a named precision is expressible; `prec` absent means "follow the model".
  if (state.precisionOverride && state.precisionOverride !== d.precisionOverride) {
    params.set('prec', state.precisionOverride)
  }
  if (state.cacheHitPct !== d.cacheHitPct) params.set('cache', String(state.cacheHitPct))
  if (state.batchPct !== d.batchPct) params.set('batch', String(state.batchPct))
  if (state.sovereign !== d.sovereign) params.set('sov', state.sovereign ? '1' : '0')
  if (state.capitalNow !== d.capitalNow) params.set('cap', String(Math.round(state.capitalNow)))
  if (state.monthlyBudget !== d.monthlyBudget) params.set('mo', String(Math.round(state.monthlyBudget)))
  if (state.horizonMonths !== d.horizonMonths) params.set('hz', String(Math.round(state.horizonMonths)))

  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

// ── The fit page ─────────────────────────────────────────────────────────────
//
// Separate parameter names from the estimate's, and deliberately so. Both views
// write the same query string on the same path, so a shared name would mean one
// surface silently reinterpreting the other's value: `prec` on the estimate pins
// the serving precision for a cost model, and on the fit page it pins the
// precision a replica is weighed at. Same word, two meanings, and a link copied
// between them would carry a number that reads fine and means something else.
//
// The view itself travels in the hash rather than the query, because Decide and
// BudgetView both rewrite the query on mount and both preserve the hash.

const GPU_IDS = new Set(GPUS.map((g) => g.id))

// The default box is the question the roadmap actually quotes — "I have two 3090s,
// what can I run?" — so the landing state is the one someone arrives asking.
//
// The serving point departs from hwcalc's DEFAULT_SERVING (1024 tokens, 256
// concurrent) ON PURPOSE, and the departure needs saying. That default exists to
// make sizing and the throughput fit describe the same machine, because the
// benchmark behind the throughput anchors ran at batch 256. This page publishes no
// throughput figure, so that coupling buys nothing here — and 256 concurrent
// requests is not the workload of somebody asking what runs on the two cards under
// their desk. It would answer "nothing", which is true of a workload nobody on this
// page has. 4,096 tokens at 8 concurrent users is a small-team serving point; both
// are inputs, and moving them is the whole point of the page.
export const FIT_DEFAULTS = {
  gpuId: 'rtx3090',
  cards: 2,
  // Raw memory, for hardware the catalogue does not carry. Null means "use the
  // card and count above"; a number overrides both.
  vramGB: null,
  ctxTokens: 4096,
  concurrency: 8,
  // Null means "report the most faithful precision that fits", which is the
  // question most people are asking. A pinned value answers a narrower one.
  precision: null
}

export function decodeFitSearch(search) {
  const params = new URLSearchParams(search || '')
  const d = FIT_DEFAULTS

  const rawGpu = params.get('box')
  const gpuId = rawGpu && GPU_IDS.has(rawGpu) ? rawGpu : d.gpuId

  const rawPrec = params.get('fprec')
  const precision = rawPrec && PRECISION_IDS.has(rawPrec) ? rawPrec : d.precision

  // A raw figure only counts when it is a usable amount of memory. Zero and
  // nonsense fall back to the card, rather than producing a box that fits nothing
  // and looks like an answer.
  const rawVram = params.get('vram')
  const vram = rawVram == null || rawVram === '' ? null : Number(rawVram)
  const vramGB = Number.isFinite(vram) && vram > 0 ? Math.min(100000, vram) : d.vramGB

  return {
    gpuId,
    cards: Math.round(parseNum(params.get('cards'), d.cards, { min: 1, max: 1024 })),
    vramGB,
    ctxTokens: Math.round(parseNum(params.get('fctx'), d.ctxTokens, { min: 1, max: 10_000_000 })),
    concurrency: Math.round(parseNum(params.get('fconc'), d.concurrency, { min: 1, max: 100_000 })),
    precision
  }
}

// Same rule as encodeEstimateSearch: a field is in the URL when it differs from
// the default, compared against the default and never against zero or truthiness.
export function encodeFitSearch(state) {
  const d = FIT_DEFAULTS
  const params = new URLSearchParams()

  if (state.gpuId !== d.gpuId) params.set('box', state.gpuId)
  if (state.cards !== d.cards) params.set('cards', String(Math.round(state.cards)))
  if (state.vramGB !== d.vramGB) params.set('vram', String(state.vramGB))
  if (state.ctxTokens !== d.ctxTokens) params.set('fctx', String(Math.round(state.ctxTokens)))
  if (state.concurrency !== d.concurrency) params.set('fconc', String(Math.round(state.concurrency)))
  if (state.precision && state.precision !== d.precision) params.set('fprec', state.precision)

  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

// What the fit module should be handed for this state. One place, so the page and
// any future endpoint cannot disagree about which of `vramGB` and the card pair
// wins — the estimate API and the estimate page disagreed about their inputs for
// months (test/api-page-parity.test.js) and this is the same shape of mistake.
export function fitBoxFor(state) {
  return state.vramGB != null && state.vramGB > 0
    ? { vramGB: state.vramGB }
    : { gpuId: state.gpuId, count: state.cards }
}
