// Marks a measurement `verified` when a second, independent run reproduces it.
//
// A single submission is one person's machine on one day. It might be a careful
// measurement; it might be a misconfigured load generator, a thermally throttled
// box, or a number somebody typed. Nothing in a JSON file distinguishes those.
//
// What does distinguish them is somebody else getting the same answer on different
// hardware they rented themselves. That is the only verification this project
// claims, and it is the reason `verified` is false by default.
//
//   npm run bench:verify -- data/benchmarks/a.json data/benchmarks/b.json
//   npm run bench:verify -- a.json b.json --tolerance 20 --write
//
// Default tolerance is 25%. That is deliberately loose: throughput varies with
// driver, cooling, host CPU and neighbours on a shared box, and a tolerance tight
// enough to reject honest variation would make verification impossible and the flag
// meaningless.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, basename, relative, resolve } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const files = argv.filter((a) => !a.startsWith('--'))
const flagIdx = argv.indexOf('--tolerance')
const TOLERANCE = flagIdx >= 0 ? Number(argv[flagIdx + 1]) : 25
const WRITE = argv.includes('--write')

if (files.length !== 2) {
  console.error('usage: npm run bench:verify -- <original.json> <reproduction.json> [--tolerance 25] [--write]')
  process.exit(1)
}

// resolve, not join: join('/repo', '/tmp/x.json') silently becomes
// '/repo/tmp/x.json'. And a missing or malformed file is a normal thing to hand
// this script, so say which file and why rather than throwing a stack trace at
// somebody who mistyped a path.
const load = (f) => {
  const path = resolve(ROOT, f)
  try {
    return { path, rel: f, data: JSON.parse(readFileSync(path, 'utf8')) }
  } catch (e) {
    console.error(`cannot read ${f}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`)
    process.exit(1)
  }
}
const [a, b] = files.map(load)

const key = (r) => `tp=${r.tp},conc=${r.concurrency}`
const rowsOf = (d) => Object.fromEntries((d.rows || []).filter((r) => !r.failed).map((r) => [key(r), r]))

console.log('VERIFICATION')
console.log(`  original:      ${basename(a.rel)} — ${a.data.submitter?.name ?? '?'}, ${a.data.environment?.gpuCount}x ${a.data.environment?.gpuName}`)
console.log(`  reproduction:  ${basename(b.rel)} — ${b.data.submitter?.name ?? '?'}, ${b.data.environment?.gpuCount}x ${b.data.environment?.gpuName}`)
console.log(`  tolerance:     ${TOLERANCE}%\n`)

const blockers = []

// Independence is the whole point: the same person on the same machine has not
// verified anything, they have repeated themselves.
//
// A missing name is not evidence of independence, it is absence of evidence either
// way, and this guard used to read it as the first. Both conditions that produce an
// unnamed pair have already happened here: BENCH_SUBMITTER never reached the box, so
// every cloud run returned `unattributed` (docs/measurement-log.md), and
// result-recovery globbed `*.json` and handed back a committed measurement as a fresh
// one (REVIEW.md §8). That incident produces exactly this pair, and this script would
// have called it a reproduction.
if (!a.data.submitter?.name || !b.data.submitter?.name) {
  blockers.push('both files must name a submitter — verification is attributable by design, and two unnamed runs cannot be shown to be independent')
} else if (a.data.submitter.name === b.data.submitter.name) {
  blockers.push(`both runs were submitted by "${a.data.submitter.name}" — verification must be independent`)
}

// Nothing else here compares the two files themselves, so a copy walks straight
// through every check above by agreeing with itself perfectly.
if (a.path === b.path) {
  blockers.push('both arguments name the same file — a measurement cannot reproduce itself')
} else if (JSON.stringify(a.data.rows) === JSON.stringify(b.data.rows)) {
  blockers.push('the two files carry identical row arrays — that is a copy of one run, not a second one')
}

// Comparing different configurations would make the flag meaningless.
const mustMatch = [
  ['model', a.data.model, b.data.model],
  ['precision', a.data.precision, b.data.precision],
  ['input length', a.data.shape?.inputLen, b.data.shape?.inputLen],
  ['output length', a.data.shape?.outputLen, b.data.shape?.outputLen]
]
for (const [label, x, y] of mustMatch) {
  if (String(x) !== String(y)) blockers.push(`${label} differs: ${x} vs ${y}`)
}

// Different hardware is NOT a blocker — a result that only reproduces on one
// machine is exactly what verification should surface. But it is worth saying.
const sameGpu = a.data.environment?.gpuName === b.data.environment?.gpuName
if (!sameGpu) {
  console.log(`  note: different GPUs. Throughput is expected to differ; this compares the SHAPE`)
  console.log(`        of the curve rather than its level.\n`)
}

