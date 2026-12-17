import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { transformSync } from 'esbuild'
import { buildShareLinks } from '../client/src/shareLinks.js'
import { ESTIMATE_DEFAULTS, encodeEstimateSearch } from '../client/src/urlState.js'
import * as calc from '../client/src/calc.js'
import * as hwcalc from '../client/src/hwcalc.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const estimateUrl = `https://plimsoll.onrender.com/${encodeEstimateSearch({
  ...ESTIMATE_DEFAULTS,
  dailyRequests: 250000
})}`

test('share links prefill the expected GET composers with the current estimate', () => {
  const links = buildShareLinks({
    estimateUrl,
    model: 'Llama 3.3 70B',
    verdict: 'Neocloud wins',
    selfHostMonthly: '$12,345',
    apiMonthly: '$678',
    workload: '200K req/day',
    asOf: '2026-12-07'
  })

  const x = new URL(links.x)
  const linkedin = new URL(links.linkedin)
  const reddit = new URL(links.reddit)
  const hackerNews = new URL(links.hackerNews)

  assert.equal(x.origin + x.pathname, 'https://twitter.com/intent/tweet')
  assert.equal(x.searchParams.get('text'), links.result)
  assert.equal(x.searchParams.get('url'), estimateUrl)
  assert.equal(linkedin.searchParams.get('url'), estimateUrl)
  assert.equal(reddit.searchParams.get('url'), estimateUrl)
  assert.equal(reddit.searchParams.get('title'), links.result)
  assert.equal(hackerNews.searchParams.get('u'), estimateUrl)
  assert.equal(hackerNews.searchParams.get('t'), links.result)
  assert.deepEqual([...linkedin.searchParams.keys()], ['url'])
  assert.deepEqual([...hackerNews.searchParams.keys()], ['u', 't'])
  assert.match(links.result, /Llama 3\.3 70B: Neocloud wins/)
  assert.match(links.result, /\$12,345\/mo vs neocloud \$678\/mo/)
  assert.match(links.result, /200K req\/day/)
  assert.match(links.result, /prices as of 2026-12-07/)
  assert.ok(!links.result.includes('\n'))
  assert.ok(links.result.length + 23 <= 280, 'X text plus its counted URL stays within 280 characters')
})

test('data-residency shares identify the neocloud number as excluded and retain a date', () => {
  const links = buildShareLinks({
    estimateUrl,
    model: 'Model',
    verdict: 'Self-host required by data residency',
    selfHostMonthly: '$500',
    apiMonthly: '$100',
    apiLabel: 'neocloud estimate (excluded)',
    workload: '1M tokens/month',
    asOf: null
  })

  assert.match(links.result, /Self-host required by data residency/)
  assert.match(links.result, /neocloud estimate \(excluded\) \$100\/mo/)
  assert.match(links.result, /prices as of unknown/)
})

// THE HEADLINE SENTENCE IS PART OF WHAT GETS SHARED.
//
// A recipient opens a link with no memory of which inputs the sharer typed, so the
// sentence above the two figures is the only statement of what is being priced. In
// peak mode the fleet and the bill come from peakTokPerMin and dutyPct, and the
// sentence nonetheless opened "At 200,000 requests a day" — a figure that feeds
// nothing, cannot be reached from the link, and contradicted the verdict line
// directly beneath it by a factor of 69.
//
// Nothing else in this suite compiles JSX, so Answer.jsx is transformed here with
// the same esbuild the build uses and run with its imports stubbed: each inline
// control stands for the value a reader sees in it. The assertions are about the
// sentence Answer composes, which is the part that was wrong.
const JSX_STUBS = {
  react: { default: {} },
  './calc.js': calc,
  './hwcalc.js': hwcalc,
  './ui/Workspace.jsx': {
    InlineNum: ({ value }) => String(value),
    InlineSelect: ({ value, options }) => (options.find((o) => o.id === value)?.label ?? String(value)),
    ThroughputBadge: () => ''
  }
}

const Fragment = Symbol('Fragment')
const h = (type, props, ...children) => ({ type, props: props || {}, children })

function flatten(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (Array.isArray(node)) return node.map(flatten).join('')
  if (typeof node !== 'object') return String(node)
  const { type, props, children } = node
  if (typeof type === 'function') return flatten(type({ ...props, children }))
  return children.map(flatten).join('')
}

function renderAnswerSentence(props) {
  const { code } = transformSync(readFileSync(join(ROOT, 'client/src/Answer.jsx'), 'utf8'), {
    loader: 'jsx', format: 'cjs', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment'
  })
  const mod = { exports: {} }
  const req = (id) => {
    if (!(id in JSX_STUBS)) throw new Error(`Answer.jsx imports ${id}, which this test does not stub`)
    return JSX_STUBS[id]
  }
  new Function('require', 'module', 'exports', 'h', 'Fragment', code)(req, mod, mod.exports, h, Fragment)
  const tree = mod.exports.default(props)
  // The sentence is the first child of <section className="answer">.
  return flatten(tree.children[0]).replace(/\s+/g, ' ').trim()
}

const answerProps = {
  model: { id: 'llama-70b', label: 'Llama 3.3 70B' },
  models: [{ id: 'llama-70b', label: 'Llama 3.3 70B' }],
  e: { apiMonthly: 51.84, selfHostMonthly: 7629, apiPer1M: 0.24, numGpus: 3, ratio: 147.2 },
  mode: 'rent',
  economicWinner: 'api',
  sovereign: false,
  dailyRequests: 200000,
  avgIn: 2000,
  avgOut: 500,
  peakiness: 2.5,
  modelId: 'llama-70b',
  dutyPct: 10,
  monthlyTokens: 216e6,
  setDailyRequests: () => {}, setAvgIn: () => {}, setAvgOut: () => {},
  setPeakiness: () => {}, setModelId: () => {}
}

test('the headline sentence states the requests-a-day figure that is being priced', () => {
  const sentence = renderAnswerSentence({ ...answerProps, inputMode: 'requests', peakTokPerMin: 1e6 })
  assert.match(sentence, /^At 200000 requests a day of 2000 in \/ 500 out, business hours, serving Llama 3\.3 70B:$/)
})

test('in peak mode the sentence states the peak and duty that are being priced', () => {
  const sentence = renderAnswerSentence({ ...answerProps, inputMode: 'peak', peakTokPerMin: 50000 })
  assert.ok(!/requests a day/.test(sentence),
    `peak mode prices no requests-a-day figure, yet the page asserts one: "${sentence}"`)
  assert.ok(!sentence.includes('200000'),
    `the stated workload must be the priced one: "${sentence}"`)
  assert.match(sentence, /50\.0K/)
  assert.match(sentence, /10% duty/)
  assert.match(sentence, /2000 in \/ 500 out/)
  assert.match(sentence, /serving Llama 3\.3 70B:$/)
})
