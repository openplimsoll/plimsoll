// PROPERTY TESTS FOR THE REVERSE QUESTION.
//
// Examples are the wrong instrument here. A fit table is 55 models wide and the
// failure mode that matters is not "this one row is off by a gigabyte" — it is a
// table that is internally inconsistent: more memory fitting fewer models, a
// headroom figure that disagrees with the module it claims to reuse, or a row
// reporting a fleet shape no serving engine would launch. None of those show up in
// a spot check of one model on one card, and all of them show up in a sweep.
//
// So every test below quantifies over the catalogue and asserts a property that
// must hold for every entry, and names the offending row when it does not.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { MODELS, GPUS, PRECISIONS, nativePrecisionFor } from '../client/src/hwdata.js'
import { vramBreakdown } from '../client/src/hwcalc.js'
import { fitBoundaries } from '../client/src/sensitivity.js'
import {
  whatFitsOn, fitModelOn, resolveBox, deployableDegree, undeployableCardCounts,
  TP_DEGREES, MAX_TP_DEGREE
} from '../client/src/fit.js'

const POINT = { ctxTokens: 4096, concurrency: 8 }
const fitsOn = (box, opts = POINT) => whatFitsOn(box, opts)
const idsFitting = (r) => new Set(r.results.filter((x) => x.fits).map((x) => x.modelId))

describe('the box', () => {
  test('one replica gets a launchable tensor-parallel degree, never the raw card count', () => {
    // The whole point. Three cards is 72 GB on paper and 48 GB in a deployment,
    // because nothing launches a three-way tensor-parallel replica.
    assert.equal(deployableDegree(3), 2)
    assert.equal(deployableDegree(5), 4)
    assert.equal(deployableDegree(7), 4)
    assert.equal(deployableDegree(12), MAX_TP_DEGREE)
    for (let cards = 1; cards <= 32; cards++) {
      const d = deployableDegree(cards)
      assert.ok(TP_DEGREES.includes(d), `degree ${d} for ${cards} cards is not launchable`)
      assert.ok(d <= cards, `degree ${d} exceeds the ${cards} cards on hand`)
      assert.ok(d <= MAX_TP_DEGREE, `degree ${d} is past a single node`)
    }
  })

  test('a box reports the memory one replica can use, not the memory it owns', () => {
    const three = resolveBox({ gpuId: 'rtx3090', count: 3 })
    assert.equal(three.totalVram, 72)
    assert.equal(three.replicaVram, 48)
    assert.equal(three.strandedCards, 1)
  })

  test('unknown hardware is refused rather than substituted', () => {
    // The house pattern, and the reason throughput.js's H100 fallback is a bug:
    // an answer for hardware we do not have is indistinguishable from a real one.
    assert.equal(resolveBox({ gpuId: 'no-such-card', count: 2 }), null)
    assert.equal(resolveBox({ vramGB: 0 }), null)
    assert.equal(whatFitsOn({ gpuId: 'no-such-card' }), null)
  })
})

