/**
 * 纯前端案例库与后台订单筛选及排序工具（零外部依赖，供 React UI 与 Node 单测共用）。
 */

export const MAX_FILTER_QUERY_CHARS = 120

export const ADMIN_ORDER_SORT_KEYS = Object.freeze([
  'newest',
  'oldest',
  'amount_desc',
  'amount_asc',
  'status',
])

export const ADMIN_DATE_WINDOWS = Object.freeze(['all', '7d', '30d'])

export const ORDER_AGING_WARN_HOURS = 24
export const ORDER_AGING_URGENT_HOURS = 72
const MS_PER_HOUR = 60 * 60 * 1000

const DATE_WINDOW_DAYS = Object.freeze({
  '7d': 7,
  '30d': 30,
})

const PAID_SUBTOTAL_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED'])

const STATUS_SORT_RANK = Object.freeze({
  PAID: 1,
  PARTIALLY_REFUNDED: 2,
  PENDING: 3,
  REFUNDED: 4,
  CLOSED: 5,
})

function tokenizeQuery(rawQuery) {
  const normalized = String(rawQuery ?? '')
    .slice(0, MAX_FILTER_QUERY_CHARS)
    .trim()
    .toLowerCase()
  if (!normalized) return []
  return normalized.split(/\s+/).filter(Boolean)
}

/** 提取案例列表中去重且保序的业务分类。 */
export function extractCaseKinds(cases = []) {
  if (!Array.isArray(cases)) return []
  const seen = new Set()
  const result = []
  for (const item of cases) {
    const kind = typeof item?.kind === 'string' ? item.kind.trim() : ''
    if (!kind || seen.has(kind)) continue
    seen.add(kind)
    result.push(kind)
  }
  return result
}

/**
 * 按分类与多关键词筛选案例（不区分大小写，匹配名称/分类/简介/亮点/技术栈）。
 */
export function filterCases(cases = [], { kind = '', query = '' } = {}) {
  if (!Array.isArray(cases)) return []
  const targetKind = typeof kind === 'string' ? kind.trim() : ''
  const tokens = tokenizeQuery(query)

  return cases.filter((item) => {
    if (!item || typeof item !== 'object') return false
    if (targetKind && item.kind !== targetKind) return false
    if (tokens.length === 0) return true

    const haystack = [
      item.name,
      item.kind,
      item.summary,
      ...(Array.isArray(item.highlights) ? item.highlights : []),
      ...(Array.isArray(item.stack) ? item.stack : []),
    ]
      .filter((part) => typeof part === 'string')
      .join(' ')
      .toLowerCase()

    return tokens.every((tok) => haystack.includes(tok))
  })
}

/**
 * 后台订单多关键词与状态筛选（匹配订单号/交易号/状态/称呼/联系方式/项目类型/备注）。
 */
export function filterAdminOrders(orders = [], { status = '', query = '' } = {}) {
  if (!Array.isArray(orders)) return []
  const targetStatus = typeof status === 'string' ? status.trim() : ''
  const tokens = tokenizeQuery(query)

  return orders.filter((order) => {
    if (!order || typeof order !== 'object') return false
    if (targetStatus && order.status !== targetStatus) return false
    if (tokens.length === 0) return true

    const buyer = order.buyer && typeof order.buyer === 'object' ? order.buyer : {}
    const haystack = [
      order.out_trade_no,
      order.trade_no,
      order.status,
      order.status_label,
      order.subject,
      buyer.name,
      buyer.contact,
      buyer.type,
      buyer.remark,
    ]
      .filter((part) => typeof part === 'string')
      .join(' ')
      .toLowerCase()

    return tokens.every((tok) => haystack.includes(tok))
  })
}

function parseIsoMs(iso) {
  if (typeof iso !== 'string' || !iso) return Number.NaN
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : Number.NaN
}

function parseFiniteAmount(raw) {
  const num = Number(raw)
  return Number.isFinite(num) ? num : 0
}

function compareOrderNo(a, b) {
  return String(a?.out_trade_no ?? '').localeCompare(String(b?.out_trade_no ?? ''))
}

/**
 * 确定性后台订单排序（不修改原数组，所有模式均以 out_trade_no 作为稳定 tie-break）。
 */
