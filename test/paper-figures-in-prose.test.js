
// Ties the paper's PROSE to the transcript its tables are generated from.
//
// §11 of the paper states the rule: "Any discrepancy between a figure here and
// that script's output is an error in this paper." Nothing enforced it, and
// the paper drifted from its own generator for weeks.
//
// What happened: an authenticated OpenRouter re-pull flipped Gemma 4 31B's modal
// serving precision from int4 to fp8 (commit 85283a7). The golden transcript was
// regenerated and accepted with `npm run test:update`, which is correct — the
// transcript is supposed to move when the inputs move. Seven figures in the
// prose were never chased, so the paper went on describing an int4 fleet the
// model no longer produced: an 87 GB replica instead of 106 GB, a 0.13x cost
// floor instead of 0.19x, a 79% KV share instead of 65%, and three catalogue
// counts.
//
// golden-figures.test.js guards the transcript against the code.
// paper-consistency.test.js guards retracted phrases and the DOI. Neither guards
// a number a human typed into a sentence, which is the gap all seven fell through.
//
// A failure here means one of two things, and they have different fixes:
//   - you changed the cost model, and the paper now needs updating to match
//   - you mistyped a figure
// Either way the transcript wins. It is generated; the prose is not.
//
// Adding a check: pick a figure the paper states in words, find where the
// transcript computes it, and write the pair down. Every check below was a real
// error at the moment this file was written.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { KV_ARCH, MODELS } from '../client/src/hwdata.js'
import { SOURCE_LAYERS } from '../client/src/sources.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const paper = readFileSync(join(ROOT, 'docs', 'from-free-weights-to-reliable-tokens.md'), 'utf8')
const golden = readFileSync(join(ROOT, 'test', 'golden', 'paper-figures.txt'), 'utf8')
// The whitepaper restates several of the paper's headline figures in its own
// words, and drifts separately from them. Read here so a claim carried by both
// documents can be checked in both.
const whitepaper = readFileSync(join(ROOT, 'docs', 'whitepaper.md'), 'utf8')

// The transcript's two Gemma rows. Picked because this model is the one that moved,
// and because it is the only row whose precision is contested by the feed.
const t1 = golden.match(/^Gemma 4 31B\s+(\S+)\s+(\d+)\s+(\d+)GB\s+(\d+)gpu\s+([\d.]+)\s+([\d.]+)×\s+([\d.]+)\s+([\d.]+)×/m)
const t6 = golden.match(/^Gemma 4 31B\s+(\S+)\s+(\d+)GB\s+(\d+)GB\s+(\d+)GB\s+(\d+)GB\s+(\d+)GB\s+(\d+)\s/m)