describe('fitting is monotone', () => {
  test('more cards never fits fewer models', () => {
    for (const gpu of GPUS) {
      let previous = null
      for (const count of [1, 2, 3, 4, 6, 8, 12]) {
        const now = idsFitting(fitsOn({ gpuId: gpu.id, count }))
        if (previous) {
          for (const id of previous) {
            assert.ok(now.has(id), `${id} fits on ${previous.size ? count - 1 : count} but not ${count}× ${gpu.name}`)
          }
        }
        previous = now
      }
    }
  })

  test('a bigger card never fits fewer models than a smaller one, at the same count', () => {
    const bySize = [...GPUS].sort((a, b) => a.vram - b.vram)
    for (const count of [1, 2, 4, 8]) {
      for (let i = 1; i < bySize.length; i++) {
        const small = idsFitting(fitsOn({ gpuId: bySize[i - 1].id, count }))
        const big = idsFitting(fitsOn({ gpuId: bySize[i].id, count }))
        for (const id of small) {
          assert.ok(big.has(id), `${id} fits ${count}× ${bySize[i - 1].name} but not ${count}× ${bySize[i].name}`)
        }
      }
    }
  })

  test('more context never fits more models, and neither does more concurrency', () => {
    const box = { gpuId: 'h100', count: 4 }
    let previousCtx = null
    for (const ctxTokens of [512, 1024, 4096, 16384, 65536]) {
      const now = idsFitting(fitsOn(box, { ctxTokens, concurrency: 8 }))
      if (previousCtx) {
        for (const id of now) assert.ok(previousCtx.has(id), `${id} fits at ${ctxTokens} tokens but not below it`)
      }
      previousCtx = now
    }
    let previousConc = null
    for (const concurrency of [1, 4, 16, 64, 256]) {
      const now = idsFitting(fitsOn(box, { ctxTokens: 4096, concurrency }))
      if (previousConc) {
        for (const id of now) assert.ok(previousConc.has(id), `${id} fits at ${concurrency} users but not below it`)
      }
      previousConc = now
    }
  })

  test('a coarser precision never fits fewer models', () => {
    const box = { gpuId: 'a100', count: 2 }
    const ladder = [...PRECISIONS].sort((a, b) => b.bytesPerParam - a.bytesPerParam)
    let previous = null
    for (const p of ladder) {
      const now = idsFitting(fitsOn(box, { ...POINT, precision: p.id }))
      if (previous) for (const id of previous) assert.ok(now.has(id), `${id} fits at a finer precision than ${p.id}`)
      previous = now
    }
  })
})

describe('headroom round-trips against fitBoundaries', () => {
  // The claim the page makes is "you have N tokens of context left before this box
  // runs out". That is checkable: feed the ceiling back into the module the
  // headroom was read from, and the replica must still fit at the ceiling and must
  // NOT fit past it. Nothing here re-derives the VRAM inverse — #126 corrected it
  // once and a second copy would be the one that drifts.
  const cases = []
  for (const gpu of GPUS) {
    for (const count of [1, 2, 4]) {
      const r = fitsOn({ gpuId: gpu.id, count })
      for (const row of r.results) if (row.fits) cases.push({ gpu, box: r.box, row })
    }
  }

  test(`every one of ${cases.length} fitting rows reports a ceiling the forward model agrees with`, () => {
    assert.ok(cases.length > 100, 'expected the sweep to cover a real spread of rows')
    for (const { box, row } of cases) {
      const model = MODELS.find((m) => m.id === row.modelId)
      const h = row.headroom
      assert.ok(h, `${row.modelId} fits but reported no headroom`)

      if (Number.isFinite(h.maxCtxTokens)) {
        assert.ok(h.maxCtxTokens >= h.ctxTokens,
          `${row.modelId} on ${box.label}: ceiling ${h.maxCtxTokens} below the operating point`)
        const at = fitBoundaries(model, box.gpu, row.precision,
          { ctxTokens: Math.floor(h.maxCtxTokens), concurrency: h.concurrency })
        assert.ok(at.gpusPerReplica <= box.usableCards,
          `${row.modelId} on ${box.label}: ${Math.floor(h.maxCtxTokens)} tokens already wants ` +
          `${at.gpusPerReplica} cards, box gives ${box.usableCards}`)
        const past = fitBoundaries(model, box.gpu, row.precision,
          { ctxTokens: Math.ceil(h.maxCtxTokens) + 1, concurrency: h.concurrency })
        assert.ok(past.gpusPerReplica > box.usableCards,
          `${row.modelId} on ${box.label}: ${Math.ceil(h.maxCtxTokens) + 1} tokens still fits in ` +
          `${box.usableCards} cards, so the ceiling is understated`)
      }

      if (Number.isFinite(h.maxConcurrency)) {
        assert.ok(h.maxConcurrency >= h.concurrency,
          `${row.modelId} on ${box.label}: concurrency ceiling below the operating point`)
        const at = fitBoundaries(model, box.gpu, row.precision,
          { ctxTokens: h.ctxTokens, concurrency: Math.floor(h.maxConcurrency) })
        assert.ok(at.gpusPerReplica <= box.usableCards,
          `${row.modelId} on ${box.label}: ${Math.floor(h.maxConcurrency)} users already wants ` +
          `${at.gpusPerReplica} cards`)
        const past = fitBoundaries(model, box.gpu, row.precision,
          { ctxTokens: h.ctxTokens, concurrency: Math.ceil(h.maxConcurrency) + 1 })
        assert.ok(past.gpusPerReplica > box.usableCards,
          `${row.modelId} on ${box.label}: ${Math.ceil(h.maxConcurrency) + 1} users still fits`)
      }
    }
  })

  test('headroom is the distance from the operating point to the ceiling, not a restatement of it', () => {
    // Guards against the easy bug where ctxHeadroom is set to maxCtxTokens and the
    // page then tells someone they have 5,000 tokens of room at 4,096 in use.
    for (const { row } of cases) {
      const h = row.headroom
      if (Number.isFinite(h.maxCtxTokens)) {
        assert.ok(Math.abs(h.ctxHeadroom - (h.maxCtxTokens - h.ctxTokens)) < 1e-6, row.modelId)
      }
      if (Number.isFinite(h.maxConcurrency)) {
        assert.ok(Math.abs(h.concHeadroom - (h.maxConcurrency - h.concurrency)) < 1e-6, row.modelId)
      }
    }
  })
})

