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

// Zenodo mints two DOIs per record and they do not do the same job. The concept DOI
// resolves to whichever version is newest; the version DOI is frozen to one deposit
// and goes on serving it forever. Which is which is read off the record — the API at
// https://zenodo.org/api/records/24516238 reports `conceptdoi: 10.5281/zenodo.24516237`
// — and never off the numbering, because here they differ by one digit and the
// repository guessed wrong for months.
const CONCEPT_DOI = '10.5281/zenodo.24516237'
const VERSION_DOI_DIGITS = '24516238'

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
  // Two entries for one retraction, and neither of them is the obvious word.
  // "self-cancelling" is the word the paper, the wiki and claude.md all use to RECORD
  // the withdrawal, so banning it would go red on five lines whose entire job is to
  // say the claim is gone. "partially cancel" is worse than useless: hwcalc.js and
  // residual.test.js use that wording for a live and unrelated claim — two opposite
  // modelling errors that partly offset — so banning it would send the next
  // contributor to edit a true sentence. What is left is the two phrasings the engine
  // actually carried, the assertion and the conclusion drawn from it, listed
  // separately because a rewrite can drop one and keep the other. An inserted word
  // still escapes both; that limit is the scanner's, and its header states it.
  {
    phrase: 'cancels partially',
    why: '§10 and Appendix B-3b withdrew this outright. Concurrency is strictly proportional ' +
         'to 1/P — residency divides by the per-stream decode rate and nothing else does — ' +
         'so halving the assumed rate moves cost by roughly 22% and replica VRAM by a third.',
    say: 'Give the sensitivity rather than characterising it: ~22% on cost, ~33% on replica VRAM.'
  },
  {
    phrase: 'not hypersensitive',
    why: 'The same retraction, and the half that does the damage. A reader told the answer is ' +
         'insensitive to the 30 tokens/second assumption has been handed a reason not to argue ' +
         'with the one number in the memory model that is both load-bearing and assumed. It ' +
         'survived in client/src/hwcalc.js, beside the constant it was excusing — the first ' +
         'time a retracted claim reached the engine rather than the prose.',
    say: 'Say it is load-bearing rather than robust, and name what moves when it moves.'
  },
  {
    phrase: 'zenodo.XXXXXXX',
    why: 'The placeholder DOI. The paper is archived; the DOI to cite is the concept DOI, ' +
         '10.5281/zenodo.24516237.',
    say: 'Use the concept DOI.'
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
    phrase: 'factor of three and a half',
    why: 'The same withdrawn spread, as §12.6 of the paper still wrote it after §5.1 had ' +
         'corrected it. The phrasing above did not match, so it survived.',
    say: 'A factor of a little over two.'
  },
  {
    phrase: 'moves the answer by 3.5',
    why: 'The same withdrawn spread as a bare multiple, as the talk abstract still wrote it.',
    say: 'Shape moves the answer from 1.7× to 3.9×.'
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
// `test` and claude.md are here because claude.md already told every contributor
// and agent that this scan covers them, and it did not. A retracted phrase lived
// in a test TITLE — test/hwcalc.test.js read "adding GPUs does not add throughput"
// — while this file reported that same phrase clean. The name is lowercase because
// that is what the repository holds; on a case-sensitive filesystem 'CLAUDE.md'
// reads as a missing file, and a missing file here is scanned in silence.
//
// client/public is here for the figures. They are prose too — a withdrawn number
// printed on a bar is read by exactly the people the paper is correcting, and the
// app serves its own copy of every figure from there, so scanning only docs/
// would leave the published surface uncovered while the test reported green.
const SEARCH_DIRS = ['client/src', 'client/public', 'docs', 'server', 'scripts', 'test']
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
  },
  {
    line: "**There is no universal break-even.** Holding the model, the hardware and the token volume constant and varying only the *shape* of the workload — chat, RAG, agentic, coding, reasoning, batch — moves the answer from **1.7× to 3.9×**. Workload shape moves the result more than model choice does, because it determines the prefill-to-decode ratio, how much prefix is reusable, and how many requests are in flight holding KV cache. *This range was published as 1.7× to 6.0×; the upper bound is withdrawn and the reason is recorded in §5.1.*",
    why: 'A retraction notice has to quote the figure it withdraws, or the reader cannot ' +
         'tell what changed. This is the one-line pointer in the summary; the full ' +
         'correction is in 5.1 and is listed below. Exempting the LINE rather than the ' +
         'file is the point: a withdrawn figure reappearing anywhere else in the paper ' +
         'still fails.'
  },
  {
    line: "**A correction to the reasoning row, and to the spread it set.** Earlier versions of this table reported the reasoning row at **twenty GPUs, $2.09 and 6.0×**, and the headline spread as **1.7× to 6.0×, 3.5-fold**. Those figures are withdrawn. Concurrency here is a *fleet-wide* quantity — how many requests are in flight across the deployment at peak — but the model handed the full figure to **every replica** when sizing its KV cache, and then multiplied by the replica count. The reasoning row is the only published row that needs more than one replica, so it is the only one that shows it: it provisioned 1,380 GB of KV cache for a workload whose peak KV is 690 GB, exactly twice, and bought ten GPUs twice over. A request is in flight on one replica and its cache is held once. Sized that way the row is twelve GPUs at $1.34 and **3.9×**, and the spread is **1.7× to 3.9×, 2.2-fold**. The error inflated the most expensive shape, so it made the case against self-hosting look stronger than the model supports — and the §5.1 finding survives it, which is the only reason the correction is cheap. One figure outside this table moves with it, in the generated transcript rather than on these pages: Llama 3.3 70B at **fp16**, the unquantised reference printed beside §5's Table 1, falls from 4.05× to 3.28×. Same mechanism, a different two-replica fleet. No row of Table 1 itself moves, because at served precision each of them fits in one replica — which is exactly why this survived as long as it did.",
    why: 'The correction itself. It names twenty GPUs, $2.09, 6.0x, 1.7x-6.0x and ' +
         '3.5-fold because withdrawing a figure in silence is the thing this ' +
         'repository does not do. Every phrase the scan catches here is quoted in ' +
         'order to be disowned.'
  }
]
const PAPER_REL = relative(ROOT, PAPER).replace(/\\/g, '/')
const PAPER_ALLOWED_LINES = new Set(PAPER_ALLOWED.map((e) => e.line))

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

