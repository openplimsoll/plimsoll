// Documents drift from the code, and nothing notices, because prose has no compiler.
//
// Nine documents had drifted at once by the time this file was written (#102). Two
// were *generated* and stale against their own generators: METHODOLOGY.md still
// described a data layer the code had renamed, and the contributor-facing
// kv-architecture-wanted.md was still asking people for a model somebody had already
// contributed. The rest were hand-written and quoted counts the data contradicts.
//
// The existing guards do not cover this. generated-docs.test.js checks METHODOLOGY.md
// for `[object Object]` and empty sections — it never compares the file to the
// generator, so a correct-looking but outdated document passes. paper-consistency.test.js
// catches phrasings the paper has *retracted*, not numbers that have merely moved.
//
// So this file checks the three things that actually rotted:
//   1. a generated document is byte-identical to what its generator emits today
//   2. a count stated in prose equals the count the data produces
//   3. a document does not advertise as missing a thing that has shipped
//
// Every number below is read from the code or the repository at run time. None is
// typed in, because a hardcoded expectation is the same failure one layer down.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join } from 'node:path'
import { MODELS, KV_ARCH, kvArchFor } from '../client/src/hwdata.js'
import { CONFIDENCE_META } from '../client/src/sources.js'
import { analyseHistory } from '../server/history.js'
// The enumeration and the shape of the line both come from the generator, so this
// guard and the thing it guards cannot disagree about what they are counting.
import { COUNTS_LINE, enumerateTests } from '../scripts/sync-doc-counts.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(ROOT, f), 'utf8')

// --- 1. Generated documents still match their generators -------------------

const GENERATORS = [
  ['METHODOLOGY.md', 'scripts/make-methodology.mjs', 'npm run docs:methodology'],
  ['docs/kv-architecture-wanted.md', 'scripts/report-kv-wanted.mjs', 'npm run report:kv']
]

describe('generated documents match their generators', () => {
  for (const [doc, script, command] of GENERATORS) {
    test(`${doc} is what ${script} emits`, () => {
      // Generate somewhere else and compare, rather than letting the generator
      // overwrite the committed file and restoring it afterwards. The restore-based
      // version was correct in isolation and wrong in the suite: run-tests.mjs hands
      // every file to `node --test` at once, three other suites read METHODOLOGY.md,
      // and for the length of the regeneration they could read a document this test
      // had replaced. Both generators take an output path for exactly this.
      const dir = mkdtempSync(join(tmpdir(), 'plimsoll-docgen-'))
      const out = join(dir, basename(doc))
      let regenerated
      try {
        execFileSync(process.execPath, [join(ROOT, script), out], { cwd: ROOT, stdio: 'pipe' })
        regenerated = readFileSync(out, 'utf8')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      const committed = read(doc)
      assert.equal(regenerated, committed,
        `${doc} is stale against its generator — run \`${command}\` and commit the result`)
    })
  }
})

// --- 2. Counts stated in prose match the counts the data produces ----------

// Prose files are scanned wholesale so that a new document inherits the check.
// claude.md is named explicitly: it is the file an agent reads before changing
// anything here, and it stated both of the numbers this file exists to catch.
const PROSE = ['README.md', 'SKILL.md', 'METHODOLOGY.md', 'CONTRIBUTING.md', 'GOVERNANCE.md', 'claude.md']
  .concat(walk('docs'))
  .concat(walk('.github'))

function walk(dir, out = []) {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`
    if (entry.isDirectory()) walk(rel, out)
    else if (entry.name.endsWith('.md')) out.push(rel)
  }
  return out
}

// There is no exemption list. An earlier draft carried one, holding the three files
// that still had the superseded counts — and its comment named claude.md while the
// set did not, so the one document it claimed to be tracking was neither corrected
// nor checked. An exemption that can disagree with its own explanation is worse than
// the drift it defers, so the three files were corrected instead.

// The paper records its own corrections, so it is allowed to quote the counts it withdrew.
const KEEPS_ITS_OWN_HISTORY = new Set([
  'docs/from-free-weights-to-reliable-tokens.md',
  'docs/review-actions.md'
])

const SKIP = (f) => KEEPS_ITS_OWN_HISTORY.has(f)

const kvPublished = MODELS.filter((m) => kvArchFor(m)?.basis === 'published').length
const kvEstimated = MODELS.length - kvPublished

const paragraphs = (text) => text.split(/\n\s*\n/)

describe('KV-cache counts in prose match the catalogue', () => {
  test('the catalogue still supports a check at all', () => {
    // If kvArchFor stops reporting a basis, every assertion below passes vacuously.
    assert.ok(kvPublished > 0 && kvEstimated > 0,
      `expected a mix of published and estimated KV rows, got ${kvPublished}/${kvEstimated}`)
  })

  for (const file of PROSE) {
    if (SKIP(file)) continue
    const text = read(file)
    if (!/KV|attention/i.test(text)) continue

    test(`${file} states the published KV share the data produces`, () => {
      for (const para of paragraphs(text)) {
        if (!/KV|attention/i.test(para)) continue
        // "published for 16 of 55", "published parameters for **16 of 55**". The
        // qualifier matters: a bare "N of 55" is also how the catalogue's live-price
        // coverage is written, and how this section's own heading counts the models
        // still WANTED, which is the complement.
        const published = new RegExp(`\`?published\`?(?:\\s+parameters)?\\s+for\\s+\\*{0,2}(\\d+)\\*{0,2}\\s+of\\s+${MODELS.length}\\b`, 'g')
        for (const [, n] of para.matchAll(published)) {
          assert.equal(Number(n), kvPublished,
            `${file} says ${n} of ${MODELS.length} models have published KV parameters; the catalogue says ${kvPublished}`)
        }
        for (const [, n] of para.matchAll(/architecture for \*{0,2}(\d+)\*{0,2}(?: of \d+)? models/g)) {
          assert.equal(Number(n), kvEstimated,
            `${file} says ${n} models still need KV parameters; the catalogue says ${kvEstimated}`)
        }
        for (const [, n] of para.matchAll(/(?:remaining|other|estimated for) \*{0,2}(\d+)\*{0,2}\b/g)) {
          assert.equal(Number(n), kvEstimated,
            `${file} says ${n} models are KV-estimated; the catalogue says ${kvEstimated}`)
        }
        for (const [, n] of para.matchAll(/`KV_ARCH` table has \*{0,2}(\d+)\*{0,2} rows/g)) {
          assert.equal(Number(n), Object.keys(KV_ARCH).length,
            `${file} reports ${n} KV_ARCH rows; there are ${Object.keys(KV_ARCH).length}`)
        }
      }
    })
  }
})

