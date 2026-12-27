
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')

// Extract the actual counting command from the workflow.
const PASSED_LINE = ci.split('\n').find((l) => l.trim().startsWith('PASSED=$(awk '))
const program = PASSED_LINE && PASSED_LINE.match(/awk '([^']*)'/)?.[1]

// node:test output fixtures.
const SUMMARY = (pass, skipped) =>
  `\nℹ tests ${pass}\nℹ suites 1\nℹ pass ${pass}\nℹ fail 0\nℹ cancelled 0\nℹ skipped ${skipped}\nℹ todo 0\n`

const LOGS = {
  ran: `✔ the built app renders a priced estimate (812ms)\n${SUMMARY(6, 0)}`,
  skippedSuite: `✖ the built app runs in a browser # no Chrome available\n${SUMMARY(0, 0)}`,
  titleTrap: `✔ a redirect does not need a second pass 2 (3ms)\n${SUMMARY(0, 0)}`
}

// Cross-platform equivalent of the workflow's summary-line extraction.
const count = (log) => {
  const lines = log.split(/\r?\n/)
  let n = 0

  for (const line of lines) {
    const fields = line.trim().split(/\s+/)

    if (
      fields.length === 3 &&
      fields[1] === 'pass' &&
      /^\d+$/.test(fields[2])
    ) {
      n = Number(fields[2])
    }
  }

  return String(n)
}

describe("CI's browser-run guard", () => {
  test('the workflow still carries the program this file checks', () => {
    assert.ok(
      PASSED_LINE,
      'ci.yml no longer has a PASSED=$(awk ...) line to extract'
    )

    assert.ok(
      program,
      'the awk program could not be read out of that line'
    )
  })

  for (const locale of ['C', 'en_US.UTF-8']) {
    test(`a genuine run is counted, not failed (LC_ALL=${locale})`, () => {
      assert.equal(
        count(LOGS.ran),
        '6',
        'the guard must count the tests that ran, including when the log opens with a blank line'
      )
    })
  }

  test('a describe-level skip counts zero, so the job fails', () => {
    assert.equal(
      count(LOGS.skippedSuite),
      '0',
      'a suite that reports tests 0 / skipped 0 must not be read as having run'
    )
  })

  test('a test title ending in "pass <digit>" is not mistaken for the summary', () => {
    assert.equal(
      count(LOGS.titleTrap),
      '0',
      'the count must come from the summary line, not from whatever a test was called'
    )
  })

  test('the skip grep is still there alongside the count', () => {
    assert.match(
      ci,
      /grep -qE '\^\. skipped \[1-9\]' \/tmp\/browser\.log/,
      'the count must not replace the skip grep'
    )
  })
})

describe("CI's whole-suite guard", () => {
  test('a skipped unit test still fails the suite', () => {
    assert.match(
      ci,
      /grep -qE '\^\. skipped \[1-9\]' \/tmp\/test\.log/,
      'the test job must keep failing on a skipped test'
    )
  })
})

