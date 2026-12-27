// A DEFAULT INSTALL SENDS NOTHING OUTBOUND.
//
// This project's one genuinely unmatched property is that it runs with no network:
// the suite passes with DNS blocked, every feed degrades to a dated committed
// constant, and docs/deployment.md offers that to readers who have to deploy inside a
// sealed network. The claim was false in the two places it mattered most.
//
//   - server/analytics.js gated third-party forwarding on
//     `GOATCOUNTER_DISABLE !== '1' && NODE_ENV === 'production'`, and the Dockerfile
//     sets NODE_ENV=production. So the shipped image contacted a third party on the
//     first request for /paper.md, /SKILL.md, /figures/* or /api/*, and the only way
//     out was a variable named in no documentation anywhere.
//   - client/index.html carried the counter's script tag inline, so every dist/ ever
//     built fetched gc.zgo.at on first paint regardless of any server setting.
//
// Neither was reachable by reading a response: the forward is fire-and-forget and the
// script tag is in a file nobody re-reads. The assertions here are the ones an
// operator would otherwise have to make with a packet capture.
//
// SCOPE, STATED PLAINLY: the server half runs a real server and watches a real socket
// for a real outbound request. The container half reads the Dockerfile. No test here
// has run `docker build` or watched a container's egress — the slow `docker` job is
// where that would belong, and this was not verified against a built image.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { goatcounterTag, MARKER } from '../scripts/goatcounter-tag.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(ROOT, f), 'utf8')

// Same shape as request-hardening.test.js, including its `null` means UNSET rule —
// without which this file would test whatever the machine happened to export, and a
// test of a default that reads the ambient environment is not a test of a default.
async function startServer(env = {}) {
  const childEnv = { ...process.env, PORT: '0', NODE_ENV: 'test', ...env }
  for (const [k, v] of Object.entries(childEnv)) if (v === null) delete childEnv[k]

  const proc = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
    cwd: ROOT, env: childEnv, stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  const collect = (d) => { log = (log + d.toString()).slice(-4000) }
  proc.stdout.on('data', collect)
  proc.stderr.on('data', collect)

  let exited = null
  proc.on('exit', (code) => { exited = code })

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`server exited with ${exited} before listening:\n${log}`)
    const m = log.match(/listening on :(\d+)/)
    if (m) {
      const base = `http://127.0.0.1:${m[1]}`
      try {
        const r = await fetch(`${base}/api/health`)
        await r.text()
        if (r.ok) return { proc, base }
      } catch { /* bound but not answering yet */ }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`server never answered /api/health within 30s:\n${log}`)
}

const stopServer = (s) => { if (s?.proc && !s.proc.killed) s.proc.kill('SIGKILL') }