const ra = rowsOf(a.data), rb = rowsOf(b.data)
const shared = Object.keys(ra).filter((k) => k in rb)
if (!shared.length) {
  blockers.push('no operating points in common — the two sweeps cannot be compared')
} else if (!sameGpu && shared.length < 2) {
  // Across different cards each curve is divided by its own value at the lowest
  // shared point (see below), so that point is ×1.00 on both sides whatever was
  // measured there. With only one shared point the sweeps share nothing but their
  // normalisation, the difference is 0.0% by construction, and this script used to
  // print VERIFIED — the ratio-is-1.00-by-construction bug, in the code that awards
  // the project's strongest grade.
  blockers.push('only one operating point in common, and on different GPUs it is the normalisation point — the two sweeps share nothing but their baseline, where agreement is 1.00 by construction')
}

if (blockers.length) {
  console.log('Cannot verify:')
  for (const x of blockers) console.log(`  x ${x}`)
  process.exit(1)
}

// On matched hardware, compare the level: the same card should give the same
// throughput. On different hardware it must not, and comparing levels would reject
// every cross-GPU pair for being correct about the hardware. So normalise each curve
// by its own lowest shared point and compare the SCALING instead — which is what the
// note above promises, and what this did not previously do.
const baseKey = shared.slice().sort((p, q) => ra[p].concurrency - ra[q].concurrency)[0]
const norm = sameGpu ? null : { a: ra[baseKey].totalTokPerSec, b: rb[baseKey].totalTokPerSec }

console.log(`Comparing ${norm ? shared.length - 1 : shared.length} shared operating point(s)` +
  (norm ? `, as scaling relative to ${baseKey} (itself ×1.00 on both sides by construction, so it is shown but not compared)` : '') + ':\n')
console.log(norm
  ? '  point                original    reproduction    difference'
  : '  point                original    reproduction    difference')
let worst = 0
const diffs = []
for (const k of shared.sort()) {
  // Either absolute throughput, or throughput normalised to each run's own baseline.
  const x = norm ? ra[k].totalTokPerSec / norm.a : ra[k].totalTokPerSec
  const y = norm ? rb[k].totalTokPerSec / norm.b : rb[k].totalTokPerSec
  const show = (v) => (norm ? '×' + v.toFixed(2) : Math.round(v).toLocaleString())
  // The normalisation point was divided by itself on both sides. It agrees with
  // nothing, so it is printed for context and kept out of the tolerance check.
  if (norm && k === baseKey) {
    console.log(`= ${k.padEnd(20)} ${show(x).padStart(9)}  ${show(y).padStart(13)}  ${'baseline'.padStart(11)}`)
    continue
  }
  // Symmetric: neither run is privileged as "the truth".
  const diff = Math.abs(x - y) / ((x + y) / 2) * 100
  diffs.push({ k, x, y, diff })
  worst = Math.max(worst, diff)
  const mark = diff <= TOLERANCE ? ' ' : '!'
  console.log(`${mark} ${k.padEnd(20)} ${show(x).padStart(9)}  ${show(y).padStart(13)}  ${diff.toFixed(1).padStart(10)}%`)
}

const outside = diffs.filter((d) => d.diff > TOLERANCE)
console.log(`\n  worst difference: ${worst.toFixed(1)}%  (tolerance ${TOLERANCE}%)`)

if (outside.length) {
  console.log(`\nNOT VERIFIED — ${outside.length} point(s) outside tolerance.`)
  console.log('That is a result, not a failure. Two careful runs disagreeing means something')
  console.log('differs that neither file records — and finding out what is more valuable than')
  console.log('the agreement would have been. Likely suspects: engine version, driver, host')
  console.log('CPU, thermal throttling, or a noisy neighbour on a shared machine.')
  process.exit(1)
}

console.log(`\nVERIFIED — all ${diffs.length} compared point(s) agree within ${TOLERANCE}%.`)

const stamp = {
  reproducedBy: b.data.submitter?.name ?? 'unknown',
  file: relative(ROOT, b.path),
  withinPct: Number(worst.toFixed(1)),
  // What was actually checked. On matched hardware the levels agreed; across
  // different cards only the scaling did, which is a weaker claim and must not be
  // readable as the stronger one.
  basis: norm ? 'shape (normalised; different GPUs)' : 'level (same GPU)',
  verifiedAt: new Date().toISOString().slice(0, 10)
}

if (WRITE) {
  a.data.verified = stamp
  writeFileSync(a.path, JSON.stringify(a.data, null, 2) + '\n')
  console.log(`\nStamped ${a.rel}:`)
  console.log('  ' + JSON.stringify(stamp))
  console.log('\nCommit both files together, so the claim and its evidence arrive as one change.')
} else {
  console.log('\nRe-run with --write to stamp the original:')
  console.log('  ' + JSON.stringify(stamp))
}