// WHICH DOI A CITATION POINTS AT.
//
// `docs/releasing.md` told the maintainer to keep citing `...24516238` "because it
// always resolves to the newest version". That is the version DOI, and the sentence
// is the exact inverse of the truth, so fourteen citation sites — the README badge,
// the licence files, NOTICE, the app's "Cite (DOI)" link, the paper's own how-to-cite
// block — pointed at a frozen v1. The old version of the test below *enforced* it: it
// asserted the paper carried `...238`, so correcting the paper would have gone red.
//
// A plain "the paper cites ...237" assertion would not have caught that, because the
// failure was never a missing DOI; it was the wrong one present, in many files, each
// of which read like a reasonable citation. So the scan is the other way round: the
// version DOI may appear only where something is deliberately naming v1 or the record
// itself, and every such site is listed here with its reason. Anything else is a
// citation that will freeze on the superseded deposit the moment v2 lands.
//
// Matching is on the bare digits, not on `10.5281/zenodo.24516238`. The README badge
// writes the DOI percent-encoded as `10.5281%2Fzenodo.24516238`, which a scan for the
// slashed form reports clean — a validator that cannot see the load-bearing site.
const VERSION_DOI_ALLOWED = [
  {
    context: 'zenodo.org/api/records/24516238',
    why: 'The record\'s API URL. It identifies the deposit, which is how the concept DOI ' +
         'was established in the first place; it is not a citation of it.'
  },
  {
    context: "value: '10.5281/zenodo.24516238'",
    why: 'CITATION.cff lists both DOIs on purpose, each labelled. Dropping the version ' +
         'DOI would lose the pin to v1, which is what cites the text as deposited.'
  },
  {
    context: "citation.includes('10.5281/zenodo.24516238')",
    why: 'test/paper-figures-in-prose.test.js asserts CITATION.cff still lists the v1 pin. ' +
         'A test proving a line is present has to name it.'
  },
  {
    context: '`...24516238` was the concept DOI',
    why: 'docs/releasing.md quotes the instruction it is correcting. Naming the wrong ' +
         'answer is how the next maintainer recognises it.'
  },
  {
    context: '`"doi": "10.5281/zenodo.24516238"`',
    why: 'docs/prompts/verify-concept-doi.md records the API response that settled it.'
  },
  {
    context: 'cites `10.5281/zenodo.24516238` and describes it',
    why: 'The same prompt, stating the question as it was asked. The prompt is kept for ' +
         'its method, so it keeps the premise it was written with.'
  },
  {
    context: 'Is `24516238` the concept DOI',
    why: 'Same prompt, the question itself.'
  },
  {
    context: 'record 24516238 reports',
    why: 'docs/foundation-readiness.md records the finding and the evidence for it.'
  }
]

