import { MODELS, PRECISIONS } from './hwdata.js'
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