// --- 3. The confidence ladder is written out in full -----------------------

// `observed` was added precisely because `measured` had been awarded to fetched data.
// A ladder written with the original four rungs reinstates that mistake silently, so
// any document that spells the ladder out must spell out all of it.
const GRADES = Object.keys(CONFIDENCE_META)
const LADDER = new RegExp(`\`(?:${GRADES.join('|')})\`(?:\\s*/\\s*\`(?:${GRADES.join('|')})\`)+`, 'g')

describe('confidence ladders name every grade', () => {
  test('there is more than one grade to name', () => {
    assert.ok(GRADES.length >= 2, 'CONFIDENCE_META has collapsed; the check below means nothing')
  })

  for (const file of PROSE) {
    if (SKIP(file)) continue
    const ladders = [...read(file).matchAll(LADDER)].map((m) => m[0])
    if (ladders.length === 0) continue
    test(`${file} lists all ${GRADES.length} grades wherever it lists the ladder`, () => {
      for (const ladder of ladders) {
        const missing = GRADES.filter((g) => !ladder.includes(`\`${g}\``))
        assert.deepEqual(missing, [],
          `${file} writes the grade ladder as "${ladder}" and omits ${missing.join(', ')}`)
      }
    })
  }
})

// --- 4. architecture.md describes the suite that actually runs -------------

