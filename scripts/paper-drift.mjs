// Has the paper drifted from reality, and by how much?
//
// The paper reads pinned snapshots so its published figures stay reproducible. That
// is deliberate, and it is also the problem: the pin goes stale silently. Nothing in
// this repository tells you that the paper's prices are from October while the feeds
// moved on in November — you have to remember to look, and nobody remembers.
//
// This answers it as a number rather than a feeling. It regenerates every published
// figure against the LIVE feeds, diffs the result against the committed transcript,
// and reports what re-pinning today would do to each one.
//
// It changes nothing. Re-pinning stays a deliberate act, because a DOI'd document
// should not move because a cron job ran.
//
//   npm run paper:drift                     # human-readable report
//   npm run paper:drift -- --json           # machine-readable, for CI
//   npm run paper:drift -- --out drift      # both, as drift.txt and drift.json
//   npm run paper:drift -- --threshold 10

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { compare } from './drift-compare.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const GOLDEN = join(ROOT, 'test', 'golden', 'paper-figures.txt')

const argv = process.argv.slice(2)
const DEFAULT_THRESHOLD = 5

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: node scripts/paper-drift.mjs [options]

Compare the paper's published figures with figures regenerated from live feeds.

  --json                 Print the report as JSON instead of text.
  --out <prefix>         Also save reports as <prefix>.txt and <prefix>.json.
  --threshold <percent>  Report changes at or above this threshold (default ${DEFAULT_THRESHOLD}%).
  -h, --help                 Show this help and exit.`)
  process.exit(0)
}

const asJson = argv.includes('--json')
const ti = argv.indexOf('--threshold')
const THRESHOLD = ti >= 0 ? Number(argv[ti + 1]) : DEFAULT_THRESHOLD
// --out writes both forms from ONE regeneration. Running the script twice to get the
// text and the JSON costs two passes over the live feeds and can return two different
// answers if a price moves in between, which is a confusing thing to put in an issue.
const oi = argv.indexOf('--out')
const OUT = oi >= 0 ? argv[oi + 1] : null

function pinAges() {
  const ages = {}
  for (const [label, file, key] of [
    ['prices', 'server/paper-prices.json', 'asOf'],
    ['gpu', 'server/paper-gpu-prices.json', 'asOf'],
    ['openrouter', 'server/paper-openrouter.json', 'fetchedAt'],
    ['history', 'server/paper-price-history.json', 'generatedAt']
  ]) {
    try {
      const d = JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
      const days = Math.round((Date.now() - Date.parse(d[key])) / 864e5)
      ages[label] = { pinnedAt: d[key], daysOld: days }
    } catch { ages[label] = null }
  }
  return ages
}

let live
try {
  // --live regenerates every table against the current feeds rather than the pins.
  live = execFileSync(process.execPath, [join(ROOT, 'scripts', 'paper-figures.mjs'), '--live'], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, timeout: 180000
  })
} catch (e) {
  // A feed being down is not drift, and must not be reported as "no drift" either.
  // ok:false says the question went unanswered, which is its own thing to fix.
  const msg = `could not regenerate against live feeds: ${e.message.split('\n')[0]}`
  const failure = { ok: false, checkedAt: new Date().toISOString().slice(0, 10), error: msg }
  const asText = `HAS THE PAPER DRIFTED?\n\nUNKNOWN — ${msg}\n\nThe live feeds could not be read, so no comparison was possible.\nThis says nothing about whether the paper has drifted.`
  if (OUT) {
    writeFileSync(`${OUT}.txt`, asText + '\n')
    writeFileSync(`${OUT}.json`, JSON.stringify(failure, null, 2) + '\n')
  }
  if (asJson) { console.log(JSON.stringify(failure)); process.exit(0) }
  console.error(asText)
  process.exit(1)
}

const golden = readFileSync(GOLDEN, 'utf8')
const changes = compare(golden, live)
const material = changes.filter((c) => c.worstPct >= THRESHOLD)
const ages = pinAges()

const payload = {
  ok: true,
  checkedAt: new Date().toISOString().slice(0, 10),
  threshold: THRESHOLD,
  pins: ages,
  totalChanges: changes.length,
  materialChanges: material.length,
  changes: material.slice(0, 40)
}

function textReport() {
  const out = []
  out.push('HAS THE PAPER DRIFTED?', '')
  out.push('Pinned feeds the paper is computed from:')
  for (const [k, v] of Object.entries(ages)) {
    if (!v) { out.push(`  ${k.padEnd(12)} (unreadable)`); continue }
    const flag = v.daysOld > 60 ? '  <- over two months old' : ''
    out.push(`  ${k.padEnd(12)} ${v.pinnedAt}  ${String(v.daysOld).padStart(3)} day${v.daysOld === 1 ? '' : 's'} ago${flag}`)
  }

  if (!changes.length) {
    out.push('', 'No drift: every published figure still reproduces against the live feeds.')
    return out.join('\n')
  }

  out.push('', `${changes.length} line(s) differ, ${material.length} by ${THRESHOLD}% or more.`, '')

  if (material.length) {
    out.push('MATERIAL — re-pinning today would move these:', '')
    let lastSection = ''
    for (const c of material.slice(0, 25)) {
      if (c.section !== lastSection) { out.push(`  [${c.section}]`); lastSection = c.section }
      if (c.kind === 'structure') {
        out.push('    STRUCTURE changed')
        out.push(`      was:  ${c.golden.slice(0, 92)}`)
        out.push(`      now:  ${c.live.slice(0, 92)}`)
      } else {
        const biggest = c.moved.reduce((a, b) => (b.pct > a.pct ? b : a))
        out.push(`    ${biggest.from} -> ${biggest.to}  (${biggest.pct === Infinity ? 'new' : biggest.pct.toFixed(0) + '%'})`)
        out.push(`      ${c.live.slice(0, 96)}`)
      }
    }
    if (material.length > 25) out.push('', `  ...and ${material.length - 25} more`)
  }

  out.push('', 'Nothing has been changed. To move the paper deliberately:')
  out.push('  npm run refresh:paper     # re-pin the feeds')
  out.push('  npm run paper:figures     # regenerate the tables')
  out.push('  npm test                  # the golden transcript will fail and name every figure that moved')
  out.push('  npm run test:update       # accept them, then edit the prose and cut a new DOI version')
  return out.join('\n')
}

if (OUT) {
  writeFileSync(`${OUT}.txt`, textReport() + '\n')
  writeFileSync(`${OUT}.json`, JSON.stringify(payload, null, 2) + '\n')
  console.log(textReport())
  console.log(`\nwrote ${OUT}.txt and ${OUT}.json`)
} else if (asJson) {
  console.log(JSON.stringify(payload, null, 2))
} else {
  console.log(textReport())
}

// Non-zero means "a human should look", not "something broke". Callers that expect
// drift most weeks should ignore the code; see paper-drift.yml.
process.exit(material.length ? 1 : 0)
