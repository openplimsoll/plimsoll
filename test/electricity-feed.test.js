import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeObservation } from '../server/electricity.js'

test('converts cents per kWh to USD per kWh', () => {
  const result = normalizeObservation({
    price: '12.5',
    'price-units': 'cents per kilowatthour',
    period: '2026-10'
  })

  assert.equal(result.value, 0.125)
  assert.equal(result.unit, 'USD/kWh')
  assert.equal(result.status, 'ok')
  assert.equal(result.live, true)
})

test('keeps dollars per kWh unchanged', () => {
  const result = normalizeObservation({
    price: '0.125',
    'price-units': 'dollars per kilowatthour',
    period: '2026-10'
  })

  assert.equal(result.value, 0.125)
})

test('rejects invalid prices and unsupported units', () => {
  for (const row of [
    { price: '0', 'price-units': 'cents per kilowatthour', period: '2026-10' },
    { price: '-1', 'price-units': 'cents per kilowatthour', period: '2026-10' },
    { price: 'abc', 'price-units': 'cents per kilowatthour', period: '2026-10' },
    { price: '12', 'price-units': 'unknown', period: '2026-10' },
    { price: '12', 'price-units': 'cents per kilowatthour', period: 'invalid' }
  ]) {
    assert.equal(normalizeObservation(row), null)
  }
})

test('rejects missing observations', () => {
  assert.equal(normalizeObservation(null), null)
  assert.equal(normalizeObservation({}), null)
})

test('returns unavailable when EIA_API_KEY is missing', async () => {
  const previousKey = process.env.EIA_API_KEY
  const previousFetch = globalThis.fetch
  let fetchCalled = false

  try {
    delete process.env.EIA_API_KEY
    globalThis.fetch = async () => {
      fetchCalled = true
      throw new Error('Fetch should not be called')
    }

    const { getElectricityPrice } = await import('../server/electricity.js?missing-key')
    const result = await getElectricityPrice()

    assert.equal(result.status, 'unavailable')
    assert.equal(result.live, false)
    assert.equal(result.value, null)
    assert.equal(fetchCalled, false)
  } finally {
    if (previousKey === undefined) delete process.env.EIA_API_KEY
    else process.env.EIA_API_KEY = previousKey
    globalThis.fetch = previousFetch
  }
})

test('fetches and normalizes a valid EIA response', async () => {
  const previousKey = process.env.EIA_API_KEY
  const previousFetch = globalThis.fetch

  try {
    process.env.EIA_API_KEY = 'test-key'

    globalThis.fetch = async (url) => {
      assert.equal(url.searchParams.get('frequency'), 'monthly')
      assert.equal(url.searchParams.get('data[0]'), 'price')
      assert.equal(url.searchParams.get('facets[sectorid][]'), 'IND')
      assert.equal(url.searchParams.get('facets[stateid][]'), 'US')
      assert.equal(url.searchParams.get('length'), '1')

      return {
        ok: true,
        json: async () => ({
          response: {
            data: [{
              price: '12.5',
              'price-units': 'cents per kilowatthour',
              period: '2026-10'
            }]
          }
        })
      }
    }

    const { getElectricityPrice } = await import('../server/electricity.js?valid-feed')
    const result = await getElectricityPrice()

    assert.equal(result.status, 'ok')
    assert.equal(result.live, true)
    assert.equal(result.value, 0.125)
    assert.equal(result.period, '2026-10')
    assert.equal(result.region, 'US')
  } finally {
    if (previousKey === undefined) delete process.env.EIA_API_KEY
    else process.env.EIA_API_KEY = previousKey
    globalThis.fetch = previousFetch
  }
})

test('returns unavailable when the EIA service responds with an error', async () => {
  const previousKey = process.env.EIA_API_KEY
  const previousFetch = globalThis.fetch

  try {
    process.env.EIA_API_KEY = 'test-key'
    globalThis.fetch = async () => ({ ok: false })

    const { getElectricityPrice } = await import('../server/electricity.js?http-error')
    const result = await getElectricityPrice()

    assert.equal(result.status, 'unavailable')
    assert.equal(result.live, false)
    assert.equal(result.value, null)
  } finally {
    if (previousKey === undefined) delete process.env.EIA_API_KEY
    else process.env.EIA_API_KEY = previousKey
    globalThis.fetch = previousFetch
  }
})
