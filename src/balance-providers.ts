// ---------------------------------------------------------------------------
// Balance providers — pluggable account-balance query adapters.
// ---------------------------------------------------------------------------

/** 归一化后的余额条目——显示层与具体 provider 解耦。 */
export interface BalanceEntry {
  currency: string   // 原生币种（CNY/USD…），复用现有汇率换算
  total: string      // 余额字符串
  display?: string   // 非货币额度的预格式化显示文本
  details?: BalanceDetail[]
}

export type BalanceDetailKey = "plan" | "used" | "remaining" | "window" | "reset" | "codeReview" | "credits" | "resetCredits"

export interface BalanceDetail {
  key: BalanceDetailKey
  value: string
  windowSeconds?: number
}

/** provider 统一错误：message 即错误码（401/403/EMPTY/…），显示层直接展示。 */
export class BalanceError extends Error {}

/** 可插拔的余额 provider 适配器。 */
export interface BalanceProvider {
  id: string                    // 唯一标识，同时用作 KV key 命名空间
  name: string                  // 显示名（专有名词，无需 i18n）
  keyPlaceholder?: string       // key 输入框占位（如 "sk-..."）
  /** 自建网关的服务地址输入提示；存在时设置流程会先要求填写地址。 */
  baseUrlPlaceholder?: string
  fetchBalance(apiKey: string, signal?: AbortSignal, baseUrl?: string): Promise<BalanceEntry[]>
}

const siliconflowProvider: BalanceProvider = {
  id: "siliconflow",
  name: "SiliconFlow",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    // 国内站 api.siliconflow.cn（CNY）；国际站为 api.siliconflow.com（USD）
    const res = await fetch("https://api.siliconflow.cn/v1/user/info", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as {
      status?: boolean
      data?: {
        balance?: string | number
        chargeBalance?: string | number
        totalBalance?: string | number
      }
    }
    // totalBalance 为总余额（含充值+赠送），缺失时回退 balance
    const total = json.data?.totalBalance ?? json.data?.balance
    if (typeof total === "undefined" || total === null) throw new BalanceError("EMPTY")
    return [{ currency: "CNY", total: String(total) }]
  },
}

const deepseekProvider: BalanceProvider = {
  id: "deepseek",
  name: "DeepSeek",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    const res = await fetch("https://api.deepseek.com/user/balance", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 402 || res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as {
      is_available?: boolean
      balance_infos?: { currency: string; total_balance: string; granted_balance: string; topped_up_balance: string }[]
    }
    const infos = json.balance_infos ?? []
    if (infos.length === 0) throw new BalanceError("EMPTY")
    return infos.map((info) => ({
      currency: info.currency ?? "CNY",
      total: info.total_balance ?? "0",
    }))
  },
}

