/**
 * 订单转化概览与防公式注入 CSV 导出（Node 与 Cloudflare Pages Functions 共用）。
 */
export const MAX_CSV_EXPORT_ROWS = 500

export const CSV_HEADERS = Object.freeze([
  '订单号',
  '状态',
  '状态码',
  '金额(CNY)',
  '已退金额(CNY)',
  '支付方式',
  '客户称呼',
  '联系方式',
  '项目类型',
  '需求简述',
  '支付宝交易号',
  '创建时间',
  '支付时间',
])

const FORMULA_LEADING_RE = /^[=+\-@\t\r]/
const FORMULA_TRIMMED_RE = /^[=+\-@]/
const CSV_NEEDS_QUOTE_RE = /[",\r\n\t]/
const PAID_REVENUE_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED'])
const PAID_GROSS_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])
const DEFAULT_STATUS_LABELS = Object.freeze({
  PENDING: '待支付',
  PAID: '已支付',
  PARTIALLY_REFUNDED: '部分退款',
  REFUNDED: '已退款',
  CLOSED: '已关闭',
})

function toSafeInt(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.trunc(num)
}

function toSafeAmountCents(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.round(num * 100)
}

/**
 * 标准化并补充后台统计指标（保持向后兼容，追加 unpaid_or_closed 与 conversion_rate）。
 */
export function enrichAdminStats(summary = {}) {
  const total = toSafeInt(summary.total)
  const pending = toSafeInt(summary.pending)
  const paid = toSafeInt(summary.paid)
  const closed = toSafeInt(summary.closed)
  const refunded = toSafeInt(summary.refunded)
  const paidCents = toSafeAmountCents(summary.total_paid_amount)
  const conversionRate = total > 0 ? Number(((paid / total) * 100).toFixed(1)) : 0

  return {
    total,
    pending,
    paid,
    closed,
    refunded,
    unpaid_or_closed: pending + closed,
    total_paid_amount: (paidCents / 100).toFixed(2),
    conversion_rate: conversionRate,
  }
}

/**
 * 防 CSV 公式注入（OWASP CWE-1236）：
 * 剔除 NUL 字节，并对以 = + - @ \t \r 开头（或去除前导空白后以 = + - @ 开头）的单元格
 * 强制前置单引号 "'" 中和，避免被 Excel / WPS / LibreOffice 当作公式执行。
 */
export function sanitizeCsvCell(raw) {
  if (raw === null || raw === undefined) return ''
  const str = String(raw).replace(/\u0000/g, '')
  if (!str) return ''
  if (FORMULA_LEADING_RE.test(str) || FORMULA_TRIMMED_RE.test(str.trimStart())) {
    return `'${str}`
  }
  return str
}

/** RFC 4180 转义：含逗号、引号、换行或制表符时以双引号包裹并双写内部引号。 */
export function escapeCsvField(raw) {
  const safe = sanitizeCsvCell(raw)
  if (!CSV_NEEDS_QUOTE_RE.test(safe)) return safe
  return `"${safe.replace(/"/g, '""')}"`
}

function refundedAmountOf(order) {
  if (order.refunded_amount !== undefined && order.refunded_amount !== null) {
    return (toSafeAmountCents(order.refunded_amount) / 100).toFixed(2)
  }
  const cents = (order.refunds ?? []).reduce((sum, item) => sum + toSafeAmountCents(item?.amount), 0)
  return (cents / 100).toFixed(2)
}

/**
 * 生成带 UTF-8 BOM 与 RFC 4180 CRLF 换行的订单 CSV（仅包含业务允许列，零敏感密钥）。
 */