describe('the paper agrees with the script that generates its tables', () => {
  test('the transcript rows this file reads are still shaped as expected', () => {
    // If the transcript's column layout changes, every check below silently
    // stops checking anything. Fail loudly instead.
    assert.ok(t1, 'TABLE 1 Gemma row not found — has the transcript layout changed?')
    assert.ok(t6, 'TABLE 6 Gemma row not found — has the transcript layout changed?')
  })

  test('§5 Table 1 states the precision and cost floor the model computes', () => {
    const [, prec, , , fleet, , floorRatio] = t1
    const row = paper.match(/^\| Gemma 4 31B \| (\S+) \| \d+ \| (\d+) \| \*\*([\d.]+)×\*\* \| ([\d.]+)× \|$/m)
    assert.ok(row, '§5 Gemma table row not found')
    assert.equal(row[1], prec, 'served precision')
    assert.equal(row[2], fleet, 'fleet size')
    assert.equal(row[3], floorRatio, 'bare-compute ratio')
  })

  test('the int4 caveat counts the rows that are actually int4', () => {
    const int4Rows = (golden.match(/^\S.*\sint4\s+\d+\s+\d+GB\s+\d+gpu/gm) || []).length
    const words = { 1: 'One model', 2: 'Two models', 3: 'Three models' }[int4Rows]
    assert.ok(words, `unexpected int4 row count: ${int4Rows}`)
    assert.ok(
      paper.includes(`${words} above`) && paper.includes('integer precision'),
      `the int4 caveat should say "${words} above" — the transcript has ${int4Rows} int4 row(s)`
    )
  })

  test('§6 Table 6 states the memory decomposition the model computes', () => {
    const [, , weights, kv, other, total] = t6 // served, weights, KV, other, TOTAL
    const row = paper.match(/^\| Gemma 4 31B \| (\d+) GB \| (\d+) GB \| (\d+) GB \| \*\*(\d+) GB\*\* \| \d+ GB \|$/m)
    assert.ok(row, '§6 Gemma VRAM row not found')
    assert.deepEqual(row.slice(1, 5), [weights, kv, other, total])
  })

  test('the KV-share range quoted in prose matches the decomposition', () => {
    // Stated three times: §2, the figure alt text, and the Figure 7 caption. All
    // three said 79%, which was the int4 geometry (69 of 87 GB). At fp8 the
    // replica is 106 GB and the same KV is 65% of it.
    const rows = [...golden.matchAll(/^\S.*?\s+(?:fp16|fp8|int4)\s+\d+GB\s+(\d+)GB\s+\d+GB\s+(\d+)GB\s/gm)]
    assert.ok(rows.length >= 5, 'expected the full TABLE 6 body')
    const shares = rows.map(([, kv, total]) => Math.round((+kv / +total) * 100))
    const [lo, hi] = [Math.min(...shares), Math.max(...shares)]

    const quoted = [...paper.matchAll(/KV cache (?:ranges from|is) (\d+)%[\s\S]{0,90}?(\d+)%/g)]
      .concat([...paper.matchAll(/KV runs from (\d+)% to (\d+)%/g)])
    assert.ok(quoted.length >= 3, `expected the KV share quoted in at least 3 places, found ${quoted.length}`)
    for (const m of quoted) {
      const pair = [+m[1], +m[2]].sort((a, b) => a - b)
      assert.deepEqual(pair, [lo, hi], `"${m[0]}" disagrees with the decomposition (${lo}%-${hi}%)`)
    }
  })

  test('catalogue counts in prose match the ones the script counts', () => {
    const size = +golden.match(/^catalogue size: (\d+)$/m)[1]
    const fleetDiffers = +golden.match(/fleet size differs from the fp16 estimate\s*:\s*(\d+)/)[1]
    const basis = JSON.parse(golden.match(/serving-precision basis: (\{.*\})/)[1])

    // "Precision changes fleet size for N of 55" — twice, §2 and §8.
    const fleetClaims = [...paper.matchAll(/[Pp]recision changes (?:required )?fleet size for \*\*(\d+) of (\d+)\*\*/g)]
    assert.equal(fleetClaims.length, 2, 'expected this claim in two places')
    for (const m of fleetClaims) {
      assert.equal(+m[1], fleetDiffers, `"${m[0]}" should be ${fleetDiffers}`)
      assert.equal(+m[2], size)
    }

    // "Serving precision is observed for N of 55; M are not observed (a from
    // model cards, b from a release-generation heuristic)" — §10 and Appendix B-11.
    const notObserved = size - basis.observed
    const obsClaims = [...paper.matchAll(/[Oo]bserved for (\d+) of (\d+) models/g)]
    assert.ok(obsClaims.length >= 2, 'expected the observed count in at least two places')
    for (const m of obsClaims) {
      assert.equal(+m[1], basis.observed, `"${m[0]}" should be ${basis.observed}`)
      assert.equal(+m[2], size)
    }
    for (const m of paper.matchAll(/(\d+) are not observed \((\d+) from model cards, (\d+) from a release-generation heuristic\)/g)) {
      assert.equal(+m[1], notObserved)
      assert.equal(+m[2], basis.published, 'model-card fallbacks are the `published` basis')
      assert.equal(+m[3], basis.estimate, 'heuristic fallbacks are the `estimate` basis')
    }
    for (const m of paper.matchAll(/the remaining (\d+) fall back to model card \((\d+)\), then to a release-generation heuristic \((\d+)\)/g)) {
      assert.deepEqual([+m[1], +m[2], +m[3]], [notObserved, basis.published, basis.estimate])
    }
  })

  test('the single-H100 count in prose matches the one the script counts', () => {
    // §8's lead lever, and the most-cited catalogue count in the paper. PR #83
    // regenerated the transcript to 20 (36%) and the prose was never chased, so
    // both documents — and both PDFs rebuilt from them — went on publishing 21
    // (38%). The catalogue-counts test above reads TABLE 5's other two lines but
    // not this one, which is why the suite stayed green through the drift.
    const size = +golden.match(/^catalogue size: (\d+)$/m)[1]
    const fitsOne = golden.match(/fits on ONE [^:]+:\s*(\d+)\s*\((\d+)%\)/)
    assert.ok(fitsOne, 'TABLE 5 single-GPU line not found — has the transcript layout changed?')
    const [, count, pct] = fitsOne

    const claim = paper.match(/\*\*(\d+) of (\d+) models \((\d+)%\)\*\* fit a single H100/)
    assert.ok(claim, '§8 single-H100 claim not found')
    assert.equal(claim[1], count, `"${claim[0]}" should be ${count}`)
    assert.equal(claim[2], String(size), `"${claim[0]}" should be out of ${size}`)
    assert.equal(claim[3], pct, `"${claim[0]}" should be ${pct}%`)

    // The whitepaper states the same figure as a bare percentage and drifted
    // alongside the paper, so it is the second place this count has to hold.
    const wp = whitepaper.match(/only (\d+)% of catalogue models fit a single/)
    assert.ok(wp, 'whitepaper single-H100 claim not found')
    assert.equal(wp[1], pct, `"${wp[0]}" should be ${pct}%`)
  })

  test('the KV-architecture published count is a count of grades, not of table rows', () => {
    // make-methodology.mjs reported `Object.keys(KV_ARCH).length` — 17 — as the
    // published count, and the paper repeated it in three places. Two of those
    // rows are hand-entered estimates, so the real figure is 15. The error went
    // in the project's own favour, which is the kind worth a test.
    const published = Object.values(KV_ARCH).filter((a) => (a.basis ?? 'published') === 'published').length
    assert.ok(published < Object.keys(KV_ARCH).length, 'this test is pointless if no row is an estimate')

    const claims = [...paper.matchAll(/`published` for (?:\*\*)?(\d+) of (\d+)(?:\*\*)? (?:catalogue )?models/g)]
    assert.ok(claims.length >= 3, `expected this claim in at least 3 places, found ${claims.length}`)
    for (const m of claims) {
      assert.equal(+m[1], published, `"${m[0]}" should be ${published} — count grades, not rows`)
      assert.equal(+m[2], MODELS.length)
    }
  })

  test('no Appendix A row is graded `measured`, because nothing has earned it', () => {
    // Commit f4ac78f retired `measured` as a name for "fetched from a feed" and
    // fixed sources.js, METHODOLOGY.md and the generator — but not the paper,
    // which went on grading four feed pulls with the word the project had just
    // called untrue. Appendix A says it "cannot diverge" from /api/sources.
    const live = SOURCE_LAYERS.filter((l) => (l.grade || l.confidence) === 'measured')
    assert.equal(live.length, 0, 'sources.js has a `measured` layer; this test needs rewriting, not deleting')

    const appendixA = paper.slice(paper.indexOf('## Appendix A'), paper.indexOf('## Appendix B'))
    const rows = [...appendixA.matchAll(/^\| (A-\d+) \|.*\*\*measured\*\*/gm)].map((m) => m[1])
    assert.deepEqual(rows, [], `Appendix A still grades ${rows.join(', ')} as measured`)
  })

  test('the assumption register states the grade spread /api/sources returns', () => {
    // The register said "5 measured, 9 published, 4 derived, 4 estimate" — four
    // numbers summing to 22 across fourteen layers, naming a grade no layer holds.
    // It is a wiki page, so nothing built it and nothing checked it.
    const reg = readFileSync(join(ROOT, 'docs', 'wiki', 'The-Assumption-Register.md'), 'utf8')
    const counts = SOURCE_LAYERS.reduce((a, l) => {
      const g = l.grade || l.confidence
      a[g] = (a[g] || 0) + 1
      return a
    }, {})

    const stated = [...reg.matchAll(/\*\*(\d+) measured,\s+(\d+) observed,\s+(\d+) derived,\s+(\d+) published,\s+(\d+) estimate\*\*/g)]
    assert.equal(stated.length, 1, 'expected exactly one grade-spread sentence in the register')
    const [, measured, observed, derived, published, estimate] = stated[0]
    assert.deepEqual(
      { measured: +measured, observed: +observed, derived: +derived, published: +published, estimate: +estimate },
      { measured: counts.measured ?? 0, observed: counts.observed ?? 0, derived: counts.derived ?? 0, published: counts.published ?? 0, estimate: counts.estimate ?? 0 }
    )
    const sum = [measured, observed, derived, published, estimate].reduce((a, n) => a + +n, 0)
    assert.equal(sum, SOURCE_LAYERS.length, 'the grades must account for every layer exactly once')
  })

  test('§6.1 states the binding constraint TABLE 9 computes', () => {
    // The whole point of §6.1 is that the paper's headline is computed where its
    // weakest layer does not bind. If that stopped being true — a catalogue
    // change, a KV correction, a different GPU — the section would be wrong in
    // the project's own favour, which is the class of error worth a test.
    const t9 = golden.split('TABLE 9')[1]
    assert.ok(t9, 'TABLE 9 not found in the transcript')

    const published = t9.match(/published configuration: (\d+) GPUs, bound by ([\w -]+)/)
    assert.ok(published, 'TABLE 9 published-configuration line not found')
    assert.equal(published[2], 'VRAM-floored',
      'the paper says its published configuration is VRAM-floored; the transcript now disagrees')

    const crossover = t9.match(/regime changes at ([\d,]+) req\/day \(([\d.]+)× the published volume\)/)
    assert.ok(crossover, 'TABLE 9 crossover line not found')
    const headroom = t9.match(/headroom on the one replica: ([\d.]+)%/)
    assert.ok(headroom, 'TABLE 9 headroom line not found')

    // Both figures are quoted in §6.1 and again in §10, and the register repeats
    // them a third time. All three have to move together.
    const reg = readFileSync(join(ROOT, 'docs', 'wiki', 'The-Assumption-Register.md'), 'utf8')
    for (const [where, text, expected] of [
      ['the paper', paper, crossover[1]], ['the register', reg, crossover[1]],
      ['the paper', paper, headroom[1] + '%'], ['the register', reg, headroom[1] + '%']
    ]) {
      assert.ok(text.includes(expected), `${where} should quote ${expected} from TABLE 9`)
    }
    // §10 restates the crossover rounded, so it is checked on its own terms.
    const rounded = Math.round(Number(crossover[1].replace(/,/g, '')) / 10000) * 10000
    assert.ok(paper.includes(`roughly ${rounded.toLocaleString('en-US')} requests a day`),
      `§10 should say "roughly ${rounded.toLocaleString('en-US')} requests a day"`)

    // WHAT CROSSING COSTS. Both documents contradict the intuitive answer — that a
    // second replica doubles the fleet — so both have to be checked against the
    // step the engine actually takes. Holding concurrency once per fleet is what
    // makes the second replica narrower than the first, and if that were ever
    // undone the step WOULD become a doubling and these two sentences would be the
    // withdrawn claim, restated as a correction to it.
    const step = t9.match(/crossing it costs (\d+) GPU\(s\): (\d+)×(\d+) = (\d+) becomes (\d+)×(\d+) = (\d+)/)
    assert.ok(step, 'TABLE 9 crossing-cost line not found')
    const [, cost, , , before, , , after] = step
    assert.ok(Number(after) < Number(before) * 2,
      `the paper and the register both say crossing is not a doubling; the transcript now says ${before} becomes ${after}`)
    assert.ok(paper.includes(`from ${before} GPUs to ${after}`),
      `§6.1 should say the fleet goes "from ${before} GPUs to ${after}"`)
    assert.ok(reg.includes(`**one GPU, not a doubling**`) && Number(cost) === 1,
      `the register says crossing costs one GPU; the transcript says ${cost}`)

    // §5.1's workload table now carries the same column, and §6.1 points at it as
    // the evidence that the boundary moves with workload shape. Each row's
    // constraint has to be the one TABLE 7 computes for that shape.
    const t7 = golden.split('TABLE 7')[1].split('spread across shapes')[0]
    const shapeRows = [...t7.matchAll(/^(\D.*?)\s+\d[\d ]*\s+\d+%\s+\d+\s+[\d.]+\s+\d+\s+\$[\d.]+\s+[\d.]+x\s+\w+\s+([\w -]+)$/gm)]
    assert.equal(shapeRows.length, 6, 'expected all six workload rows in TABLE 7')
    const SHORT = { 'VRAM-floored': 'VRAM', 'throughput-bound': 'throughput', 'one card': 'one card' }
    for (const [, label, constraint] of shapeRows) {
      const row = paper.match(new RegExp(`^\\| ${label.trim()} \\|.*$`, 'm'))
      assert.ok(row, `§5.1 has no row for "${label.trim()}"`)
      assert.ok(row[0].includes(`| ${SHORT[constraint]} |`),
        `§5.1's "${label.trim()}" row should say ${SHORT[constraint]}; the transcript computes ${constraint}`)
    }
    assert.ok(new Set(shapeRows.map((r) => r[2])).size > 1,
      'every workload shape lands in the same regime — then §6.1 has no evidence that shape moves the boundary')

    // The sweep has to show BOTH regimes. A table that only ever prints one of
    // them supports nothing, and would read exactly like a result.
    const labels = [...t9.matchAll(/^\s*[\d,]+\s+\d+\s+\d+\s+\d+\s+([\w -]+)$/gm)].map((m) => m[1])
    assert.ok(labels.includes('VRAM-floored'), 'the sweep shows no VRAM-floored row')
    assert.ok(labels.includes('throughput-bound'), 'the sweep shows no throughput-bound row')

    // And the one-sidedness has to be visible in the transcript, not only asserted
    // in prose: the published row flat under a better throughput model, a busier
    // row not flat.
    assert.ok(/^\s*200,000\s.*one-sided/m.test(t9), 'the published row should respond one-sidedly')
    assert.ok(/^\s*1,000,000\s.*two-sided/m.test(t9), 'a throughput-bound row should respond in both directions')
  })

  test('references are numbered in order', () => {
    const refs = [...paper.slice(paper.indexOf('## References')).matchAll(/^(\d+)\. /gm)].map((m) => +m[1])
    assert.deepEqual(refs, [...refs].sort((a, b) => a - b), 'the reference list is out of order')
  })

  test('Zenodo and citation metadata agree with generated cost figures and price history', () => {
    const zenodo = JSON.parse(readFileSync(join(ROOT, '.zenodo.json'), 'utf8'))
    const citation = readFileSync(join(ROOT, 'CITATION.cff'), 'utf8')
    const history = JSON.parse(readFileSync(join(ROOT, 'server', 'paper-price-history.json'), 'utf8'))

    const table1 = golden.split('TABLE 1')[1].split('floor =')[0]
    // The verdict is no longer the last column: TABLE 1 now also names which
    // layer chose the fleet, which carries a hyphen and a space ("VRAM-floored",
    // "one card") and ended this match at zero rows. It failed loudly, which is
    // what the `rows.length > 0` guard below exists for.
    const rows = [...table1.matchAll(
      /^.+?\s+\S+\s+\d+\s+\d+GB\s+\d+gpu\s+[\d.]+\s+([\d.]+)×\s+[\d.]+\s+([\d.]+)×\s+\w+\s+[\w -]+$/gm
    )]

    assert.ok(rows.length > 0, 'TABLE 1 cost rows not found')

    const floor = rows.map((row) => Number(row[1]))
    const loaded = rows.map((row) => Number(row[2]))

    const floorMin = Math.min(...floor).toFixed(2)
    const floorMax = Math.max(...floor).toFixed(2)
    const loadedMin = (Math.round(Math.min(...loaded) * 10) / 10).toFixed(1)
    const loadedMax = (Math.round(Math.max(...loaded) * 10) / 10).toFixed(1)

    assert.equal(history.series.length, 21)

    assert.ok(zenodo.description.includes(`${floorMin}&times; to ${floorMax}&times;`))
    assert.ok(zenodo.description.includes(`${loadedMin}&times; to ${loadedMax}&times;`))
    assert.ok(zenodo.description.includes('21-point per-model API price series'))
    assert.ok(zenodo.description.includes('in every case the silicon is cheaper than renting'))

    assert.ok(citation.includes(`${floorMin}x to ${floorMax}x`))
    assert.ok(citation.includes(`${loadedMin}x to ${loadedMax}x`))
    assert.ok(citation.includes('21-point per-model price series'))
  })

  // The test above is named for metadata consistency and reads both metadata files,
  // and a licence change still walked past it. PR #75, titled "Fix citation and
  // Zenodo metadata consistency", changed .zenodo.json's `license` from `cc-by-4.0`
  // to `apache-2.0` and its `upload_type` from `publication` to `software`, and
  // landed green across the whole suite — because every assertion above is about
  // the `description` string, and none is about the field Zenodo actually reads at
  // deposit time.
  //
  // That is the repository's own named anti-pattern: a validator that opens the file
  // and cannot fail on the load-bearing part of it. claude.md puts it as "could this
  // code report success without the evidence existing?"
  //
  // The values are not a preference. The live record at
  // https://zenodo.org/api/records/24516238 reports `publication/preprint` and
  // `cc-by-4.0`, LICENSE-CONTENT and NOTICE say CC BY 4.0, and docs/releasing.md
  // step 5 instructs CC BY 4.0 on the grounds that the deposit is predominantly the
  // paper. Apache-2.0 is structurally wrong for prose besides: its redistribution
  // terms are written for source and object form, it has no attribution-on-adaptation
  // mechanic, and its patent grant is inert for a document.
  describe('the licence declarations agree with the archived record', () => {
    const zenodo = JSON.parse(readFileSync(join(ROOT, '.zenodo.json'), 'utf8'))
    const citation = readFileSync(join(ROOT, 'CITATION.cff'), 'utf8')

    test('.zenodo.json deposits a CC BY 4.0 preprint, not Apache-2.0 software', () => {
      assert.equal(zenodo.license, 'cc-by-4.0',
        'the deposit is the paper; Apache-2.0 is a software licence and cannot carry prose')
      assert.equal(zenodo.upload_type, 'publication')
      assert.equal(zenodo.publication_type, 'preprint')
    })

    test('CITATION.cff carries both licences and both DOIs', () => {
      // Dual, because the archived record covers two kinds of thing. Dropping either
      // misstates what a citing author may reuse, which is the failure the comment in
      // CITATION.cff was written after.
      assert.match(citation, /^ {2}- Apache-2\.0$/m)
      assert.match(citation, /^ {2}- CC-BY-4\.0$/m)
      // The concept DOI resolves to the newest version; the version DOI pins v1.
      // Both are listed deliberately — see the comment in CITATION.cff.
      assert.ok(citation.includes('10.5281/zenodo.24516237'), 'the concept DOI must be listed')
      assert.ok(citation.includes('10.5281/zenodo.24516238'), 'the version DOI must be listed')
    })

    test('the price-series range in CITATION.cff matches the pinned file it names', () => {
      // CITATION.cff advertised "2025-01 to 2026-07" against a file that ran
      // 2025-03 to 2026-11, and neither endpoint matched anything in the repository.
      // The pinned copy is the one with a stable range, so it is the one cited and
      // the one asserted; a deliberate re-pin now has to move the citation too.
      const pinned = JSON.parse(readFileSync(join(ROOT, 'server', 'paper-price-history.json'), 'utf8'))
      const first = pinned.series[0].date.slice(0, 7)
      const last = pinned.series[pinned.series.length - 1].date.slice(0, 7)
      assert.ok(citation.includes(`${first} to ${last}`),
        `CITATION.cff must state the pinned series range, ${first} to ${last}`)
      assert.ok(citation.includes('server/paper-price-history.json'),
        'CITATION.cff must name the pinned file as the citable copy, not the sliding one')
    })

    test('these assertions can actually fail', () => {
      // Without this, a typo in a field name would assert `undefined === undefined`
      // forever and report the clean result it never earned — which is the whole
      // reason this block exists.
      const mutated = { ...zenodo, license: 'apache-2.0', upload_type: 'software' }
      assert.throws(() => assert.equal(mutated.license, 'cc-by-4.0'))
      assert.throws(() => assert.equal(mutated.upload_type, 'publication'))

      const stripped = citation.replace(/^ {2}- CC-BY-4\.0$/m, '  - MIT')
      assert.notEqual(stripped, citation, 'the CC-BY-4.0 line was not found, so the match above proves nothing')
      assert.doesNotMatch(stripped, /^ {2}- CC-BY-4\.0$/m)
    })
  })
})
