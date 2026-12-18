// THE PAPER IS THE SOURCE OF TRUTH. THIS KEEPS THE APP HONEST ABOUT IT.
//
// The calculator and the paper are computed from the same model, but their *prose*
// is written twice — once in the paper, once in the UI copy. When a claim is
// retracted, the paper gets corrected and the app quietly goes on saying the old
// thing. That happened: after §6 narrowed "adding GPUs does not add throughput", the
// app went on telling users exactly that in four places, so the tool and the paper it
// is computed from disagreed in front of the same reader.
//
// So retractions are recorded here. When the paper withdraws or narrows a claim, add
// the old phrasing to RETRACTED with a note, and this test fails anywhere it survives
// — in the UI, the docs, the agent-facing SKILL.md, or a code comment.
//
// It cannot check that prose is *true*. It can check that prose the paper has
// disowned is gone, which is the failure that actually occurs.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PAPER = join(ROOT, 'docs', 'from-free-weights-to-reliable-tokens.md')

// Claims the paper has withdrawn or narrowed, and must not reappear anywhere.
const RETRACTED = [
  {
    phrase: 'buys capacity, not speed',
    why: '§6 narrowed this after Kiely, Inference Engineering p144-145: tensor parallelism does ' +
         'make per-user decode faster. The surviving claim is about AGGREGATE throughput only.',
    say: 'Say aggregate throughput scales far less than GPU count, and note tokens reach each user faster.'
  },
  {
    phrase: 'does not add throughput',
    why: 'Same retraction. Adding GPUs does add per-user speed; it is aggregate tokens/sec that barely moves.',
    say: 'Qualify it: "aggregate throughput scales far less than GPU count".'
  },
  {
    phrase: 'make it fit, not to make it fast',
    why: 'The rationale §6 explicitly withdrew — contradicted in terms by the mechanism (the weight read is shared).',
    say: 'Fit sets the MINIMUM GPU count; above that the decision is a performance one.'
  },
  {
    phrase: 'not diluted across tenants',
    why: '§5.1 softened this: prefix-cache hit rate depends on eviction, cache-aware routing and ' +
         'autoscaling churn, which a large fleet handles better than a small one.',
    say: 'One reuse figure is applied to both sides and is probably generous to the self-hoster.'
  },
  {
    phrase: 'zenodo.XXXXXXX',
    why: 'The placeholder DOI. The paper is archived; the real DOI is 10.5281/zenodo.24516238.',
    say: 'Use the real DOI.'
  }
]

// Prose lives in these; everything else is data or generated.
//
// `test` and claude.md are here because claude.md already told every contributor
// and agent that this scan covers them, and it did not. A retracted phrase lived
// in a test TITLE — test/hwcalc.test.js read "adding GPUs does not add throughput"
// — while this file reported that same phrase clean. The name is lowercase because
// that is what the repository holds; on a case-sensitive filesystem 'CLAUDE.md'
// reads as a missing file, and a missing file here is scanned in silence.
const SEARCH_DIRS = ['client/src', 'docs', 'server', 'scripts', 'test']
const SEARCH_FILES = ['README.md', 'SKILL.md', 'METHODOLOGY.md', 'CONTRIBUTING.md', 'GOVERNANCE.md', 'claude.md']
const SKIP = new Set(['node_modules', 'dist', '.git'])
// Historical records are allowed to quote what they caused to be changed:
// review-actions.md records what reviewers said at the time, and this file names
// the retracted phrases on purpose.
const EXEMPT = new Set([
  'test/paper-consistency.test.js',
  'docs/review-actions.md',
  // Same rationale, and it only became necessary when this scan grew to cover
  // test/: chain-copy.test.js asserts the Chain tab is free of these phrasings, so
  // it has to name them — once in its header to explain the escape it was written
  // for, and once as the fixture it matches against. A file whose job is to prove a
  // phrase is absent cannot itself be read as the phrase surviving.
  'test/chain-copy.test.js'
])

// The paper used to sit in EXEMPT too, on the rationale that it records its own
// history. File-scoped is far too wide for that rationale: client/src/Paper.jsx
// fetches /paper.md and renders it, so a withdrawn claim written as a live section
// HEADING reaches exactly the reader the UI copy is policed for. The paper is now
// scanned like any other prose, and the exemption is narrowed to individual lines
// — one entry per line, each saying why that line may stand.
const PAPER_ALLOWED = [
  {
    line: '## 6. Evidence for layer 6: parallelism buys capacity, not speed',
    why: 'NOT a retraction notice: this is the live heading of the very section that ' +
         'withdraws it nine lines below, and the Paper tab renders it to users. It is ' +
         'listed so the scan fails on a SECOND occurrence instead of failing on none, ' +
         'and so this list goes red when the heading is fixed and the entry is not. ' +
         'Retitling §6 is an editorial change to the archived paper, which this list ' +
         'cannot make for it. Tracked as #121 — named, not deferred in silence.'
  }
]
const PAPER_REL = relative(ROOT, PAPER).replace(/\\/g, '/')
const PAPER_ALLOWED_LINES = new Set(PAPER_ALLOWED.map((e) => e.line))

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(jsx?|mjs|md)$/.test(name)) out.push(full)
  }
  return out
}

const files = [
  ...SEARCH_DIRS.flatMap((d) => { try { return walk(join(ROOT, d)) } catch { return [] } }),
  ...SEARCH_FILES.map((f) => join(ROOT, f))
].filter((f) => !EXEMPT.has(relative(ROOT, f).replace(/\\/g, '/')))

