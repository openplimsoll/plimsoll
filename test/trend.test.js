
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readObservations, buildTrends } from '../scripts/trend.mjs'

test('trend reader carries the last known value across missing days', () => {
  const directory = mkdtempSync(join(tmpdir(), 'plimsoll-trend-'))

  try {
    const sourceDir = join(directory, 'gpu-prices')
    mkdirSync(sourceDir)

    const records = [
      { k: 'obs', t: '2026-11-01', id: 'h100', v: { median: 10 }, first: true },
      { k: 'digest', t: '2026-11-01', checked: 1, moved: 1, live: true },

      // No observation on November 2: the previous value remains known.
      { k: 'digest', t: '2026-11-02', checked: 1, moved: 0, live: true },

      { k: 'obs', t: '2026-11-03', id: 'h100', v: { median: 12 }, was: { median: 10 } },
      { k: 'digest', t: '2026-11-03', checked: 1, moved: 1, live: true },

      // A fallback reading must not be compared with the live reading.
      { k: 'obs', t: '2026-11-04', id: 'h100', v: { median: 100 }, was: { median: 12 } },
      { k: 'digest', t: '2026-11-04', checked: 1, moved: 1, live: false },

      { k: 'obs', t: '2026-11-05', id: 'h100', v: { median: 13 }, was: { median: 12 } },
      { k: 'digest', t: '2026-11-05', checked: 1, moved: 1, live: true }
    ]

    writeFileSync(
      join(sourceDir, '2026-11.jsonl'),
      records.map((record) => JSON.stringify(record)).join('\n') + '\n'
    )

    const runs = readObservations('gpu-prices', directory)
    const report = buildTrends(runs, {
      id: 'h100',
      field: 'median'
    })

    assert.equal(report.movements.length, 2)

    assert.equal(report.movements[0].from, 10)
    assert.equal(report.movements[0].to, 12)
    assert.equal(report.movements[0].date, '2026-11-03')
    assert.equal(report.movements[0].provenance, 'live')
    assert.equal(report.movements[0].percent, 20)

    assert.equal(report.movements[1].from, 12)
    assert.equal(report.movements[1].to, 13)
    assert.equal(report.movements[1].provenance, 'live')
    const liveSeries = report.series.filter(
      (point) => point.provenance === 'live'
    )
    const fallbackSeries = report.series.filter(
  (point) => point.provenance === 'fallback'
)

assert.deepEqual(
  fallbackSeries.map((point) => point.value),
  [100]
)
    assert.deepEqual(
      liveSeries.map((point) => point.value),
      [10, 10, 12, 13]
    ) 
} finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('trend reader names the ids and fields the log holds, per id as well as in total', () => {
  const runs = [{
    date: '2026-11-01',
    digest: { k: 'digest', t: '2026-11-01', live: true },
    observations: [
      { k: 'obs', t: '2026-11-01', id: 'h100', v: { median: 10, n: 4 } },
      // A second entity recording a field the first one never does. That is the
      // real shape of token-prices and openrouter, where cacheRead and tpMed are
      // absent from some ids entirely.
      { k: 'obs', t: '2026-11-01', id: 'a100', v: { median: 2, cacheRead: 0.5 } }
    ]
  }]

  const report = buildTrends(runs, {})

  assert.deepEqual(report.knownIds, ['a100', 'h100'])
  assert.deepEqual(report.knownFields, ['cacheRead', 'median', 'n'])
  assert.deepEqual(report.knownFieldsById, {
    a100: ['cacheRead', 'median'],
    h100: ['median', 'n']
  })

  // The filters must not narrow the inventory, or a name that matched nothing would
  // look known exactly when it matters.
  const filtered = buildTrends(runs, { id: 'h1OO', field: 'mdeian' })
  assert.equal(filtered.movements.length, 0)
  assert.deepEqual(filtered.knownIds, ['a100', 'h100'])
  assert.deepEqual(filtered.knownFields, ['cacheRead', 'median', 'n'])
  assert.deepEqual(filtered.knownFieldsById.h100, ['median', 'n'])
})
