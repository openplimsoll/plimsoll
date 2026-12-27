// The daily observation job threw away nineteen days of data and reported success.
//
// .github/workflows/observe.yml decided whether there was anything to commit with
// `git diff --quiet -- data/observations`, and it did so BEFORE `git add`. `git diff`
// reports on tracked files only. On the first run of a month observe.mjs writes a
// brand-new data/observations/<source>/YYYY-MM.jsonl, which is untracked, so the gate
// saw nothing, printed "Nothing appended — no source moved and no digest was due.",
// exited 0, and the day's rows went to the runner's disk and nowhere else. Every run
// after the month rolled over did the same thing. `gh run list` showed nineteen
// consecutive green ticks over nineteen days of loss.
//
// `npm run observe:check` could not notice: it validates the rows that are present and
// has nothing to say about the ones that are absent. That is the failure mode CLAUDE.md
// names — a check that reports success *because* the evidence does not exist — and it
// is why this file tests two different things:
//
//   1. the gate itself, by running the workflow's own shell in a throwaway git repo
//      where a new month's file is untracked, exactly as it is on the runner;
//   2. the freshness of the committed log, so a pipeline that silently stops being
//      committed for any other reason is caught by the data rather than by the plumbing.
//
// The first is tested by EXECUTING the step rather than by grepping it, because the bug
// was not in any one line — every line was correct — it was in the order two correct
// lines ran in. No pattern match over the file would have seen that.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  readFileSync, readdirSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, existsSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/observe.yml'), 'utf8')
const OBS = join(ROOT, 'data', 'observations')

// The three sources scripts/observe.mjs knows about. Named here rather than discovered,
// so a source whose directory disappears is a failure and not a silently shorter loop.
const SOURCES = ['gpu-prices', 'openrouter', 'token-prices']

// ---------------------------------------------------------------------------------
// Reading the workflow
//
// There is deliberately no YAML dependency in this tree, so the step is read as text.
// Steps are the only thing indented by exactly six spaces and a bullet.

const STEPS = WORKFLOW.split(/\n(?=      - )/).slice(1)

function step(name) {
  const found = STEPS.filter((s) => s.startsWith(`      - name: ${name}`))
  assert.equal(found.length, 1, `expected exactly one step named "${name}", found ${found.length}`)
  return found[0]
}

// The script as the runner sees it. A `run: |` block scalar has its common indentation
// stripped by the YAML parser before the shell ever sees it, and that is not cosmetic
// here: the commit message is a multi-line double-quoted string, so the indentation
// would otherwise end up inside the commit body this test reads back.
function runBlock(name) {
  const body = step(name).split(/\r?\n        run: \|\r?\n/)[1]
  assert.ok(body, `step "${name}" has no block run: script`)
  const lines = body.replace(/\n+$/, '').split('\n')
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length))
  return lines.map((l) => l.slice(indent)).join('\n')
}

// ---------------------------------------------------------------------------------
// Running it
//
// A throwaway repository with a real bare remote, so the step's own `git push` is
// exercised rather than stubbed out, and the assertion can ask the remote what landed.
// The git environment is isolated from the machine's: a global commit.gpgsign, a
// template directory or a global hooksPath would otherwise decide whether this passes.

function gitEnv(home) {
  return {
    ...process.env,
    HOME: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_DATE: '2026-12-01T00:00:00Z',
    GIT_COMMITTER_DATE: '2026-12-01T00:00:00Z'
  }
}

const git = (cwd, home, args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(home) }).trim()

// The remote is read by ref, never through its HEAD. `git init --bare` points HEAD at
// whatever that git's init.defaultBranch says, which is not necessarily the branch
// anything was pushed to: on the runner the bare repo's HEAD was `master` while the
// pushed branch was `main`, and `git log -1` answered "your current branch 'master'
// does not have any commits yet" for a repository that had just received one. It
// passed on the author's machine, where the default happened to agree.
const REMOTE_LOG = ['log', '-1', '--format=%s', 'refs/heads/main']

const row = (t, id, v, was) =>
  JSON.stringify(was === undefined
    ? { k: 'obs', t, id, v, first: true }
    : { k: 'obs', t, id, v, was })

const digest = (t, moved) => JSON.stringify({ k: 'digest', t, checked: 6, moved })