export function buildOrdersCsv(orders = [], statusLabels = {}) {
  const rows = [CSV_HEADERS.map(escapeCsvField).join(',')]
  const list = Array.isArray(orders) ? orders.slice(0, MAX_CSV_EXPORT_ROWS) : []

  for (const order of list) {
    if (!order || typeof order !== 'object') continue
    const buyer = order.buyer && typeof order.buyer === 'object' ? order.buyer : {}
    const statusLabel = order.status_label ?? statusLabels[order.status] ?? order.status ?? ''
    const cols = [
      order.out_trade_no ?? '',
      statusLabel,
      order.status ?? '',
      (toSafeAmountCents(order.amount) / 100).toFixed(2),
      refundedAmountOf(order),
      order.pay_method ?? 'page',
      buyer.name ?? '',
      buyer.contact ?? '',
      buyer.type ?? '',
      buyer.remark ?? '',
      order.trade_no ?? '',
      order.created_at ?? '',
      order.paid_at ?? '',
    ]
    rows.push(cols.map(escapeCsvField).join(','))
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`
}

/**
 * 纯前端当前筛选结果 CSV 导出（UTF-8 BOM + RFC 4180 CRLF + OWASP CWE-1236 公式中和 + 默认中文状态文案，零敏感凭据）。
 */
export function buildFilteredOrdersCsv(orders = [], statusLabels = {}) {
  const mergedLabels =
    statusLabels && typeof statusLabels === 'object'
      ? { ...DEFAULT_STATUS_LABELS, ...statusLabels }
      : DEFAULT_STATUS_LABELS
  return buildOrdersCsv(orders, mergedLabels)
}

function rawRefundedCentsOf(order, amountCents) {
  let cents = 0
  if (order.refunded_amount !== undefined && order.refunded_amount !== null) {
    cents = toSafeAmountCents(order.refunded_amount)
  } else if (Array.isArray(order.refunds)) {
    for (const item of order.refunds) {
      cents += toSafeAmountCents(item?.amount)
    }
  }
  return Math.min(amountCents, cents)
}

/**
 * 纯整数分计算净实收、平均客单价 (AOV) 与退款率（零分母安全，绝不产生 NaN/Infinity）。
 */
export function computeRefundAndNetMetrics(orders = []) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []

  let paidOriginCount = 0
  let refundedOrderCount = 0
  let grossPaidCents = 0
  let refundedCents = 0

  for (const order of list) {
    if (!PAID_GROSS_STATUSES.has(order.status)) continue
    const amountCents = toSafeAmountCents(order.amount)
    const refCents = rawRefundedCentsOf(order, amountCents)
    paidOriginCount += 1
    grossPaidCents += amountCents
    refundedCents += refCents
    if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
      refundedOrderCount += 1
    }
  }

  const netPaidCents = Math.max(0, grossPaidCents - refundedCents)
  const aovCents = paidOriginCount > 0 ? Math.round(grossPaidCents / paidOriginCount) : 0
  const netAovCents = paidOriginCount > 0 ? Math.round(netPaidCents / paidOriginCount) : 0
  const refundRatePct =
    paidOriginCount > 0 ? Number(((refundedOrderCount / paidOriginCount) * 100).toFixed(1)) : 0
  const refundAmountRatePct =
    grossPaidCents > 0 ? Number(((refundedCents / grossPaidCents) * 100).toFixed(1)) : 0

  return {
    paidOriginCount,
    refundedOrderCount,
    grossPaidCents,
    refundedCents,
    netPaidCents,
    aovCents,
    netAovCents,
    grossPaidAmount: (grossPaidCents / 100).toFixed(2),
    refundedAmount: (refundedCents / 100).toFixed(2),
    netPaidAmount: (netPaidCents / 100).toFixed(2),
    aovAmount: (aovCents / 100).toFixed(2),
    netAovAmount: (netAovCents / 100).toFixed(2),
    refundRatePct,
    refundAmountRatePct,
  }
}

/**
 * 按业务项目类型聚合订单转化漏斗与营收拆解（严格整数分计算，零浮点漂移；
 * 按已支付营收降序 -> 已支付数降序 -> 总订单数降序 -> 类型名升序确定性排序）。
 */
export function computeProjectTypeBreakdown(orders = []) {
  if (!Array.isArray(orders)) {
    return {
      totalOrders: 0,
      totalPaidCount: 0,
      totalPaidCents: 0,
      totalPaidAmount: '0.00',
      items: [],
    }
  }

  const buckets = new Map()
  let totalOrders = 0
  let totalPaidCount = 0
  let totalPaidCents = 0

  for (const order of orders) {
    if (!order || typeof order !== 'object') continue
    const buyer = order.buyer && typeof order.buyer === 'object' ? order.buyer : {}
    const rawType = typeof buyer.type === 'string' ? buyer.type.trim() : ''
    const projectType = rawType || '未分类'

    let bucket = buckets.get(projectType)
    if (!bucket) {
      bucket = { projectType, totalCount: 0, paidCount: 0, paidCents: 0 }
      buckets.set(projectType, bucket)
    }

    totalOrders += 1
    bucket.totalCount += 1

    if (PAID_REVENUE_STATUSES.has(order.status)) {
      const cents = toSafeAmountCents(order.amount)
      totalPaidCount += 1
      totalPaidCents += cents
      bucket.paidCount += 1
      bucket.paidCents += cents
    }
  }

  const items = Array.from(buckets.values())
    .map((bucket) => ({
      projectType: bucket.projectType,
      totalCount: bucket.totalCount,
      paidCount: bucket.paidCount,
      paidCents: bucket.paidCents,
      paidAmount: (bucket.paidCents / 100).toFixed(2),
      revenueSharePct:
        totalPaidCents > 0 ? Number(((bucket.paidCents / totalPaidCents) * 100).toFixed(1)) : 0,
      conversionPct:
        bucket.totalCount > 0 ? Number(((bucket.paidCount / bucket.totalCount) * 100).toFixed(1)) : 0,
    }))
    .sort(
      (a, b) =>
        b.paidCents - a.paidCents ||
        b.paidCount - a.paidCount ||
        b.totalCount - a.totalCount ||
        a.projectType.localeCompare(b.projectType, 'zh-CN'),
    )

  return {
    totalOrders,
    totalPaidCount,
    totalPaidCents,
    totalPaidAmount: (totalPaidCents / 100).toFixed(2),
    items,
  }
}

/**
 * 计算当前筛选结果相对全部已加载订单的笔数占比、实收占比（精确整数分）与可导出 CSV 行数。
 */
export function computeFilteredShareSummary(filteredOrders = [], allOrders = []) {
  const filtered = Array.isArray(filteredOrders) ? filteredOrders.filter((o) => o && typeof o === 'object') : []
  const all = Array.isArray(allOrders) ? allOrders.filter((o) => o && typeof o === 'object') : []

  let filteredPaidCount = 0
  let filteredPaidCents = 0
  for (const order of filtered) {
    if (PAID_REVENUE_STATUSES.has(order.status)) {
      filteredPaidCount += 1
      filteredPaidCents += toSafeAmountCents(order.amount)
    }
  }

  let totalPaidCount = 0
  let totalPaidCents = 0
  for (const order of all) {
    if (PAID_REVENUE_STATUSES.has(order.status)) {
      totalPaidCount += 1
      totalPaidCents += toSafeAmountCents(order.amount)
    }
  }

  const filteredCount = filtered.length
  const totalCount = all.length
  const orderSharePct = totalCount > 0 ? Number(((filteredCount / totalCount) * 100).toFixed(1)) : 0
  const revenueSharePct =
    totalPaidCents > 0 ? Number(((filteredPaidCents / totalPaidCents) * 100).toFixed(1)) : 0
  const exportableCsvRows = Math.min(filteredCount, MAX_CSV_EXPORT_ROWS)

  return {
    filteredCount,
    totalCount,
    orderSharePct,
    filteredPaidCount,
    totalPaidCount,
    filteredPaidCents,
    totalPaidCents,
    filteredPaidAmount: (filteredPaidCents / 100).toFixed(2),
    totalPaidAmount: (totalPaidCents / 100).toFixed(2),
    revenueSharePct,
    exportableCsvRows,
    csvTruncated: filteredCount > MAX_CSV_EXPORT_ROWS,
  }
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

function summarizePeriodBucket(orders) {
  let totalCount = 0
  let paidCount = 0
  let paidCents = 0
  for (const order of orders) {
    totalCount += 1
    if (PAID_REVENUE_STATUSES.has(order.status)) {
      paidCount += 1
      paidCents += toSafeAmountCents(order.amount)
    }
  }
  const conversionPct = totalCount > 0 ? Number(((paidCount / totalCount) * 100).toFixed(1)) : 0
  return {
    totalCount,
    paidCount,
    paidCents,
    paidAmount: (paidCents / 100).toFixed(2),
    conversionPct,
  }
}

function formatSignedCents(cents) {
  const safe = Number.isFinite(cents) ? Math.trunc(cents) : 0
  if (safe === 0) return '0.00'
  const sign = safe > 0 ? '+' : '-'
  return `${sign}${(Math.abs(safe) / 100).toFixed(2)}`
}

/**
 * 周期环比对照（近 7 天 vs 前 7 天，或近 30 天 vs 前 30 天）：
 * 严格整数分计算实收变化，上期为 0 时安全返回 deltaPaidPct=null（绝不产生 NaN/Infinity）。
 */
export function computePeriodComparison(orders = [], windowDays = 7, nowMs = Date.now()) {
  const days = windowDays === 30 ? 30 : 7
  const refNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
  const windowMs = days * MS_PER_DAY
  const currentStart = refNow - windowMs
  const priorStart = refNow - 2 * windowMs

  const currentOrders = []
  const priorOrders = []

  if (Array.isArray(orders)) {
    for (const order of orders) {
      if (!order || typeof order !== 'object' || typeof order.created_at !== 'string' || !order.created_at) continue
      const createdMs = Date.parse(order.created_at)
      if (!Number.isFinite(createdMs) || createdMs > refNow) continue
      if (createdMs >= currentStart) {
        currentOrders.push(order)
      } else if (createdMs >= priorStart) {
        priorOrders.push(order)
      }
    }
  }

  const current = summarizePeriodBucket(currentOrders)
  const prior = summarizePeriodBucket(priorOrders)
  const deltaPaidCents = current.paidCents - prior.paidCents
  const deltaPaidPct =
    prior.paidCents > 0 ? Number((((current.paidCents - prior.paidCents) / prior.paidCents) * 100).toFixed(1)) : null
  const deltaOrders = current.totalCount - prior.totalCount
  const deltaPaidCount = current.paidCount - prior.paidCount
  const deltaConversionPctPoints = Number((current.conversionPct - prior.conversionPct).toFixed(1))

  let trend = 'flat'
  if (prior.paidCents === 0 && current.paidCents > 0) trend = 'new'
  else if (deltaPaidCents > 0) trend = 'up'
  else if (deltaPaidCents < 0) trend = 'down'

  return {
    windowDays: days,
    current,
    prior,
    deltaPaidCents,
    deltaPaidAmount: formatSignedCents(deltaPaidCents),
    deltaPaidPct,
    deltaOrders,
    deltaPaidCount,
    deltaConversionPctPoints,
    trend,
  }
}

function computeSortedMedian(sortedValues) {
  if (sortedValues.length === 0) return null
  const mid = Math.floor(sortedValues.length / 2)
  const raw =
    sortedValues.length % 2 === 1
      ? sortedValues[mid]
      : (sortedValues[mid - 1] + sortedValues[mid]) / 2
  return Number(raw.toFixed(1))
}

function computeSortedP95(sortedValues) {
  if (sortedValues.length === 0) return null
  const idx = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil(sortedValues.length * 0.95) - 1))
  return Number(sortedValues[idx].toFixed(1))
}

/**
 * 支付转化时效分布（创建 -> 支付分钟数：中位数 / P95 / 均值，忽略缺失与负时差）
 * 与按套餐档位聚合的转化漏斗及整数分净实收。
 */
export function computeConversionLatencyAndTierFunnel(orders = []) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const allLatencies = []
  const buckets = new Map()

  for (const order of list) {
    const buyer = order.buyer && typeof order.buyer === 'object' ? order.buyer : {}
    const rawTier = typeof buyer.type === 'string' ? buyer.type.trim() : ''
    const tier = rawTier || '未分类'

    let bucket = buckets.get(tier)
    if (!bucket) {
      bucket = {
        tier,
        totalOrders: 0,
        paidCount: 0,
        refundedCount: 0,
        grossPaidCents: 0,
        refundedCents: 0,
        latencies: [],
      }
      buckets.set(tier, bucket)
    }

    bucket.totalOrders += 1

    if (PAID_GROSS_STATUSES.has(order.status)) {
      const amountCents = toSafeAmountCents(order.amount)
      const refCents = rawRefundedCentsOf(order, amountCents)
      bucket.paidCount += 1
      bucket.grossPaidCents += amountCents
      bucket.refundedCents += refCents
      if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
        bucket.refundedCount += 1
      }

      if (typeof order.created_at === 'string' && typeof order.paid_at === 'string' && order.created_at && order.paid_at) {
        const createdMs = Date.parse(order.created_at)
        const paidMs = Date.parse(order.paid_at)
        if (Number.isFinite(createdMs) && Number.isFinite(paidMs) && paidMs >= createdMs) {
          const mins = (paidMs - createdMs) / 60000
          allLatencies.push(mins)
          bucket.latencies.push(mins)
        }
      }
    }
  }

  allLatencies.sort((a, b) => a - b)
  const avgMinutes =
    allLatencies.length > 0
      ? Number((allLatencies.reduce((sum, v) => sum + v, 0) / allLatencies.length).toFixed(1))
      : null

  const tiers = Array.from(buckets.values())
    .map((b) => {
      b.latencies.sort((x, y) => x - y)
      const netPaidCents = Math.max(0, b.grossPaidCents - b.refundedCents)
      return {
        tier: b.tier,
        totalOrders: b.totalOrders,
        paidCount: b.paidCount,
        refundedCount: b.refundedCount,
        conversionPct: b.totalOrders > 0 ? Number(((b.paidCount / b.totalOrders) * 100).toFixed(1)) : 0,
        grossPaidCents: b.grossPaidCents,
        refundedCents: b.refundedCents,
        netPaidCents,
        grossPaidAmount: (b.grossPaidCents / 100).toFixed(2),
        refundedAmount: (b.refundedCents / 100).toFixed(2),
        netPaidAmount: (netPaidCents / 100).toFixed(2),
        medianLatencyMinutes: computeSortedMedian(b.latencies),
      }
    })
    .sort(
      (a, b) =>
        b.netPaidCents - a.netPaidCents ||
        b.paidCount - a.paidCount ||
        b.totalOrders - a.totalOrders ||
        a.tier.localeCompare(b.tier, 'zh-CN'),
    )

  return {
    paidWithLatencyCount: allLatencies.length,
    medianMinutes: computeSortedMedian(allLatencies),
    p95Minutes: computeSortedP95(allLatencies),
    avgMinutes,
    tiers,
  }
}

export const MAX_EXECUTIVE_DIGEST_BYTES = 32_768
const DEFAULT_STALE_PENDING_HOURS = 24
const MS_PER_HOUR = 60 * 60 * 1000
const EMAIL_PII_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const PHONE_PII_RE = /(?:\+?\d[\d\s-]{6,}\d)/g

function sanitizeDigestInline(raw, maxLen = 96) {
  const str = String(raw ?? '')
  let cleaned = ''
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    if ((code >= 0 && code <= 31) || (code >= 127 && code <= 159)) {
      cleaned += ' '
    } else {
      cleaned += str[i]
    }
  }
  const redacted = cleaned
    .replace(EMAIL_PII_RE, '[REDACTED]')
    .replace(PHONE_PII_RE, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
  const bounded = Array.from(redacted).slice(0, maxLen).join('')
  return bounded
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('`', '\\`')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
}

function clampUtf8CodePoints(text, maxBytes) {
  const encoder = new TextEncoder()
  const rawBytes = encoder.encode(text)
  if (rawBytes.byteLength <= maxBytes) {
    return { text, byteLength: rawBytes.byteLength, truncated: false }
  }
  const suffix = '\n\n> （已按 32 KiB 上限安全截断）\n'
  const suffixBytes = encoder.encode(suffix).byteLength
  const budget = Math.max(0, maxBytes - suffixBytes)
  let used = 0
  let out = ''
  for (const ch of text) {
    const chLen = encoder.encode(ch).byteLength
    if (used + chLen > budget) break
    out += ch
    used += chLen
  }
  const finalText = `${out.trimEnd()}${suffix}`
  return {
    text: finalText,
    byteLength: encoder.encode(finalText).byteLength,
    truncated: true,
  }
}

function formatLatencyValue(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '暂无样本'
  return `${Number(minutes).toFixed(1)} 分钟`
}

/**
 * 生成脱敏的后台经营周报 Markdown 摘要（严格整数分净收/退款率、中位数/P95 转化时效、档位漏斗与超时待跟进统计；
 * 强制屏蔽所有客户邮箱/手机号/姓名/备注等 PII 明文，转义 Markdown/HTML 注入，并限制 <= 32 KiB UTF-8 码点安全截断）。
 */
export function buildAdminExecutiveDigestMarkdown(orders = [], options = {}) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const refNow = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const staleHours =
    typeof options.stalePendingHours === 'number' && Number.isFinite(options.stalePendingHours) && options.stalePendingHours > 0
      ? options.stalePendingHours
      : DEFAULT_STALE_PENDING_HOURS
  const maxBytes =
    typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 256
      ? Math.min(Math.trunc(options.maxBytes), MAX_EXECUTIVE_DIGEST_BYTES)
      : MAX_EXECUTIVE_DIGEST_BYTES

  const siteName = sanitizeDigestInline(options.siteName || '咲梦信息科技工作室', 64) || '咲梦信息科技工作室'
  const windowLabel = sanitizeDigestInline(options.windowLabel || '全部时间', 48) || '全部时间'
  const statusLabel = sanitizeDigestInline(options.statusLabel || '全部订单', 48) || '全部订单'

  const net = computeRefundAndNetMetrics(list)
  const funnel = computeConversionLatencyAndTierFunnel(list)
  const reconciliation = computeOrderReconciliationSummary(list, {
    nowMs: refNow,
    stalePendingHours: staleHours,
  })
  const bottleneck = computeLifecycleBottleneckReport(list, {
    nowMs: refNow,
    stalePendingHours: staleHours,
  })

  let pendingCount = 0
  let stalePendingCount = 0
  let closedCount = 0
  const staleThresholdMs = staleHours * MS_PER_HOUR

  for (const order of list) {
    if (order.status === 'PENDING') {
      pendingCount += 1
      if (typeof order.created_at === 'string' && order.created_at) {
        const createdMs = Date.parse(order.created_at)
        if (Number.isFinite(createdMs) && refNow - createdMs >= staleThresholdMs) {
          stalePendingCount += 1
        }
      }
    } else if (order.status === 'CLOSED') {
      closedCount += 1
    }
  }

  const totalOrders = list.length
  const conversionRatePct = totalOrders > 0 ? Number(((net.paidOriginCount / totalOrders) * 100).toFixed(1)) : 0
  const generatedIso = new Date(refNow).toISOString().slice(0, 16).replace('T', ' ')

  const lines = [
    `# ${siteName} · 经营周报摘要（脱敏版）`,
    '',
    `- 统计窗口：${windowLabel} · 状态范围：${statusLabel} · 生成时间（UTC）：${generatedIso}`,
    '- 隐私说明：本报告仅汇总聚合经营指标，已屏蔽全部客户姓名、邮箱、手机号、备注与订单号明文。',
    '',
    '## 1. 核心营收与转化指标',
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    `| 订单总量 | ${totalOrders} 笔（已付款 ${net.paidOriginCount} · 待支付 ${pendingCount} · 已关闭 ${closedCount}） |`,
    `| 整体付款转化率 | ${conversionRatePct.toFixed(1)}% |`,
    `| 累计实收（含已退） | ¥${net.grossPaidAmount} CNY |`,
    `| 累计退款 | ¥${net.refundedAmount} CNY（退款率 ${net.refundRatePct.toFixed(1)}% · 金额退款率 ${net.refundAmountRatePct.toFixed(1)}%） |`,
    `| 净实收 | ¥${net.netPaidAmount} CNY |`,
    `| 平均客单价 (AOV / 净 AOV) | ¥${net.aovAmount} / ¥${net.netAovAmount} CNY |`,
    `| 支付转化时效（中位数 / P95 / 均值） | ${formatLatencyValue(funnel.medianMinutes)} / ${formatLatencyValue(funnel.p95Minutes)} / ${formatLatencyValue(funnel.avgMinutes)} |`,
    `| 超时待跟进订单（>${staleHours}h 待支付） | ${stalePendingCount} 笔 |`,
    '',
    '## 2. 服务档位转化漏斗',
    '',
  ]

  if (funnel.tiers.length === 0) {
    lines.push('> 当前筛选窗口内暂无订单记录。', '')
  } else {
    lines.push('| 服务档位 | 总订单 | 已付款 | 转化率 | 净实收 (CNY) | 中位支付耗时 |')
    lines.push('| --- | ---: | ---: | ---: | ---: | ---: |')
    for (const row of funnel.tiers) {
      const safeTier = sanitizeDigestInline(row.tier, 48) || '未分类'
      lines.push(
        `| ${safeTier} | ${row.totalOrders} | ${row.paidCount} | ${row.conversionPct.toFixed(1)}% | ¥${row.netPaidAmount} | ${formatLatencyValue(row.medianLatencyMinutes)} |`,
      )
    }
    lines.push('')
  }

  lines.push(
    '## 3. 资金对账健康评分卡',
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    `| 对账健康分 / 等级 / 状态 | ${reconciliation.healthScore}/100（${reconciliation.grade} · ${reconciliation.status}） |`,
    `| 下单总额（含待付与取消） | ¥${reconciliation.grossBookedAmount} CNY |`,
    `| 净实收 / 应收待付 | ¥${reconciliation.netRealizedAmount} / ¥${reconciliation.pendingReceivableAmount} CNY |`,
    `| 累计退款 / 已关闭取消 | ¥${reconciliation.refundedAmount} / ¥${reconciliation.cancelledAmount} CNY |`,
    `| 净回款率 / 退款率 / 取消率 | ${reconciliation.collectionRatePct.toFixed(1)}% / ${reconciliation.refundRatePct.toFixed(1)}% / ${reconciliation.cancellationRatePct.toFixed(1)}% |`,
    `| 超 ${staleHours}h 待付卡单 | ${reconciliation.stuckPendingCount} 笔 |`,
    '',
    '## 4. 生命周期漏损与瓶颈诊断',
    '',
    '| 指标 | 数值 |',
    '| --- | --- |',
    `| 诊断状态 / 主导漏损阶段 | ${bottleneck.status} · ${bottleneck.dominantLeakageLabel} |`,
    `| 资金净留存率 | ${bottleneck.netRetentionPct.toFixed(1)}%（净实收 ¥${bottleneck.netRealizedAmount} / 下单总额 ¥${bottleneck.grossBookedAmount} CNY） |`,
    `| 在途待付 / 付前关闭 / 付后退款 | ¥${bottleneck.pendingInFlightAmount} / ¥${bottleneck.prePaymentDropoffAmount} / ¥${bottleneck.postPaymentRefundAmount} CNY |`,
    `| 超 ${staleHours}h 待付卡单滞留 | ${bottleneck.stalePendingCount} 笔（¥${bottleneck.stalePendingAmount} CNY） |`,
    '',
  )

  if (bottleneck.recommendations.length > 0) {
    for (const rec of bottleneck.recommendations) {
      lines.push(`- 诊断建议：${sanitizeDigestInline(rec, 160)}`)
    }
    lines.push('')
  }

  const clamped = clampUtf8CodePoints(`${lines.join('\n')}\n`, maxBytes)
  return {
    markdown: clamped.text,
    byteLength: clamped.byteLength,
    truncated: clamped.truncated,
    totalOrders,
    paidOriginCount: net.paidOriginCount,
    pendingCount,
    stalePendingCount,
    netPaidAmount: net.netPaidAmount,
    refundRatePct: net.refundRatePct,
    medianLatencyMinutes: funnel.medianMinutes,
    p95LatencyMinutes: funnel.p95Minutes,
    tierCount: funnel.tiers.length,
  }
}