// A listener standing in for GoatCounter. GOATCOUNTER_URL points the server at it, so
// a forward that would have left this machine lands here instead and is countable.
async function withCounter(env, body) {
  const seen = []
  const counter = createServer((req, res) => { seen.push(req.url); res.writeHead(204); res.end() })
  await new Promise((resolve) => counter.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${counter.address().port}/count`
  let srv
  try {
    srv = await startServer({ GOATCOUNTER_URL: url, ...env })
    await body(srv, seen)
  } finally {
    stopServer(srv)
    await new Promise((resolve) => counter.close(resolve))
  }
}

// Forwarding is fire-and-forget, so the outbound call lands after the response. The
// wait is what makes a count of zero mean "nothing was sent" rather than "not yet".
const settle = () => new Promise((r) => setTimeout(r, 400))

// Every surface analytics.js forwards. Hitting one would be enough to fail, but the
// question an auditor asks is about the whole image, not about /SKILL.md.
const FORWARDED_SURFACES = ['/paper.md', '/canvas.md', '/SKILL.md', '/figures/fig-1.png', '/api/health', '/api/prices']

describe('a production server does not phone home unless it was told to', () => {
  test('NODE_ENV=production alone forwards nothing', async () => {
    // The failing case. NODE_ENV=production is the entire configuration the Dockerfile
    // supplied, so this is `docker run --rm -p 3001:3001 plimsoll` and nothing else.
    await withCounter({ NODE_ENV: 'production', GOATCOUNTER_ENABLE: null }, async (srv, seen) => {
      for (const path of FORWARDED_SURFACES) await (await fetch(srv.base + path)).text()
      await settle()
      assert.deepEqual(seen, [], 'a default production server contacted a third party')
    })
  })

  test('GOATCOUNTER_DISABLE is not the lever any more, and its absence is not consent', async () => {
    // Guards against the reversal being undone by reinstating the old variable: an
    // opt-out whose unset state means "send" is the defect, whatever it is called.
    await withCounter({ NODE_ENV: 'production', GOATCOUNTER_DISABLE: '0', GOATCOUNTER_ENABLE: null }, async (srv, seen) => {
      await (await fetch(`${srv.base}/SKILL.md`)).text()
      await settle()
      assert.deepEqual(seen, [], 'an unset opt-out was read as permission to forward')
    })
  })

  test('GOATCOUNTER_ENABLE=1 forwards, so the assertions above are not vacuous', async () => {
    // Without this the three tests here would pass against a build with the whole
    // forwarder deleted — which is the failure mode REVIEW.md §5 names: a result that
    // could have been reported without the evidence existing.
    await withCounter({ NODE_ENV: 'production', GOATCOUNTER_ENABLE: '1' }, async (srv, seen) => {
      await (await fetch(`${srv.base}/SKILL.md`)).text()
      await settle()
      assert.equal(seen.length, 1, 'opting in must actually opt in')
      assert.equal(new URL(seen[0], 'http://127.0.0.1').searchParams.get('p'), '/SKILL.md')
    })
  })
})

describe('the built page does not fetch a third-party script unless the build was told to', () => {
  test('the template carries the marker and no third-party host', () => {
    const html = read('client/index.html')
    assert.ok(html.includes(MARKER), `client/index.html lost the ${MARKER} marker`)
    assert.doesNotMatch(
      html, /<script[^>]+src\s*=\s*["']https?:/i,
      'client/index.html loads a remote script, so every dist/ built from it does too'
    )
  })

  test('an unset environment injects nothing', () => {
    assert.equal(goatcounterTag({}), '')
    assert.equal(goatcounterTag({ NODE_ENV: 'production' }), '')
    // A value that is not exactly '1' is not an opt-in. '0' and 'false' are the two
    // ways somebody tries to turn this off, and both must leave it off.
    assert.equal(goatcounterTag({ GOATCOUNTER_ENABLE: '0' }), '')
    assert.equal(goatcounterTag({ GOATCOUNTER_ENABLE: 'false' }), '')
  })

  test('GOATCOUNTER_ENABLE=1 injects the tag, so the test above is not vacuous', () => {
    const tag = goatcounterTag({ GOATCOUNTER_ENABLE: '1' })
    assert.match(tag, /src="https:\/\/gc\.zgo\.at\/count\.js"/)
    assert.match(tag, /data-goatcounter="https:\/\/brettleehari\.goatcounter\.com\/count"/)
  })
})

describe('the image states its own position rather than inheriting one', () => {
  const DOCKERFILE = read('Dockerfile')
  const runtime = DOCKERFILE.split(/^FROM /m).slice(1).pop()

  test('the runtime stage sets NODE_ENV=production, which is what made this reachable', () => {
    // The premise of the whole file. If this ever stops being true the tests below
    // are guarding a door that is no longer in a wall, and should be revisited rather
    // than left passing.
    assert.match(runtime, /^\s*ENV\s+NODE_ENV=production\s*$/m)
  })

  test('the runtime stage pins analytics off', () => {
    assert.match(
      runtime, /^\s*ENV\s+GOATCOUNTER_ENABLE=0\s*$/m,
      'the image must declare that it sends nothing, the way it declares TRUST_PROXY=0'
    )
  })

  test('the build stage does not turn the page tag on by default', () => {
    const build = DOCKERFILE.split(/^FROM /m).slice(1)[0]
    assert.match(build, /^\s*ARG\s+GOATCOUNTER_ENABLE=0\s*$/m)
    assert.doesNotMatch(build, /^\s*ENV\s+GOATCOUNTER_ENABLE=1\s*$/m)
  })
})