const openrouterProvider: BalanceProvider = {
  id: "openrouter",
  name: "OpenRouter",
  keyPlaceholder: "sk-or-...",
  async fetchBalance(apiKey, signal) {
    // 官方文档标注需 Management key，实测普通 API key 亦可查询账户余额
    const res = await fetch("https://openrouter.ai/api/v1/credits", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as {
      data?: { total_credits?: number; total_usage?: number }
    }
    const credits = json.data?.total_credits
    const usage = json.data?.total_usage
    if (typeof credits !== "number" || typeof usage !== "number") throw new BalanceError("EMPTY")
    // 剩余额度 = 充值总额 - 已用
    return [{ currency: "USD", total: (credits - usage).toFixed(2) }]
  },
}

const moonshotProvider: BalanceProvider = {
  id: "moonshot",
  name: "Moonshot",
  keyPlaceholder: "sk-...",
  async fetchBalance(apiKey, signal) {
    // 国内站 api.moonshot.cn（CNY）；国际站 api.moonshot.ai（USD）
    const res = await fetch("https://api.moonshot.cn/v1/users/me/balance", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as {
      data?: { available_balance?: string | number }
    }
    const balance = json.data?.available_balance
    if (typeof balance === "undefined" || balance === null) throw new BalanceError("EMPTY")
    return [{ currency: "CNY", total: String(balance) }]
  },
}

const hyperProvider: BalanceProvider = {
  id: "hyper",
  name: "Charm Hyper",
  keyPlaceholder: "sk-hyper-...",
  async fetchBalance(apiKey, signal) {
    // 官方接口：GET /v1/credits → {"balance": 98}（积分余额）
    const res = await fetch("https://hyper.charm.land/v1/credits", {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as { balance?: string | number }
    const balance = json.balance
    if (typeof balance === "undefined" || balance === null) throw new BalanceError("EMPTY")
    // hyper 积分换算：100 积分 = $5，即 1 积分 = $0.05
    const usd = (Number(balance) * 0.05).toFixed(2)
    return [{ currency: "USD", total: usd }]
  },
}

/** 归一化自建网关地址：补全协议，去掉末尾斜杠、`/v1` 与常见接口路径后缀。 */
export function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) return ""
  let url = raw.trim()
  if (!url) return ""
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, "")
  // 允许直接粘贴模型请求地址（如 .../v1/chat/completions），回退到站点根
  url = url.replace(/\/(chat\/completions|completions|responses|messages)$/i, "")
  return url.replace(/\/v1$/i, "").replace(/\/+$/, "")
}

/** 站点额度换算参数（`/api/status` 的 quota_per_unit / quota_display_type / usd_exchange_rate）。 */
interface NewApiSiteInfo {
  quotaPerUnit: number
  currency: string
  exchangeRate: number
}

/** 读取站点展示设置；失败时按 new-api 默认值（500000 quota = $1）处理。 */
async function fetchNewApiSiteInfo(baseUrl: string, signal?: AbortSignal): Promise<NewApiSiteInfo> {
  try {
    const res = await fetch(`${baseUrl}/api/status`, { headers: { Accept: "application/json" }, signal })
    if (!res.ok) return { quotaPerUnit: 500000, currency: "USD", exchangeRate: 1 }
    const json = await res.json() as {
      data?: {
        quota_per_unit?: number | string
        quota_display_type?: string
        usd_exchange_rate?: number | string
      }
    }
    const data = json.data
    const quotaPerUnit = asFiniteNumber(data?.quota_per_unit)
    const exchangeRate = asFiniteNumber(data?.usd_exchange_rate)
    const type = data?.quota_display_type
    return {
      quotaPerUnit: quotaPerUnit && quotaPerUnit > 0 ? quotaPerUnit : 500000,
      currency: type === "CNY" ? "CNY" : type === "TOKENS" ? "TOKENS" : "USD",
      exchangeRate: exchangeRate && exchangeRate > 0 ? exchangeRate : 1,
    }
  } catch {
    return { quotaPerUnit: 500000, currency: "USD", exchangeRate: 1 }
  }
}

const newapiProvider: BalanceProvider = {
  id: "newapi",
  name: "New API",
  keyPlaceholder: "sk-...",
  baseUrlPlaceholder: "https://your-newapi.example.com",
  async fetchBalance(apiKey, signal, baseUrl) {
    // New API（new-api / one-api）为自建网关：GET /api/usage/token/ 用 sk- key
    // 返回该令牌的剩余额度（quota 原始单位，默认 500000 = $1）。
    const base = normalizeBaseUrl(baseUrl)
    if (!base) throw new BalanceError("NO_BASE_URL")
    const res = await fetch(`${base}/api/usage/token/`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal,
    })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json() as {
      code?: boolean
      message?: string
      data?: {
        total_available?: number | string
        total_granted?: number | string
        total_used?: number | string
        unlimited_quota?: boolean
      }
    }
    const data = json.data
    if (!data) throw new BalanceError("EMPTY")
    const site = await fetchNewApiSiteInfo(base, signal)
    if (data.unlimited_quota === true) {
      return [{ currency: site.currency, total: "0", display: "\u221e" }]
    }
    // total_available 缺失时用 授予 - 已用 兜底
    const available = asFiniteNumber(data.total_available) ??
      (asFiniteNumber(data.total_granted) ?? 0) - (asFiniteNumber(data.total_used) ?? 0)
    if (!Number.isFinite(available)) throw new BalanceError("EMPTY")
    // TOKENS 展示类型下 quota 原始值即 token 数；货币类型按 quota_per_unit 换算，
    // CNY 站点再乘汇率（new-api 内部额度始终以 USD 为基准）。
    if (site.currency === "TOKENS") {
      const tokens = Math.max(0, Math.round(available))
      return [{ currency: site.currency, total: String(tokens), display: `${tokens.toLocaleString("en-US")} tokens` }]
    }
    const usd = available / site.quotaPerUnit
    const amount = site.currency === "CNY" ? usd * site.exchangeRate : usd
    return [{ currency: site.currency, total: Math.max(0, amount).toFixed(2) }]
  },
}