/**
 * 评估后台订单健康态与 4 类核心经营异常（零分母安全、整数分精确）：
 * - REFUND_SPIKE：退款率 >= 15% 且退款笔数 >= 2；
 * - STALE_PENDING_BACKLOG：超时 > 24h 待支付订单 >= 2 笔；
 * - SLOW_CONVERSION_P95：创建至支付 P95 >= 120 分钟；
 * - LOW_CONVERSION_RATE：样本 >= 5 笔时付款转化率 < 30%。
 */
export function evaluateAdminOrderAnomalies(orders = [], options = {}) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const refNow = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const staleHours =
    typeof options.stalePendingHours === 'number' && Number.isFinite(options.stalePendingHours) && options.stalePendingHours > 0
      ? options.stalePendingHours
      : DEFAULT_STALE_PENDING_HOURS
  const refundRateThresholdPct =
    typeof options.refundRateThresholdPct === 'number' && Number.isFinite(options.refundRateThresholdPct)
      ? options.refundRateThresholdPct
      : 15
  const minRefundedOrders =
    typeof options.minRefundedOrders === 'number' && Number.isFinite(options.minRefundedOrders)
      ? Math.max(1, Math.trunc(options.minRefundedOrders))
      : 2
  const minStalePendingOrders =
    typeof options.minStalePendingOrders === 'number' && Number.isFinite(options.minStalePendingOrders)
      ? Math.max(1, Math.trunc(options.minStalePendingOrders))
      : 2
  const p95ThresholdMinutes =
    typeof options.p95LatencyThresholdMinutes === 'number' && Number.isFinite(options.p95LatencyThresholdMinutes)
      ? options.p95LatencyThresholdMinutes
      : 120
  const minConversionSampleOrders =
    typeof options.minConversionSampleOrders === 'number' && Number.isFinite(options.minConversionSampleOrders)
      ? Math.max(1, Math.trunc(options.minConversionSampleOrders))
      : 5
  const lowConversionThresholdPct =
    typeof options.lowConversionThresholdPct === 'number' && Number.isFinite(options.lowConversionThresholdPct)
      ? options.lowConversionThresholdPct
      : 30

  const net = computeRefundAndNetMetrics(list)
  const funnel = computeConversionLatencyAndTierFunnel(list)
  const totalOrders = list.length
  const conversionRatePct = totalOrders > 0 ? Number(((net.paidOriginCount / totalOrders) * 100).toFixed(1)) : 0

  let stalePendingCount = 0
  const staleThresholdMs = staleHours * MS_PER_HOUR
  for (const order of list) {
    if (order.status === 'PENDING' && typeof order.created_at === 'string' && order.created_at) {
      const createdMs = Date.parse(order.created_at)
      if (Number.isFinite(createdMs) && refNow - createdMs >= staleThresholdMs) {
        stalePendingCount += 1
      }
    }
  }

  const alerts = []

  if (net.refundedOrderCount >= minRefundedOrders && net.refundRatePct >= refundRateThresholdPct) {
    alerts.push({
      code: 'REFUND_SPIKE',
      severity: 'critical',
      title: '退款率异常偏高',
      summary: `退款率达 ${net.refundRatePct.toFixed(1)}%（${net.refundedOrderCount}/${net.paidOriginCount} 笔，累计退 ¥${net.refundedAmount} CNY）`,
      action: '复核近期退款原因并核对前期需求对齐流程',
      actionLabel: '查看退款订单',
      filterPreset: { status: 'REFUNDED', agingOnly: false },
    })
  }

  if (stalePendingCount >= minStalePendingOrders) {
    alerts.push({
      code: 'STALE_PENDING_BACKLOG',
      severity: stalePendingCount >= 5 ? 'critical' : 'warn',
      title: `超 ${staleHours}h 待付订单积压`,
      summary: `当前有 ${stalePendingCount} 笔待支付订单已超过 ${staleHours} 小时未付款`,
      action: '切换到超期视图发送礼貌跟进文案或关闭过期单',
      actionLabel: '筛选超期订单',
      filterPreset: { status: 'PENDING', agingOnly: true },
    })
  }

  if (funnel.p95Minutes !== null && funnel.p95Minutes >= p95ThresholdMinutes) {
    alerts.push({
      code: 'SLOW_CONVERSION_P95',
      severity: 'warn',
      title: '支付转化长尾耗时偏慢',
      summary: `创建至支付 P95 达 ${funnel.p95Minutes.toFixed(1)} 分钟（中位数 ${funnel.medianMinutes !== null ? funnel.medianMinutes.toFixed(1) : '—'} 分钟）`,
      action: '检查收银台拉起体验或提醒客户及时完成支付',
      actionLabel: '查看已付订单',
      filterPreset: { status: 'PAID', agingOnly: false },
    })
  }

  if (totalOrders >= minConversionSampleOrders && conversionRatePct < lowConversionThresholdPct) {
    alerts.push({
      code: 'LOW_CONVERSION_RATE',
      severity: 'warn',
      title: '整体支付转化率偏低',
      summary: `当前样本 ${totalOrders} 笔订单中付款转化率仅 ${conversionRatePct.toFixed(1)}%（阈值 ${lowConversionThresholdPct}%）`,
      action: '排查待支付流失原因并复核定金页引导文案',
      actionLabel: '查看待付订单',
      filterPreset: { status: 'PENDING', agingOnly: false },
    })
  }

  let status = 'healthy'
  if (alerts.some((a) => a.severity === 'critical')) status = 'critical'
  else if (alerts.length > 0) status = 'attention'

  const summaryText =
    status === 'healthy'
      ? '经营健康：未检测到退款激增、超期积压、支付慢长尾或低转化异常。'
      : `检测到 ${alerts.length} 项经营告警（${status === 'critical' ? '高优关注' : '需跟进'}）。`

  return {
    status,
    alerts,
    summaryText,
    metrics: {
      totalOrders,
      paidOriginCount: net.paidOriginCount,
      refundedOrderCount: net.refundedOrderCount,
      refundRatePct: net.refundRatePct,
      stalePendingCount,
      p95LatencyMinutes: funnel.p95Minutes,
      conversionRatePct,
    },
  }
}

