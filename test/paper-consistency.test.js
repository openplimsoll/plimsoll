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
  },
  // §5.1's third retraction. The reasoning row was sized with the fleet's whole
  // concurrency charged to EVERY replica, so a two-replica fleet bought its KV
  // cache twice: twenty GPUs where twelve serve the same traffic. Every figure
  // that came off that row is withdrawn with it — the row, its $/1M, its
  // multiple, and the headline spread whose upper bound it set. They are
  // registered separately because they travel separately: the multiple reaches
  // the figures, the prose reaches the whitepaper, and neither carries the other.
  {
    phrase: '6.0×',
    why: '§5.1 withdrew the reasoning row and the spread it set. Concurrency is held once per ' +
         'fleet, not once per replica, so the row is twelve GPUs at $1.34 and 3.9×.',
    say: 'The reasoning row is 3.9×, and the spread across shapes is 1.7× to 3.9×.'
  },
  {
    phrase: '6.0x',
    why: 'The same withdrawn multiple, written the way code comments and plain-text output write it.',
    say: 'Same: 3.9×, and a spread of 1.7× to 3.9×.'
  },
  {
    phrase: '3.5-fold',
    why: 'The spread between the cheapest and dearest workload shape, computed from the withdrawn ' +
         '6.0× upper bound. Corrected to 2.2-fold.',
    say: 'A 2.2-fold spread.'
  },
  {
    phrase: 'three and a half times',
    why: 'The same withdrawn spread in words, as the whitepaper wrote it.',
    say: 'Shape moves the answer by a little over twice.'
  },
  {
    phrase: 'reasoning twenty',
    why: 'Figure 5\'s caption counted the withdrawn twenty-GPU reasoning fleet. It is twelve.',
    say: 'Reasoning twelve.'
  },
  {
    phrase: '$2.09',
    why: 'The reasoning row\'s withdrawn unit cost, from the fleet that was costed twice. It is $1.34.',
    say: '$1.34 per million billable tokens.'
  }
]

// Prose lives in these; everything else is data or generated.
//
// client/public is here for the figures. They are prose too — a withdrawn number
// printed on a bar is read by exactly the people the paper is correcting, and the
// app serves its own copy of every figure from there, so scanning only docs/
// would leave the published surface uncovered while the test reported green.
const SEARCH_DIRS = ['client/src', 'client/public', 'docs', 'server', 'scripts']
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
    // .svg because the paper's figures carry published numbers as text, and a
    // retracted figure that survives on a chart is read more often than one that
    // survives in a paragraph.
    else if (/\.(jsx?|mjs|md|svg)$/.test(name)) out.push(full)
  }
  return out
}

const files = [
  ...SEARCH_DIRS.flatMap((d) => { try { return walk(join(ROOT, d)) } catch { return [] } }),
  ...SEARCH_FILES.map((f) => join(ROOT, f))
].filter((f) => !EXEMPT.has(relative(ROOT, f).replace(/\\/g, '/')))

describe('the app says nothing the paper has retracted', () => {
  for (const { phrase, why, say } of RETRACTED) {
    test(`retracted: "${phrase}"`, () => {
      const hits = []
      for (const f of files) {
        let text
        try { text = readFileSync(f, 'utf8') } catch { continue }
        if (!text.includes(phrase)) continue
        const line = text.split('\n').findIndex((l) => l.includes(phrase)) + 1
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
