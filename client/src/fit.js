// THE REVERSE QUESTION — "I have two 3090s, what can I run?"
//
// Everywhere else in this tool you name a model and the fleet falls out of
// gpusNeeded(). Here the hardware is FIXED and the catalogue is the unknown, which
// turns vramNeed() and the KV term from a result into the binding constraint. Same
// arithmetic, read the other way round.
//
// ── What this module deliberately does not answer ────────────────────────────
//
// No tokens/sec, no price, no $/1M, no self-host-versus-API verdict. That is not
// an oversight, and it is not modesty either — it is the only honest shape the
// answer can have today:
//
//   · throughput.js is fitted over roughly 2039–8000 GB/s of memory bandwidth.
//     Every consumer card someone is likely to type into this page sits below that
//     floor by a factor of two or more, so a tokens/sec figure here would be an
//     extrapolation reported as a measurement.
//   · gpu-capex is seven hand-entered constants whose own comment says they must
//     not be presented as live, and a box someone already owns has a sunk price
//     this project does not know.
//
// A FIT answer needs neither. It needs weights, KV architecture and card memory,
// all of which this repository has and dates. So the page ships the part the
// evidence supports and says plainly what it is withholding.
//
// ── Why a fit is not a card count ────────────────────────────────────────────
//
// gpusNeeded() is a plain ceiling division: memory required over memory per card.
// Across the catalogue that produces counts no serving engine will launch — 19
// cards for one model on one card type, 83 for another. A replica is sharded with
// TENSOR PARALLELISM, and the degree is not a free integer:
//
//   · the degree must divide the model's attention-head count, and head counts in
//     this catalogue's generation are powers of two;
//   · a single node tops out at eight accelerators. Past that you are into
//     pipeline parallelism across nodes, which is a different deployment with
//     different failure modes, and not something a question about one box can
//     promise.
//
// So the degrees that actually get launched are 1, 2, 4 and 8, and a box of three
// cards serves ONE replica from two of them. The third is not unusable — it can
// hold a second replica — but it cannot make the first replica bigger, and a page
// that added it to the memory budget would be describing a deployment nobody can
// run. #35 is the open issue that tensor parallelism is modelled here and not
// measured; this module does not close it, it only refuses to report a fleet shape
// that no serving engine accepts.
//
// KNOWN BIAS, stated because it points one way: hwdata.js carries KV heads, not
// attention heads, so divisibility cannot be checked per model. The power-of-two
// rule is therefore applied to every entry. A model with, say, 40 attention heads
// could legally run at degree five and this module will still call that
// undeployable. The rule UNDER-reports fits; it never invents one.

import { GPUS, MODELS, PRECISIONS, nativePrecisionFor } from './hwdata.js'
import { vramBreakdown, DEFAULT_SERVING } from './hwcalc.js'
import { fitBoundaries } from './sensitivity.js'

// Accelerators in one node. Eight is the standard HGX/NVLink chassis and the point
// past which a replica stops being a single-box question.
export const MAX_TP_DEGREE = 8

// Tensor-parallel degrees a serving engine will actually launch, smallest first.
export const TP_DEGREES = [1, 2, 4, 8]

const nextTpDegree = (cards) => TP_DEGREES.find((d) => d >= cards) ?? null

const bytesFor = (id) => PRECISIONS.find((p) => p.id === id)?.bytesPerParam ?? 2

// How many of a box's cards one replica can use. Largest launchable degree that
// the box can cover — so three cards give two, and twelve give eight.
export function deployableDegree(cards) {
  const n = Math.floor(Number(cards) || 0)
  if (n < 1) return 0
  return TP_DEGREES.filter((d) => d <= Math.min(n, MAX_TP_DEGREE)).at(-1) ?? 0
}