// Builds the repo, lets `write` stand in for the day's observe run, and executes the
// commit step the way the runner would.
function runCommitStep(write) {
  const home = mkdtempSync(join(tmpdir(), 'plimsoll-observe-'))
  const repo = join(home, 'repo')
  const remote = join(home, 'origin.git')

  mkdirSync(repo)
  git(home, home, ['init', '--bare', '-q', remote])
  git(repo, home, ['init', '-q'])
  // Named explicitly rather than left to init.defaultBranch, which depends on the git
  // version and on a global config this deliberately cannot read. The bare remote's
  // own HEAD is left alone and read by ref below, for the same reason.
  git(repo, home, ['symbolic-ref', 'HEAD', 'refs/heads/main'])

  // Last month's log, committed — the state the runner checks out.
  const november = join(repo, 'data', 'observations', 'gpu-prices')
  mkdirSync(november, { recursive: true })
  writeFileSync(join(november, '2026-11.jsonl'),
    [row('2026-11-30', 'h100', { median: 2.1 }), digest('2026-11-30', 1)].join('\n') + '\n')
  git(repo, home, ['add', '-A'])
  git(repo, home, ['-c', 'user.name=seed', '-c', 'user.email=seed@example.invalid',
    'commit', '-q', '-m', 'seed'])
  git(repo, home, ['remote', 'add', 'origin', remote])
  git(repo, home, ['push', '-q', '-u', 'origin', 'main'])

  // The fixture checks itself. Three assertions below read this repository, and a
  // harness that quietly built the wrong thing would fail in one of them instead of
  // here, which is a long way from the cause.
  assert.equal(git(repo, home, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main')
  assert.equal(git(remote, home, REMOTE_LOG), 'seed', 'the fixture never pushed its seed commit')

  write(join(repo, 'data', 'observations'))

  const shell = process.platform === 'win32'
    ? 'C:/Program Files/Git/bin/bash.exe'
    : '/bin/sh'
  const result = execFileSync(shell, ['-c', runBlock('Commit if changed')], {
    cwd: repo, encoding: 'utf8', env: gitEnv(home), stdio: ['ignore', 'pipe', 'pipe']
  })

  return {
    stdout: result,
    subject: git(repo, home, ['log', '-1', '--format=%s']),
    commits: Number(git(repo, home, ['rev-list', '--count', 'HEAD'])),
    tracked: git(repo, home, ['ls-files', '--', 'data/observations']).split('\n').filter(Boolean),
    // What the remote actually received. A commit that is never pushed is as lost as
    // one that is never made.
    pushed: git(remote, home, REMOTE_LOG)
  }
}

describe("the daily observation job's commit gate", () => {
  test('a brand-new month file is committed and pushed', () => {
    // The exact shape of the bug: December's file does not exist in the index, so
    // nothing the gate asks about tracked files can see it.
    const out = runCommitStep((obs) => {
      mkdirSync(join(obs, 'token-prices'), { recursive: true })
      writeFileSync(join(obs, 'token-prices', '2026-12.jsonl'),
        [row('2026-12-01', 'llama-70b', { in: 0.3, out: 0.4 }),
          row('2026-12-01', 'gpt-oss-120b', { in: 0.1, out: 0.5 }),
          digest('2026-12-01', 2)].join('\n') + '\n')
    })

    assert.doesNotMatch(out.stdout, /Nothing appended/,
      'the gate still reports a quiet day on the run that opens a new month')
    assert.ok(out.tracked.includes('data/observations/token-prices/2026-12.jsonl'),
      `the new month's file was never staged — tracked: ${out.tracked.join(', ')}`)
    assert.equal(out.commits, 2, 'no commit was made for the new month')
    assert.equal(out.pushed, out.subject, 'the commit was made but never pushed')
    assert.match(out.subject, /daily observation — 2 value\(s\) moved/,
      `the row count is wrong for an all-additions file: ${out.subject}`)
  })

  test('rows appended to an existing month file are still counted', () => {
    // The count comes out of a diff whose form the fix changed, so the ordinary case
    // has to be re-proved alongside the broken one.
    const out = runCommitStep((obs) => {
      appendFileSync(join(obs, 'gpu-prices', '2026-11.jsonl'),
        [row('2026-11-30', 'h100', { median: 2.3 }, { median: 2.1 }),
          row('2026-11-30', 'a100', { median: 0.9 }, { median: 0.8 }),
          row('2026-11-30', 'l40s', { median: 0.7 }, { median: 0.6 }),
          digest('2026-11-30', 3)].join('\n') + '\n')
    })

    assert.equal(out.commits, 2, 'an append to a tracked file was not committed')
    assert.match(out.subject, /daily observation — 3 value\(s\) moved/,
      `appended rows are miscounted: ${out.subject}`)
  })

  test('a run that appended nothing still commits nothing', () => {
    // Staging before diffing must not turn the gate into "always commit". A quiet day
    // has to stay distinguishable from a day's work, or the log fills with empty
    // commits and the gate stops being a gate.
    const out = runCommitStep(() => {})

    assert.match(out.stdout, /Nothing appended/)
    assert.equal(out.commits, 1, 'an empty commit was made on a day nothing was written')
  })

  test('the step this file runs is the one the workflow has', () => {
    // Without this, a renamed step would make every assertion above vacuous: the
    // helper would throw somewhere else, or worse, run an empty script successfully.
    const script = runBlock('Commit if changed')
    assert.match(script, /git add/, 'the commit step no longer stages anything')
    assert.match(script, /git push/, 'the commit step no longer pushes')
    assert.match(script, /data\/observations/)
  })
})

// ---------------------------------------------------------------------------------
// Freshness
//
// The gate test proves the plumbing. This proves the result, which is the only thing
// that actually matters: there is recent data in the repository. It is the check that
// would have failed on day two of the loss, whatever the cause — a broken gate, a
// revoked token, a disabled schedule, a push that silently lost a race.

// How stale the newest row in a source's log may be before this is called a loss.
//
// One number for all three sources, because fourteen days means something
// unambiguous for each of them:
//
//   token-prices, gpu-prices — observe.yml runs daily and these two write a digest
//     line on EVERY run, moved or not. Silence is therefore never a quiet market or a
//     weekend; it is thirteen consecutive days of the job not running, not committing,
//     or committing nothing.
//   openrouter — reads the committed snapshot that refresh-data.yml moves weekly, and
//     deliberately writes nothing when that snapshot has not moved, because a daily
//     digest there would claim a daily verification that never happened. Its honest
//     unit is the week, so fourteen days is two missed weekly refreshes.
//
// It is deliberately loose, and the cost is worth saying out loud rather than hiding:
// up to thirteen days of loss pass this test. The looseness buys two things. A source
// that genuinely did not move is never red, because the digest is written anyway. And
// the suite runs on contributors' branches, where a branch cut a fortnight ago must not
// go red for days it did not lose. Nineteen days — what this log has already lost once
// — does not pass, which is the case the number has to catch.
const MAX_STALE_DAYS = 14

const DAY = 86400000
const todayUTC = () => new Date().toISOString().slice(0, 10)
const daysBetween = (from, to) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

// The newest dated row across every month file of a source, or null if there is
// nothing to read. Null is a result the caller must handle, not a quiet zero: a glob
// that matches no files is the one way a freshness test passes without looking at
// anything, which is the same class of bug as the gate it sits next to.
function newestRow(source, base = OBS) {
  const dir = join(base, source)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort()
  if (!files.length) return null

  let newest = null
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue
      let o
      try { o = JSON.parse(line) } catch { continue }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.t || '')) continue
      if (!newest || o.t > newest.t) newest = { ...o, file: `${source}/${f}` }
    }
  }
  return newest
}