const UTC_PLUS_8_OFFSET_MS = 8 * MS_PER_HOUR
const MS_PER_WEEK = 7 * MS_PER_DAY

export const ORDER_AGING_BUCKET_DEFS = Object.freeze([
  Object.freeze({ id: 'under_1h', label: '< 1h', tone: 'fresh' }),
  Object.freeze({ id: '1h_to_24h', label: '1–24h', tone: 'normal' }),
  Object.freeze({ id: '24h_to_72h', label: '24–72h', tone: 'warn' }),
  Object.freeze({ id: 'over_72h', label: '> 72h', tone: 'critical' }),
])

function startOfWeekMondayUtc8(refMs) {
  const shifted = new Date(refMs + UTC_PLUS_8_OFFSET_MS)
  const day = shifted.getUTCDay() // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? 6 : day - 1
  const mondayUtc8Ms = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate() - diffToMonday,
    0,
    0,
    0,
    0,
  )
  return mondayUtc8Ms - UTC_PLUS_8_OFFSET_MS
}

function formatWeekStartUtc8(weekStartMs) {
  const shifted = new Date(weekStartMs + UTC_PLUS_8_OFFSET_MS)
  const yyyy = shifted.getUTCFullYear()
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(shifted.getUTCDate()).padStart(2, '0')
  return {
    weekStart: `${yyyy}-${mm}-${dd}`,
    label: `${mm}/${dd}`,
  }
}

/**
 * 统计待支付订单 4 桶互斥 SLA 账龄分布（< 1h / 1–24h / 24–72h / > 72h，总和严格等于待支付总数）
 * 与近 6 个自然周（周一为始，UTC+8）订单数、已付数、转化率及精确整数分净实收趋势。
 */
export function computeOrderAgingBucketsAndWeeklyTrend(orders = [], options = {}) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const refNow = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const rawWeeks = options.weeks
  const weekCount =
    typeof rawWeeks === 'number' && Number.isFinite(rawWeeks) && rawWeeks > 0
      ? Math.min(12, Math.trunc(rawWeeks))
      : 6

  const agingAcc = ORDER_AGING_BUCKET_DEFS.map((def) => ({
    id: def.id,
    label: def.label,
    tone: def.tone,
    count: 0,
    pendingCents: 0,
  }))

  let totalPending = 0
  let totalPendingCents = 0

  const currentWeekStart = startOfWeekMondayUtc8(refNow)
  const firstWeekStart = currentWeekStart - (weekCount - 1) * MS_PER_WEEK
  const lastWeekEnd = currentWeekStart + MS_PER_WEEK

  const weekAcc = Array.from({ length: weekCount }, (_, idx) => {
    const startMs = firstWeekStart + idx * MS_PER_WEEK
    const meta = formatWeekStartUtc8(startMs)
    return {
      weekStart: meta.weekStart,
      label: meta.label,
      startMs,
      totalOrders: 0,
      paidCount: 0,
      grossPaidCents: 0,
      refundedCents: 0,
    }
  })

  for (const order of list) {
    const createdMs =
      typeof order.created_at === 'string' && order.created_at ? Date.parse(order.created_at) : Number.NaN
    const amountCents = toSafeAmountCents(order.amount)

    if (order.status === 'PENDING') {
      totalPending += 1
      totalPendingCents += amountCents
      const ageHours = Number.isFinite(createdMs) ? Math.max(0, (refNow - createdMs) / MS_PER_HOUR) : 0
      let bucketIdx = 0
      if (ageHours >= 72) bucketIdx = 3
      else if (ageHours >= 24) bucketIdx = 2
      else if (ageHours >= 1) bucketIdx = 1
      agingAcc[bucketIdx].count += 1
      agingAcc[bucketIdx].pendingCents += amountCents
    }

    if (Number.isFinite(createdMs) && createdMs >= firstWeekStart && createdMs < lastWeekEnd) {
      const weekIdx = Math.floor((createdMs - firstWeekStart) / MS_PER_WEEK)
      if (weekIdx >= 0 && weekIdx < weekAcc.length) {
        const w = weekAcc[weekIdx]
        w.totalOrders += 1
        if (PAID_GROSS_STATUSES.has(order.status)) {
          const refCents = rawRefundedCentsOf(order, amountCents)
          w.paidCount += 1
          w.grossPaidCents += amountCents
          w.refundedCents += refCents
        }
      }
    }
  }

  const maxAgingCount = Math.max(1, ...agingAcc.map((b) => b.count))
  const agingBuckets = agingAcc.map((b) => ({
    id: b.id,
    label: b.label,
    tone: b.tone,
    count: b.count,
    sharePct: totalPending > 0 ? Number(((b.count / totalPending) * 100).toFixed(1)) : 0,
    barPct: b.count > 0 ? Math.max(6, Math.round((b.count / maxAgingCount) * 100)) : 0,
    pendingCents: b.pendingCents,
    pendingAmount: (b.pendingCents / 100).toFixed(2),
  }))

  const weeksRaw = weekAcc.map((w) => {
    const netPaidCents = Math.max(0, w.grossPaidCents - w.refundedCents)
    return {
      weekStart: w.weekStart,
      label: w.label,
      totalOrders: w.totalOrders,
      paidCount: w.paidCount,
      conversionPct: w.totalOrders > 0 ? Number(((w.paidCount / w.totalOrders) * 100).toFixed(1)) : 0,
      grossPaidCents: w.grossPaidCents,
      refundedCents: w.refundedCents,
      netPaidCents,
      netPaidAmount: (netPaidCents / 100).toFixed(2),
    }
  })

  const maxWeekOrders = Math.max(1, ...weeksRaw.map((w) => w.totalOrders))
  const weeks = weeksRaw.map((w) => ({
    ...w,
    barPct: w.totalOrders > 0 ? Math.max(8, Math.round((w.totalOrders / maxWeekOrders) * 100)) : 0,
  }))

  let totalWindowOrders = 0
  let totalWindowNetCents = 0
  for (const w of weeks) {
    totalWindowOrders += w.totalOrders
    totalWindowNetCents += w.netPaidCents
  }

  return {
    totalPending,
    totalPendingCents,
    totalPendingAmount: (totalPendingCents / 100).toFixed(2),
    agingBuckets,
    weeks,
    totalWindowOrders,
    totalWindowNetCents,
    totalWindowNetAmount: (totalWindowNetCents / 100).toFixed(2),
  }
}

export const PAYMENT_CHANNEL_DEFS = Object.freeze([
  Object.freeze({ channel: 'page', label: 'PC 网页支付 (page)', shortLabel: 'PC 网页' }),
  Object.freeze({ channel: 'wap', label: '移动端 H5 支付 (wap)', shortLabel: '移动端 H5' }),
  Object.freeze({ channel: 'other', label: '其他 / 未标记 (other)', shortLabel: '其他渠道' }),
])

function normalizePaymentChannel(raw) {
  if (typeof raw !== 'string') return 'other'
  const val = raw.trim().toLowerCase()
  if (val === 'page') return 'page'
  if (val === 'wap') return 'wap'
  return 'other'
}

/**
 * 按支付渠道/终端（PC `page` / 移动 `wap` / `other`）核算订单转化与精确整数分毛收/退款/净收拆解。
 * 严格零分母安全且保证分渠道订单数、已付数、退款数、毛收/退款/净收分值之和与总计精确守恒。
 */