// Normalise the two ways someone describes what they own.
//
//   { gpuId: 'rtx3090', count: 2 }  — a card from the catalogue, times a count
//   { vramGB: 48 }                  — a raw memory figure, for hardware we do not list
//
// The raw form is modelled as ONE pool rather than as cards, which means it is
// charged no collectives allowance. That is deliberate and it is optimistic: a real
// two-card box pays for the collective buffers and this one does not, so the raw
// form will occasionally say something fits that the equivalent pair of cards
// cannot hold. `synthetic` travels on the result so a surface can say so.
export function resolveBox(box = {}) {
  if (box.gpuId) {
    const gpu = GPUS.find((g) => g.id === box.gpuId)
    if (!gpu) return null
    const cards = Math.max(1, Math.floor(Number(box.count) || 1))
    const usable = deployableDegree(cards)
    return {
      gpu,
      label: cards === 1 ? gpu.name : `${cards}× ${gpu.name}`,
      cards,
      vramPerCard: gpu.vram,
      totalVram: cards * gpu.vram,
      usableCards: usable,
      // Memory one replica can actually be given, which is what every fit below is
      // measured against. It is NOT cards × VRAM unless the count is a launchable
      // tensor-parallel degree.
      replicaVram: usable * gpu.vram,
      strandedCards: cards - usable,
      synthetic: false
    }
  }

  const vram = Number(box.vramGB)
  if (!(vram > 0)) return null
  const gpu = { id: 'custom', name: `${vram} GB`, vram }
  return {
    gpu,
    label: `${vram} GB of VRAM`,
    cards: 1,
    vramPerCard: vram,
    totalVram: vram,
    usableCards: 1,
    replicaVram: vram,
    strandedCards: 0,
    synthetic: true
  }
}

// Where this box runs out, in the two units a buyer actually trades.
//
// fitBoundaries() reports the NEXT GPU-per-replica boundary from wherever you are
// standing. The box's ceiling is usually a LATER boundary — the one where the
// replica would want more cards than a single tensor-parallel group here can give
// it — so this walks the steps fitBoundaries already reports rather than inverting
// the VRAM equation a second time. #126 corrected that inverse; re-deriving it here
// would mean maintaining the correction in two places, and the second copy is the
// one that rots.
//
// Every figure returned is one fitBoundaries produced, which is why the round-trip
// test in test/fit.test.js can be exact rather than approximate.
function ceilingOn(model, gpu, precision, point, maxCards, axis) {
  const key = axis === 'ctx' ? 'ctxTokens' : 'concurrency'
  const nextAt = axis === 'ctx' ? 'nextCtxAt' : 'nextConcAt'

  let at = point
  let b = fitBoundaries(model, gpu, precision, at)
  if (b.gpusPerReplica > maxCards) return null

  // A replica gains at least one card per boundary crossed, so the walk cannot run
  // longer than maxCards steps. The loop bound is there so that a boundary which
  // fails to advance — floating point at an exact edge — ends the walk rather than
  // spinning.
  for (let step = 0; step <= maxCards; step++) {
    // No KV on this axis (zero concurrency, or zero context) means the axis never
    // binds. Infinity is the true answer and the surface prints it as "no limit".
    if (!Number.isFinite(b[nextAt])) return Infinity
    const probe = { ...at, [key]: Math.ceil(b[nextAt]) + 1 }
    const nb = fitBoundaries(model, gpu, precision, probe)
    // Past this boundary the replica wants more cards than the box can give one
    // tensor-parallel group, so this boundary IS the ceiling. Note the step can
    // jump by more than one card: crossing out of a single-card replica adds the
    // collectives allowance, which can skip a degree entirely. The boundary is
    // still the right answer — that intermediate degree simply never exists for
    // this model on this card.
    if (nb.gpusPerReplica > maxCards) return b[nextAt]
    if (nb.gpusPerReplica <= b.gpusPerReplica) return b[nextAt]
    at = probe
    b = nb
  }
  return b[nextAt]
}