describe('the committed observation log is current', () => {
  test('every source has a log with at least one dated row', () => {
    // Runs first and separately, so the staleness assertions below cannot be read as
    // a pass when there was no file to read.
    const empty = SOURCES.filter((s) => newestRow(s) === null)
    assert.deepEqual(empty, [],
      `\n${empty.length} source(s) have no readable observation at all: ${empty.join(', ')}\n` +
      `A missing log is not a fresh log. Expected data/observations/<source>/YYYY-MM.jsonl.\n`)
  })

  for (const source of SOURCES) {
    test(`${source} has been recorded within the last ${MAX_STALE_DAYS} days`, () => {
      const newest = newestRow(source)
      assert.ok(newest, `no dated row in data/observations/${source}`)

      const age = daysBetween(newest.t, todayUTC())
      assert.ok(age <= MAX_STALE_DAYS,
        `\ndata/observations/${source} stops at ${newest.t} — ${age} days ago (${newest.file}).\n\n` +
        `This log claims to be daily and append-only. Something between the feed and the\n` +
        `commit has stopped: the observe job, its gate, its push, or the schedule itself.\n` +
        `Check 'gh run list --workflow=observe.yml' — the job reporting success is not\n` +
        `evidence that it committed anything, which is exactly how this log lost nineteen\n` +
        `days once already.\n`)
    })
  }

  test('a source added without a staleness budget fails rather than going unwatched', () => {
    const dirs = existsSync(OBS)
      ? readdirSync(OBS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
      : []
    const unwatched = dirs.filter((d) => !SOURCES.includes(d))
    assert.deepEqual(unwatched, [],
      `\n${unwatched.join(', ')} is logged but not checked for freshness. Add it to SOURCES ` +
      `in this file and decide, out loud, how stale it is allowed to be.\n`)
  })

  test('the freshness check can actually see a stale log, and an absent one', () => {
    // The assertions above all pass when nothing moves and nothing is missing, which
    // is also what they would do if the reader were broken. Plant both failures.
    const base = mkdtempSync(join(tmpdir(), 'plimsoll-fresh-'))
    const stale = '2026-11-30'

    mkdirSync(join(base, 'token-prices'), { recursive: true })
    writeFileSync(join(base, 'token-prices', '2026-11.jsonl'),
      [row(stale, 'h100', { median: 2.1 }), digest(stale, 1)].join('\n') + '\n')
    assert.equal(newestRow('token-prices', base).t, stale)
    assert.ok(daysBetween(stale, '2026-12-19') > MAX_STALE_DAYS,
      'nineteen days of silence must exceed the budget, or this test guards nothing')

    // A directory with no month files at all, and one that does not exist: both must
    // report null, so the loop over sources fails loudly instead of iterating over
    // an empty list and calling it fresh.
    mkdirSync(join(base, 'gpu-prices'), { recursive: true })
    assert.equal(newestRow('gpu-prices', base), null)
    assert.equal(newestRow('openrouter', base), null)

    // A file whose rows are all unparseable or undated is the same as no file.
    writeFileSync(join(base, 'gpu-prices', '2026-12.jsonl'), 'not json\n{"k":"digest"}\n')
    assert.equal(newestRow('gpu-prices', base), null)
  })
})