export function computePaymentChannelSplit(orders = []) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []

  const accMap = new Map(
    PAYMENT_CHANNEL_DEFS.map((def) => [
      def.channel,
      {
        channel: def.channel,
        label: def.label,
        shortLabel: def.shortLabel,
        totalOrders: 0,
        paidCount: 0,
        refundedCount: 0,
        grossPaidCents: 0,
        refundedCents: 0,
      },
    ]),
  )

  let totalOrders = 0
  let totalPaidCount = 0
  let totalRefundedCount = 0
  let totalGrossPaidCents = 0
  let totalRefundedCents = 0

  for (const order of list) {
    const key = normalizePaymentChannel(order.pay_method)
    const bucket = accMap.get(key)
    totalOrders += 1
    bucket.totalOrders += 1

    if (PAID_GROSS_STATUSES.has(order.status)) {
      const amountCents = toSafeAmountCents(order.amount)
      const refCents = rawRefundedCentsOf(order, amountCents)
      totalPaidCount += 1
      bucket.paidCount += 1
      totalGrossPaidCents += amountCents
      bucket.grossPaidCents += amountCents
      totalRefundedCents += refCents
      bucket.refundedCents += refCents
      if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
        totalRefundedCount += 1
        bucket.refundedCount += 1
      }
    }
  }

  const totalNetPaidCents = Math.max(0, totalGrossPaidCents - totalRefundedCents)
  const overallConversionPct =
    totalOrders > 0 ? Number(((totalPaidCount / totalOrders) * 100).toFixed(1)) : 0

  const channels = PAYMENT_CHANNEL_DEFS.map((def) => {
    const b = accMap.get(def.channel)
    const netPaidCents = Math.max(0, b.grossPaidCents - b.refundedCents)
    const conversionPct =
      b.totalOrders > 0 ? Number(((b.paidCount / b.totalOrders) * 100).toFixed(1)) : 0
    const orderSharePct =
      totalOrders > 0 ? Number(((b.totalOrders / totalOrders) * 100).toFixed(1)) : 0
    const netSharePct =
      totalNetPaidCents > 0 ? Number(((netPaidCents / totalNetPaidCents) * 100).toFixed(1)) : 0
    const barPct =
      totalNetPaidCents > 0
        ? netPaidCents > 0
          ? Math.max(6, Math.round((netPaidCents / totalNetPaidCents) * 100))
          : 0
        : totalOrders > 0 && b.totalOrders > 0
          ? Math.max(6, Math.round((b.totalOrders / totalOrders) * 100))
          : 0

    return {
      channel: b.channel,
      label: b.label,
      shortLabel: b.shortLabel,
      totalOrders: b.totalOrders,
      paidCount: b.paidCount,
      refundedCount: b.refundedCount,
      conversionPct,
      orderSharePct,
      grossPaidCents: b.grossPaidCents,
      refundedCents: b.refundedCents,
      netPaidCents,
      grossPaidAmount: (b.grossPaidCents / 100).toFixed(2),
      refundedAmount: (b.refundedCents / 100).toFixed(2),
      netPaidAmount: (netPaidCents / 100).toFixed(2),
      netSharePct,
      barPct,
    }
  })

  return {
    totalOrders,
    totalPaidCount,
    totalRefundedCount,
    overallConversionPct,
    totalGrossPaidCents,
    totalRefundedCents,
    totalNetPaidCents,
    totalGrossPaidAmount: (totalGrossPaidCents / 100).toFixed(2),
    totalRefundedAmount: (totalRefundedCents / 100).toFixed(2),
    totalNetPaidAmount: (totalNetPaidCents / 100).toFixed(2),
    barMetric: totalNetPaidCents > 0 ? 'net_revenue' : 'order_volume',
    channels,
  }
}

export const CUSTOMER_COHORT_DEFS = Object.freeze([
  Object.freeze({ id: 'first_time', label: '首单新客（1 单）' }),
  Object.freeze({ id: 'repeat', label: '复购老客（≥ 2 单）' }),
])

function resolveInternalCustomerKey(order, index) {
  const buyer = order && typeof order.buyer === 'object' && order.buyer ? order.buyer : null
  const contact = buyer && typeof buyer.contact === 'string' ? buyer.contact.trim().toLowerCase() : ''
  if (contact) return `c:${contact}`
  const name = buyer && typeof buyer.name === 'string' ? buyer.name.trim().toLowerCase() : ''
  if (name) return `n:${name}`
  const tradeNo = typeof order?.out_trade_no === 'string' ? order.out_trade_no.trim() : ''
  return tradeNo ? `o:${tradeNo}` : `a:${index}`
}

/**
 * 统计有效付费订单的新客（1 单）与复购老客（>= 2 单）客户分层、复购率与精确整数分净收占比。
 * 严格脱敏聚合：返回结果绝不包含任何客户联系方式、姓名、邮箱、手机号或订单标识明文 PII。
 */
export function computeCustomerFrequencyCohorts(orders = []) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []

  const customerMap = new Map()
  for (let i = 0; i < list.length; i += 1) {
    const order = list[i]
    if (!PAID_GROSS_STATUSES.has(order.status)) continue
    const amountCents = toSafeAmountCents(order.amount)
    const refCents = rawRefundedCentsOf(order, amountCents)
    const netCents = Math.max(0, amountCents - refCents)
    const key = resolveInternalCustomerKey(order, i)

    let entry = customerMap.get(key)
    if (!entry) {
      entry = { orderCount: 0, grossPaidCents: 0, refundedCents: 0, netPaidCents: 0 }
      customerMap.set(key, entry)
    }
    entry.orderCount += 1
    entry.grossPaidCents += amountCents
    entry.refundedCents += refCents
    entry.netPaidCents += netCents
  }

  const acc = {
    first_time: { customerCount: 0, orderCount: 0, grossPaidCents: 0, refundedCents: 0, netPaidCents: 0 },
    repeat: { customerCount: 0, orderCount: 0, grossPaidCents: 0, refundedCents: 0, netPaidCents: 0 },
  }

  for (const entry of customerMap.values()) {
    const target = entry.orderCount >= 2 ? acc.repeat : acc.first_time
    target.customerCount += 1
    target.orderCount += entry.orderCount
    target.grossPaidCents += entry.grossPaidCents
    target.refundedCents += entry.refundedCents
    target.netPaidCents += entry.netPaidCents
  }

  const uniqueCustomers = acc.first_time.customerCount + acc.repeat.customerCount
  const totalPaidOrders = acc.first_time.orderCount + acc.repeat.orderCount
  const totalGrossPaidCents = acc.first_time.grossPaidCents + acc.repeat.grossPaidCents
  const totalRefundedCents = acc.first_time.refundedCents + acc.repeat.refundedCents
  const totalNetPaidCents = acc.first_time.netPaidCents + acc.repeat.netPaidCents

  const repeatRatePct =
    uniqueCustomers > 0 ? Number(((acc.repeat.customerCount / uniqueCustomers) * 100).toFixed(1)) : 0
  const repeatNetSharePct =
    totalNetPaidCents > 0 ? Number(((acc.repeat.netPaidCents / totalNetPaidCents) * 100).toFixed(1)) : 0

  const cohorts = CUSTOMER_COHORT_DEFS.map((def) => {
    const b = acc[def.id]
    const customerSharePct =
      uniqueCustomers > 0 ? Number(((b.customerCount / uniqueCustomers) * 100).toFixed(1)) : 0
    const netSharePct =
      totalNetPaidCents > 0 ? Number(((b.netPaidCents / totalNetPaidCents) * 100).toFixed(1)) : 0
    const barPct =
      totalNetPaidCents > 0
        ? b.netPaidCents > 0
          ? Math.max(6, Math.round((b.netPaidCents / totalNetPaidCents) * 100))
          : 0
        : uniqueCustomers > 0 && b.customerCount > 0
          ? Math.max(6, Math.round((b.customerCount / uniqueCustomers) * 100))
          : 0

    return {
      id: def.id,
      label: def.label,
      customerCount: b.customerCount,
      orderCount: b.orderCount,
      grossPaidCents: b.grossPaidCents,
      refundedCents: b.refundedCents,
      netPaidCents: b.netPaidCents,
      grossPaidAmount: (b.grossPaidCents / 100).toFixed(2),
      refundedAmount: (b.refundedCents / 100).toFixed(2),
      netPaidAmount: (b.netPaidCents / 100).toFixed(2),
      customerSharePct,
      netSharePct,
      barPct,
    }
  })

  return {
    uniqueCustomers,
    firstTimeCustomers: acc.first_time.customerCount,
    repeatCustomers: acc.repeat.customerCount,
    repeatRatePct,
    totalPaidOrders,
    totalGrossPaidCents,
    totalRefundedCents,
    totalNetPaidCents,
    totalGrossPaidAmount: (totalGrossPaidCents / 100).toFixed(2),
    totalRefundedAmount: (totalRefundedCents / 100).toFixed(2),
    totalNetPaidAmount: (totalNetPaidCents / 100).toFixed(2),
    repeatNetSharePct,
    cohorts,
  }
}

export const ORDER_DAYPART_DEFS = Object.freeze([
  Object.freeze({ id: 'late_night', label: '深夜 00–06', shortLabel: '深夜', startHour: 0, endHour: 6 }),
  Object.freeze({ id: 'morning', label: '上午 06–12', shortLabel: '上午', startHour: 6, endHour: 12 }),
  Object.freeze({ id: 'afternoon', label: '下午 12–18', shortLabel: '下午', startHour: 12, endHour: 18 }),
  Object.freeze({ id: 'evening', label: '晚间 18–24', shortLabel: '晚间', startHour: 18, endHour: 24 }),
])

export const ORDER_WEEKTYPE_DEFS = Object.freeze([
  Object.freeze({ id: 'weekday', label: '工作日（周一至周五）', shortLabel: '工作日' }),
  Object.freeze({ id: 'weekend', label: '周末（周六、周日）', shortLabel: '周末' }),
])

function resolveUtc8DaypartId(hourUtc8) {
  if (hourUtc8 < 6) return 'late_night'
  if (hourUtc8 < 12) return 'morning'
  if (hourUtc8 < 18) return 'afternoon'
  return 'evening'
}

/**
 * 按北京时间（UTC+8）统计下单 4 时段（深夜/上午/下午/晚间）与工作日/周末转化节律及精确整数分净收。
 * 严格互斥守恒（两组桶之和均严格等于有效时间订单数）、零分母安全、绝不包含任何 PII 明文。
 */
