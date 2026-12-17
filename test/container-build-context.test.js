// The image build runs the suite, so the build context has to contain what the
// suite reads.
//
// It did not. `.dockerignore` excluded `.github`, and the Dockerfile's build stage
// runs `npm test` — so every test that reads a workflow file died inside the image
// with `ENOENT: scandir '/app/.github/workflows'` while passing on a checkout. Three
// pull requests hit it at once, each believing it had broken something.
//
// The failure is worth naming precisely, because it is not a test failure: the test
// never ran its assertion. The subject was absent, which is the same defect as the
// image having shipped without data/ (#101) — and that one was found by this
// project, in this repository, shortly before it reproduced it.
//
// So the invariant is checked here rather than only by the slow `docker` job: the
// context carries the repository, the exclusions are confined to what the build
// regenerates, and none of it follows into the published image.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(ROOT, f), 'utf8')

// `.dockerignore` has no inline comments — a `#` only starts a line — so a pattern
// is any line that is neither blank nor a comment.
const EXCLUDED = read('.dockerignore')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))

// Each exclusion, with why it is safe to drop. Anything not on this list is either
// a mistake or a decision someone should have to write down, which is the point.
const JUSTIFIED = {
  'node_modules': 'reinstalled by npm ci from the lockfile',
  'dist': 'rebuilt by npm run build before the suite runs',
  '.git': 'history is not an input to the build',
  '*.log': 'local noise',
  '.DS_Store': 'local noise',
  'data/benchmarks/.tmp-*': 'scratch files from an in-flight measurement'
}

describe('the docker build context carries what the suite reads', () => {
  test('the exclusions are read, not assumed', () => {
    // Guards the parser above: a `.dockerignore` that parsed to nothing would make
    // every other assertion here pass without looking at anything.
    assert.ok(EXCLUDED.length >= 3, `parsed ${EXCLUDED.length} patterns from .dockerignore`)
  })

  test('nothing is excluded without a stated reason', () => {
    const unjustified = EXCLUDED.filter((p) => !(p in JUSTIFIED))
    assert.deepEqual(
      unjustified, [],
      'a new .dockerignore entry must be justified here — the build stage runs the ' +
      'whole suite, so excluding a path can make a test fail for want of its subject'
    )
  })

  test('.github reaches the build, because tests read the workflows', () => {
    assert.ok(
      !EXCLUDED.some((p) => p === '.github' || p.startsWith('.github/')),
      '.dockerignore excludes .github — workflow tests will ENOENT inside the image'
    )
  })

  test('the workflows the suite reads are present to be read', () => {
    // The assertion that would have failed loudly in the image instead of throwing
    // a stack trace out of an import. It is trivially true on a checkout; it is the
    // whole question inside the container.
    const dir = join(ROOT, '.github', 'workflows')
    assert.ok(existsSync(dir), 'no .github/workflows — this is not a full checkout')
    const yml = readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    assert.ok(yml.length > 0, '.github/workflows is empty')
  })
})

describe('what the build reads does not follow into the published image', () => {
  const DOCKERFILE = read('Dockerfile')
  // Stages are delimited by FROM; the last one is what ships.
  const stages = DOCKERFILE.split(/^FROM /m).slice(1)
  const runtime = stages[stages.length - 1]
  const copies = runtime.split('\n').filter((l) => /^\s*(COPY|ADD)\s/.test(l))

  test('there is a separate runtime stage, and it copies something', () => {
    // Without this the two assertions below would hold for an empty string.
    assert.ok(stages.length >= 2, `expected a multi-stage Dockerfile, found ${stages.length} stage(s)`)
    assert.ok(copies.length > 0, 'the runtime stage copies nothing — the parse is wrong')
  })

  test('the runtime stage copies named paths, never the whole context', () => {
    for (const line of copies) {
      assert.doesNotMatch(
        line, /^\s*(COPY|ADD)\s+(--[^\s]+\s+)*\.(\/)?\s/,
        `the runtime stage copies the whole context: ${line.trim()}`
      )
    }
  })

  test('repository metadata is not shipped at runtime', () => {
    for (const line of copies) {
      assert.doesNotMatch(line, /\.github/, `the runtime image would ship .github: ${line.trim()}`)
      assert.doesNotMatch(line, /\.git(\s|\/)/, `the runtime image would ship .git: ${line.trim()}`)
    }
  })
})
