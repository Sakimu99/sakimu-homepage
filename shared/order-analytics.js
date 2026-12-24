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