export function computeOrderDaypartCadence(orders = []) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []

  const daypartAcc = new Map(
    ORDER_DAYPART_DEFS.map((def) => [
      def.id,
      {
        id: def.id,
        label: def.label,
        shortLabel: def.shortLabel,
        totalOrders: 0,
        paidCount: 0,
        refundedCount: 0,
        grossPaidCents: 0,
        refundedCents: 0,
      },
    ]),
  )

  const weekTypeAcc = new Map(
    ORDER_WEEKTYPE_DEFS.map((def) => [
      def.id,
      {
        id: def.id,
        label: def.label,
        shortLabel: def.shortLabel,
        totalOrders: 0,
        paidCount: 0,
        refundedCount: 0,
        grossPaidCents: 0,
        refundedCents: 0,
      },
    ]),
  )

  let validTimestampOrders = 0
  let skippedTimestampOrders = 0
  let totalPaidCount = 0
  let totalGrossPaidCents = 0
  let totalRefundedCents = 0

  for (const order of list) {
    const createdMs =
      typeof order.created_at === 'string' && order.created_at.trim()
        ? Date.parse(order.created_at)
        : Number.NaN
    if (!Number.isFinite(createdMs)) {
      skippedTimestampOrders += 1
      continue
    }

    const shifted = new Date(createdMs + UTC_PLUS_8_OFFSET_MS)
    const hourUtc8 = shifted.getUTCHours()
    const dayUtc8 = shifted.getUTCDay()
    const daypartBucket = daypartAcc.get(resolveUtc8DaypartId(hourUtc8))
    const weekTypeBucket = weekTypeAcc.get(dayUtc8 === 0 || dayUtc8 === 6 ? 'weekend' : 'weekday')

    validTimestampOrders += 1
    daypartBucket.totalOrders += 1
    weekTypeBucket.totalOrders += 1

    if (PAID_GROSS_STATUSES.has(order.status)) {
      const amountCents = toSafeAmountCents(order.amount)
      const refCents = rawRefundedCentsOf(order, amountCents)
      const isRefunded = refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED'

      totalPaidCount += 1
      totalGrossPaidCents += amountCents
      totalRefundedCents += refCents

      daypartBucket.paidCount += 1
      daypartBucket.grossPaidCents += amountCents
      daypartBucket.refundedCents += refCents
      if (isRefunded) daypartBucket.refundedCount += 1

      weekTypeBucket.paidCount += 1
      weekTypeBucket.grossPaidCents += amountCents
      weekTypeBucket.refundedCents += refCents
      if (isRefunded) weekTypeBucket.refundedCount += 1
    }
  }

  const totalNetPaidCents = Math.max(0, totalGrossPaidCents - totalRefundedCents)
  const overallConversionPct =
    validTimestampOrders > 0 ? Number(((totalPaidCount / validTimestampOrders) * 100).toFixed(1)) : 0

  const maxDaypartOrders = Math.max(1, ...Array.from(daypartAcc.values(), (b) => b.totalOrders))
  const dayparts = ORDER_DAYPART_DEFS.map((def) => {
    const b = daypartAcc.get(def.id)
    const netPaidCents = Math.max(0, b.grossPaidCents - b.refundedCents)
    return {
      id: b.id,
      label: b.label,
      shortLabel: b.shortLabel,
      totalOrders: b.totalOrders,
      paidCount: b.paidCount,
      refundedCount: b.refundedCount,
      conversionPct: b.totalOrders > 0 ? Number(((b.paidCount / b.totalOrders) * 100).toFixed(1)) : 0,
      orderSharePct:
        validTimestampOrders > 0 ? Number(((b.totalOrders / validTimestampOrders) * 100).toFixed(1)) : 0,
      grossPaidCents: b.grossPaidCents,
      refundedCents: b.refundedCents,
      netPaidCents,
      grossPaidAmount: (b.grossPaidCents / 100).toFixed(2),
      refundedAmount: (b.refundedCents / 100).toFixed(2),
      netPaidAmount: (netPaidCents / 100).toFixed(2),
      netSharePct:
        totalNetPaidCents > 0 ? Number(((netPaidCents / totalNetPaidCents) * 100).toFixed(1)) : 0,
      barPct: b.totalOrders > 0 ? Math.max(8, Math.round((b.totalOrders / maxDaypartOrders) * 100)) : 0,
    }
  })

  const maxWeekTypeOrders = Math.max(1, ...Array.from(weekTypeAcc.values(), (b) => b.totalOrders))
  const weekTypes = ORDER_WEEKTYPE_DEFS.map((def) => {
    const b = weekTypeAcc.get(def.id)
    const netPaidCents = Math.max(0, b.grossPaidCents - b.refundedCents)
    return {
      id: b.id,
      label: b.label,
      shortLabel: b.shortLabel,
      totalOrders: b.totalOrders,
      paidCount: b.paidCount,
      refundedCount: b.refundedCount,
      conversionPct: b.totalOrders > 0 ? Number(((b.paidCount / b.totalOrders) * 100).toFixed(1)) : 0,
      orderSharePct:
        validTimestampOrders > 0 ? Number(((b.totalOrders / validTimestampOrders) * 100).toFixed(1)) : 0,
      grossPaidCents: b.grossPaidCents,
      refundedCents: b.refundedCents,
      netPaidCents,
      grossPaidAmount: (b.grossPaidCents / 100).toFixed(2),
      refundedAmount: (b.refundedCents / 100).toFixed(2),
      netPaidAmount: (netPaidCents / 100).toFixed(2),
      netSharePct:
        totalNetPaidCents > 0 ? Number(((netPaidCents / totalNetPaidCents) * 100).toFixed(1)) : 0,
      barPct: b.totalOrders > 0 ? Math.max(8, Math.round((b.totalOrders / maxWeekTypeOrders) * 100)) : 0,
    }
  })

  let peakDaypart = null
  if (validTimestampOrders > 0) {
    let best = dayparts[0]
    for (let i = 1; i < dayparts.length; i += 1) {
      const candidate = dayparts[i]
      if (
        candidate.totalOrders > best.totalOrders ||
        (candidate.totalOrders === best.totalOrders && candidate.netPaidCents > best.netPaidCents) ||
        (candidate.totalOrders === best.totalOrders &&
          candidate.netPaidCents === best.netPaidCents &&
          candidate.paidCount > best.paidCount)
      ) {
        best = candidate
      }
    }
    peakDaypart = {
      id: best.id,
      label: best.label,
      totalOrders: best.totalOrders,
      paidCount: best.paidCount,
      conversionPct: best.conversionPct,
      netPaidCents: best.netPaidCents,
      netPaidAmount: best.netPaidAmount,
    }
  }

  return {
    validTimestampOrders,
    skippedTimestampOrders,
    totalPaidCount,
    overallConversionPct,
    totalGrossPaidCents,
    totalRefundedCents,
    totalNetPaidCents,
    totalGrossPaidAmount: (totalGrossPaidCents / 100).toFixed(2),
    totalRefundedAmount: (totalRefundedCents / 100).toFixed(2),
    totalNetPaidAmount: (totalNetPaidCents / 100).toFixed(2),
    peakDaypart,
    dayparts,
    weekTypes,
  }
}

export const ADMIN_OPS_SNAPSHOT_SCHEMA = 'sakimu-admin-ops-snapshot-1'
export const MAX_ADMIN_OPS_SNAPSHOT_BYTES = 65_536

function utf8ByteLength(text) {
  return new TextEncoder().encode(text).byteLength
}

/**
 * 统一零 PII 经营快照 JSON 导出（schema: sakimu-admin-ops-snapshot-1，有界 <= 64 KiB）：
 * 一次性聚合净实收/退款率、支付转化时效与档位漏斗、4 类经营异常、4 桶账龄/6 周趋势、
 * 支付渠道拆解、新客/复购客户分层与 UTC+8 时段节律；绝不包含任何客户邮箱/手机号/姓名/订单号/备注明文。
 */
export function buildAdminExecutiveSnapshotJson(orders = [], options = {}) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const refNow = typeof options.nowMs === 'number' && Number.isFinite(options.nowMs) ? options.nowMs : Date.now()
  const staleHours =
    typeof options.stalePendingHours === 'number' && Number.isFinite(options.stalePendingHours) && options.stalePendingHours > 0
      ? options.stalePendingHours
      : DEFAULT_STALE_PENDING_HOURS
  const maxBytes =
    typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 1024
      ? Math.min(Math.trunc(options.maxBytes), MAX_ADMIN_OPS_SNAPSHOT_BYTES)
      : MAX_ADMIN_OPS_SNAPSHOT_BYTES

  const siteName = sanitizeDigestInline(options.siteName || '咲梦信息科技工作室', 64) || '咲梦信息科技工作室'
  const windowLabel = sanitizeDigestInline(options.windowLabel || '全部时间', 48) || '全部时间'
  const statusLabel = sanitizeDigestInline(options.statusLabel || '全部订单', 48) || '全部订单'

  const netMetrics = computeRefundAndNetMetrics(list)
  const rawFunnel = computeConversionLatencyAndTierFunnel(list)
  const sanitizedTiers = rawFunnel.tiers.map((row) => ({
    ...row,
    tier: sanitizeDigestInline(row.tier, 48) || '未分类',
  }))
  const anomaliesReport = evaluateAdminOrderAnomalies(list, {
    nowMs: refNow,
    stalePendingHours: staleHours,
  })
  const agingAndWeekly = computeOrderAgingBucketsAndWeeklyTrend(list, { nowMs: refNow, weeks: 6 })
  const channelSplit = computePaymentChannelSplit(list)
  const customerCohorts = computeCustomerFrequencyCohorts(list)
  const daypartCadence = computeOrderDaypartCadence(list)
  const reconciliationHealth = computeOrderReconciliationSummary(list, {
    nowMs: refNow,
    stalePendingHours: staleHours,
  })
  const lifecycleBottleneck = computeLifecycleBottleneckReport(list, {
    nowMs: refNow,
    stalePendingHours: staleHours,
  })

  const totalOrders = list.length
  const conversionRatePct = totalOrders > 0 ? Number(((netMetrics.paidOriginCount / totalOrders) * 100).toFixed(1)) : 0

  const payload = {
    schema: ADMIN_OPS_SNAPSHOT_SCHEMA,
    generatedAtUtc: new Date(refNow).toISOString(),
    privacyPolicy: 'aggregated-metrics-only-zero-pii',
    scope: {
      siteName,
      windowLabel,
      statusLabel,
      totalOrders,
      paidOriginCount: netMetrics.paidOriginCount,
      conversionRatePct,
    },
    netMetrics,
    latencyAndFunnel: {
      paidWithLatencyCount: rawFunnel.paidWithLatencyCount,
      medianMinutes: rawFunnel.medianMinutes,
      p95Minutes: rawFunnel.p95Minutes,
      avgMinutes: rawFunnel.avgMinutes,
      tiersTruncated: false,
      tiers: sanitizedTiers,
    },
    anomalies: {
      status: anomaliesReport.status,
      summaryText: anomaliesReport.summaryText,
      alertCount: anomaliesReport.alerts.length,
      alerts: anomaliesReport.alerts.map((a) => ({
        code: a.code,
        severity: a.severity,
        title: a.title,
        summary: a.summary,
        action: a.action,
      })),
    },
    agingAndWeekly,
    channelSplit,
    customerCohorts,
    daypartCadence,
    reconciliationHealth,
    lifecycleBottleneck,
  }

  let json = `${JSON.stringify(payload, null, 2)}\n`
  let byteLength = utf8ByteLength(json)
  let truncated = false

  if (byteLength > maxBytes) {
    truncated = true
    payload.latencyAndFunnel.tiersTruncated = true
    while (payload.latencyAndFunnel.tiers.length > 0 && byteLength > maxBytes) {
      payload.latencyAndFunnel.tiers.pop()
      json = `${JSON.stringify(payload)}\n`
      byteLength = utf8ByteLength(json)
    }
    if (byteLength > maxBytes) {
      json = `${JSON.stringify({
        schema: ADMIN_OPS_SNAPSHOT_SCHEMA,
        generatedAtUtc: payload.generatedAtUtc,
        privacyPolicy: payload.privacyPolicy,
        truncated: true,
        scope: payload.scope,
        netMetrics: payload.netMetrics,
        anomaliesStatus: payload.anomalies.status,
      })}\n`
      byteLength = utf8ByteLength(json)
    }
  }

  return {
    schema: ADMIN_OPS_SNAPSHOT_SCHEMA,
    filename: 'sakimu-admin-ops-snapshot.json',
    json,
    byteLength,
    truncated,
    totalOrders,
    paidOriginCount: netMetrics.paidOriginCount,
    netPaidAmount: netMetrics.netPaidAmount,
    anomalyStatus: anomaliesReport.status,
  }
}