describe('nothing is reported as a fit that cannot be deployed', () => {
  test('every fitting row launches at a degree a serving engine accepts', () => {
    for (const gpu of GPUS) {
      for (const count of [1, 2, 3, 5, 6, 7, 9, 12, 19]) {
        const r = fitsOn({ gpuId: gpu.id, count })
        for (const row of r.results) {
          if (!row.fits) continue
          assert.ok(TP_DEGREES.includes(row.tpDegree),
            `${row.modelId} on ${count}× ${gpu.name} reported a fit at degree ${row.tpDegree}`)
          assert.ok(row.tpDegree <= MAX_TP_DEGREE, `${row.modelId}: degree ${row.tpDegree} spans nodes`)
          assert.ok(row.tpDegree <= count, `${row.modelId}: degree ${row.tpDegree} exceeds ${count} cards`)
          assert.ok(row.tpDegree >= row.cardsForMemory,
            `${row.modelId}: degree ${row.tpDegree} holds less than the ${row.cardsForMemory} cards of memory it needs`)
        }
      }
    }
  })

  test('a fit never leans on memory the replica cannot address', () => {
    // The specific wrong answer this module exists to prevent: three cards'
    // worth of memory counted toward a replica that can only be sharded two ways.
    for (const gpu of GPUS) {
      for (const count of [3, 5, 6, 7]) {
        const r = fitsOn({ gpuId: gpu.id, count })
        for (const row of r.results) {
          if (!row.fits) continue
          assert.ok(Math.ceil(row.vramGB) <= r.box.replicaVram,
            `${row.modelId} on ${count}× ${gpu.name}: ${row.vramGB.toFixed(1)} GB reported as fitting in ` +
            `${r.box.replicaVram} GB of addressable memory`)
        }
      }
    }
  })

  test('a box with the raw memory but no launchable degree is refused and labelled', () => {
    const r = fitsOn({ gpuId: 'rtx3090', count: 3 })
    const blocked = r.results.filter((x) => x.reason === 'topology')
    assert.ok(blocked.length > 0, 'expected a three-card box to strand something')
    for (const row of blocked) {
      assert.equal(row.fits, false)
      assert.ok(row.cardsForMemory <= 3, `${row.modelId} was labelled a topology block but needs ${row.cardsForMemory} cards`)
      assert.ok(row.cardsForMemory > 2, `${row.modelId} fits in two cards and should not be blocked`)
    }
    // And they really would fit if the box had a fourth card to make the degree.
    const four = idsFitting(fitsOn({ gpuId: 'rtx3090', count: 4 }))
    for (const row of blocked) assert.ok(four.has(row.modelId), `${row.modelId} should fit on four cards`)
  })

  test('what does not fit says which of the three reasons it is', () => {
    for (const gpu of GPUS) {
      const r = fitsOn({ gpuId: gpu.id, count: 2 })
      for (const row of r.results) {
        assert.ok(['fits', 'memory', 'topology', 'multi-node'].includes(row.reason), `${row.modelId}: ${row.reason}`)
        assert.equal(row.fits, row.reason === 'fits')
        if (row.reason === 'multi-node') assert.ok(row.cardsForMemory > MAX_TP_DEGREE, row.modelId)
      }
    }
  })
})

