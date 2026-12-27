// What this server does with things a caller controls.
//
// Four of these assertions failed against the code they were written for, and all
// four failed the same way: a value the caller writes was treated as a value the
// server had established. An x-forwarded-for header keyed three rate limiters, a
// request path and a referrer URL were forwarded verbatim to a third party, and a
// JSON field was assumed to be a string. The fifth is about what the image ships,
// because a control that is correct in the repository and absent from the container
// is not a control.
//
// Every test here starts a real server and attacks it. The audit that found these
// was required to reproduce by execution rather than by reasoning, and a security
// test that only reads code inherits exactly the blind spot that let these ship.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Same shape as server.test.js: PORT=0 so the OS picks a port nothing holds, and the
// port is read back out of the log rather than assumed.
async function startServer(env = {}) {
  const childEnv = { ...process.env, PORT: '0', NODE_ENV: 'test', ...env }
  // `null` means UNSET, which spreading cannot express. A test of a default has to be
  // able to remove a variable the harness's own environment might be carrying,
  // otherwise it silently tests whatever the machine happened to export.
  for (const [k, v] of Object.entries(childEnv)) if (v === null) delete childEnv[k]

  const proc = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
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
        if (r.ok) return { proc, base, log: () => log }
      } catch { /* bound but not answering yet */ }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`server never answered /api/health within 30s:\n${log}`)
}

// SIGKILL for the reason server.test.js gives: Express ignores SIGTERM while
// keep-alive sockets are open, and the orphan then holds the runner open.
const stopServer = (s) => { if (s?.proc && !s.proc.killed) s.proc.kill('SIGKILL') }

// Sequential, not Promise.all. The question is how many of N requests were refused,
// and a limiter's answer to request 241 depends on 240 having already landed.
async function hammer(base, path, headersFor, count) {
  const statuses = []
  for (let i = 0; i < count; i++) {
    const res = await fetch(base + path, { headers: headersFor(i) })
    await res.text()
    statuses.push(res.status)
  }
  return statuses
}

const API_CEILING = 240

// startServer's readiness check is itself a request to /api/health, and every /api
// route shares one ceiling — so when a test keys on the same address as that probe,
// one of the 240 is already spent. Written down rather than absorbed into a tolerance:
// a limiter test that accepts "about the right number" cannot tell a working ceiling
// from a leaky one, which is the distinction these tests exist to make.
const CEILING_AFTER_PROBE = API_CEILING - 1

