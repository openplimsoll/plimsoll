// COVERAGE GUARD for the committed OpenRouter snapshot.
//
// throughput_last_30m and latency_last_30m are served only to an authenticated
// caller. Measured directly on gpt-oss-120b: anonymous returns throughput for 0 of
// 22 endpoints, an authenticated call returns it for 22 of 22. So a refresh run
// without OPENROUTER_API_KEY does not fail — it succeeds, writing null over both
// fields on every provider record, and un-corrects §13 in the product.
//
// That is a regression wearing a refresh's clothes, and it has already happened:
// the snapshot committed on 2026-12-13 carries throughput on 0 of 180 provider
// records. This module is what refuses the trade, and it lives here rather than in
// the workflow so that `npm run refresh:openrouter` run by hand refuses too.
//
// Two rules, and the first exists because of the second's blind spot:
//
//   1. ZERO. A refresh that produces the field on no provider at all is refused,
//      whatever the file it replaces contained. This is the rule that can still
//      fire while the committed snapshot is itself degraded — a comparison alone
//      cannot, because zero is never less than half of zero.
//   2. COLLAPSE. A refresh that keeps the field on less than half the share of
//      provider records that already carried it is refused. Half is an assumed
//      floor, not a measured one: providers genuinely come and go between weekly
//      runs, but nothing short of losing access halves the rate at once.
//
// Both compare SHARES, not counts, so `npm run refresh:openrouter -- 10` — the
// documented smoke test, which pulls a tenth of the catalogue — is not mistaken
// for a collapse.

import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// The two fields authentication gates. Uptime, price and quantization come back
// for anonymous callers too, so losing them means something else entirely and is
// not this guard's business.
export const GUARDED_FIELDS = ['throughput30m', 'latency30m']

// Every provider record in the snapshot. The file nests providers inside
// per-model endpoint groups — 31 groups holding 180 provider records at the time
// of writing — and it is the provider records that carry the fields, so those are
// what gets counted and what the messages below are named after.
export function providerRecords(snapshot) {
  return Object.values(snapshot?.endpoints || {}).flatMap((e) => e?.providers || [])
}

export function coverage(snapshot, field) {
  const records = providerRecords(snapshot)
  const covered = records.filter((p) => typeof p?.[field] === 'number').length
  return { covered, total: records.length, share: records.length ? covered / records.length : 0 }
}

const describe = (c) => `${c.covered}/${c.total} provider records (${Math.round(c.share * 100)}%)`

// Returns one line per guarded field for the log, and one problem per field that
// fails a rule. An empty `problems` means the snapshot may be written.
export function checkCoverage(before, after) {
  const lines = []
  const problems = []
  for (const field of GUARDED_FIELDS) {
    const had = coverage(before, field)
    const has = coverage(after, field)
    lines.push(`${field}: ${describe(had)} before, ${describe(has)} after`)

    if (has.total === 0) continue // nothing was fetched; a different failure, not this one

    if (has.covered === 0) {
      problems.push(
        `${field} is absent from every one of the ${has.total} provider records in the new snapshot. ` +
        'That is the signature of an unauthenticated refresh — check OPENROUTER_API_KEY is set.'
      )
    } else if (had.share > 0 && has.share < had.share / 2) {
      problems.push(
        `${field} collapsed from ${describe(had)} to ${describe(has)}, ` +
        'which is more than half the coverage lost in one refresh.'
      )
    }
  }
  return { lines, problems }
}

// The only writer of the snapshot. Reads what is already on disk, applies the
// rules above, and refuses rather than overwriting. --force is the escape hatch
// for the case the rules cannot know about: a first populated run after a genuine
// upstream change, made by someone who has looked at the diff.
export async function writeSnapshotGuarded(path, snapshot, { force = false, log = console.log } = {}) {
  let before = null
  try {
    before = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    before = null // no snapshot yet, or an unreadable one: only the ZERO rule applies
  }

  const { lines, problems } = checkCoverage(before, snapshot)
  for (const line of lines) log(`  ${line}`)

  if (problems.length && !force) {
    throw new Error(
      `Refusing to write ${path}:\n` +
      problems.map((p) => `  - ${p}`).join('\n') +
      '\nRe-run with --force if this degradation is genuinely what upstream now reports.'
    )
  }
  if (problems.length) log('  --force given: writing a snapshot the guard would have refused.')

  await writeFile(path, JSON.stringify(snapshot, null, 2))
}

// CLI: node server/snapshot-guard.js <before.json> <after.json>
//
// The workflow's guard step runs this, so CI and the script cannot drift apart
// into two different opinions about what counts as a degraded snapshot.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [beforePath, afterPath] = process.argv.slice(2)
  if (!beforePath || !afterPath) {
    console.error('Usage: node server/snapshot-guard.js <before.json> <after.json>')
    process.exit(2)
  }
  const load = async (p) => JSON.parse(await readFile(p, 'utf8'))
  const { lines, problems } = checkCoverage(await load(beforePath), await load(afterPath))
  for (const line of lines) console.log(line)
  if (problems.length) {
    console.error('Refusing to commit this snapshot:')
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
}
