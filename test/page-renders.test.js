// Does the app actually work in a browser?
//
// Nothing here asked that until the site went blank in production.
//
// Decide.jsx has carried this warning for months: "Three separate times, a value
// has been moved from module scope into Decide()'s state while a sibling kept
// referencing the old name. Vite builds it clean and the page renders BLANK with a
// ReferenceError at runtime. If you change what Decide() owns, grep this whole file
// for the name and pass it as a prop — and load the page before pushing, because
// the build will not tell you."
//
// It happened a fourth time. A pull request removed `const byRequests` and left one
// JSX reference to it. The build passed. 119 tests passed. CodeQL passed. The
// container job passed, because that job serves files and never opens one. The
// bundle shipped with an empty <div id="root">, and it hid for four days only
// because the deployment happened to be disconnected.
//
// The instruction to "load the page before pushing" was never going to hold. This
// does it automatically, and it is the only check here that EXECUTES the frontend
// rather than inspecting it.
//
// WHAT IT COVERS, and why each case is here rather than just the landing page:
//   - every tab, because they are React state and no URL reaches them
//   - both input modes, because the bug that shipped was on one branch of exactly
//     that conditional and the other branch rendered fine
//   - the sovereign path, which changes the verdict and the exported text
//   - every export button, because a handler can throw long after the page mounts
//
// An uncaught exception anywhere in that walk fails the test, with the message.

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { launch, CHROME } from './helpers/browser.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const hasDist = existsSync(join(ROOT, 'dist', 'index.html'))
const skip = !CHROME ? 'no Chrome available'
  : !hasDist ? 'dist not built — run npm run build first'
  : false

let proc
let BASE
let browser

before(async () => {
  if (skip) return
  proc = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  const collect = (d) => { log = (log + d.toString()).slice(-4000) }
  proc.stdout.on('data', collect)
  proc.stderr.on('data', collect)

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    const m = log.match(/listening on :(\d+)/)
    if (m) {
      BASE = `http://127.0.0.1:${m[1]}`
      try {
        const r = await fetch(`${BASE}/api/health`)
        await r.text()
        if (r.ok) { browser = await launch(); return }
      } catch { /* not answering yet */ }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`server never started:\n${log}`)
})

after(async () => {
  await browser?.close()
  if (proc && !proc.killed) proc.kill('SIGKILL')
})

const mounted = () => browser.evaluate('document.getElementById("root").innerHTML.length')

// Drains as it asserts, so one failure does not cascade into every later case.
function noErrors(where) {
  const found = browser.errors.splice(0)
  assert.deepEqual(
    found, [],
    `The page threw while ${where}. This is the "builds clean, renders blank" ` +
    `failure Decide.jsx warns about:\n  ${found.join('\n  ')}`
  )
}

