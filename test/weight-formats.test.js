// What a quantised checkpoint actually weighs, and what that does to the fleet.
//
// `int4` in PRECISIONS is 0.5 bytes/param — 4.00 bits. Nothing on disk is 4.00
// bits. These tests check three things, in order of how much they are worth:
//
//   1. The METHOD. Two of the recorded formats are uniform enough that the
//      llama.cpp block layout gives an exact bits-per-weight, so the readings can
//      be checked against a published specification instead of believed. If
//      dividing blob bytes by parameter count did not reproduce those, no other
//      figure derived the same way would mean anything.
//   2. The DERIVATION. Each headline figure is the median of its own recorded
//      readings, computed at load. A stored constant could drift away from its
//      evidence; this asserts it cannot.
//   3. The CONSEQUENCE. Llama 3.3 70B at ctx 8192, concurrency 1 fits two 24 GB
//      cards at the nominal 4-bit figure and needs three at every format anyone
//      actually downloads. That is issue #31 in one assertion.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  MODELS, GPUS, PRECISIONS, WEIGHT_FORMATS, WEIGHT_FORMAT_READINGS, FORMAT_SPEC_BITS,
  bytesPerWeightFor, precisionProfile
} from '../client/src/hwdata.js'
import { vramBreakdown, vramNeed, gpusNeeded } from '../client/src/hwcalc.js'

const llama70b = MODELS.find((m) => m.id === 'llama-70b')
const rtx3090 = GPUS.find((g) => g.id === 'rtx3090')
const bits = (bpp) => bpp * 8

describe('weight formats: the method', () => {
  test('whole-file readings reproduce the two formats the spec can compute exactly', () => {
    // Q8_0 and Q6_K use ONE block layout for every tensor, so bytes per weight is
    // arithmetic: 34/32 bytes and 210/256 bytes. Reading blob sizes has to land on
    // them. It does, to within 0.1%, which is the GGUF header and tokenizer riding
    // along in the file — a real cost, and one you pay when you load it.
    for (const [id, spec] of Object.entries(FORMAT_SPEC_BITS)) {
      const rows = WEIGHT_FORMAT_READINGS.filter((r) => r.format === id)
      assert.ok(rows.length >= 4, `${id}: a control needs a real sample, got ${rows.length}`)
      for (const r of rows) {
        const got = bits(r.bytes / r.params)
        assert.ok(Math.abs(got / spec - 1) < 0.005,
          `${id} ${r.repo}: read ${got.toFixed(4)} bits, specification says ${spec} — the method, not the format, is wrong`)
      }
    }
  })

  test('the controls are not the formats being claimed, so they cannot flatter them', () => {
    // A control that was also a headline figure would be checking itself.
    const headline = new Set(WEIGHT_FORMATS.map((f) => f.id))
    for (const id of Object.keys(FORMAT_SPEC_BITS)) {
      if (id === 'mlx-4bit') continue // the one deliberate overlap, asserted below
      assert.ok(!headline.has(id), `${id} is both a control and a published figure`)
    }
    // MLX overlaps on purpose: it is uniform, so it is the one headline figure that
    // a specification can confirm. Say so by asserting the agreement, not the gap.
    assert.ok(Math.abs(bits(bytesPerWeightFor('mlx-4bit')) / FORMAT_SPEC_BITS['mlx-4bit'] - 1) < 0.001,
      'MLX 4-bit should match its own spec figure')
  })

  test('every reading names a file, a repo and where its parameter count came from', () => {
    for (const r of WEIGHT_FORMAT_READINGS) {
      assert.ok(r.repo && r.file && r.paramsFrom, `${r.format}: a reading without provenance is a constant`)
      assert.ok(r.bytes > 0 && r.params > 0, `${r.repo}: non-positive reading`)
      assert.ok(WEIGHT_FORMATS.some((f) => f.id === r.format) || r.format in FORMAT_SPEC_BITS,
        `${r.format}: reading belongs to no published figure and no control`)
    }
  })
})