function reconciliationScoreToGrade(score) {
  if (score >= 90) return 'A'
  if (score >= 80) return 'B'
  if (score >= 70) return 'C'
  if (score >= 60) return 'D'
  return 'F'
}

/**
 * 零 PII 资金对账健康评分卡（严格整数分、绝不回显任何客户姓名/手机号/邮箱/IP/备注/订单号）：
 * 精确守恒 grossBookedCents = netRealizedCents + refundedCents + pendingReceivableCents + cancelledCents。
 */
export function computeOrderReconciliationSummary(orders = [], nowMsOrOptions = Date.now()) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const isOpts = nowMsOrOptions !== null && typeof nowMsOrOptions === 'object'
  const rawNow = isOpts ? nowMsOrOptions.nowMs : nowMsOrOptions
  const refNow = typeof rawNow === 'number' && Number.isFinite(rawNow) ? rawNow : Date.now()
  const rawStaleHours = isOpts ? nowMsOrOptions.stalePendingHours : DEFAULT_STALE_PENDING_HOURS
  const staleHours =
    typeof rawStaleHours === 'number' && Number.isFinite(rawStaleHours) && rawStaleHours > 0
      ? rawStaleHours
      : DEFAULT_STALE_PENDING_HOURS

  if (list.length === 0) {
    return {
      totalOrders: 0,
      grossBookedCents: 0,
      netRealizedCents: 0,
      pendingReceivableCents: 0,
      refundedCents: 0,
      cancelledCents: 0,
      grossBookedAmount: '0.00',
      netRealizedAmount: '0.00',
      pendingReceivableAmount: '0.00',
      refundedAmount: '0.00',
      cancelledAmount: '0.00',
      paidCount: 0,
      pendingCount: 0,
      stuckPendingCount: 0,
      refundedCount: 0,
      cancelledCount: 0,
      collectionRatePct: 0,
      refundRatePct: 0,
      cancellationRatePct: 0,
      healthScore: 100,
      grade: 'A',
      status: 'idle',
      remediationHints: ['当前筛选窗口暂无订单，产生首笔订单后将自动核算对账健康分。'],
    }
  }

  let grossBookedCents = 0
  let netRealizedCents = 0
  let pendingReceivableCents = 0
  let refundedCents = 0
  let cancelledCents = 0
  let paidCount = 0
  let pendingCount = 0
  let stuckPendingCount = 0
  let refundedCount = 0
  let cancelledCount = 0
  const staleThresholdMs = staleHours * MS_PER_HOUR

  for (const order of list) {
    const amountCents = toSafeAmountCents(order.amount)
    grossBookedCents += amountCents

    if (PAID_GROSS_STATUSES.has(order.status)) {
      const refCents = rawRefundedCentsOf(order, amountCents)
      paidCount += 1
      refundedCents += refCents
      netRealizedCents += Math.max(0, amountCents - refCents)
      if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
        refundedCount += 1
      }
    } else if (order.status === 'PENDING') {
      pendingCount += 1
      pendingReceivableCents += amountCents
      if (typeof order.created_at === 'string' && order.created_at) {
        const createdMs = Date.parse(order.created_at)
        if (Number.isFinite(createdMs) && refNow - createdMs >= staleThresholdMs) {
          stuckPendingCount += 1
        }
      }
    } else if (order.status === 'CLOSED' || order.status === 'CANCELLED') {
      cancelledCount += 1
      cancelledCents += amountCents
    }
  }

  const totalOrders = list.length
  const grossPaidCents = netRealizedCents + refundedCents
  const collectionRatePct =
    grossBookedCents > 0 ? Number(((netRealizedCents / grossBookedCents) * 100).toFixed(1)) : 0
  const refundRatePct =
    grossPaidCents > 0 ? Number(((refundedCents / grossPaidCents) * 100).toFixed(1)) : 0
  const cancellationRatePct =
    totalOrders > 0 ? Number(((cancelledCount / totalOrders) * 100).toFixed(1)) : 0

  let score = 100
  const remediationHints = []

  if (stuckPendingCount >= 3) {
    score -= 20
    remediationHints.push(`存在 ${stuckPendingCount} 笔超 ${staleHours}h 待付卡单，建议批量跟进或关闭过期单。`)
  } else if (stuckPendingCount >= 1) {
    score -= 10
    remediationHints.push(`有 ${stuckPendingCount} 笔待支付订单已超 ${staleHours}h，建议发送礼貌跟进文案。`)
  }

  if (refundRatePct >= 20) {
    score -= 25
    remediationHints.push(`退款金额占比达 ${refundRatePct.toFixed(1)}%，建议复核需求对齐与交付里程碑。`)
  } else if (refundRatePct >= 10) {
    score -= 12
    remediationHints.push(`退款金额占比为 ${refundRatePct.toFixed(1)}%，建议关注近期退款原因趋势。`)
  }

  if (cancellationRatePct >= 40 && totalOrders >= 3) {
    score -= 15
    remediationHints.push(`订单取消/关闭率达 ${cancellationRatePct.toFixed(1)}%，建议检查收银台拉起体验。`)
  } else if (cancellationRatePct >= 25 && totalOrders >= 3) {
    score -= 8
    remediationHints.push(`订单取消/关闭率为 ${cancellationRatePct.toFixed(1)}%，可优化定金页说明降低放弃率。`)
  }

  if (grossBookedCents > 0 && collectionRatePct < 50 && totalOrders >= 2) {
    score -= 15
    remediationHints.push(`实收净回款率仅 ${collectionRatePct.toFixed(1)}%，建议优先推进待支付应收闭环。`)
  } else if (grossBookedCents > 0 && collectionRatePct < 75 && totalOrders >= 2) {
    score -= 6
  }

  const healthScore = Math.max(0, Math.min(100, score))
  const grade = reconciliationScoreToGrade(healthScore)
  const status = healthScore >= 85 ? 'healthy' : healthScore >= 65 ? 'watch' : 'attention'
  if (remediationHints.length === 0) {
    remediationHints.push('资金对账健康：实收回款率、退款占比与待付积压均处于良好区间。')
  }

  return {
    totalOrders,
    grossBookedCents,
    netRealizedCents,
    pendingReceivableCents,
    refundedCents,
    cancelledCents,
    grossBookedAmount: (grossBookedCents / 100).toFixed(2),
    netRealizedAmount: (netRealizedCents / 100).toFixed(2),
    pendingReceivableAmount: (pendingReceivableCents / 100).toFixed(2),
    refundedAmount: (refundedCents / 100).toFixed(2),
    cancelledAmount: (cancelledCents / 100).toFixed(2),
    paidCount,
    pendingCount,
    stuckPendingCount,
    refundedCount,
    cancelledCount,
    collectionRatePct,
    refundRatePct,
    cancellationRatePct,
    healthScore,
    grade,
    status,
    remediationHints,
  }
}

const LEAKAGE_STAGE_LABELS = Object.freeze({
  none: '无显著漏损',
  pre_payment_dropoff: '付前关闭流失',
  pending_stall: '待付超期滞留',
  post_payment_refund: '付后退款漏损',
})

function pickDominantLeakageStage(preDropCents, stalePendingCents, postRefundCents) {
  let stage = 'none'
  let maxCents = 0
  // 优先级：付后退款 > 付前关闭 > 待付超期滞留
  if (postRefundCents > maxCents) {
    maxCents = postRefundCents
    stage = 'post_payment_refund'
  }
  if (preDropCents > maxCents) {
    maxCents = preDropCents
    stage = 'pre_payment_dropoff'
  }
  if (stalePendingCents > maxCents) {
    maxCents = stalePendingCents
    stage = 'pending_stall'
  }
  return stage
}

/**
 * 零 PII 订单生命周期阶段漏损与瓶颈诊断（严格整数分、零浮点金额运算、绝不回显任何客户 PII）：
 * 精确守恒：grossBookedCents = netRealizedCents + pendingInFlightCents + prePaymentDropoffCents + postPaymentRefundCents。
 */
