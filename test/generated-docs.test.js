// METHODOLOGY.md is generated from the live model by scripts/make-methodology.mjs.
// A generated document can rot in a way a handwritten one cannot: nobody proofreads
// it, because it is supposed to be correct by construction.
//
// It was not. For an unknown stretch the Declared Gaps section read:
//
//   - [object Object]
//   - [object Object]
//   - [object Object]
//   - [object Object]
//   - [object Object]
//
// The template interpolated the gap objects instead of their fields, so five
// disclosures rendered as nothing — in the one document whose whole purpose is to
// state what the tool does not know. An outside reviewer found it, not us.
//
// These are shallow checks on purpose. They are not trying to verify the content;
// they are trying to notice that a template silently stopped producing content.
//
// For a long time they could not, because they never ran the template: they read
// the committed file and asserted against that, so a template that stopped
// producing content would have been caught only after somebody ran the generator
// and committed the result. Both are checked now — the committed copy, which is
// what a reader gets, and the generator's output, which is what the next
// regeneration will give them.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(ROOT, f), 'utf8')

const GENERATED = {
  'METHODOLOGY.md': 'make-methodology.mjs'
}

// Runs a generator and returns what it produced, without touching the repository.
//
// scripts/make-methodology.mjs writes METHODOLOGY.md in place; it is not a stdout
// script like scripts/paper-figures.mjs, which is why golden-figures.test.js can
// simply capture its output and this cannot. Writing the tracked file and putting
// it back afterwards would work until it did not: node --test runs these files in
// parallel and paper-consistency.test.js reads METHODOLOGY.md, so it would
// occasionally read a half-written one.
//
// So the generator runs against a throwaway root. It resolves its own paths from
// its location (`dirname(script)/..`), so a temporary directory holding a copy of
// the script plus symlinks to client/ and server/ is a complete, writable stand-in:
// imports and JSON reads follow the symlinks to the real files, and the output
// lands in the temporary directory.
function generate(file, script) {
  const dir = mkdtempSync(join(tmpdir(), 'plimsoll-generated-'))
  try {
    mkdirSync(join(dir, 'scripts'))
    copyFileSync(join(ROOT, 'scripts', script), join(dir, 'scripts', script))
    for (const d of ['client', 'server']) symlinkSync(join(ROOT, d), join(dir, d), 'dir')
    execFileSync(process.execPath, [join(dir, 'scripts', script)], {
      cwd: dir, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024
    })
    return readFileSync(join(dir, file), 'utf8')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('generated documents', () => {
  for (const [file, script] of Object.entries(GENERATED)) {
    const versions = {
      committed: read(file),
      generated: generate(file, script)
    }

    for (const [source, text] of Object.entries(versions)) {
      describe(`${file} (${source})`, () => {
        // The specific failure that shipped.
        test('contains no stringified objects', () => {
          assert.equal(text.includes('[object Object]'), false,
            'a template interpolated an object instead of its fields')
        })

        // The general shape of the same mistake.
        test('contains no undefined, NaN or empty interpolations', () => {
          for (const bad of ['undefined', 'NaN', '${', '[object ']) {
            assert.equal(text.includes(bad), false, `found "${bad}" in ${file}`)
          }
        })

        // A section that silently empties is the other way this rots: the heading
        // survives, the content does not, and it reads as "we have no gaps".
        test('every bulleted section actually has bullets', () => {
          const lines = text.split('\n')
          const empties = []
          lines.forEach((line, i) => {
            if (!/^#{2,4} /.test(line)) return
            // Look ahead to the next heading; there must be some content between.
            const body = []
            for (let j = i + 1; j < lines.length && !/^#{2,4} /.test(lines[j]); j++) {
              body.push(lines[j])
            }
            if (body.join('').trim() === '') empties.push(line.trim())
          })
          assert.deepEqual(empties, [], 'headings with no content beneath them')
        })

        test('the declared gaps are declared', () => {
          const section = text.split('### Declared gaps')[1]
          assert.ok(section, 'the Declared gaps section is missing entirely')
          const bullets = section.split(/\n#{2,4} |\n---/)[0]
            .split('\n').filter((l) => l.trim().startsWith('- '))
          assert.ok(bullets.length >= 4, `expected several declared gaps, found ${bullets.length}`)
          // Each gap carries a name and an explanation. The explanation is the half
          // that was being discarded.
          for (const b of bullets) {
            assert.ok(b.length > 60, `gap bullet looks truncated: ${b.slice(0, 50)}`)
            assert.match(b, /\*\*.+\*\*/, `gap bullet has no named gap: ${b.slice(0, 50)}`)
          }
        })
      })
    }

    // The file says "Do not edit by hand", which is worth nothing unless something
    // checks that nobody did and that the generator was re-run after the model moved.
    //
    // It was briefly committed skipped, because it failed for real: METHODOLOGY.md
    // predated PR #83 (KV published 15 of 55; the live model yields 16) and PR #86
    // (layer 12 renamed to regional power & colocation costs). A skip is not a
    // deferral in this repository — .github/workflows/ci.yml fails the suite on any
    // skipped test — and a pull request whose subject is tests that cannot fail has
    // no business parking one behind `skip`. The document is regenerated in the same
    // commit, so the assertion is live and the drift it was written for is gone.
    describe(`${file} (drift)`, () => {
      test('the committed file is what the generator produces', () => {
        const committed = versions.committed.replace(/\r\n/g, '\n').split('\n')
        const generated = versions.generated.replace(/\r\n/g, '\n').split('\n')
        const changed = []
        for (let i = 0; i < Math.max(committed.length, generated.length); i++) {
          if (committed[i] === generated[i]) continue
          changed.push(
            `  line ${i + 1}\n    committed: ${committed[i] ?? '(absent)'}\n` +
            `    generated: ${generated[i] ?? '(absent)'}`)
        }
        assert.deepEqual(changed, [],
          `\n${file} has drifted from scripts/${script}. Run \`npm run docs:methodology\`:\n` +
          changed.join('\n') + '\n')
      })
    })
  }
})
