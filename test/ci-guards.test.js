// The guards in ci.yml are the only tests of the tests, and nothing tested them.
//
// The browser job's whole purpose is to refuse a false green: page-renders.test.js
// skips at the DESCRIBE level, node:test reports that as `tests 0 / skipped 0` with
// exit 0, and the `skipped [1-9]` grep therefore matched nothing on the one check
// that executes the frontend. #100 replaced it with a count of what actually ran.
//
// That replacement then failed in the opposite direction, which is why this file
// exists. `awk '$(NF-1) == "pass"'` evaluates $-1 on a blank line, gawk makes that
// fatal, and browser.log's first line is blank — so run 50078576368 printed six
// passing browser tests and then `fatal: attempt to access field -1`, exit 2. A
// guard against a false green that instead fails a genuine green is the same defect
// pointed the other way, and it is just as invisible: nobody reads a guard that has
// never fired.
//
// So the extraction program is pulled out of the workflow and run against fixtures
// that reproduce all three logs. Pulled out, not copied: a copy would go on passing
// after someone edited the workflow, which is the failure mode this repository keeps
// finding in its own tests.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')

// The one line in the workflow that counts executed browser tests. Read out of the
// file rather than restated here, so this cannot drift from what CI runs.
const PASSED_LINE = ci.split('\n').find((l) => l.trim().startsWith('PASSED=$(awk '))
const program = PASSED_LINE && PASSED_LINE.match(/awk '([^']*)'/)?.[1]

// node:test's spec reporter opens with a blank line and closes with the summary
// block. Both are reproduced, because the blank line is what broke CI.
const SUMMARY = (pass, skipped) =>
  `\nℹ tests ${pass}\nℹ suites 1\nℹ pass ${pass}\nℹ fail 0\nℹ cancelled 0\nℹ skipped ${skipped}\nℹ todo 0\n`

const LOGS = {
  // A real six-test Chrome run.
  ran: `✔ the built app renders a priced estimate (812ms)\n${SUMMARY(6, 0)}`,
  // A describe-level skip: zero tests, zero skipped, exit 0. The false green.
  skippedSuite: `﹣ the built app runs in a browser # no Chrome available\n${SUMMARY(0, 0)}`,
  // A test title that ends in the same two words the summary line does.
  titleTrap: `✔ a redirect does not need a second pass 2 (3ms)\n${SUMMARY(0, 0)}`
}

const count = (log) =>
  execFileSync('awk', [program], { input: log, encoding: 'utf8' }).trim()

describe("CI's browser-run guard", () => {
  test('the workflow still carries the program this file checks', () => {
    assert.ok(PASSED_LINE, 'ci.yml no longer has a PASSED=$(awk ...) line to extract')
    assert.ok(program, 'the awk program could not be read out of that line')
  })

  // Each locale separately: the summary lines begin with a multi-byte `ℹ`, and the
  // reason this is awk rather than `grep -E '^. pass'` is that a byte-oriented
  // match for `.` depends on what LC_ALL happens to be on the runner.
  for (const locale of ['C', 'en_US.UTF-8']) {
    test(`a genuine run is counted, not failed (LC_ALL=${locale})`, () => {
      const out = execFileSync('awk', [program],
        { input: LOGS.ran, encoding: 'utf8', env: { ...process.env, LC_ALL: locale } })
      assert.equal(out.trim(), '6',
        'the guard must count the tests that ran, including when the log opens with a blank line')
    })
  }

  test('a describe-level skip counts zero, so the job fails', () => {
    assert.equal(count(LOGS.skippedSuite), '0',
      'a suite that reports tests 0 / skipped 0 must not be read as having run')
  })

  test('a test title ending in "pass <digit>" is not mistaken for the summary', () => {
    assert.equal(count(LOGS.titleTrap), '0',
      'the count must come from the summary line, not from whatever a test was called')
  })

  // The skip grep is kept as a second line of defence, and is cheap to assert.
  test('the skip grep is still there alongside the count', () => {
    assert.match(ci, /grep -qE '\^\. skipped \[1-9\]' \/tmp\/browser\.log/,
      'the count replaced the skip grep in #100 only as the primary check, not as the only one')
  })
})

describe("CI's whole-suite guard", () => {
  // The unit-test job fails on any skipped test. This repository has already used a
  // `skip` as a deferral note and shipped it; the job is what makes that impossible,
  // so it is worth knowing it is still in the workflow.
  test('a skipped unit test still fails the suite', () => {
    assert.match(ci, /grep -qE '\^\. skipped \[1-9\]' \/tmp\/test\.log/,
      'the test job must keep failing on a skipped test — a skip here is a failure, not a soft pass')
  })
})
