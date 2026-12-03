import assert from "node:assert/strict"
import { getBalanceProvider, normalizeBaseUrl, type BalanceEntry } from "../src/balance-providers"

/** 最小 fetch 桩：按 URL 后缀返回预设 JSON，并记录请求头。 */
type Route = { body: unknown; status?: number }
const calls: { url: string; headers: Record<string, string> }[] = []

function stubFetch(routes: Record<string, Route>) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, headers })
    const key = Object.keys(routes).find((suffix) => url.includes(suffix))
    const route = key ? routes[key] : undefined
    if (!route) return new Response("{}", { status: 404 })
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { "Content-Type": "application/json" },
    })
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}

const provider = getBalanceProvider("newapi")
assert.equal(provider.id, "newapi")
assert.equal(normalizeBaseUrl("api.example.com/v1/"), "https://api.example.com")
assert.equal(normalizeBaseUrl("https://api.example.com/v1/chat/completions"), "https://api.example.com")
assert.equal(normalizeBaseUrl("https://api.example.com/"), "https://api.example.com")

async function fetchWith(routes: Record<string, Route>, baseUrl = "https://relay.example.com/v1"): Promise<BalanceEntry[]> {
  calls.length = 0
  const restore = stubFetch(routes)
  try {
    return await provider.fetchBalance("sk-test", undefined, baseUrl)
  } finally {
    restore()
  }
}

// USD 站点：quota_per_unit=500000，剩余 2,500,000 quota → $5.00
const usd = await fetchWith({
  "/api/usage/token/": { body: { code: true, data: { total_available: 2_500_000, total_used: 500_000, total_granted: 3_000_000 } } },
  "/api/status": { body: { data: { quota_per_unit: 500_000, quota_display_type: "USD", usd_exchange_rate: 7.3 } } },
})
assert.equal(usd[0]?.currency, "USD")
assert.equal(usd[0]?.total, "5.00")
assert.equal(calls[0]?.url, "https://relay.example.com/api/usage/token/")
assert.equal(calls[0]?.headers.Authorization, "Bearer sk-test")

// CNY 展示站点：额度按汇率折算
const cny = await fetchWith({
  "/api/usage/token/": { body: { code: true, data: { total_available: 500_000 } } },
  "/api/status": { body: { data: { quota_per_unit: 500_000, quota_display_type: "CNY", usd_exchange_rate: 7.2 } } },
})
assert.equal(cny[0]?.currency, "CNY")
assert.equal(cny[0]?.total, "7.20")

// 无限额度
const unlimited = await fetchWith({
  "/api/usage/token/": { body: { code: true, data: { unlimited_quota: true } } },
  "/api/status": { body: { data: { quota_display_type: "USD" } } },
})
assert.equal(unlimited[0]?.display, "\u221e")

// 缺少 total_available 时用 granted - used 兜底
const fallback = await fetchWith({
  "/api/usage/token/": { body: { code: true, data: { total_granted: 1_000_000, total_used: 500_000 } } },
  "/api/status": { body: { data: { quota_per_unit: 500_000 } } },
})
assert.equal(fallback[0]?.total, "1.00")

// 401 透传为错误码
await assert.rejects(
  () => fetchWith({ "/api/usage/token/": { body: { code: false }, status: 401 } }),
  /401/,
)

// 未配置服务地址
await assert.rejects(() => provider.fetchBalance("sk-test", undefined, ""), /NO_BASE_URL/)

console.log("New API balance tests passed")