describe('the /api ceiling keys on an address the caller cannot choose', () => {
  // THE DEFAULT, not a setting. This is the deployment docs/deployment.md publishes —
  // `docker run -p 3001:3001 plimsoll`, nothing in front of it — and the first version
  // of this fix defaulted TRUST_PROXY to 1, which left the headline reproduction
  // working in exactly that deployment: the image set no override, so one hop was
  // trusted where no proxy existed and the ceiling keyed on a header the caller wrote.
  // Every other test here names a value; this one must name none, or it tests the
  // configuration rather than what a stranger actually runs.
  test('with no TRUST_PROXY set at all, a rotating x-forwarded-for buys nothing', async () => {
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: null })
      const statuses = await hammer(
        srv.base,
        '/api/sources',
        (i) => ({ 'x-forwarded-for': `203.0.113.${i % 250}` }),
        CEILING_AFTER_PROBE + 6
      )
      assert.equal(statuses.filter((s) => s === 200).length, CEILING_AFTER_PROBE)
      assert.equal(statuses.filter((s) => s === 429).length, 6,
        'the shipped default must not trust a hop that is not there')
    } finally {
      stopServer(srv)
    }
  })

  // Published as this project's security posture, and before this it did not hold at
  // all: the limiter read x-forwarded-for by hand, so any rotating value gave every
  // request a fresh counter. 260 requests with a rotating header returned 258 x 200.
  test('exposed directly, a rotating x-forwarded-for does not buy a fresh counter', async () => {
    // TRUST_PROXY=0 is the honest setting for a server nothing proxies — which is
    // exactly what this test harness is. There is no forwarded address worth
    // believing, so the header must be ignored outright.
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: '0' })
      const statuses = await hammer(
        srv.base,
        '/api/sources',
        (i) => ({ 'x-forwarded-for': `203.0.113.${i % 250}` }),
        CEILING_AFTER_PROBE + 10
      )
      const refused = statuses.filter((s) => s === 429).length
      assert.equal(statuses.filter((s) => s === 200).length, CEILING_AFTER_PROBE)
      assert.equal(refused, 10, 'the header must not partition the counter')
    } finally {
      stopServer(srv)
    }
  })

  test('a non-IP x-forwarded-for does not disable the limit either', async () => {
    // The worst of the three reproductions: `x-forwarded-for: x<i>` returned 260 x 200
    // and 0 x 429 — the ceiling never engaged once.
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: '0' })
      const statuses = await hammer(
        srv.base,
        '/api/sources',
        (i) => ({ 'x-forwarded-for': `not-an-ip-${i}` }),
        CEILING_AFTER_PROBE + 5
      )
      assert.equal(statuses.filter((s) => s === 429).length, 5)
    } finally {
      stopServer(srv)
    }
  })

  test('behind one proxy, the trusted hop is the rightmost entry, not the caller\'s', async () => {
    // This is the whole of "be explicit about which hop you trust". Render APPENDS the
    // connecting address, so the rightmost entry is the one Render wrote. A caller who
    // prepends junk is writing entries to the LEFT of it, which is what the old
    // split(',')[0] read — and what `trust proxy: true` would read as well.
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: '1' })
      const statuses = await hammer(
        srv.base,
        '/api/sources',
        (i) => ({ 'x-forwarded-for': `10.0.0.${i % 250}, 198.51.100.7` }),
        API_CEILING + 8
      )
      assert.equal(statuses.filter((s) => s === 429).length, 8,
        'the caller-written prefix must not partition the counter')
    } finally {
      stopServer(srv)
    }
  })

  test('and that same hop still separates two genuinely different callers', async () => {
    // The failure in the other direction, which is the same bug: trusting nothing on
    // Render would key the entire internet as the proxy and refuse everyone together.
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: '1' })
      const first = await hammer(srv.base, '/api/sources',
        () => ({ 'x-forwarded-for': '198.51.100.7' }), API_CEILING + 4)
      assert.equal(first.filter((s) => s === 429).length, 4)

      const second = await fetch(`${srv.base}/api/sources`, {
        headers: { 'x-forwarded-for': '198.51.100.8' }
      })
      await second.text()
      assert.equal(second.status, 200, 'a different client must not inherit the refusal')
    } finally {
      stopServer(srv)
    }
  })

  test('each documented deployment declares the hop count it actually has', async () => {
    // The setting is only as good as the agreement between the code and the things
    // that start it. The image documents a directly-exposed run and must therefore
    // trust nothing; the blueprint runs behind exactly one Render proxy and must say
    // so, because the safe default would otherwise key every visitor as that proxy and
    // refuse the whole internet together. Checked here rather than left to a reviewer
    // noticing: this diverged once already, with the image silently inheriting a
    // default written for Render.
    const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8')
    const image = dockerfile.match(/^ENV\s+TRUST_PROXY=(\S+)\s*$/m)
    assert.ok(image, 'the image must state its own assumption about the network')
    assert.equal(image[1], '0',
      '`docker run -p 3001:3001` has no proxy in front of it, so no forwarded address is believable')

    const blueprint = readFileSync(join(ROOT, 'render.yaml'), 'utf8')
    const app = blueprint.split(/^\s*- type:\s*web\s*$/m).find((s) => /^\s*name:\s*plimsoll\s*$/m.test(s))
    assert.ok(app, 'render.yaml must still define the plimsoll service')
    const hops = app.match(/key:\s*TRUST_PROXY\s*\n\s*value:\s*"?(\d+)"?/)
    assert.ok(hops, 'the proxied deployment must declare its hop count, not inherit a default')
    assert.equal(Number(hops[1]), 1, 'Render terminates TLS and adds exactly one hop')

    // And the half that a file cannot assert: that the running server agrees with the
    // image when nothing sets the variable at all.
    let srv
    try {
      srv = await startServer({ TRUST_PROXY: null })
      assert.match(srv.log(), /trust proxy: 0 —/,
        'the default must be stated at startup, where an operator can catch it being wrong')
    } finally {
      stopServer(srv)
    }
  })
})

