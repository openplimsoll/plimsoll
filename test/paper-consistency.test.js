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
const SEARCH_DIRS = ['client/src', 'docs', 'server', 'scripts']
const SEARCH_FILES = ['README.md', 'SKILL.md', 'METHODOLOGY.md', 'CONTRIBUTING.md', 'GOVERNANCE.md']
const SKIP = new Set(['node_modules', 'dist', '.git'])
// This file names the retracted phrases on purpose; the paper records its own history.
// Historical records are allowed to quote what they caused to be changed: the paper
// keeps its own revision history, review-actions.md records what reviewers said at the
// time, and this file names the retracted phrases on purpose.
const EXEMPT = new Set([
 relative(ROOT, PAPER).replace(/\\/g, '/'),
  'test/paper-consistency.test.js',
  'docs/review-actions.md'
])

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
        const at = text.search(scanner)
        if (at < 0) continue
        // Report where the phrase starts, which is the line to go and read even
        // when the rest of it wrapped onto the next one.
        const line = text.slice(0, at).split('\n').length
        hits.push(`${relative(ROOT, f)}:${line}`)
      }
      assert.deepEqual(hits, [],
        `\n"${phrase}" still appears in:\n  ${hits.join('\n  ')}\n\n` +
        `Why it was retracted: ${why}\n` +
        `What to say instead: ${say}\n`)
    })
  }
})

describe('the paper and the app agree on what is measured', () => {
  const paper = readFileSync(PAPER, 'utf8')

  test('the paper still carries the DOI the repository cites', () => {
    assert.ok(paper.includes('10.5281/zenodo.24516238'), 'the paper must cite its own archived DOI')
  })

  test('throughput is still declared unmeasured in both', async () => {
    // The day this stops being true, the paper's grade and the app's badge must move
    // together — this test is the reminder that they are one change, not two.
    const { THROUGHPUT_META } = await import('../client/src/throughput.js')
    const paperSaysFitted = /not measurements we ran|fitted|published/i.test(paper)
    if (THROUGHPUT_META.confidence === 'measured') {
      assert.ok(!paperSaysFitted || /measured/.test(paper),
        'throughput is now "measured" in the code — update the paper (§6, §10, Appendix A-9) to match')
    } else {
      assert.equal(THROUGHPUT_META.confidence, 'published',
        'if the grade changes, change it in the paper too')
    }
  })
})