describe('the fit agrees with the forward model it is inverting', () => {
  test('reported VRAM is vramBreakdown, unchanged', () => {
    // A surface may format a number and may not compute one — docs/architecture.md
    // §4. This module is a surface over hwcalc.js in exactly that sense.
    for (const gpu of GPUS) {
      const r = fitsOn({ gpuId: gpu.id, count: 4 })
      for (const row of r.results) {
        const b = vramBreakdown(MODELS.find((m) => m.id === row.modelId), row.precision,
          { ...POINT, gpuVram: gpu.vram })
        assert.equal(row.vramGB, b.total, `${row.modelId} on ${gpu.name}`)
        assert.equal(row.kvGB, b.kv, `${row.modelId} KV on ${gpu.name}`)
      }
    }
  })

  test('the precision reported is the most faithful one that fits', () => {
    const ladder = PRECISIONS.map((p) => p.id)
    for (const gpu of GPUS) {
      const r = fitsOn({ gpuId: gpu.id, count: 2 })
      for (const row of r.results) {
        if (!row.fits) continue
        const finer = ladder.slice(0, ladder.indexOf(row.precision))
        for (const p of finer) {
          const alt = fitModelOn(MODELS.find((m) => m.id === row.modelId), r.box, p, POINT)
          assert.equal(alt.fits, false, `${row.modelId} was reported at ${row.precision} but also fits at ${p}`)
        }
      }
    }
  })

  test('quantising below the released precision is flagged, never silent', () => {
    const r = fitsOn({ gpuId: 'rtx4090', count: 2 })
    const flagged = r.results.filter((x) => x.quantisedBelowNative)
    assert.ok(flagged.length > 0, 'expected a consumer box to need quantisation somewhere')
    for (const row of flagged) {
      const native = nativePrecisionFor(MODELS.find((m) => m.id === row.modelId))
      assert.equal(row.nativePrecision, native.id)
      assert.notEqual(row.precision, native.id)
    }
  })
})

describe('the audit the page quotes', () => {
  test('plain ceiling division really does produce fleets nobody launches', () => {
    // The claim this feature is built on, computed rather than asserted. If a
    // future catalogue or VRAM change makes it false, this test fails and the page
    // copy that cites it has to be rewritten — which is the correct outcome.
    const a = undeployableCardCounts({ ctxTokens: 1024, concurrency: 256 })
    assert.equal(a.total, MODELS.length * GPUS.length)
    assert.ok(a.count > 0, 'expected ceiling division to produce unlaunchable degrees somewhere')
    assert.ok(a.worst.cards > MAX_TP_DEGREE, `worst case was only ${a.worst.cards} cards`)
    for (const p of a.pairs) {
      assert.notEqual(p.cards, p.degree)
      assert.ok(!TP_DEGREES.includes(p.cards), `${p.modelId} on ${p.gpuId}: ${p.cards} is a launchable degree`)
    }
  })
})

describe('a raw memory figure', () => {
  test('is accepted, modelled as one pool, and says so', () => {
    const r = fitsOn({ vramGB: 48 })
    assert.equal(r.box.synthetic, true)
    assert.equal(r.box.usableCards, 1)
    assert.ok(r.fitCount > 0)
    // Charged no collectives allowance, so it is the optimistic reading of the same
    // memory — never stricter than the equivalent pair of cards.
    const pair = idsFitting(fitsOn({ gpuId: 'rtx3090', count: 2 }))
    const pool = idsFitting(r)
    for (const id of pair) assert.ok(pool.has(id), `${id} fits 2× 24 GB but not a 48 GB pool`)
  })
})
