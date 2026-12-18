// Validates a submitted benchmark before it can become an anchor.
//
// This project holds no shared credentials: whoever runs a sweep uses their own key
// and submits the result. That is the right security posture, and it moves the whole
// trust question into review — a submitted file is a claim about hardware nobody else
// touched.
//
// So the checks here are mostly semantic rather than structural. A JSON file with the
// right keys is easy; a run whose numbers are internally consistent, whose
// environment is fully recorded, and whose throughput moves the way a real serving
// stack moves, is not. None of this can prove a result honest. All of it makes an
// inconsistent one visible, and tells the submitter what is missing.
//
//   npm run bench:validate data/benchmarks/<file>.json
//   npm run bench:validate                      # every file, as CI runs it

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, basename, resolve } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DIR = join(ROOT, 'data', 'benchmarks')

const problems = []
const warnings = []
const fail = (f, msg) => problems.push(`${f}: ${msg}`)
const warn = (f, msg) => warnings.push(`${f}: ${msg}`)

function validate(file) {
  const f = basename(file)
  // `problems` is shared by every file in the run, so the contract gate below has to
  // ask what THIS file added, not whether anything anywhere has failed. Asking the
  // latter meant one malformed submission skipped sections 2-5 for every file after
  // it in readdir order — and CI validates the whole directory with no arguments.
  const before = problems.length
  let run
  try {
    run = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    return fail(f, `not valid JSON — ${e.message}`)
  }

  // ---- 1. the contract -------------------------------------------------------
  if (run.schema !== 'tokencalci/benchmark@1') {
    fail(f, `schema must be "tokencalci/benchmark@1", got ${JSON.stringify(run.schema)}`)
  }
  for (const k of ['measuredAt', 'model', 'precision', 'submitter', 'environment', 'engine', 'rows']) {
    if (run[k] == null) fail(f, `missing required field "${k}"`)
  }
  if (problems.length > before) return
  if (!/^\d{4}-\d{2}-\d{2}$/.test(run.measuredAt)) fail(f, `measuredAt must be YYYY-MM-DD, got "${run.measuredAt}"`)
  if (Date.parse(run.measuredAt) > Date.now() + 864e5) fail(f, `measuredAt is in the future`)

  // ---- 2. the environment, which is what makes it reviewable -----------------
  const env = run.environment || {}
  for (const k of ['gpuName', 'gpuCount', 'driver']) {
    if (!env[k]) fail(f, `environment.${k} is required — a throughput number whose hardware is unknown cannot be compared`)
  }
  if (!run.submitter?.name) {
    fail(f, 'submitter.name is required — a measurement is a claim about hardware nobody else touched, so it is attributable by design')
  }
  if (!run.shape?.inputLen || !run.shape?.outputLen) {
    fail(f, 'shape.inputLen and shape.outputLen are required — throughput without a request shape is not comparable')
  }
  if (!run.engine?.version) fail(f, 'engine.version is required — throughput moves by ~2x per serving-engine generation')

  // The interconnect is the whole tensor-parallelism question. NVLink and PCIe
  // answer differently, and published benchmarks almost never say which.
  if (!env.interconnect || env.interconnect === 'unknown') {
    if ((env.gpuCount ?? 0) > 1) {
      fail(f, 'environment.interconnect is unknown on a multi-GPU run — NVLink and PCIe answer different questions about tensor parallelism')
    } else {
      warn(f, 'environment.interconnect is unknown (acceptable on a single GPU)')
    }
  }
  if (env.gpusHomogeneous === false) fail(f, 'the GPUs were not identical — a mixed machine cannot test parallelism scaling')

  // ---- 3. the rows -----------------------------------------------------------
  const rows = Array.isArray(run.rows) ? run.rows : []
  const ok = rows.filter((r) => !r.failed)
  if (!ok.length) return fail(f, 'no successful rows')
  if (ok.length < 2) warn(f, 'only one successful row — too few to show any trend')

  for (const [i, r] of ok.entries()) {
    const where = `rows[${i}] (tp=${r.tp}, concurrency=${r.concurrency})`
    for (const k of ['tp', 'concurrency', 'totalTokPerSec']) {
      if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) fail(f, `${where}: ${k} must be a finite number`)
    }
    if (r.totalTokPerSec <= 0) fail(f, `${where}: totalTokPerSec must be positive`)
    if (r.tp > (env.gpuCount ?? 0)) fail(f, `${where}: tp=${r.tp} exceeds the ${env.gpuCount} GPUs recorded`)
    // Output throughput is a subset of total, by construction.
    if (r.outputTokPerSec != null && r.outputTokPerSec > r.totalTokPerSec * 1.001) {
      fail(f, `${where}: outputTokPerSec exceeds totalTokPerSec — these cannot both be right`)
    }
    if (r.ttftMsP99 != null && r.ttftMsP50 != null && r.ttftMsP99 < r.ttftMsP50) {
      fail(f, `${where}: p99 time-to-first-token is below p50`)
    }
    if (r.completed != null && r.completed <= 0) fail(f, `${where}: completed must be positive`)
  }

  // ---- 4. does it behave like a serving stack? -------------------------------
  // Continuous batching means throughput rises with concurrency, steeply at first.
  // A flat curve usually means the client, not the server, was the bottleneck.
  const byTp = {}
  for (const r of ok) (byTp[r.tp] ||= []).push(r)
  for (const [tp, rs] of Object.entries(byTp)) {
    if (rs.length < 2) continue
    const sorted = [...rs].sort((a, b) => a.concurrency - b.concurrency)
    const lo = sorted[0], hi = sorted[sorted.length - 1]
    if (hi.concurrency / lo.concurrency >= 8 && hi.totalTokPerSec < lo.totalTokPerSec * 1.5) {
      warn(f, `tp=${tp}: throughput barely moved from concurrency ${lo.concurrency} to ${hi.concurrency} ` +
        `(${Math.round(lo.totalTokPerSec)} -> ${Math.round(hi.totalTokPerSec)} tok/s). ` +
        `Continuous batching should scale here — check the load generator was not the bottleneck.`)
    }
  }

  // ---- 5. verification status ------------------------------------------------
  // A single run is one person's machine on one day. `verified` means a second,
  // independent submission reproduced the same configuration.
  if (run.verified === undefined) {
    warn(f, 'no "verified" field — it should be present and false until someone reproduces this independently')
  } else if (run.verified !== false) {
    const v = run.verified
    if (typeof v !== 'object' || !v.reproducedBy || !v.file || typeof v.withinPct !== 'number') {
      fail(f, 'verified must be false, or an object naming reproducedBy, file and withinPct. Set it with: npm run bench:verify -- <a.json> <b.json>')
    } else if (v.reproducedBy === run.submitter?.name) {
      fail(f, 'verified.reproducedBy is the same person who submitted it — verification must be independent')
    }
  }

  const tps = [...new Set(ok.map((r) => r.tp))].sort((a, b) => a - b)
  const cs = [...new Set(ok.map((r) => r.concurrency))].sort((a, b) => a - b)
  console.log(`  ${f}`)
  console.log(`    ${run.model} at ${run.precision} · ${env.gpuCount}x ${env.gpuName} · ${env.interconnect ?? '?'} · ${run.engine.name} ${run.engine.version}`)
  console.log(`    tp ${tps.join(',')} · concurrency ${cs.join(',')} · ${ok.length}/${rows.length} rows · ${run.verified ? 'VERIFIED by ' + run.verified.reproducedBy : 'unverified (single run)'}`)
}

