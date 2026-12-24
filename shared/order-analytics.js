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
