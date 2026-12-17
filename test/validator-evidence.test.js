// The scripts that award a grade must not award it on evidence that cannot carry it.
//
// Every case below is a degenerate input that used to pass: a ratio that is 1.00
// because a number was divided by itself, a file compared with a copy of itself, a
// filter that matched nothing. The failure mode they share is that the output reads
// like a result, which is why each one is asserted on the exact refusal rather than
// on the exit status alone.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SUBMISSION = join(ROOT, 'data', 'benchmarks', '2026-11-30-nvidia-rtx-a4000-qwen3-0.6b.json')

const run = (script, args) => spawnSync(
  process.execPath,
  [join(ROOT, 'scripts', script), ...args],
  { encoding: 'utf8', cwd: ROOT, timeout: 30000 }
)

// Each case writes its fixtures to a throwaway directory. Nothing here may write
// into data/benchmarks: --write stamps `verified` into the original, and these are
// precisely the inputs that must never produce a stamp.
function withFixtures(body) {
  const dir = mkdtempSync(join(tmpdir(), 'plimsoll-evidence-'))
  const original = JSON.parse(readFileSync(SUBMISSION, 'utf8'))
  const put = (name, data) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
    return path
  }
  try {
    return body({ dir, original, put, copy: () => JSON.parse(JSON.stringify(original)) })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('verify-submission refuses a cross-GPU pair that shares only its normalisation point', () => {
  withFixtures(({ copy, put }) => {
    // Across different cards each curve is divided by its own value at the lowest
    // shared point, so with one shared point both sides are x1.00 and the difference
    // is 0.0% however far apart the two measurements are. Here they are tenfold
    // apart, which is exactly the disagreement a verification is supposed to catch.
    const reproduction = copy()
    reproduction.submitter = { name: 'someone-else' }
    reproduction.environment.gpuName = 'NVIDIA A100-SXM4-80GB'
    reproduction.rows = [
      { tp: 1, concurrency: 1, totalTokPerSec: 45.8 },
      { tp: 1, concurrency: 64, totalTokPerSec: 99999 }
    ]

    const result = run('verify-submission.mjs', [SUBMISSION, put('a100.json', reproduction)])

    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stdout, /only one operating point in common/)
    assert.doesNotMatch(result.stdout, /VERIFIED/)
  })
})

test('verify-submission still compares a cross-GPU pair with two or more shared points', () => {
  withFixtures(({ original, copy, put }) => {
    // The guard above must refuse missing evidence, not every cross-GPU pair. Same
    // curve shape at three times the level is the case the normalisation exists for.
    const reproduction = copy()
    reproduction.submitter = { name: 'someone-else' }
    reproduction.environment.gpuName = 'NVIDIA A100-SXM4-80GB'
    reproduction.rows = original.rows.map((r) => ({
      tp: r.tp, concurrency: r.concurrency, totalTokPerSec: r.totalTokPerSec * 3
    }))

    const result = run('verify-submission.mjs', [SUBMISSION, put('a100.json', reproduction)])

    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.match(result.stdout, /VERIFIED/)
    // Three shared points, one of which is the baseline: two were actually compared.
    assert.match(result.stdout, /all 2 compared point\(s\) agree/)
  })
})

test('verify-submission refuses two unnamed files, and a file compared with its own copy', () => {
  withFixtures(({ copy, put }) => {
    // BENCH_SUBMITTER never reached the box once, so every cloud run came back
    // unattributed; result-recovery globbed *.json once, so a committed measurement
    // came back as a fresh one. Together they hand this script two identical,
    // unnamed files, which it used to stamp reproducedBy: "unknown".
    const unattributed = copy()
    delete unattributed.submitter

    const result = run('verify-submission.mjs', [
      put('one.json', unattributed),
      put('two.json', unattributed)
    ])

    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stdout, /both files must name a submitter/)
    assert.match(result.stdout, /identical row arrays/)
    assert.doesNotMatch(result.stdout, /VERIFIED/)
  })
})

test('verify-submission refuses the same path given twice', () => {
  const result = run('verify-submission.mjs', [SUBMISSION, SUBMISSION])

  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stdout, /same file/)
})

