// THE CHAIN TAB IS THE MOST-READ PROSE IN THE APP, AND IT WENT ON ASSERTING TWO
// CLAIMS THE PAPER HAD WITHDRAWN.
//
// paper-consistency.test.js already bans the withdrawn phrasings, but it compares
// with a case-sensitive `includes`, and the Chain copy shouts: it rendered "make it
// FIT, not to make it FAST" where the ban reads 'make it fit, not to make it fast'.
// The guard reported zero hits for months while the slogan was on screen. §8's
// 27%–100% uptime range had no banned phrasing at all, so nothing was looking.
//
// This file checks the one file those two escapes lived in, and it checks the way
// the escapes happened: case-insensitively, and by claim rather than by slogan.
//
// It also asserts what the copy now says. A ban-only test passes just as happily
// when the paragraph is deleted as when it is corrected, which would make a green
// run mean nothing — the same failure mode CLAUDE.md names for ingest-benchmarks.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const chain = readFileSync(join(ROOT, 'client', 'src', 'Chain.jsx'), 'utf8')

describe('the Chain tab says nothing §6 or §8 withdrew', () => {
  test('no provider-uptime spread is asserted — §8 withdrew the variance claim', () => {
    // The floor moved 27% → 87% in a quarter on the same feed, so §8 concluded
    // short-window uptime is too volatile to carry the argument. Any spread here,
    // old range or refreshed one, is the claim the paper disowned.
    assert.doesNotMatch(
      chain,
      /\d+\s*%\s*(?:to|–|-|—)\s*100\s*%/i,
      'Chain.jsx states an uptime range. §8 withdrew the variance claim; argue from the hardware interrupt rate instead.'
    )
    assert.doesNotMatch(
      chain,
      /provider-?endpoints? ranges? from/i,
      'Chain.jsx revives §8\'s withdrawn endpoint-uptime sentence.'
    )
  })

  test('the parallelism block does not revive the fit/fast rationale, in any casing', () => {
    // Lowercased before matching, because the only reason this survived the
    // existing scan is that the UI wrote it in capitals.
    const lower = chain.toLowerCase()
    for (const phrase of [
      'make it fit, not to make it fast',
      'buys capacity, not speed',
      'does not add throughput'
    ]) {
      assert.equal(
        lower.includes(phrase),
        false,
        `Chain.jsx carries the retracted "${phrase}". §6: tensor parallelism does make per-user decode faster; only AGGREGATE throughput fails to scale.`
      )
    }
  })

  test('third-party benchmarks are not graded "measured"', () => {
    // `measured` is the top confidence grade in this project and is reserved for
    // runs it paid for itself. The vLLM and precision figures are published.
    assert.doesNotMatch(
      chain,
      /\bmeasured\b/i,
      'Chain.jsx grades a figure "measured". Nothing in this file was measured here — say "published".'
    )
  })

  test('the corrected claims are actually present, not merely the old ones deleted', () => {
    assert.match(
      chain,
      /50,000 GPU-hours/,
      'the reliability block should rest on the interrupt rate §8 kept, not on nothing at all'
    )
    assert.match(
      chain,
      /published vLLM benchmarks/i,
      'the parallelism block should name its figures as published benchmarks'
    )
  })
})