// Surfaces that tell a reader how to cite this work. Each must carry the concept DOI
// — the scan above only proves the wrong DOI is gone, which a file that dropped the
// citation entirely would also satisfy.
const CITING_SURFACES = [
  'README.md', 'CITATION.cff', 'NOTICE', 'LICENSE-CONTENT', 'data/LICENSE',
  'GOVERNANCE.md', 'METHODOLOGY.md', 'scripts/make-methodology.mjs',
  'client/src/App.jsx', 'docs/whitepaper.md', 'docs/releasing.md',
  'docs/from-free-weights-to-reliable-tokens.md'
]

// The retraction scan above reaches prose and code. It does not reach the citation
// metadata and licence files, which is precisely where a citation lives, so they are
// added here by name. This file is left out for the reason EXEMPT gives: it is the
// allow list, and a list of permitted sites cannot be read as a site.
const DOI_FILES = [
  ...new Set([
    ...files.map((f) => relative(ROOT, f).replace(/\\/g, '/')),
    ...CITING_SURFACES
  ])
].filter((f) => f !== 'test/paper-consistency.test.js').sort()

describe('citations point at the DOI that follows new versions', () => {
  test('the version DOI appears only where it is named as the v1 pin', () => {
    const hits = []
    for (const rel of DOI_FILES) {
      let text
      try { text = readFileSync(join(ROOT, rel), 'utf8') } catch { continue }
      // Offsets the allow list covers, so an occurrence is judged by the text around
      // it rather than by the line it happens to land on. Table rows in
      // foundation-readiness.md run to 900 characters and carry several.
      const allowed = []
      for (const { context } of VERSION_DOI_ALLOWED) {
        let at = text.indexOf(context)
        while (at !== -1) {
          allowed.push([at, at + context.length])
          at = text.indexOf(context, at + 1)
        }
      }
      for (const m of text.matchAll(new RegExp(VERSION_DOI_DIGITS, 'g'))) {
        if (allowed.some(([s, e]) => m.index >= s && m.index < e)) continue
        const line = text.slice(0, m.index).split('\n').length
        hits.push(`${rel}:${line}`)
      }
    }
    assert.deepEqual(hits, [],
      `\nThe version DOI (...${VERSION_DOI_DIGITS}) appears outside the allow list:\n  ` +
      hits.join('\n  ') + '\n\n' +
      `It is frozen to the v1 deposit. Cite ${CONCEPT_DOI}, the concept DOI, which ` +
      'resolves to whichever version is newest.\nIf this occurrence deliberately names ' +
      'v1 or the record itself, add it to VERSION_DOI_ALLOWED with a reason.\n')
  })

  test('every surface that says how to cite carries the concept DOI', () => {
    const without = CITING_SURFACES.filter((f) => {
      try { return !readFileSync(join(ROOT, f), 'utf8').includes(CONCEPT_DOI) } catch { return true }
    })
    assert.deepEqual(without, [],
      `\nThese name no concept DOI, so either the citation is gone or the file is:\n  ` +
      without.join('\n  ') + '\n')
  })

  // The scan swallows a read error per file. A renamed entry would be scanned in
  // silence and report clean, which is the failure mode this repository keeps hitting.
  test('every file the DOI scan claims to cover exists', () => {
    const missing = DOI_FILES.filter((f) => {
      try { readFileSync(join(ROOT, f)); return false } catch { return true }
    })
    assert.deepEqual(missing, [], 'the DOI scan names files this repository does not have')
  })

  // An allowed site that outlives the text it excuses is a hole nobody can see — the
  // same rule PAPER_ALLOWED runs under. Fix the line, delete the entry, or go red.
  test('every site the version DOI is excused at is still there', () => {
    const corpus = DOI_FILES.map((f) => {
      try { return readFileSync(join(ROOT, f), 'utf8') } catch { return '' }
    }).join('\n')
    const stale = VERSION_DOI_ALLOWED.filter((e) => !corpus.includes(e.context))
    assert.deepEqual(stale.map((e) => e.context), [],
      '\nVERSION_DOI_ALLOWED excuses text no scanned file contains. Delete them:\n  ' +
      stale.map((e) => `${e.context}\n    was allowed because: ${e.why}`).join('\n  ') + '\n')
  })
})

describe('the paper and the app agree on what is measured', () => {
  const paper = readFileSync(PAPER, 'utf8')

  test('the paper still carries the DOI the repository cites', () => {
    assert.ok(paper.includes(CONCEPT_DOI), 'the paper must cite its own archived DOI')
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