// #90 turned up two survivors that had not changed a word of a banned phrase: the
// Chain tab wrote one in capitals, and a comment in throughput.js wrapped one across
// two lines. A case-sensitive `includes` on the raw text reported clean for both, so
// the guard looked green for months while the claim was on screen. Match
// case-insensitively, and let each space in a phrase stand for whatever separates the
// words in the file — a line break and the `//`, `*` or `#` leading the next line
// included. The phrases are literal prose; escaping their punctuation is the only
// metacharacter work this needs. It still cannot catch an inserted word.
const scannerFor = (phrase) =>
  new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ +/g, '[\\s*/#]+'), 'i')

describe('the app says nothing the paper has retracted', () => {
  for (const { phrase, why, say } of RETRACTED) {
    test(`retracted: "${phrase}"`, () => {
      const scanner = scannerFor(phrase)
      const hits = []
      for (const f of files) {
        let text
        try { text = readFileSync(f, 'utf8') } catch { continue }
        const rel = relative(ROOT, f).replace(/\\/g, '/')
        const lines = text.split('\n')
        // Every occurrence, not just the first: the old scan reported one line per
        // file, so a file with two hits looked clean the moment the first was fixed.
        // Scanning line by line would undo the other half of this — `scanner` is
        // built to span a line break, which is how the wrapped comment in
        // throughput.js escaped — so match over the whole text and turn each offset
        // into a line. The line a match STARTS on is the one worth reading.
        for (const m of text.matchAll(new RegExp(scanner.source, 'gi'))) {
          const line = text.slice(0, m.index).split('\n').length
          if (rel === PAPER_REL && PAPER_ALLOWED_LINES.has(lines[line - 1].trim())) continue
          hits.push(`${rel}:${line}`)
        }
      }
      assert.deepEqual(hits, [],
        `\n"${phrase}" still appears in:\n  ${hits.join('\n  ')}\n\n` +
        `Why it was retracted: ${why}\n` +
        `What to say instead: ${say}\n`)
    })
  }

  // The scan swallows a read error per file, so a renamed or misspelt entry in
  // SEARCH_FILES is scanned in silence and reports clean. Say so out loud.
  test('every file this scan claims to cover exists', () => {
    const missing = SEARCH_FILES.filter((f) => { try { readFileSync(join(ROOT, f)); return false } catch { return true } })
    assert.deepEqual(missing, [], 'SEARCH_FILES names files this repository does not have')
  })

  // A per-line exemption that outlives the line it exempts is a hole nobody can
  // see. This makes the list shrink: fix the heading, delete the entry, or go red.
  test('every line the paper is excused for is still in the paper', () => {
    const lines = new Set(readFileSync(PAPER, 'utf8').split('\n').map((l) => l.trim()))
    const stale = PAPER_ALLOWED.filter((e) => !lines.has(e.line))
    assert.deepEqual(stale.map((e) => e.line), [],
      '\nPAPER_ALLOWED excuses lines the paper no longer contains. Delete them:\n  ' +
      stale.map((e) => `${e.line}\n    was allowed because: ${e.why}`).join('\n  ') + '\n')
  })
})

describe('the paper and the app agree on what is measured', () => {
  const paper = readFileSync(PAPER, 'utf8')

  test('the paper still carries the DOI the repository cites', () => {
    assert.ok(paper.includes('10.5281/zenodo.24516238'), 'the paper must cite its own archived DOI')
  })

  // The grade the paper publishes for throughput, read off the one row that is the
  // provenance record rather than searched for in the prose.
  const GRADES = 'measured|observed|derived|published|estimate'
  const a9 = paper.split('\n').find((l) => l.startsWith('| A-9 |'))
  const a9Grade = a9 && a9.match(new RegExp(`\\*\\*(${GRADES})\\*\\*`))

  test('throughput carries the same grade in the paper and in the code', async () => {
    // The day this stops being true, the paper's grade and the app's badge must move
    // together — this test is the reminder that they are one change, not two.
    //
    // It used to branch on `THROUGHPUT_META.confidence === 'measured'` and, in that
    // branch, assert `/measured/.test(paper)` — true because the paper uses the word
    // 26 times. So promoting throughput to `measured` in client/src/throughput.js
    // left the whole suite green while the app's badge flipped to "measured" and the
    // paper still graded the layer `published`: the exact quiet upgrade CLAUDE.md
    // and REVIEW.md §4 say must never happen. Compare the two grades, unconditionally.
    const { THROUGHPUT_META } = await import('../client/src/throughput.js')
    assert.ok(a9Grade, 'Appendix A-9 must state a grade for serving throughput')
    assert.equal(a9Grade[1], THROUGHPUT_META.confidence,
      `the paper grades throughput ${a9Grade && a9Grade[1]} in Appendix A-9 and the code grades it ` +
      `${THROUGHPUT_META.confidence} — these are one change (§6, §10, Appendix A-9), not two`)
  })

  test('the paper prose states the same throughput grade as its provenance table', () => {
    // Appendix A's correction paragraph and §10 are what a reader actually reads;
    // the table is what the machine reads. They must not drift apart either.
    const prose = paper.match(new RegExp(`the layer stays \`(${GRADES})\``))
    assert.ok(prose, 'the paper must say in prose which grade the throughput layer holds')
    assert.equal(prose[1], a9Grade && a9Grade[1],
      'Appendix A-9 and the prose around it disagree about the throughput grade')
  })
})