test('validate-submission reports every file, not only those before the first failure', () => {
  withFixtures(({ copy, put }) => {
    // CI runs this over the whole directory in readdir order, so a shared `problems`
    // array meant one malformed file hid every defect in every later submission.
    const contractFailure = copy()
    contractFailure.schema = 'tokencalci/benchmark@0'

    const laterFailures = {
      schema: 'tokencalci/benchmark@1',
      measuredAt: '2026-12-01',
      model: 'Qwen/Qwen3-0.6B',
      precision: 'fp16',
      submitter: {},
      shape: {},
      environment: { gpuName: '', gpuCount: 1, driver: '', gpusHomogeneous: false },
      engine: { name: 'vLLM' },
      verified: { reproducedBy: 'brettleehari' },
      rows: [{ tp: 9, concurrency: 1, totalTokPerSec: -5, outputTokPerSec: 999999, ttftMsP50: 900, ttftMsP99: 1, completed: -3 }]
    }

    const result = run('validate-submission.mjs', [
      put('a-bad.json', contractFailure),
      put('b-worse.json', laterFailures)
    ])

    assert.equal(result.status, 1)
    assert.match(result.stdout, /a-bad\.json: schema must be/)
    // Sections 2 to 5 must still run for the second file.
    assert.match(result.stdout, /b-worse\.json: environment\.gpuName is required/)
    assert.match(result.stdout, /b-worse\.json: submitter\.name is required/)
    assert.match(result.stdout, /b-worse\.json: engine\.version is required/)
    assert.match(result.stdout, /b-worse\.json: verified must be false/)
    assert.match(result.stdout, /b-worse\.json: rows\[0\] .*totalTokPerSec must be positive/)
  })
})

test('ingest-benchmarks will not report a batch-size span from a single-concurrency run', () => {
  withFixtures(({ original, copy, put }) => {
    // One operating point makes the lowest and highest concurrency the same row, so
    // the span is 1.0x by construction. Printed under §10's heading — where the
    // paper's own finding is an 11.0x span — it reads as evidence of the opposite.
    const oneRow = copy()
    oneRow.rows = [original.rows[0]]

    const result = run('ingest-benchmarks.mjs', [put('one-row.json', oneRow)])

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /only concurrency 1 was swept/)
    assert.doesNotMatch(result.stdout, /\(1\.0x\)/)
    assert.doesNotMatch(result.stdout, /the model has no concurrency term/)
  })
})

test('ingest-benchmarks still reports the span when concurrency was actually swept', () => {
  withFixtures(({ copy, put }) => {
    const result = run('ingest-benchmarks.mjs', [put('full.json', copy())])

    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /concurrency 1 -> 32/)
    assert.match(result.stdout, /the model has no concurrency term/)
  })
})

test('trend refuses an --id or --field that does not exist rather than reporting stability', () => {
  const unknownField = run('trend.mjs', ['--source', 'gpu-prices', '--field', 'mdeian'])
  assert.equal(unknownField.status, 1, unknownField.stdout)
  assert.match(unknownField.stderr, /No numeric field named "mdeian"/)
  assert.match(unknownField.stderr, /median/)
  assert.doesNotMatch(unknownField.stdout, /No recorded movements/)

  const unknownId = run('trend.mjs', ['--source', 'gpu-prices', '--id', 'h1OO'])
  assert.equal(unknownId.status, 1, unknownId.stdout)
  assert.match(unknownId.stderr, /No observation with id "h1OO"/)
  assert.match(unknownId.stderr, /h100/)
  assert.doesNotMatch(unknownId.stdout, /No recorded movements/)

  // A name that does exist must still report normally.
  const known = run('trend.mjs', ['--source', 'gpu-prices', '--id', 'h100', '--field', 'median'])
  assert.equal(known.status, 0, known.stderr)
})

test('trend refuses a --field the chosen --id never records, though the source holds it', () => {
  // Checking --field against the whole source is not enough. These two pairs are
  // live in the committed log today: 28 of token-prices' 56 ids record cacheRead,
  // and command-r-plus is the one openrouter id without tpMed. Before the per-id
  // check both reported "No recorded movements in this window." with exit 0 — an
  // authoritative no about a series that was never recorded.
  const absentHere = run('trend.mjs', [
    '--source', 'token-prices', '--id', 'qwen3-next-80b', '--field', 'cacheRead'
  ])
  assert.equal(absentHere.status, 1, absentHere.stdout)
  assert.match(absentHere.stderr, /No numeric field named "cacheRead" on "qwen3-next-80b"/)
  // The refusal must name what this id does record, not what the source does.
  assert.match(absentHere.stderr, /Known fields on "qwen3-next-80b": in, n, out/)
  assert.doesNotMatch(absentHere.stdout, /No recorded movements/)

  const noLatency = run('trend.mjs', [
    '--source', 'openrouter', '--id', 'command-r-plus', '--field', 'tpMed'
  ])
  assert.equal(noLatency.status, 1, noLatency.stdout)
  assert.match(noLatency.stderr, /No numeric field named "tpMed" on "command-r-plus"/)

  // Positive control: an id that does record cacheRead must still report normally,
  // so the guard refuses missing evidence rather than refusing the pairing itself.
  const present = run('trend.mjs', [
    '--source', 'token-prices', '--id', 'deepseek-v4-pro', '--field', 'cacheRead'
  ])
  assert.equal(present.status, 0, present.stderr)
  assert.match(present.stdout, /Field: cacheRead/)
})