function decodeJwtPayload(token: string): Record<string, unknown> | undefined {
  try {
    const encoded = token.split(".")[1]
    if (!encoded || typeof atob !== "function") return undefined
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"))
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>
  } catch {
    return undefined
  }
}

function getChatGPTAccountId(token: string): string | undefined {
  const payload = decodeJwtPayload(token)
  const auth = payload?.["https://api.openai.com/auth"]
  if (auth && typeof auth === "object") {
    const accountId = (auth as Record<string, unknown>).chatgpt_account_id
    if (typeof accountId === "string" && accountId) return accountId
  }
  const accountId = payload?.chatgpt_account_id
  return typeof accountId === "string" && accountId ? accountId : undefined
}

type OpenAIRecord = Record<string, unknown>

interface CodexPercentages {
  used: number
  remaining: number
}

interface CodexRateWindow {
  data: OpenAIRecord
  windowSeconds?: number
  order: number
}

function asRecord(value: unknown): OpenAIRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as OpenAIRecord : undefined
}

function asFiniteNumber(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) ? number : undefined
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value))
}

function formatPercent(value: number): string {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)
}

function formatCreditAmount(value: number): string {
  if (Number.isInteger(value)) return String(value)
  return value.toFixed(2).replace(/\.?0+$/, "")
}

function getPercentages(snapshot: OpenAIRecord): CodexPercentages | undefined {
  const explicitUsed = asFiniteNumber(snapshot.used_percent)
  const explicitRemaining = asFiniteNumber(snapshot.remaining_percent)
  if (explicitUsed !== undefined || explicitRemaining !== undefined) {
    const used = clampPercent(explicitUsed ?? 100 - explicitRemaining!)
    const remaining = clampPercent(explicitRemaining ?? 100 - used)
    return { used, remaining }
  }

  const limit = asFiniteNumber(snapshot.limit)
  const usedAmount = asFiniteNumber(snapshot.used)
  const remainingAmount = asFiniteNumber(snapshot.remaining)
  if (limit !== undefined && limit > 0 && (usedAmount !== undefined || remainingAmount !== undefined)) {
    const used = usedAmount !== undefined ? (usedAmount / limit) * 100 : 100 - (remainingAmount! / limit) * 100
    const remaining = remainingAmount !== undefined ? (remainingAmount / limit) * 100 : 100 - used
    return { used: clampPercent(used), remaining: clampPercent(remaining) }
  }

  const amountTotal = (usedAmount ?? 0) + (remainingAmount ?? 0)
  if (amountTotal > 0 && (usedAmount !== undefined || remainingAmount !== undefined)) {
    const used = usedAmount !== undefined ? (usedAmount / amountTotal) * 100 : 0
    return { used: clampPercent(used), remaining: clampPercent(100 - used) }
  }
  return undefined
}