export function sortAdminOrders(orders = [], sortKey = 'newest') {
  if (!Array.isArray(orders)) return []
  const key = ADMIN_ORDER_SORT_KEYS.includes(sortKey) ? sortKey : 'newest'
  const copy = orders.slice()

  copy.sort((a, b) => {
    if (key === 'newest' || key === 'oldest') {
      const aMs = parseIsoMs(a?.created_at)
      const bMs = parseIsoMs(b?.created_at)
      const aValid = Number.isFinite(aMs)
      const bValid = Number.isFinite(bMs)
      if (aValid && bValid && aMs !== bMs) {
        return key === 'newest' ? bMs - aMs : aMs - bMs
      }
      if (aValid !== bValid) return aValid ? -1 : 1
      return compareOrderNo(a, b)
    }

    if (key === 'amount_desc' || key === 'amount_asc') {
      const aAmt = parseFiniteAmount(a?.amount)
      const bAmt = parseFiniteAmount(b?.amount)
      if (aAmt !== bAmt) {
        return key === 'amount_desc' ? bAmt - aAmt : aAmt - bAmt
      }
      return compareOrderNo(a, b)
    }

    const aRank = STATUS_SORT_RANK[a?.status] ?? 99
    const bRank = STATUS_SORT_RANK[b?.status] ?? 99
    if (aRank !== bRank) return aRank - bRank
    const aMs = parseIsoMs(a?.created_at)
    const bMs = parseIsoMs(b?.created_at)
    if (Number.isFinite(aMs) && Number.isFinite(bMs) && aMs !== bMs) {
      return bMs - aMs
    }
    return compareOrderNo(a, b)
  })

  return copy
}

/**
 * 按创建时间窗口过滤后台订单（all | 7d | 30d）；启用时间窗口时排除缺失或非法 created_at。
 */
export function filterOrdersByDateWindow(orders = [], windowKey = 'all', nowMs = Date.now()) {
  if (!Array.isArray(orders)) return []
  const validOrders = orders.filter((item) => item && typeof item === 'object')
  const days = DATE_WINDOW_DAYS[windowKey]
  if (!days) return validOrders

  const refNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
  const cutoffMs = refNow - days * 24 * 60 * 60 * 1000
  return validOrders.filter((order) => {
    const createdMs = parseIsoMs(order.created_at)
    return Number.isFinite(createdMs) && createdMs >= cutoffMs
  })
}

/**
 * 计算当前筛选订单集合的整数分精确已支付小计（避免浮点数精度漂移）。
 */
export function summarizeFilteredOrders(orders = []) {
  if (!Array.isArray(orders)) {
    return { matchedCount: 0, paidCount: 0, paidSubtotalCents: 0, paidSubtotal: '0.00' }
  }
  let matchedCount = 0
  let paidCount = 0
  let paidSubtotalCents = 0

  for (const order of orders) {
    if (!order || typeof order !== 'object') continue
    matchedCount += 1
    if (PAID_SUBTOTAL_STATUSES.has(order.status)) {
      paidCount += 1
      const num = Number(order.amount)
      if (Number.isFinite(num) && num > 0) {
        paidSubtotalCents += Math.round(num * 100)
      }
    }
  }

  return {
    matchedCount,
    paidCount,
    paidSubtotalCents,
    paidSubtotal: (paidSubtotalCents / 100).toFixed(2),
  }
}

/**
 * 识别待支付订单账龄分级（<24h fresh / >=24h warn / >=72h urgent）；
 * 非 PENDING 订单或非法时间均安全忽略不误报。
 */
export function classifyOrderAging(order, nowMs = Date.now()) {
  if (!order || typeof order !== 'object' || order.status !== 'PENDING') {
    return { isPending: false, elapsedHours: 0, tier: 'none', label: '' }
  }
  const createdMs = parseIsoMs(order.created_at)
  const refNow = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
  if (!Number.isFinite(createdMs) || createdMs > refNow) {
    return { isPending: true, elapsedHours: 0, tier: 'fresh', label: '' }
  }
  const elapsedHours = Math.floor((refNow - createdMs) / MS_PER_HOUR)
  if (elapsedHours >= ORDER_AGING_URGENT_HOURS) {
    return { isPending: true, elapsedHours, tier: 'urgent', label: `超 ${ORDER_AGING_URGENT_HOURS}h 待付` }
  }
  if (elapsedHours >= ORDER_AGING_WARN_HOURS) {
    return { isPending: true, elapsedHours, tier: 'warn', label: `超 ${ORDER_AGING_WARN_HOURS}h 待付` }
  }
  return { isPending: true, elapsedHours, tier: 'fresh', label: '' }
}

/**
 * 筛选达到指定小时阈值的待支付订单（默认 24 小时），自动忽略非 PENDING 或非法创建时间订单。
 */
export function filterAgingPendingOrders(orders = [], thresholdHours = ORDER_AGING_WARN_HOURS, nowMs = Date.now()) {
  if (!Array.isArray(orders)) return []
  const parsedThreshold = Number(thresholdHours)
  const minHours =
    Number.isFinite(parsedThreshold) && parsedThreshold > 0 ? parsedThreshold : ORDER_AGING_WARN_HOURS
  return orders.filter((order) => {
    const aging = classifyOrderAging(order, nowMs)
    return aging.isPending && aging.elapsedHours >= minHours
  })
}