describe('the built app runs in a browser', { skip }, () => {
  test('the landing page mounts', async () => {
    await browser.goto(`${BASE}/`)
    const len = await mounted()
    // The production failure was `<div id="root"></div>` — zero. A real render is
    // around 49,000. The threshold sits far from both.
    assert.ok(len > 5000, `#root holds ${len} chars; the app did not mount`)
    noErrors('loading the landing page')
  })

  test('both workload input modes render', async () => {
    // The shipped bug was on ONE branch of this conditional. The other branch
    // rendered perfectly, which is why a single page load would not have caught it.
    for (const [label, url] of [
      ['requests mode', `${BASE}/?model=llama-70b&req=200000&in=2000&out=500`],
      ['peak/duty mode', `${BASE}/?model=llama-70b&mode=peak&peak=100000&duty=30`],
      ['sovereign', `${BASE}/?model=llama-70b&req=200000&sov=1`]
    ]) {
      await browser.goto(url)
      assert.ok(await mounted() > 5000, `${label} did not mount`)
      noErrors(`rendering ${label}`)
    }
  })

  test('the headline sentence states the workload the page is costing', async () => {
    // THE PATH A RECIPIENT ACTUALLY REACHES. The sentence above the two figures is
    // the only statement of what is being priced, and it is composed inside Answer
    // from props Decide supplies — so a fix to Answer alone is dormant. Driving it
    // from a URL is the only check that both halves are wired: it failed before
    // Decide passed inputMode, with Answer already fixed.
    //
    // The peak and duty come from the query string, and the figure the verdict
    // prices is computed here from those same two numbers rather than read off the
    // page, so the two halves of the block are compared against an outside
    // arithmetic rather than against each other.
    const peak = 50000
    const duty = 10
    const tokensPerMonth = peak * (duty / 100) * 43200   // 216.0M
    const expected = (tokensPerMonth / 1e6).toFixed(1) + 'M'

    await browser.goto(`${BASE}/?model=llama-70b&mode=peak&peak=${peak}&duty=${duty}`)
    const text = () => browser.evaluate(
      `[document.querySelector('.answer-sentence')?.innerText || '',
        document.querySelector('.ans-verdict-why')?.innerText || '']`
    )
    let [sentence, why] = await text()

    assert.ok(sentence.length > 20, `the headline sentence is empty: "${sentence}"`)
    assert.doesNotMatch(sentence, /requests a day/,
      `peak mode prices no requests-a-day figure, yet the page asserts one: "${sentence}"`)
    assert.match(sentence, /a peak of 50\.0K tokens a minute/, `got: "${sentence}"`)
    assert.match(sentence, /10% duty/, `got: "${sentence}"`)
    // The 69x contradiction from #98: the sentence said 15.0B, the line beneath it
    // said 216.0M, and both were on screen at once.
    assert.ok(why.includes(expected),
      `the verdict prices ${expected} tokens a month; the block reads "${sentence}" / "${why}"`)
    // Editing a figure that feeds nothing is the same lie in a control: the
    // requests editor and the traffic-shape select are gone in peak mode.
    const controls = await browser.evaluate(
      `document.querySelectorAll('.answer-sentence input, .answer-sentence select').length`
    )
    assert.equal(controls, 3,
      `peak mode should leave only in / out / model editable, found ${controls} controls`)

    // And the other branch still describes itself, so this cannot pass by the page
    // having lost the requests phrasing everywhere. The requests figure lives in an
    // <input>, which innerText does not report, so it is read off the control.
    await browser.goto(`${BASE}/?model=llama-70b&req=250000`)
    ;[sentence, why] = await text()
    assert.match(sentence, /requests a day/, `got: "${sentence}"`)
    const stated = await browser.evaluate(
      `document.querySelector('.answer-sentence input')?.value || ''`
    )
    assert.equal(stated, '250000', 'the requests editor should hold the shared figure')

    noErrors('reading the headline sentence in both input modes')
  })

  test('every tab opens', async () => {
    await browser.goto(`${BASE}/`)
    for (const tab of ['What fits', 'The chain', 'Paper']) {
      assert.ok(await browser.clickText(tab), `no "${tab}" tab found to click`)
      assert.ok(await mounted() > 2000, `the ${tab} tab rendered empty`)
      noErrors(`opening the ${tab} tab`)
    }
  })

  test('the research strip is on every page', async () => {
    // The paper is the most durable artefact here and it used to be reachable only
    // from a tab somebody had to think to click.
    for (const tab of [null, 'Budget', 'What fits', 'The chain', 'Paper']) {
      await browser.goto(`${BASE}/`)
      if (tab) assert.ok(await browser.clickText(tab), `no "${tab}" tab`)
      assert.ok(
        await browser.evaluate(`!!document.querySelector('.research-bar a[href="/paper.pdf"]')`),
        `the research strip vanished on ${tab || 'Estimate'}`
      )
    }
    noErrors('checking the research strip across tabs')
  })

  test('the budget tab reconstructs everything from a shared link', async () => {
    // The whole point of a shared budget: the person approving the spend gets the
    // workload AND the constraints, not half of each.
    await browser.goto(`${BASE}/?model=llama-70b&shape=batch&req=3000000&cap=0&mo=200000&hz=60`, 4000)
    assert.ok(await browser.clickText('Budget', 2500), 'no Budget tab')
    assert.ok(await browser.evaluate(`!!document.querySelector('.budgetview')`), 'budget view did not mount')

    const values = await browser.evaluate(
      `[...document.querySelectorAll('.bv-inputs input, .bv-inputs select')].map(e => e.value)`
    )
    assert.deepEqual(values, ['llama-70b', 'batch', '3000000', '0', '200000', '60'])

    const verdict = await browser.evaluate(`document.querySelector('.bv-verdict p')?.innerText || ''`)
    assert.ok(verdict.length > 40, 'the verdict is the deliverable and it is empty')
    assert.doesNotMatch(verdict, /NaN|Infinity|undefined/)

    const lines = await browser.evaluate(`document.querySelectorAll('.bv-chart polyline').length`)
    assert.equal(lines, 3, 'own, rent and API should each have a cumulative line')

    noErrors('rendering the budget tab from a shared link')
  })

  test('the fit tab reconstructs a box from a shared link', async () => {
    // The view travels in the hash and the box in the query, and nothing else in
    // this app routes that way — so a direct hit on the link is the case to check,
    // not a click on the tab. A share link that lands on the estimate page is a
    // broken link that renders, which is the failure mode this repository keeps
    // finding.
    await browser.goto(`${BASE}/?box=h100&cards=3&fctx=8192&fconc=16#fit`, 4000)
    assert.ok(await browser.evaluate(`!!document.querySelector('.fit')`), 'the fit view did not mount from the hash')

    const values = await browser.evaluate(
      `[...document.querySelectorAll('.cliff-inputs input, .cliff-inputs select')].map(e => e.value)`
    )
    assert.deepEqual(values, ['h100', '3', '0', '8192', '16', ''])

    // Three cards shard two ways, and the page has to say so rather than quietly
    // adding the third card's memory to the replica.
    const gauge = await browser.evaluate(`document.querySelector('.cliff-gauge-foot')?.innerText || ''`)
    assert.match(gauge, /2 of your 3 cards/)
    assert.doesNotMatch(gauge, /NaN|Infinity|undefined/)

    const rows = await browser.evaluate(`document.querySelectorAll('.fit-table tbody tr').length`)
    assert.ok(rows > 0, 'the fit table is the deliverable and it is empty')

    // The omissions are a claim this page makes, so they are checked like one.
    // Scoped to the ANSWER — lede, gauge and tables — and not to the panel that
    // explains the omission, which necessarily contains the words "tokens/sec".
    // The broader version of this assertion failed on its own explanation, which
    // is the same shape of mistake as a retracted claim surviving in the test
    // written to catch it.
    const answer = await browser.evaluate(
      `[...document.querySelectorAll('.fit .cliff-lede, .fit .cliff-gauge, .fit .fit-table')].map(e => e.innerText).join('\\n')`
    )
    assert.doesNotMatch(answer, /\$\s?\d|tok\/s|tokens\/sec|per 1M|\/1M/,
      'the fit answer published a price or a throughput figure')
    assert.doesNotMatch(answer, /NaN|Infinity|undefined/)

    noErrors('rendering the fit tab from a shared link')
  })

  test('the export buttons do not throw', async () => {
    // A click handler can throw long after the page has mounted, and nothing else
    // here would notice. Clipboard writes are denied in headless Chrome, which is
    // fine: the code path still runs, and a denied permission is a rejected promise
    // the app already handles rather than an uncaught exception.
    await browser.goto(`${BASE}/`)
    for (const label of ['Copy summary', 'Copy as Markdown', 'Download JSON']) {
      assert.ok(await browser.clickText(label), `no "${label}" button found`)
      noErrors(`clicking ${label}`)
    }
  })
})