function getRateWindows(rateLimit: unknown): CodexRateWindow[] {
  const record = asRecord(rateLimit)
  if (!record) return []
  return Object.entries(record)
    .map(([name, value], order): CodexRateWindow | undefined => {
      const data = asRecord(value)
      if (!data) return undefined
      const normalizedName = name.toLowerCase()
      if (normalizedName.includes("individual")) return undefined
      const windowSeconds = asFiniteNumber(data.limit_window_seconds)
      const looksLikeWindow = normalizedName.includes("window") ||
        windowSeconds !== undefined ||
        "used_percent" in data ||
        "remaining_percent" in data
      if (!looksLikeWindow) return undefined
      return { data, windowSeconds, order }
    })
    .filter((window): window is CodexRateWindow => window !== undefined)
    .sort((a, b) => (a.windowSeconds ?? Number.MAX_SAFE_INTEGER) - (b.windowSeconds ?? Number.MAX_SAFE_INTEGER) || a.order - b.order)
}

function getResetAfterSeconds(snapshot: OpenAIRecord, nowMs: number): number | undefined {
  const relative = asFiniteNumber(snapshot.reset_after_seconds)
  if (relative !== undefined) return Math.max(0, Math.round(relative))

  for (const key of ["reset_at", "resets_at", "resetAt", "resetsAt"]) {
    const timestamp = asFiniteNumber(snapshot[key])
    if (timestamp === undefined) continue
    const timestampSeconds = timestamp > 1e12 ? timestamp / 1000 : timestamp
    return Math.max(0, Math.round(timestampSeconds - nowMs / 1000))
  }
  return undefined
}

function appendQuotaDetails(details: BalanceDetail[], percentages: CodexPercentages, windowSeconds?: number): void {
  const scope = windowSeconds === undefined ? {} : { windowSeconds }
  details.push({ key: "used", value: `${formatPercent(percentages.used)}%`, ...scope })
  details.push({ key: "remaining", value: `${formatPercent(percentages.remaining)}%`, ...scope })
}

export function parseOpenAIUsage(raw: unknown, nowMs = Date.now()): BalanceEntry[] {
  const json = asRecord(raw)
  if (!json) throw new BalanceError("EMPTY")

  const details: BalanceDetail[] = []
  if (typeof json.plan_type === "string" && json.plan_type) {
    details.push({ key: "plan", value: json.plan_type.toUpperCase() })
  }

  const rateLimit = asRecord(json.rate_limit)
  const remainingValues: number[] = []
  let hasRateQuota = false
  for (const window of getRateWindows(rateLimit)) {
    const percentages = getPercentages(window.data)
    if (percentages) {
      appendQuotaDetails(details, percentages, window.windowSeconds)
      remainingValues.push(percentages.remaining)
      hasRateQuota = true
    }
    const resetAfter = getResetAfterSeconds(window.data, nowMs)
    if (resetAfter !== undefined) {
      details.push({
        key: "reset",
        value: String(resetAfter),
        ...(window.windowSeconds === undefined ? {} : { windowSeconds: window.windowSeconds }),
      })
    }
  }

  const spendControl = asRecord(asRecord(json.spend_control)?.individual_limit)
  const individualLimit = asRecord(json.individual_limit) ?? asRecord(rateLimit?.individual_limit) ?? spendControl
  const individualPercentages = individualLimit ? getPercentages(individualLimit) : undefined
  if (individualPercentages) {
    remainingValues.push(individualPercentages.remaining)
    if (!hasRateQuota) appendQuotaDetails(details, individualPercentages)
  }
  if (individualLimit) {
    const resetAfter = getResetAfterSeconds(individualLimit, nowMs)
    if (resetAfter !== undefined) details.push({ key: "reset", value: String(resetAfter) })
  }

  const codeReviewWindow = asRecord(asRecord(json.code_review_rate_limit)?.primary_window)
  const codeReviewUsed = asFiniteNumber(codeReviewWindow?.used_percent)
  if (codeReviewUsed !== undefined) {
    details.push({ key: "codeReview", value: `${formatPercent(clampPercent(100 - codeReviewUsed))}%` })
  }

  const credits = asRecord(json.credits)
  let hasCreditDetail = false
  if (credits?.unlimited === true) {
    details.push({ key: "credits", value: "unlimited" })
    hasCreditDetail = true
  } else {
    const creditBalance = asFiniteNumber(credits?.balance)
    if (creditBalance !== undefined) {
      details.push({ key: "credits", value: `$${creditBalance.toFixed(2)}` })
      hasCreditDetail = true
    } else if (individualLimit) {
      const remaining = asFiniteNumber(individualLimit.remaining)
      const limit = asFiniteNumber(individualLimit.limit)
      const amounts = [remaining, limit].filter((value): value is number => value !== undefined)
      if (amounts.length > 0) {
        details.push({ key: "credits", value: amounts.map(formatCreditAmount).join(" / ") })
        hasCreditDetail = true
      }
    }
  }

  const resetCredits = asFiniteNumber(asRecord(json.rate_limit_reset_credits)?.available_count)
  if (resetCredits !== undefined) details.push({ key: "resetCredits", value: String(resetCredits) })

  if (details.length === 0 || (!hasRateQuota && !individualPercentages && !hasCreditDetail && resetCredits === undefined)) {
    throw new BalanceError("EMPTY")
  }

  const summaryRemaining = remainingValues.length > 0 ? Math.min(...remainingValues) : undefined
  const summary = summaryRemaining === undefined ? undefined : formatPercent(summaryRemaining)
  return [{
    currency: "CODEX",
    total: summary === undefined ? "0" : `${summary}%`,
    display: summary === undefined ? "Codex" : `Codex ${summary}%`,
    details,
  }]
}

