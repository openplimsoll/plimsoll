// A job-level `if` may not mention `secrets`.
//
// GitHub does not expose the `secrets` context to `jobs.<id>.if`. A reference there
// is not false and it is not empty â€” the workflow file fails to parse, so Actions
// records a 0s startup failure for every push and every pull request, for a job that
// has never run once. claude-review.yml carried one for three days and showed a red
// `Claude review` on branches it had never looked at (#88).
//
// It is an expensive bug to find by eye, because the file reads as if it works: the
// expression is well-formed, the intent is obvious, and nothing fails until GitHub
// refuses the whole document. It is cheap to find by grep, so the suite greps.
//
// The fix is always the same shape â€” read the secret in a step, publish it as a job
// output, and gate on `needs.<job>.outputs.*` â€” so this test does not care how a
// workflow decides, only that it does not ask `jobs.<id>.if` a question that context
// cannot answer.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKFLOWS = join(ROOT, '.github', 'workflows')

// Reads the `if:` expressions that sit directly on a job, with their line numbers.
//
// Line-based rather than YAML-parsed, because the repository has no YAML dependency
// and adding one to answer a question about indentation would be a poor trade. The
// workflows here are uniformly two-space indented, so a job key is at four spaces and
// a step key is at eight; block scalars (`if: |`) continue while the indent is deeper.
function jobLevelConditions(source) {
  const lines = source.split(/\r?\n/)
  const found = []
  let inJobs = false

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (/^jobs:\s*(?:#.*)?$/.test(line)) {
      inJobs = true
      continue
    }

    if (inJobs && /^\S/.test(line)) {
      inJobs = false
      continue
    }

    if (!inJobs) continue

    const match = /^ {4}if:\s*(.*)$/.exec(line)
    if (!match) continue

    let expression = match[1].trim()

    if (/^[|>][-+]?$/.test(expression)) {
      expression = ''

      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === '') continue
        if (!/^ {5,}/.test(lines[j])) break
        expression += `${lines[j].trim()}\n`
      }
    }

    found.push({ line: i + 1, expression })
  }

  return found
}const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name))

describe('workflow job gates', () => {
  test('no job-level `if` references the secrets context', () => {
    const offenders = []
    for (const name of files) {
      const source = readFileSync(join(WORKFLOWS, name), 'utf8')
      for (const { line, expression } of jobLevelConditions(source)) {
        if (/\bsecrets\./.test(expression)) {
          offenders.push(`.github/workflows/${name}:${line} â€” ${expression.split('\n')[0]}`)
        }
      }
    }
    assert.deepEqual(offenders, [],
      `\n${offenders.length} job-level condition(s) reference \`secrets\`:\n  ${offenders.join('\n  ')}\n\n` +
      `GitHub does not expose \`secrets\` to \`jobs.<id>.if\`. The file will not parse,\n` +
      `and every run becomes a 0s startup failure. Read the secret in a step, publish\n` +
      `it as a job output, and gate on needs.<job>.outputs.* instead.\n`)
  })

  test('the scan can actually see a bad condition', () => {
    // Without this, a walk that found no workflows â€” or a regex that matched no
    // indentation level â€” would report the clean result it never earned.
    const planted = [
      'jobs:',
      '  review:',
      '    if: |',
      "      secrets.ANTHROPIC_API_KEY != '' &&",
      "      github.actor != 'dependabot[bot]'",
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Step-level conditions are allowed to see secrets',
      "        if: secrets.ANTHROPIC_API_KEY != ''",
      '        run: echo hello'
    ].join('\n')

    const conditions = jobLevelConditions(planted)
    assert.equal(conditions.length, 1, 'expected exactly the job-level condition, not the step one')
    assert.match(conditions[0].expression, /secrets\./)
  })

  test('the real workflows actually got scanned', () => {
    assert.ok(files.length >= 5, `expected the whole workflow directory, found only ${files.length} file(s)`)
    const conditions = files.flatMap((name) => jobLevelConditions(readFileSync(join(WORKFLOWS, name), 'utf8')))
   assert.ok(conditions.length >= 3,
  `expected to find job-level conditions to check, found ${conditions.length} â€” the scan is probably broken`)
  })
})

