// The scheduled refresh writes to the default branch unreviewed, so the only thing
// standing between an upstream hiccup and a degraded product is the workflow itself.
//
// This exists because of a real failure: the weekly OpenRouter refresh ran with no
// OPENROUTER_API_KEY, and throughput30m/latency30m come back null for an
// unauthenticated caller — so every Sunday the job quietly overwrote the committed
// snapshot with one that un-corrected §13 in the product. It succeeded while doing it.
//
// There is deliberately no YAML dependency in this tree, so the workflow is read as
// text. What the guard step DOES is tested in refresh-openrouter-guard.test.js,
// against the module both it and the refresh script call; what is tested here is
// that the step's own shell line reaches that module, which is the half of the wiring
// a unit test of the module cannot see.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/refresh-data.yml'), 'utf8')

// Steps are the only thing indented by exactly six spaces and a bullet; comments and
// script lines inside a run block are indented deeper.
const STEPS = WORKFLOW.split(/\n(?=      - )/).slice(1)

function step(name) {
  const found = STEPS.filter((s) => s.startsWith(`      - name: ${name}`))
  assert.equal(found.length, 1, `expected exactly one step named "${name}", found ${found.length}`)
  return found[0]
}

function runBlock(name) {
  const body = step(name).split(/\n        run: \|\n/)[1]
  assert.ok(body, `step "${name}" has no block run: script`)
  return body
}

// One provider record carrying throughput and latency, or carrying neither — which
// is what an unauthenticated refresh produces.
const snapshot = (populated, endpoints) => ({
  endpoints: Object.fromEntries(
    Array.from({ length: endpoints }, (_, i) => [`model-${i}`, {
      providers: [{
        provider: `p${i}`,
        throughput30m: populated ? 40 + i : null,
        latency30m: populated ? 0.4 : null
      }]
    }])
  )
})

const TMP = mkdtempSync(join(tmpdir(), 'plimsoll-refresh-'))

// Executes the guard step as the runner would: its actual shell line, from the
// repository root, with only the env the step declares.
function runGuardStep(before, after) {
  const beforePath = join(TMP, 'before.json')
  const afterPath = join(TMP, 'after.json')
  writeFileSync(beforePath, JSON.stringify(before))
  writeFileSync(afterPath, JSON.stringify(after))
  return spawnSync('/bin/sh', ['-c', runBlock('Refuse a snapshot that strips throughput it already had')], {
    encoding: 'utf8',
    cwd: ROOT,
    env: { ...process.env, BEFORE_SNAPSHOT: beforePath, AFTER_SNAPSHOT: afterPath }
  })
}

describe('the scheduled OpenRouter refresh cannot degrade the committed snapshot', () => {
  test('the refresh step is given the key that makes throughput and latency non-null', () => {
    assert.match(
      step('Refresh OpenRouter snapshot'),
      /OPENROUTER_API_KEY: \$\{\{ secrets\.OPENROUTER_API_KEY \}\}/
    )
  })

  test('the guard step runs the same module the refresh script writes through', () => {
    assert.match(runGuardStep(snapshot(true, 3), snapshot(true, 3)).stdout, /throughput30m: 3\/3/)
    assert.match(
      runBlock('Refuse a snapshot that strips throughput it already had'),
      /node server\/snapshot-guard\.js/,
      'the step has grown a second copy of the rules, which can disagree with the first'
    )
  })

  test('a refresh that strips throughput from every endpoint fails the job', () => {
    const result = runGuardStep(snapshot(true, 30), snapshot(false, 30))
    assert.notEqual(result.status, 0, 'the guard accepted a null-stripped snapshot')
    assert.match(result.stderr, /throughput30m/)
    assert.match(result.stderr, /OPENROUTER_API_KEY/)
  })

  test('a refresh that keeps its coverage is committed', () => {
    const result = runGuardStep(snapshot(true, 30), snapshot(true, 31))
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /throughput30m: 30\/30 provider records \(100%\) before, 31\/31 provider records \(100%\) after/)
  })

  test('the snapshot being replaced is kept aside for the guard to compare against', () => {
    const kept = step('Keep the snapshot the refresh will replace')
    const guard = step('Refuse a snapshot that strips throughput it already had')
    const path = kept.match(/cp server\/openrouter-snapshot\.json (\S+)/)[1]
    assert.match(guard, new RegExp(`BEFORE_SNAPSHOT: ${path}`))
  })
})

describe('the monthly price-history refresh keeps the CSV with the JSON', () => {
  const backfill = step('Refresh price history')
  const condition = backfill.match(/\n        if: (.+)/)[1]

  test('the CSV is re-exported whenever the series is rebuilt', () => {
    const csv = step('Re-export the price-history CSV')
    assert.match(csv, /run: npm run export:history-csv/)
    assert.equal(
      csv.match(/\n        if: (.+)/)[1], condition,
      'the CSV export runs on a different condition from the backfill that invalidates it'
    )
  })

  test('the CSV is in the set of files the job commits', () => {
    const commit = step('Commit if changed')
    const files = commit.match(/\n          files='([^']+)'/)[1].split(' ')
    assert.ok(files.includes('server/price-history.json'))
    assert.ok(
      files.includes('data/price-history.csv'),
      'price-history.json is committed without its published CSV export'
    )
  })

  test('the pushed commit is handed to CI, which its own push will not start', () => {
    const commit = step('Commit if changed')
    assert.match(commit, /gh workflow run ci\.yml/)
    assert.match(commit, /GH_TOKEN: \$\{\{ github\.token \}\}/)
  })
})
