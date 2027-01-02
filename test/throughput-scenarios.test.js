import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { aggTokPerSec, gpusNeeded, deriveWorkload, modelEconomics, decodeEquivalentTokens } from '../client/src/hwcalc.js'
import { requireWidthInvariantThroughput, throughputScenarios } from '../client/src/throughput-scenarios.js'
import { servingPrecisionMap } from '../server/openrouter.js'
const J = p=>JSON.parse(readFileSync(new URL(p,import.meta.url)))
const models = pricedModels(J('../server/paper-prices.json'))
const gpu = pricedGpus(J('../server/paper-gpu-prices.json')).find(g=>g.id==='h100')
const sp = servingPrecisionMap(J('../server/paper-openrouter.json'))
const m = models.find(m=>m.id==='llama-70b')
const p = 'fp8'
const opts = (dailyRequests=200000, concurrency=256) => {
  const w=deriveWorkload({dailyRequests,avgTokensIn:2000,avgTokensOut:500,peakiness:3})
  return {mode:'rent',amortMonths:36,kwhCost:.12,pue:1.3,overheadPct:15,
    personnelMonthly:3000,spacePerKwMonth:150,concurrency,ctxTokens:1024,
    peakTokPerMin:w.peakTokPerMin,dutyPct:w.dutyPct,outputShare:w.outputShare}
}
const same = (a,b)=>assert.ok(Math.abs(a-b) < 1e-8*Math.max(1,Math.abs(a),Math.abs(b)), `${a} != ${b}`)
test('unit multiplier reproduces baseline; API demand and cost unchanged',()=>{
  const o=opts(), b=modelEconomics(m,gpu,p,o)
  assert.deepEqual(modelEconomics(m,gpu,p,{...o,throughputMultiplier:1}),b)
  for(const scale of [.1,.8,1.1,2]) {
    const a=modelEconomics(m,gpu,p,{...o,throughputMultiplier:scale})
    assert.equal(a.apiMonthly,b.apiMonthly)
    assert.equal(a.monthlyTokens,b.monthlyTokens)
    assert.ok(a.capacityTokMin+1e-8>=o.peakTokPerMin)
    assert.equal(a.binding,a.replicas>1?'throughput':a.gpusPerReplica>1?'vram':'demand')
  }
})
test('reject invalid multipliers, reversed bounds and excessive enumeration',()=>{
  for(const x of [0,-1,NaN,Infinity]) assert.throws(()=>modelEconomics(m,gpu,p,{...opts(),throughputMultiplier:x}),RangeError)
  for(const [lo,hi] of [[0,1],[2,1],[NaN,1],[1,Infinity],[1e-12,1]]) {
    assert.throws(()=>throughputScenarios(m,gpu,p,opts(),lo,hi),RangeError)
  }
})
test('exact breakpoint enumeration fails closed if replica throughput gains width dependence',()=>{
  const widths=[]
  const constant=width=>{ widths.push(width); return 100 }
  assert.equal(requireWidthInvariantThroughput(constant),100)
  assert.deepEqual(widths,[1,2])
  assert.throws(()=>requireWidthInvariantThroughput(width=>100*width), /equal positive replica throughput/)
  for (const invalid of [0,NaN,Infinity]) {
    assert.throws(()=>requireWidthInvariantThroughput(()=>invalid),RangeError)
  }
  for (const model of models) {
    const precision=servingPrecisionFor(model,sp[model.id]).id
    assert.equal(requireWidthInvariantThroughput(width=>aggTokPerSec(model,gpu,precision,width)),
      aggTokPerSec(model,gpu,precision,1))
  }
})
test('VRAM floor is asymmetric: no cheaper fleet above fitted rate',()=>{
  const s=throughputScenarios(m,gpu,p,opts(),.72,1.5)
  assert.ok(s.firstReplicaBoundary<1)
  assert.equal(s.monthly.min,s.base.selfHostMonthly)
  assert.ok(s.monthly.max>s.monthly.min)
  assert.equal(s.gpus.min,3)
})
test('endpoint-only sensitivity misses interior cost extrema with shared KV',()=>{
  const q=models.find(m=>m.id==='qwen3-235b')
  const s=throughputScenarios(q,gpu,servingPrecisionFor(q,sp[q.id]).id,opts(1000000,1024),.7251396907970296,1.084522979798665)
  assert.ok(s.monthly.max>Math.max(...s.endpointMonthly))
  assert.deepEqual(s.plateaus.map(p=>p.gpus),[24,25,20])
})
test('exact plateau enumeration contains dense-grid samples; independently compute fleet and rent cost',()=>{
  for(const model of models) {
    const precision=servingPrecisionFor(model,sp[model.id]).id
    const o=opts(2000000,2048)
    const s=throughputScenarios(model,gpu,precision,o,.7251396907970296,1.084522979798665)
    for(let i=0;i<=256;i++) {
      const scale=s.lo+(s.hi-s.lo)*i/256
      const e=modelEconomics(model,gpu,precision,{...o,throughputMultiplier:scale})
      const wf=decodeEquivalentTokens({inTokens:1-o.outputShare,outTokens:o.outputShare,prefixReuse:0})
      const n=Math.max(1,Math.ceil(o.peakTokPerMin*wf/(60*aggTokPerSec(model,gpu,precision,1)*scale)))
      const width=gpusNeeded(model,gpu,precision,{ctxTokens:o.ctxTokens,concurrency:Math.ceil(o.concurrency/n)})
      assert.equal(e.replicas,n)
      assert.equal(e.numGpus,n*width)
      same(e.selfHostMonthly,(gpu.rentHr*720*n*width+o.personnelMonthly)*1.15)
      assert.ok(e.selfHostMonthly>=s.monthly.min-1e-8 && e.selfHostMonthly<=s.monthly.max+1e-8)
      assert.ok(e.selfHostPer1M>=s.per1M.min-1e-8 && e.selfHostPer1M<=s.per1M.max+1e-8)
      assert.ok(e.breakEvenDuty>=s.duty.min-1e-8 && e.breakEvenDuty<=s.duty.max+1e-8)
      if(e.breakEvenTokensPerDay===null) assert.ok(s.breakEvenTokensPerDay.unreachable)
      else assert.ok(e.breakEvenTokensPerDay>=s.breakEvenTokensPerDay.min-1e-6 && e.breakEvenTokensPerDay<=s.breakEvenTokensPerDay.max+1e-6)
    }
  }
})
test('degenerate interval is just the scenario point',()=>{
  const s=throughputScenarios(m,gpu,p,opts(),1,1)
  assert.equal(s.monthly.min,s.base.selfHostMonthly)
  assert.equal(s.monthly.max,s.base.selfHostMonthly)
  assert.equal(s.plateaus.length,0)
})
