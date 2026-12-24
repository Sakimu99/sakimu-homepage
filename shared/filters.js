/**
 * 纯前端案例库与后台订单筛选工具（零外部依赖，供 React UI 与 Node 单测共用）。
 */

export const MAX_FILTER_QUERY_CHARS = 120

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