describe('weight formats: the derivation', () => {
  test('each headline figure is the median of its own readings', () => {
    for (const f of WEIGHT_FORMATS) {
      if (f.bytesPerParam == null) continue
      const r = WEIGHT_FORMAT_READINGS.filter((x) => x.format === f.id)
        .map((x) => x.bytes / x.params).sort((a, b) => a - b)
      const med = r.length % 2 ? r[(r.length - 1) / 2] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2
      assert.equal(f.bytesPerParam, med, `${f.id}: published figure is not the median of its evidence`)
      assert.equal(f.sample.n, r.length, `${f.id}: sample size disagrees with the readings`)
    }
  })

  test('no format claims to be measured, and none is graded above derived', () => {
    // We divided two numbers a public API reported. That is `derived`. Promoting it
    // is the mistake that cost four layers of the source registry their grade.
    for (const f of WEIGHT_FORMATS) {
      assert.equal(f.basis, 'derived', `${f.id}: graded ${f.basis}`)
      assert.ok(f.asOf, `${f.id}: a figure with no as-of date is not reviewable`)
      assert.ok(f.source && f.limitation, `${f.id}: missing source or stated limitation`)
    }
  })

  test('AWQ is refused on its evidence, not on an opinion', () => {
    // The refusal has to be earned. If AWQ's spread ever narrows to GGUF's, this
    // test should fail and someone should publish a constant.
    const awq = WEIGHT_FORMATS.find((f) => f.id === 'awq-g128')
    const q4km = WEIGHT_FORMATS.find((f) => f.id === 'gguf-q4km')
    assert.equal(awq.bytesPerParam, null, 'AWQ should carry no constant')
    assert.equal(bytesPerWeightFor('awq-g128'), null)
    assert.ok(awq.sample.n >= 5, 'a refusal on three files is a guess')
    assert.ok(awq.sample.spread > 5 * q4km.sample.spread,
      `AWQ spread ${(awq.sample.spread * 100).toFixed(1)}% is no longer far above Q4_K_M's ${(q4km.sample.spread * 100).toFixed(1)}% — the refusal has expired`)
  })

  test('an unknown format id returns null rather than a flattering default', () => {
    assert.equal(bytesPerWeightFor('gguf-q2k'), null)
    assert.equal(bytesPerWeightFor('int4'), null, 'int4 is a precision, not a format anyone has read a file for')
  })
})

describe('weight formats: the footprint they produce', () => {
  test('bytes per weight round-trips into the weights term of the VRAM breakdown', () => {
    for (const f of WEIGHT_FORMATS) {
      if (f.bytesPerParam == null) continue
      const b = vramBreakdown(llama70b, f.id, { ctxTokens: 8192, concurrency: 1, gpuVram: 24 })
      assert.ok(Math.abs(b.weights - llama70b.params * f.bytesPerParam) < 1e-9,
        `${f.id}: weights term does not equal params x bytes/weight`)
    }
  })

  test('every real 4-bit format is heavier than the nominal one, and ordered as the bit widths are', () => {
    const int4 = PRECISIONS.find((p) => p.id === 'int4').bytesPerParam
    const q4 = bytesPerWeightFor('gguf-q4km')
    const q5 = bytesPerWeightFor('gguf-q5km')
    const mlx = bytesPerWeightFor('mlx-4bit')
    assert.ok(mlx > int4 && q4 > mlx && q5 > q4,
      `expected int4 ${int4} < mlx ${mlx} < q4_k_m ${q4} < q5_k_m ${q5}`)
    assert.ok(q4 / int4 > 1.15, `Q4_K_M is only ${((q4 / int4 - 1) * 100).toFixed(1)}% over nominal — check the readings`)
  })

  test('int4 keeps its own value, and the lookup it feeds is unchanged', () => {
    // Adding formats must not reinterpret the precision the paper's figures use.
    assert.equal(PRECISIONS.find((p) => p.id === 'int4').bytesPerParam, 0.5)
    assert.equal(PRECISIONS.length, 3, 'formats must not become selectable precisions by accident')
    for (const p of PRECISIONS) assert.equal(precisionProfile(p.id), p)
    assert.equal(precisionProfile('something-nobody-defined'), PRECISIONS[0],
      'an unknown id must still fall back to fp16, as the inline lookup did')
  })

  test('two 3090s run Llama 3.3 70B at 8k context only at a bit width that does not exist (#31)', () => {
    // The product argument. Same model, same card, same serving shape; the only
    // thing that changes is whether the weight footprint is the nominal 4.00 bits
    // or a figure read off a file somebody can download.
    const shape = { ctxTokens: 8192, concurrency: 1 }
    const at = (id) => ({
      gb: vramNeed(llama70b, id, { ...shape, gpuVram: rtx3090.vram }),
      gpus: gpusNeeded(llama70b, rtx3090, id, shape)
    })

    const nominal = at('int4')
    assert.equal(nominal.gpus, 2, `nominal int4 should fit two 24GB cards, got ${nominal.gpus} (${nominal.gb} GB)`)
    assert.ok(nominal.gb <= 2 * rtx3090.vram)

    for (const id of ['gguf-q4km', 'mlx-4bit', 'gguf-q5km']) {
      const real = at(id)
      assert.equal(real.gpus, 3, `${id} should need three 24GB cards, got ${real.gpus} (${real.gb} GB)`)
      assert.ok(real.gb > 2 * rtx3090.vram,
        `${id} needs ${real.gb} GB, which would still fit 48 GB — the answer to #31 has not changed`)
    }

    // And the size of the lie, stated: ~45 GB against ~54 GB.
    assert.ok(at('gguf-q4km').gb - nominal.gb >= 8,
      'the gap between nominal and Q4_K_M should be most of a card')
  })
})