const args = process.argv.slice(2)
const files = args.length
  // resolve, not join: join('/repo', '/tmp/x.json') yields '/repo/tmp/x.json' and
  // the file is reported as malformed JSON when it was simply never opened. A
  // contributor validating a file by absolute path got a lie about its contents.
  ? args.map((a) => resolve(ROOT, a))
  // Scanning the directory must skip the sweep's own working files: `.tmp-N.json`
  // is a per-cell scratch file that a crashed run leaves behind, and partial.json is
  // an incomplete result by definition. Validating either produces a rejection that
  // looks like a bad submission and is really just housekeeping.
  : (existsSync(DIR)
      ? readdirSync(DIR)
        .filter((f) => f.endsWith('.json') && !f.startsWith('.') && f !== 'partial.json')
        .map((f) => join(DIR, f))
      : [])

if (!files.length) {
  console.log('No submissions to validate.')
  process.exit(0)
}

console.log(`Validating ${files.length} submission(s):\n`)
for (const f of files) validate(f)

if (warnings.length) {
  console.log('\nWarnings — not fatal, but a reviewer should look:')
  for (const w of warnings) console.log(`  ! ${w}`)
}
if (problems.length) {
  console.log('\nRejected:')
  for (const p of problems) console.log(`  x ${p}`)
  console.log(`\n${problems.length} problem(s). See docs/benchmark-protocol.md for what a submission must record.`)
  process.exit(1)
}
console.log(`\nAll ${files.length} submission(s) valid.`)