describe('analytics does not forward what the caller wrote', () => {
  // A local listener standing in for GoatCounter, which is how the audit reproduced
  // this. GOATCOUNTER_URL points the server at it; NODE_ENV=production and
  // GOATCOUNTER_ENABLE=1 together are what turn forwarding on at all. The second one
  // used to be unnecessary, because forwarding was opt-out — which is the defect
  // test/no-egress-by-default.test.js now holds the line on. These tests are about
  // what a forward contains once somebody has asked for one, so they ask.
  async function withCounter(env, body) {
    const seen = []
    const counter = createServer((req, res) => { seen.push(req.url); res.writeHead(204); res.end() })
    await new Promise((resolve) => counter.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${counter.address().port}/count`
    let srv
    try {
      srv = await startServer({ NODE_ENV: 'production', GOATCOUNTER_ENABLE: '1', GOATCOUNTER_URL: url, ...env })
      await body(srv, seen)
    } finally {
      stopServer(srv)
      await new Promise((resolve) => counter.close(resolve))
    }
  }

  // Forwarding is fire-and-forget, so the outbound call lands after the response.
  const settle = () => new Promise((r) => setTimeout(r, 400))

  test('a fabricated path is bucketed, and the referrer is not sent at all', async () => {
    await withCounter({}, async (srv, seen) => {
      const res = await fetch(`${srv.base}/api/%3Cscript%3Ealert(1)%3C/script%3E`, {
        headers: { referer: 'https://attacker.example/evil?model=llama-70b&dailyRequests=200000' }
      })
      await res.text()
      await settle()

      assert.equal(seen.length, 1, 'the request should still be counted')
      const forwarded = new URL(seen[0], 'http://127.0.0.1')
      assert.equal(forwarded.searchParams.get('p'), '(other /api/*)',
        'an unknown /api path belongs in a bucket, not in the dashboard verbatim')
      assert.equal(forwarded.searchParams.get('r'), null,
        'the referrer carries the visitor workload and must not leave this process')
      assert.doesNotMatch(seen[0], /script|alert/i)
      assert.doesNotMatch(seen[0], /attacker\.example/)
    })
  })

  test('a known endpoint is still forwarded by name, so the fix did not blind the counter', async () => {
    // The check that stops this passing for the wrong reason: forwarding nothing at
    // all would satisfy every assertion above.
    await withCounter({}, async (srv, seen) => {
      await (await fetch(`${srv.base}/api/sources`)).text()
      await settle()
      assert.equal(seen.length, 1)
      assert.equal(new URL(seen[0], 'http://127.0.0.1').searchParams.get('p'), '/api/sources')
    })
  })

  test('an inbound request does not guarantee an outbound one', async () => {
    // Before this, inbound and outbound were one for one, ahead of and unbounded by
    // every limiter — 300 inbound requests, 300 forwarded, whatever the responses were.
    await withCounter({ GOATCOUNTER_MAX_PER_MINUTE: '3' }, async (srv, seen) => {
      for (let i = 0; i < 12; i++) await (await fetch(`${srv.base}/figures/fig-${i}.png`)).text()
      await settle()

      assert.equal(seen.length, 3, 'forwarding must stop at the ceiling')
      assert.equal(new URL(seen[0], 'http://127.0.0.1').searchParams.get('p'), '/figures/',
        'the hotlinked filename is the caller\'s, so it is bucketed too')

      const stats = await (await fetch(`${srv.base}/api/stats`)).json()
      assert.equal(stats.forwarded.ceilingPerMinute, 3)
      assert.equal(stats.forwarded.sent, 3, 'nothing may be forwarded past the ceiling')
      assert.equal(stats.surface.figure, 12, 'the local counter is unaffected by the ceiling')

      // The undercount is DERIVED, not counted by hand. An earlier version asserted
      // `dropped === 10`, a number that silently included this very /api/stats request
      // — so adding one unrelated request anywhere in this test would have moved it,
      // and the next person would have "fixed" the constant rather than the code.
      // Every counted request except the 'app' surface attempts exactly one forward,
      // so sent + dropped must equal that total, whatever the total happens to be.
      const attempted = Object.entries(stats.surface)
        .filter(([surface]) => surface !== 'app')
        .reduce((n, [, count]) => n + count, 0)
      assert.ok(attempted > 3, `the ceiling must actually be exceeded, saw ${attempted}`)
      assert.equal(stats.forwarded.sent + stats.forwarded.dropped, attempted,
        'every attempted forward is either sent or counted as dropped')
      assert.equal(stats.forwarded.dropped, attempted - 3,
        'an undercount must be visible, not silent')
    })
  })
})

describe('a missing data/ is a deployment fault, not a path disclosure', () => {
  test('/api/benchmarks says what is wrong without saying where the server lives', async () => {
    // The container shipped without data/, so this route answered 500 with
    // `ENOENT: ... scandir '/app/data/benchmarks'` — the absolute server path, in the
    // body, to anyone who asked.
    const empty = mkdtempSync(join(tmpdir(), 'plimsoll-nobench-'))
    const missing = join(empty, 'not-here')
    let srv
    try {
      srv = await startServer({ BENCHMARK_DIR: missing })
      const res = await fetch(`${srv.base}/api/benchmarks`)
      const text = await res.text()

      assert.equal(res.status, 503, 'a missing directory is not a failed request')
      assert.doesNotMatch(text, /ENOENT|scandir/, 'the raw error must not be the body')
      assert.doesNotMatch(text, /\/(tmp|private|home|app|Users)\//, 'no absolute path may leak')
      assert.doesNotMatch(text, new RegExp(missing.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.match(JSON.parse(text).error, /data\/benchmarks is missing/)

      // Same treatment for a single run: a committed measurement answering 404 reads
      // as "that run does not exist" rather than "this image is incomplete".
      const one = await fetch(`${srv.base}/api/benchmarks/2026-11-30-nvidia-rtx-a4000-qwen3-0.6b.json`)
      const oneText = await one.text()
      assert.equal(one.status, 503)
      assert.doesNotMatch(oneText, /ENOENT|scandir/)
    } finally {
      stopServer(srv)
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

describe('POST /api/subscribe answers JSON to a request it cannot parse', () => {
  test('a non-string email is a 400, not an HTML 500', async () => {
    // `(req.body?.email || '').trim()` threw on anything that was not a string, and
    // Express answered with its default error page — an HTML 500 to a JSON API.
    let srv
    try {
      srv = await startServer()
      for (const email of [42, true, { address: 'a@b.co' }, ['a@b.co'], null]) {
        const res = await fetch(`${srv.base}/api/subscribe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email })
        })
        const text = await res.text()
        assert.equal(res.status, 400, `email=${JSON.stringify(email)} should be rejected, not crash`)
        assert.doesNotMatch(text, /<html|<pre>/i, 'an API must not answer with an error page')
        assert.equal(JSON.parse(text).ok, false)
      }

      // A body with no email at all took the same crashing path for the same reason.
      const bare = await fetch(`${srv.base}/api/subscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      })
      assert.equal(bare.status, 400)
      await bare.text()
    } finally {
      stopServer(srv)
    }
  })
})

describe('the image ships every directory the server reads', () => {
  test('the runtime stage copies each path server/*.js resolves at runtime', () => {
    // Derived from the source rather than from a list kept by hand, because a list
    // kept by hand is how data/ and schema/ were missed. If the server starts
    // resolving a new directory, this fails here instead of in a deployment.
    const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8')
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('AS runtime'))
    const copied = new Set(
      [...runtime.matchAll(/^COPY\s+.*?\.\/(\S+)\s*$/gm)].map((m) => m[1].replace(/\/$/, ''))
    )

    const required = new Set()
    for (const file of readdirSync(join(ROOT, 'server')).filter((f) => f.endsWith('.js'))) {
      const src = readFileSync(join(ROOT, 'server', file), 'utf8')
      for (const m of src.matchAll(/__dirname,\s*'\.\.',\s*'([^']+)'/g)) required.add(m[1])
    }

    // Guards against the whole test passing because the regex matched nothing — the
    // failure mode this repository has been bitten by before.
    assert.ok(required.size >= 4, `expected several runtime paths, found ${[...required]}`)
    assert.ok(required.has('data'), 'the measurements are read from data/')
    assert.ok(required.has('schema'), 'the measurement schema is served from schema/')

    for (const path of required) {
      assert.ok(copied.has(path), `the runtime stage never copies ${path}, so it is absent from the image`)
    }
  })
})