export function computeLifecycleBottleneckReport(orders = [], nowMsOrOptions = Date.now()) {
  const list = Array.isArray(orders) ? orders.filter((o) => o && typeof o === 'object') : []
  const isOpts = nowMsOrOptions !== null && typeof nowMsOrOptions === 'object'
  const rawNow = isOpts ? nowMsOrOptions.nowMs : nowMsOrOptions
  const refNow = typeof rawNow === 'number' && Number.isFinite(rawNow) ? rawNow : Date.now()
  const rawStaleHours = isOpts ? nowMsOrOptions.stalePendingHours : DEFAULT_STALE_PENDING_HOURS
  const staleHours =
    typeof rawStaleHours === 'number' && Number.isFinite(rawStaleHours) && rawStaleHours > 0
      ? rawStaleHours
      : DEFAULT_STALE_PENDING_HOURS

  if (list.length === 0) {
    return {
      totalOrders: 0,
      paidOriginCount: 0,
      pendingCount: 0,
      stalePendingCount: 0,
      prePaymentDropoffCount: 0,
      postPaymentRefundCount: 0,
      grossBookedCents: 0,
      netRealizedCents: 0,
      pendingInFlightCents: 0,
      stalePendingCents: 0,
      prePaymentDropoffCents: 0,
      postPaymentRefundCents: 0,
      grossBookedAmount: '0.00',
      netRealizedAmount: '0.00',
      pendingInFlightAmount: '0.00',
      stalePendingAmount: '0.00',
      prePaymentDropoffAmount: '0.00',
      postPaymentRefundAmount: '0.00',
      netRetentionPct: 0,
      pendingInFlightPct: 0,
      prePaymentDropoffPct: 0,
      postPaymentRefundPct: 0,
      leakageSharePct: 0,
      dominantLeakageStage: 'none',
      dominantLeakageLabel: LEAKAGE_STAGE_LABELS.none,
      status: 'idle',
      packageBreakdown: [],
      recommendations: ['当前筛选窗口暂无订单，产生订单后将自动诊断各阶段资金漏损与转化瓶颈。'],
    }
  }

  let grossBookedCents = 0
  let netRealizedCents = 0
  let pendingInFlightCents = 0
  let stalePendingCents = 0
  let prePaymentDropoffCents = 0
  let postPaymentRefundCents = 0

  let paidOriginCount = 0
  let pendingCount = 0
  let stalePendingCount = 0
  let prePaymentDropoffCount = 0
  let postPaymentRefundCount = 0

  const staleThresholdMs = staleHours * MS_PER_HOUR
  const packageMap = new Map()

  for (const order of list) {
    const amountCents = toSafeAmountCents(order.amount)
    grossBookedCents += amountCents

    const pkgKey = sanitizeDigestInline(order?.buyer?.type || '未分类', 48) || '未分类'
    let pkg = packageMap.get(pkgKey)
    if (!pkg) {
      pkg = {
        packageType: pkgKey,
        totalOrders: 0,
        grossBookedCents: 0,
        netRealizedCents: 0,
        pendingInFlightCents: 0,
        stalePendingCount: 0,
        stalePendingCents: 0,
        prePaymentDropoffCents: 0,
        postPaymentRefundCents: 0,
      }
      packageMap.set(pkgKey, pkg)
    }
    pkg.totalOrders += 1
    pkg.grossBookedCents += amountCents

    if (PAID_GROSS_STATUSES.has(order.status)) {
      const refCents = rawRefundedCentsOf(order, amountCents)
      const netCents = Math.max(0, amountCents - refCents)
      paidOriginCount += 1
      netRealizedCents += netCents
      postPaymentRefundCents += refCents
      pkg.netRealizedCents += netCents
      pkg.postPaymentRefundCents += refCents
      if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
        postPaymentRefundCount += 1
      }
    } else if (order.status === 'PENDING') {
      pendingCount += 1
      pendingInFlightCents += amountCents
      pkg.pendingInFlightCents += amountCents
      if (typeof order.created_at === 'string' && order.created_at) {
        const createdMs = Date.parse(order.created_at)
        if (Number.isFinite(createdMs) && refNow - createdMs >= staleThresholdMs) {
          stalePendingCount += 1
          stalePendingCents += amountCents
          pkg.stalePendingCount += 1
          pkg.stalePendingCents += amountCents
        }
      }
    } else {
      prePaymentDropoffCount += 1
      prePaymentDropoffCents += amountCents
      pkg.prePaymentDropoffCents += amountCents
    }
  }

  const totalOrders = list.length
  const netRetentionPct =
    grossBookedCents > 0 ? Number(((netRealizedCents / grossBookedCents) * 100).toFixed(1)) : 0
  const pendingInFlightPct =
    grossBookedCents > 0 ? Number(((pendingInFlightCents / grossBookedCents) * 100).toFixed(1)) : 0
  const prePaymentDropoffPct =
    grossBookedCents > 0 ? Number(((prePaymentDropoffCents / grossBookedCents) * 100).toFixed(1)) : 0
  const postPaymentRefundPct =
    grossBookedCents > 0 ? Number(((postPaymentRefundCents / grossBookedCents) * 100).toFixed(1)) : 0

  const combinedLeakageCents = prePaymentDropoffCents + postPaymentRefundCents + stalePendingCents
  const leakageSharePct =
    grossBookedCents > 0 ? Number(((combinedLeakageCents / grossBookedCents) * 100).toFixed(1)) : 0

  const dominantLeakageStage = pickDominantLeakageStage(
    prePaymentDropoffCents,
    stalePendingCents,
    postPaymentRefundCents,
  )
  const dominantLeakageLabel = LEAKAGE_STAGE_LABELS[dominantLeakageStage]

  let status = 'healthy'
  if (
    leakageSharePct >= 25 ||
    (grossBookedCents > 0 && netRetentionPct < 50 && combinedLeakageCents > 0)
  ) {
    status = 'leaking'
  } else if (
    leakageSharePct >= 10 ||
    stalePendingCount >= 1 ||
    (pendingCount > 0 && netRetentionPct < 80)
  ) {
    status = 'watch'
  }

  const packageBreakdown = [...packageMap.values()]
    .map((pkg) => {
      const leakageCents = pkg.prePaymentDropoffCents + pkg.postPaymentRefundCents + pkg.stalePendingCents
      const pkgRetentionPct =
        pkg.grossBookedCents > 0 ? Number(((pkg.netRealizedCents / pkg.grossBookedCents) * 100).toFixed(1)) : 0
      const dominantStage = pickDominantLeakageStage(
        pkg.prePaymentDropoffCents,
        pkg.stalePendingCents,
        pkg.postPaymentRefundCents,
      )
      return {
        packageType: pkg.packageType,
        totalOrders: pkg.totalOrders,
        grossBookedCents: pkg.grossBookedCents,
        netRealizedCents: pkg.netRealizedCents,
        pendingInFlightCents: pkg.pendingInFlightCents,
        stalePendingCount: pkg.stalePendingCount,
        stalePendingCents: pkg.stalePendingCents,
        prePaymentDropoffCents: pkg.prePaymentDropoffCents,
        postPaymentRefundCents: pkg.postPaymentRefundCents,
        leakageCents,
        grossBookedAmount: (pkg.grossBookedCents / 100).toFixed(2),
        netRealizedAmount: (pkg.netRealizedCents / 100).toFixed(2),
        pendingInFlightAmount: (pkg.pendingInFlightCents / 100).toFixed(2),
        stalePendingAmount: (pkg.stalePendingCents / 100).toFixed(2),
        prePaymentDropoffAmount: (pkg.prePaymentDropoffCents / 100).toFixed(2),
        postPaymentRefundAmount: (pkg.postPaymentRefundCents / 100).toFixed(2),
        leakageAmount: (leakageCents / 100).toFixed(2),
        netRetentionPct: pkgRetentionPct,
        dominantStage,
        dominantStageLabel: LEAKAGE_STAGE_LABELS[dominantStage],
      }
    })
    .sort(
      (a, b) =>
        b.leakageCents - a.leakageCents ||
        b.grossBookedCents - a.grossBookedCents ||
        a.packageType.localeCompare(b.packageType),
    )
    .slice(0, 12)

  const recommendations = []
  if (dominantLeakageStage === 'post_payment_refund') {
    recommendations.push(
      `主导瓶颈为付后退款漏损（¥${(postPaymentRefundCents / 100).toFixed(2)} CNY，占下单总额 ${postPaymentRefundPct.toFixed(1)}%），建议强化开工前范围确认单与里程碑验收节点。`,
    )
  } else if (dominantLeakageStage === 'pre_payment_dropoff') {
    recommendations.push(
      `主导瓶颈为付前关闭流失（${prePaymentDropoffCount} 笔 / ¥${(prePaymentDropoffCents / 100).toFixed(2)} CNY，占比 ${prePaymentDropoffPct.toFixed(1)}%），建议检查收银台拉起速度与定金保障说明。`,
    )
  } else if (dominantLeakageStage === 'pending_stall') {
    recommendations.push(
      `主导瓶颈为超 ${staleHours}h 待付滞留（${stalePendingCount} 笔 / ¥${(stalePendingCents / 100).toFixed(2)} CNY），建议批量发送礼貌跟进文案或关闭过期单。`,
    )
  } else if (pendingCount > 0) {
    recommendations.push(
      `当前有 ${pendingCount} 笔待支付在途订单（¥${(pendingInFlightCents / 100).toFixed(2)} CNY），尚未超期，建议持续关注收银台完成情况。`,
    )
  }

  const topLeakingPkg = packageBreakdown.find((p) => p.leakageCents > 0)
  if (topLeakingPkg) {
    recommendations.push(
      `漏损最集中档位为「${topLeakingPkg.packageType}」（净留存率 ${topLeakingPkg.netRetentionPct.toFixed(1)}%，漏损 ¥${topLeakingPkg.leakageAmount} CNY，主因：${topLeakingPkg.dominantStageLabel}）。`,
    )
  }

  if (recommendations.length === 0) {
    recommendations.push(
      `全生命周期转化顺畅：资金净留存率 ${netRetentionPct.toFixed(1)}%，无显著付前关闭、超期滞留或付后退款漏损。`,
    )
  }

  return {
    totalOrders,
    paidOriginCount,
    pendingCount,
    stalePendingCount,
    prePaymentDropoffCount,
    postPaymentRefundCount,
    grossBookedCents,
    netRealizedCents,
    pendingInFlightCents,
    stalePendingCents,
    prePaymentDropoffCents,
    postPaymentRefundCents,
    grossBookedAmount: (grossBookedCents / 100).toFixed(2),
    netRealizedAmount: (netRealizedCents / 100).toFixed(2),
    pendingInFlightAmount: (pendingInFlightCents / 100).toFixed(2),
    stalePendingAmount: (stalePendingCents / 100).toFixed(2),
    prePaymentDropoffAmount: (prePaymentDropoffCents / 100).toFixed(2),
    postPaymentRefundAmount: (postPaymentRefundCents / 100).toFixed(2),
    netRetentionPct,
    pendingInFlightPct,
    prePaymentDropoffPct,
    postPaymentRefundPct,
    leakageSharePct,
    dominantLeakageStage,
    dominantLeakageLabel,
    status,
    packageBreakdown,
    recommendations,
  }
}