const openaiProvider: BalanceProvider = {
  id: "openai",
  name: "OpenAI Codex",
  keyPlaceholder: "OAuth access token (eyJ...)",
  async fetchBalance(accessToken, signal) {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
      Referer: "https://chatgpt.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/147.0.0.0 Safari/537.36",
      "OpenAI-Beta": "codex-1",
      "oai-language": "zh-CN",
      originator: "Codex Desktop",
    }
    const accountId = getChatGPTAccountId(accessToken)
    if (accountId) headers["ChatGPT-Account-Id"] = accountId

    const res = await fetch("https://chatgpt.com/backend-api/wham/usage", { headers, signal })
    if (!res.ok) {
      if (res.status === 401) throw new BalanceError("401")
      if (res.status === 403) throw new BalanceError("403")
      throw new BalanceError(String(res.status))
    }
    const json = await res.json()
    return parseOpenAIUsage(json)
  },
}

/** 已注册的 provider 列表（按需追加新适配器）。 */
export const balanceProviders: BalanceProvider[] = [deepseekProvider, siliconflowProvider, openrouterProvider, moonshotProvider, hyperProvider, newapiProvider, openaiProvider]

/** 按 id 取 provider；未知 id 回退到第一个。 */
export function getBalanceProvider(id: string): BalanceProvider {
  return balanceProviders.find((p) => p.id === id) ?? balanceProviders[0] ?? deepseekProvider
}

/**
 * 按 OpenCode providerID 匹配余额 provider。
 * 先精确匹配，再按前缀匹配（如 moonshotai-cn → moonshot）；未命中返回 undefined。
 * 比较不区分大小写，容忍 providerID 的大小写变体。
 */
export function matchBalanceProvider(providerId: string): BalanceProvider | undefined {
  const id = providerId.toLowerCase()
  const exact = balanceProviders.find((p) => p.id.toLowerCase() === id)
  if (exact) return exact
  return balanceProviders.find((p) => id.startsWith(p.id.toLowerCase()))
}

/** key 脱敏：保留头 5 尾 5 字符，中间用 * 填充。 */
export function maskKey(k: string): string {
  if (!k) return ""
  if (k.length <= 10) return k.slice(0, 5) + "*".repeat(Math.max(3, k.length - 5))
  return k.slice(0, 5) + "*".repeat(Math.max(3, k.length - 10)) + k.slice(-5)
}
