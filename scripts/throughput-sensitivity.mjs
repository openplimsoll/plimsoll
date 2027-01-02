// Reproduce the conditional sensitivity note from pinned data, without fetching
// any feed or modifying any paper figure. No GPU measurement is performed.
import { readFileSync, readdirSync } from 'node:fs'
import { pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { BENCHMARKS, throughputFor } from '../client/src/throughput.js'
import { deriveWorkload, deriveConcurrency } from '../client/src/hwcalc.js'
import { throughputScenarios } from '../client/src/throughput-scenarios.js'
import { servingPrecisionMap } from '../server/openrouter.js'
const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'))
const feed = load('../server/paper-prices.json')
const gf = load('../server/paper-gpu-prices.json')
const or = load('../server/paper-openrouter.json')
const sp = servingPrecisionMap(or)
const models = pricedModels(feed)
const gpu = pricedGpus(gf.feed || gf).find(g => g.id === 'h100')
const cfg = { dailyRequests: 200000, avgTokensIn: 2000, avgTokensOut: 500, peakiness: 3,
  mode: 'auto', cacheHitPct: 0, batchPct: 0, haFactor: 1, amortMonths: 36,
  kwhCost: .12, pue: 1.3, overheadPct: 15, personnelMonthly: 3000, spacePerKwMonth: 150 }
const fit = new Set(['70B/h100/8/fp16','70B/h100/8/fp8','70B/h100/8/int4','3B/h100/1/fp16'])
const residuals = BENCHMARKS.map(b => {
  const pred = throughputFor({activeB: b.activeB, totalB: b.totalB ?? b.activeB, gpuId: b.gpu,
    precision: b.precision, numGpus: b.gpus}).totalTokPerSec
  const key = `${b.activeB}B/${b.gpu}/${b.gpus}/${b.precision}`
  const role = fit.has(key) ? 'identity' : b.model === 'DeepSeek V3' ? 'large-MoE' :
    b.src === 'cerebrium-2026' ? 'cross-harness' : 'apparent-residual'
  return {...b, multiplier: b.totalTokPerSec / pred, role}
})
const applicable = residuals.filter(r => r.role === 'apparent-residual').map(r => r.multiplier)
const lo = Math.min(1, ...applicable), hi = Math.max(1, ...applicable)
const dir = new URL('../data/benchmarks/', import.meta.url)
const shapes = readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(file => {
  const d = load('../data/benchmarks/'+file)
  const rows = d.rows.filter(r => !r.failed && r.tp === 1).sort((a,b) => a.concurrency-b.concurrency)
  const anchor = rows.find(r => r.concurrency === 32)
  if (!anchor) throw Error('required concurrency 32 missing in '+file)
  return {file, model:d.model, gpu:d.environment.gpuName, date:d.measuredAt,
    normalized: rows.map(r => ({concurrency:r.concurrency, relative:r.totalTokPerSec/anchor.totalTokPerSec}))}
})
const opts = (req, useDerivedConcurrency=false) => {
  const w = deriveWorkload({...cfg, dailyRequests:req})
  const o = {...cfg, peakTokPerMin:w.peakTokPerMin,dutyPct:w.dutyPct,outputShare:w.outputShare}
  if (useDerivedConcurrency) o.concurrency = deriveConcurrency({peakTokPerMin:w.peakTokPerMin,
    avgTokensIn:cfg.avgTokensIn,avgTokensOut:cfg.avgTokensOut})
  return o
}
const ids = ['qwen3-30b-a3b','gemma4-31b','llama-70b','gpt-oss-120b','deepseek-v3']
const table = ids.map(id => {
  const m=models.find(m=>m.id===id), p=servingPrecisionFor(m,sp[id]).id
  const t=throughputScenarios(m,gpu,p,opts(cfg.dailyRequests),lo,hi)
  const critical = cfg.dailyRequests/t.firstReplicaBoundary
  const at = throughputScenarios(m,gpu,p,opts(critical),lo,hi)
  const decision = throughputScenarios(m,gpu,p,opts(critical*1.05),lo,hi)
  return {id,precision:p,criticalRequests:critical,baseGpus:t.base.numGpus,
    loaded:t.base.selfHostPer1M,range:t.per1M,replicaGpus: t.gpus,
    nearBoundary:{dailyRequests:critical,gpus:at.gpus,per1M:at.per1M,duty:at.duty,
      breakEven:at.breakEvenTokensPerDay,api:at.base.apiPer1M},
    aboveBoundary:{dailyRequests:critical*1.05,gpus:decision.gpus,per1M:decision.per1M,api:decision.base.apiPer1M,
      decisionChanges:decision.per1M.min<decision.base.apiPer1M && decision.per1M.max>decision.base.apiPer1M}}
})
// Probe genuine catalogue inputs for possible width drops. The same fitted
// throughput multiplier interval is used here solely as a conditional stress test.
const nonmonotone = []
for (const m of models) {
  const p=servingPrecisionFor(m,sp[m.id]).id
  for(const concurrency of [256,512,1024,2048]) {
    for (const dailyRequests of [500000,1000000,2000000,4000000,8000000]) {
      const s=throughputScenarios(m,gpu,p,{...opts(dailyRequests),concurrency},lo,hi)
      const ends=s.endpointMonthly
      if(s.monthly.min<Math.min(...ends)-1e-8 || s.monthly.max>Math.max(...ends)+1e-8) {
        nonmonotone.push({id:m.id,precision:p,concurrency,dailyRequests,
          endpointMonthly:ends,exactMonthly:s.monthly,plateaus:s.plateaus.map(p=>[p.lo,p.hi,p.replicas,p.width,p.gpus])})
      }
    }
  }
}
console.log(JSON.stringify({grade:'derived conditional sensitivity; throughput remains published',
  dates:{prices:feed.asOf,gpu:gf.asOf,openrouter:or.fetchedAt},fitResidualScenario:{lo,hi,rows:residuals},shapes,
  table,grid:{models:models.length,concurrencies:[256,512,1024,2048],dailyRequests:[500000,1000000,2000000,4000000,8000000],
    cases:models.length*20,nonmonotone:nonmonotone.length,examples:nonmonotone.slice(0,3)}},null,2))