// The line used to be hand-maintained, and one of its numbers was not derivable at
// all: "430 tests" was a RUN count, so refreshing it meant running the suite and
// retyping what it printed. Nobody does that for a diagram, so it drifted — it was
// five short while CI was green, because this check asserted it only as a floor —
// and it conflicted on six consecutive pull requests, two of them from first-time
// contributors who had done nothing but add a test file.
//
// Both numbers are now enumerated from test/ by scripts/sync-doc-counts.mjs and both
// are asserted exactly, so a stale line fails and names the command that fixes it.
//
// Nothing outside this document reads the line. An earlier version of this comment
// said the number was load-bearing because ci.yml parsed it; ci.yml does no such
// thing. Its count guard runs `npm test` on this branch and on the base and refuses
// a drop, which never opens docs/architecture.md and is not a floor. The line is
// worth checking because readers believe it, not because a job does.
describe('architecture.md quantifies the real test job', () => {
  const counts = enumerateTests(ROOT)
  const line = read('docs/architecture.md').match(COUNTS_LINE)

  test('the line this check reads is still there', () => {
    // Without this, an enumeration that stopped finding files would let the two
    // assertions below agree with any document that happened to say zero.
    assert.ok(counts.files > 0 && counts.calls > 0,
      `the enumeration found ${counts.files} files and ${counts.calls} call sites; the checks below would mean nothing`)
    assert.ok(line, 'docs/architecture.md no longer states "N files, N test() call sites"')
  })

  test('the file count is the number of files the runner enumerates', () => {
    assert.equal(Number(line[2]), counts.files,
      `docs/architecture.md says ${line[2]} files; test/ holds ${counts.files} — run \`npm run docs:counts\` and commit the result`)
  })

  test('the call-site count is the number of test() calls in those files', () => {
    assert.equal(Number(line[3]), counts.calls,
      `docs/architecture.md says ${line[3]} test() call sites; test/ holds ${counts.calls} — run \`npm run docs:counts\` and commit the result`)
  })
})

// --- 5. The decline rates in the two front-door documents are the real ones -

// README and SKILL.md published "$0.100 → $0.040/1M, about 46%/year" long after the
// series ended at $0.050 and ~34%, and SKILL.md is the file an agent quotes when asked
// how fast open-model prices fall. Checked against the PINNED copy of the series
// (server/paper-price-history.json) rather than the live one, because the live window
// slides every time it is rebuilt and would make this check a moving target.
describe('the stated price decline matches the pinned series', () => {
  const pinned = analyseHistory(JSON.parse(read('server/paper-price-history.json')))
  const cheapest = pinned.cheapestAvailable

  test('the pinned series still carries the fields this reads', () => {
    assert.ok(cheapest && cheapest.fromUSD && cheapest.toUSD && cheapest.annualDeclinePct,
      'cheapestAvailable no longer reports endpoints and a rate')
  })

  test('README prints the endpoints and rate the series produces', () => {
    const m = read('README.md').match(/\*\*Cheapest available\*\*: \$([\d.]+) → \$([\d.]+)\/1M, about \*\*(\d+)%/)
    assert.ok(m, 'README no longer states the cheapest-available fall in the expected form')
    assert.equal(Number(m[1]), cheapest.fromUSD, 'starting price')
    assert.equal(Number(m[2]), cheapest.toUSD, 'ending price')
    // A couple of points of slack for rounding and for the window being rebuilt;
    // the error this catches was 46 against 34.
    assert.ok(Math.abs(Number(m[3]) - cheapest.annualDeclinePct) <= 3,
      `README says ${m[3]}%/year; the series gives ${cheapest.annualDeclinePct}%`)
  })

  test('SKILL.md tells an agent the rate the series produces', () => {
    const m = read('SKILL.md').match(/cheapest available\*?[\s\S]{0,120}?\(~(\d+)%\/year\)/i)
    assert.ok(m, 'SKILL.md no longer states a cheapest-available rate in the expected form')
    assert.ok(Math.abs(Number(m[1]) - cheapest.annualDeclinePct) <= 3,
      `SKILL.md tells agents ${m[1]}%/year; the series gives ${cheapest.annualDeclinePct}%`)
  })
})

// --- 6. Shipped work is not still advertised as missing --------------------

describe('the wiki does not advertise shipped work as a gap', () => {
  test('The-Dataset does not call the observation log unread while a reader exists', () => {
    assert.ok(existsSync(join(ROOT, 'scripts', 'trend.mjs')),
      'scripts/trend.mjs is gone; this check needs rewriting, not deleting')
    const text = read('docs/wiki/The-Dataset.md')
    for (const claim of ['Nothing reads it yet', 'no tooling analyses it']) {
      assert.equal(text.includes(claim), false,
        `The-Dataset still says "${claim}" although scripts/trend.mjs reads the log`)
    }
  })
})
