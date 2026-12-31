// Rewrites the test-suite line in the guard diagram of docs/architecture.md from
// an enumeration of test/.
//
// That line was hand-maintained, and it conflicted on six consecutive pull
// requests — two of them from people contributing here for the first time. Adding
// a test file meant editing a number in a document you had no reason to open, and
// then resolving a conflict in it against everyone else who had done the same.
//
// It was also not what it looked like. It read "430 tests, 40 files" while the
// suite ran 435, and CI stayed green, because the guard asserted the test count
// only as a floor. A figure that looks exact and is not is worse than an
// approximate one that says so, because it gets quoted.
//
// The repair is not to automate the old number. "430 tests" was a RUN count: the
// only way to produce it is to run the suite and retype what it printed, which is
// precisely why it drifted. So the line now states the two things that can be
// derived from the files alone — how many test files the runner enumerates, and
// how many literal `test(` call sites are written in them. The run total is
// larger, because some tests are generated in loops, and it is deliberately not
// stated here. Counting what is written is a weaker claim, honestly made.
//
// Run: npm run docs:counts
//
// An optional argument redirects the output: `node scripts/sync-doc-counts.mjs
// /tmp/x.md` writes the rewritten document there and leaves the committed one
// alone, so a caller can see what would change without touching a file other
// readers — and, in the suite, other test files — are holding.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const DOC = 'docs/architecture.md'

// scripts/run-tests.mjs hands every test file except this one to `node --test`;
// page-renders.test.js is the browser suite and runs in a job of its own. The
// exclusion is repeated here rather than imported because run-tests.mjs spawns the
// whole suite as soon as it is loaded.
const BROWSER_SUITE = 'page-renders.test.js'

export function enumerateTests (root = ROOT) {
  const files = readdirSync(join(root, 'test'))
    .filter((f) => f.endsWith('.test.js') && f !== BROWSER_SUITE)

  // Call SITES, not tests. A `test(` inside a loop is one site and many runs, so
  // this is a floor on what the suite executes and never the figure it prints.
  // That is the point: it is derivable from the files, which the run total is not.
  const calls = files.reduce((n, f) =>
    n + (readFileSync(join(root, 'test', f), 'utf8').match(/^\s*test\(/gm) || []).length, 0)

  return { files: files.length, calls }
}

// The one place the shape of the line is written down, so the generator and the
// guard in test/doc-drift.test.js cannot disagree about what they are reading.
// Everything before the numbers — the box-drawing prefix, the node matrix, the
// run of dots — is captured and put back untouched, so this script has no opinion
// about which node versions CI runs.
export const COUNTS_LINE = /^(\s*├── test \(node [\d/]+\) \.+ )(\d+) files, (\d+) test\(\) call sites$/m

export const render = ({ files, calls }) => `${files} files, ${calls} test() call sites`

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const counts = enumerateTests()
  const text = readFileSync(join(ROOT, DOC), 'utf8')

  if (!COUNTS_LINE.test(text)) {
    console.error(`${DOC} has no line matching ${COUNTS_LINE} — it was reworded or removed.`)
    console.error('Fix the line or this script, but do not leave the document stating a count nothing checks.')
    process.exit(1)
  }

  const updated = text.replace(COUNTS_LINE, (_, prefix) => prefix + render(counts))
  const out = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, DOC)
  writeFileSync(out, updated)
  console.log(`Wrote ${relative(ROOT, out)} — ${render(counts)}${updated === text ? ' (unchanged)' : ''}`)
}