// One model, one box, one precision. Returns what the arithmetic says AND whether
// the shape it describes is launchable, which are not the same question.
export function fitModelOn(model, resolved, precision, serving = {}) {
  const point = {
    ctxTokens: serving.ctxTokens ?? DEFAULT_SERVING.ctxTokens,
    concurrency: serving.concurrency ?? DEFAULT_SERVING.concurrency
  }
  const b = vramBreakdown(model, precision, { ...point, gpuVram: resolved.vramPerCard })

  // The forward model's answer, unchanged, so the page can show what plain ceiling
  // division produces alongside what can be deployed.
  const cardsForMemory = Math.max(1, Math.ceil(Math.ceil(b.total) / resolved.vramPerCard))
  const tpDegree = nextTpDegree(cardsForMemory)
  const fits = tpDegree != null && tpDegree <= resolved.usableCards

  let reason = 'fits'
  if (!fits) {
    if (tpDegree == null) reason = 'multi-node'
    else if (cardsForMemory <= resolved.cards) reason = 'topology'
    else reason = 'memory'
  }

  const row = {
    modelId: model.id,
    label: model.label,
    params: model.params,
    precision,
    fits,
    reason,
    cardsForMemory,
    tpDegree,
    // Cards this particular replica leaves idle. Separate from the box's own
    // stranded count, because a one-card model on a four-card box strands three.
    idleCards: fits ? Math.max(0, resolved.cards - tpDegree) : resolved.cards,
    vramGB: b.total,
    kvGB: b.kv,
    kvShare: b.kvShare,
    weightsGB: b.weights,
    archBasis: b.archBasis,
    headroom: null
  }
  if (!fits) return row

  const maxCtx = ceilingOn(model, resolved.gpu, precision, point, resolved.usableCards, 'ctx')
  const maxConc = ceilingOn(model, resolved.gpu, precision, point, resolved.usableCards, 'conc')
  row.headroom = {
    ctxTokens: point.ctxTokens,
    concurrency: point.concurrency,
    maxCtxTokens: maxCtx,
    maxConcurrency: maxConc,
    ctxHeadroom: Number.isFinite(maxCtx) ? Math.max(0, maxCtx - point.ctxTokens) : Infinity,
    concHeadroom: Number.isFinite(maxConc) ? Math.max(0, maxConc - point.concurrency) : Infinity
  }
  return row
}

// The whole catalogue against one box.
//
// `precision` pins a precision; leaving it out searches fp16 → fp8 → int4 and
// reports the most faithful one that fits, because "it fits if you quantise it to
// four bits" is a different answer from "it fits" and the page has to be able to
// say which.
export function whatFitsOn(box, { ctxTokens, concurrency, precision, models = MODELS } = {}) {
  const resolved = resolveBox(box)
  if (!resolved) return null

  const serving = {
    ctxTokens: ctxTokens ?? DEFAULT_SERVING.ctxTokens,
    concurrency: concurrency ?? DEFAULT_SERVING.concurrency
  }
  const ladder = precision ? PRECISIONS.filter((p) => p.id === precision) : PRECISIONS

  const results = models.map((model) => {
    const options = ladder.map((p) => fitModelOn(model, resolved, p.id, serving))
    const best = options.find((o) => o.fits) || options[options.length - 1]
    const native = nativePrecisionFor(model)
    return {
      ...best,
      options,
      // Fitting only below the precision the weights were released in is a real
      // caveat, not a detail: PRECISIONS says int4's quality cost is model- and
      // task-dependent and is NOT modelled anywhere in this project.
      quantisedBelowNative: best.fits && bytesFor(best.precision) < bytesFor(native.id),
      nativePrecision: native.id,
      nativePrecisionBasis: native.basis
    }
  })

  const fitting = results.filter((r) => r.fits)
  return {
    box: resolved,
    serving,
    pinnedPrecision: precision || null,
    results,
    fitCount: fitting.length,
    total: results.length,
    // Models the box has the raw memory for but cannot shard into a launchable
    // tensor-parallel group. This count is the thing plain ceiling division hides.
    blockedByTopology: results.filter((r) => r.reason === 'topology').length,
    blockedByNode: results.filter((r) => r.reason === 'multi-node').length
  }
}

// AUDIT — where plain ceiling division produces a fleet shape nobody launches.
//
// Exported rather than left in a test because it is a claim the project makes on
// the page, and a claim this repository makes should be computed from the
// catalogue at the moment it is read, not typed into prose that then goes stale.
// Returns the pairs, so a caller can print an example rather than a bare count.
export function undeployableCardCounts(serving = {}, { models = MODELS, gpus = GPUS } = {}) {
  const point = {
    ctxTokens: serving.ctxTokens ?? DEFAULT_SERVING.ctxTokens,
    concurrency: serving.concurrency ?? DEFAULT_SERVING.concurrency
  }
  const pairs = []
  for (const model of models) {
    for (const gpu of gpus) {
      const precision = serving.precision || nativePrecisionFor(model).id
      const total = Math.ceil(vramBreakdown(model, precision, { ...point, gpuVram: gpu.vram }).total)
      const cards = Math.max(1, Math.ceil(total / gpu.vram))
      const degree = nextTpDegree(cards)
      if (degree !== cards) {
        pairs.push({ modelId: model.id, label: model.label, gpuId: gpu.id, gpuName: gpu.name, cards, degree })
      }
    }
  }
  return {
    pairs,
    total: models.length * gpus.length,
    count: pairs.length,
    worst: pairs.reduce((a, b) => (a && a.cards >= b.cards ? a : b), null)
  }
}
