const API_URL = 'https://api.eia.gov/v2/electricity/retail-sales/data/'
const CACHE_TTL = 6 * 60 * 60 * 1000
const FALLBACK = {
  status: 'unavailable',
  live: false,
  source: 'US Energy Information Administration (EIA)',
  region: 'US',
  sector: 'industrial',
  unit: 'USD/kWh',
  value: null,
  period: null,
  asOf: null,
  caveat: 'No live EIA observation is currently available. Existing regional benchmarks remain unchanged.'
}

let cached = null
let cachedAt = 0

export function normalizeObservation(row) {
  const raw = Number(row?.price)
  if (!Number.isFinite(raw) || raw <= 0) return null

  const units = String(row['price-units'] || '').toLowerCase()
  let value

  if (units.includes('cents per kilowatthour')) value = raw / 100
  else if (units.includes('dollars per kilowatthour')) value = raw
  else return null

  if (!/^\d{4}-\d{2}$/.test(String(row.period || ''))) return null

  return {
    status: 'ok',
    live: true,
    source: 'US Energy Information Administration (EIA)',
    sourceUrl: 'https://www.eia.gov/opendata/',
    region: 'US',
    sector: 'industrial',
    unit: 'USD/kWh',
    value,
    period: row.period,
    asOf: `${row.period}-01T00:00:00.000Z`,
    fetchedAt: new Date().toISOString(),
    caveat: 'US industrial retail electricity price only. Not a global or Chennai electricity benchmark.'
  }
}

export async function getElectricityPrice() {
  if (cached && Date.now() - cachedAt < CACHE_TTL) return cached

  const apiKey = process.env.EIA_API_KEY
  if (!apiKey) return { ...FALLBACK }

  const url = new URL(API_URL)
  url.searchParams.set('api_key', apiKey)
  url.searchParams.set('frequency', 'monthly')
  url.searchParams.set('data[0]', 'price')
  url.searchParams.set('facets[sectorid][]', 'IND')
  url.searchParams.set('facets[stateid][]', 'US')
  url.searchParams.set('sort[0][column]', 'period')
  url.searchParams.set('sort[0][direction]', 'desc')
  url.searchParams.set('length', '1')

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)

  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return { ...FALLBACK }

    const body = await response.json()
    const observation = normalizeObservation(body?.response?.data?.[0])
    if (!observation) return { ...FALLBACK }

    cached = observation
    cachedAt = Date.now()
    return observation
  } catch {
    return { ...FALLBACK }
  } finally {
    clearTimeout(timeout)
  }
}
