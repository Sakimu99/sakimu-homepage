/**
 * 前后端支付接口封装。
 * 所有金额、订单号都由服务端生成，前端只负责展示与提交。
 */

export type OrderStatus = 'PENDING' | 'PAID' | 'PARTIALLY_REFUNDED' | 'REFUNDED' | 'CLOSED'

export type DepositConfig = {
  enabled: boolean
  amount: string
  subject: string
  sandbox: boolean
  /** 移动端收银台：page = 电脑网站支付（扫码/账户登录），wap = 手机网站支付（唤起 App） */
  mobile_method: 'page' | 'wap'
  projectTypes: string[]
  missing: string[]
}

export type DepositOrder = {
  out_trade_no: string
  amount: string
  subject: string
  status: OrderStatus
  status_label: string
  created_at: string
  paid_at: string | null
  trade_no: string | null
  refunded_amount: string
}

export type AlipayPayRequest = {
  gateway: string
  params: Record<string, string>
  pay_method?: 'page' | 'wap'
}

export type CreateOrderResult = {
  order: DepositOrder
  pay: AlipayPayRequest
}

export type DepositInput = {
  name: string
  contact: string
  type: string
  remark: string
}

export type AdminOrder = DepositOrder & {
  buyer: { name: string; contact: string; type: string; remark: string }
  refunds: Array<{ out_request_no: string; amount: string; reason: string; refunded_at: string }>
  events: Array<{ at: string; type: string; message: string }>
  last_trade_status: string | null
}

export type AdminStats = {
  total: number
  pending: number
  paid: number
  closed: number
  refunded: number
  unpaid_or_closed: number
  total_paid_amount: string
  conversion_rate: number
}

export class PayApiError extends Error {
  code: string
  detail?: unknown

  constructor(message: string, code = 'UNKNOWN', detail?: unknown) {
    super(message)
    this.name = 'PayApiError'
    this.code = code
    this.detail = detail
  }
}

const REQUEST_TIMEOUT_MS = 15_000
const MAX_ORDER_NO_LEN = 128

/** 与后端 validatePathParam / sanitizeOrderIdParam 保持一致的订单号格式校验 */
export function isValidOrderNo(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_ORDER_NO_LEN) return false
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return false
  }
  return true
}

function isAllowedAlipayGateway(gateway: string): boolean {
  try {
    const parsed = new URL(gateway)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return (
      host === 'openapi.alipay.com' ||
      host.endsWith('.alipay.com') ||
      host === 'openapi-sandbox.dl.alipaydev.com' ||
      host.endsWith('.alipaydev.com')
    )
  } catch {
    return false
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController()
  const externalSignal = init?.signal
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Request aborted', 'AbortError')
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  let response: Response
  try {
    response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    })
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err instanceof Error ? err : new DOMException('Request aborted', 'AbortError')
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new PayApiError('请求超时，请检查网络后重试', 'TIMEOUT')
    }
    throw new PayApiError('支付服务暂时连不上，请稍后再试或直接邮件联系', 'NETWORK_ERROR')
  } finally {
    window.clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }

  const text = await response.text()
  let payload: Record<string, unknown> = {}
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>
    } catch {
      throw new PayApiError('服务返回了无法解析的响应', 'BAD_RESPONSE')
    }
  }

  if (!response.ok || payload.ok === false) {
    throw new PayApiError(
      String(payload.message ?? `请求失败（${response.status}）`),
      String(payload.code ?? response.status),
      payload.detail,
    )
  }
  return payload as T
}

const FALLBACK_TYPES = ['网站 / 官网', '小程序', '移动 App', 'AI 应用', '管理系统', '其他']

export async function fetchDepositConfig(options?: { signal?: AbortSignal }): Promise<DepositConfig> {
  try {
    const data = await request<DepositConfig & { ok: boolean }>(
      '/api/deposit/config',
      options?.signal ? { signal: options.signal } : undefined,
    )
    return {
      enabled: Boolean(data.enabled),
      amount: String(data.amount ?? '5.00'),
      subject: String(data.subject ?? '项目预定定金'),
      sandbox: Boolean(data.sandbox),
      mobile_method: data.mobile_method === 'wap' ? 'wap' : 'page',
      projectTypes: data.projectTypes?.length ? data.projectTypes : FALLBACK_TYPES,
      missing: data.missing ?? [],
    }
  } catch (error) {
    if (options?.signal?.aborted) throw error
    // 静态托管（无后端）时优雅降级，页面照常展示
    return {
      enabled: false,
      amount: '5.00',
      subject: '项目预定定金',
      sandbox: false,
      mobile_method: 'page',
      projectTypes: FALLBACK_TYPES,
      missing: [error instanceof Error ? error.message : '支付服务未连接'],
    }
  }
}

export function createDepositOrder(input: DepositInput) {
  return request<CreateOrderResult & { ok: boolean }>('/api/deposit/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function fetchDepositOrder(outTradeNo: string, options?: { signal?: AbortSignal }) {
  return request<{ ok: boolean; order: DepositOrder }>(
    `/api/deposit/orders/${encodeURIComponent(outTradeNo)}`,
    options?.signal ? { signal: options.signal } : undefined,
  )
}

export function syncDepositOrder(outTradeNo: string, options?: { signal?: AbortSignal }) {
  return request<{ ok: boolean; order: DepositOrder }>(
    `/api/deposit/orders/${encodeURIComponent(outTradeNo)}/sync`,
    { method: 'POST', ...(options?.signal ? { signal: options.signal } : {}) },
  )
}

/**
 * 把服务端返回的 alipay.trade.page.pay 参数拼成表单提交，
 * 浏览器随即跳转到支付宝收银台。
 */
export function submitAlipayForm(pay: AlipayPayRequest) {
  if (!isAllowedAlipayGateway(pay.gateway)) {
    throw new PayApiError('收银台跳转地址异常，请刷新页面重新下单', 'INVALID_GATEWAY')
  }
  const entries =
    pay.params && typeof pay.params === 'object' && !Array.isArray(pay.params)
      ? Object.entries(pay.params).filter(([, v]) => typeof v === 'string')
      : []
  if (entries.length === 0) {
    throw new PayApiError('收银台参数缺失，请回到首页重新下单', 'INVALID_PAY_PARAMS')
  }
  const form = document.createElement('form')
  form.method = 'POST'
  form.action = pay.gateway
  form.style.display = 'none'
  form.acceptCharset = 'utf-8'

  for (const [name, value] of entries) {
    const input = document.createElement('input')
    input.type = 'hidden'
    input.name = name
    input.value = value
    form.appendChild(input)
  }

  document.body.appendChild(form)
  form.submit()
  window.setTimeout(() => form.remove(), 0)
}

/* ----------------------------- 运营后台 ----------------------------- */

function adminInit(token: string, method = 'GET', body?: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { 'x-admin-token': token },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  }
}

export function fetchAdminOrders(token: string, status?: string, options?: { signal?: AbortSignal }) {
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  return request<{ ok: boolean; orders: AdminOrder[]; stats: AdminStats }>(
    `/api/admin/orders${query}`,
    adminInit(token, 'GET', undefined, options?.signal),
  )
}

export function adminSyncOrder(token: string, outTradeNo: string, options?: { signal?: AbortSignal }) {
  return request<{ ok: boolean; order: DepositOrder }>(
    `/api/admin/orders/${encodeURIComponent(outTradeNo)}/sync`,
    adminInit(token, 'POST', undefined, options?.signal),
  )
}

export function adminCloseOrder(token: string, outTradeNo: string, options?: { signal?: AbortSignal }) {
  return request<{ ok: boolean; order: DepositOrder }>(
    `/api/admin/orders/${encodeURIComponent(outTradeNo)}/close`,
    adminInit(token, 'POST', undefined, options?.signal),
  )
}

export function adminRefundOrder(
  token: string,
  outTradeNo: string,
  amount: string,
  reason: string,
  options?: { signal?: AbortSignal },
) {
  return request<{ ok: boolean; order: DepositOrder }>(
    `/api/admin/orders/${encodeURIComponent(outTradeNo)}/refund`,
    adminInit(token, 'POST', { amount, reason }, options?.signal),
  )
}

export function fetchBillUrl(token: string, date: string, type = 'trade', options?: { signal?: AbortSignal }) {
  return request<{ ok: boolean; bill_download_url: string }>(
    `/api/admin/bill?type=${encodeURIComponent(type)}&date=${encodeURIComponent(date)}`,
    adminInit(token, 'GET', undefined, options?.signal),
  )
}

export async function exportAdminOrdersCsv(
  token: string,
  status?: string,
  options?: { signal?: AbortSignal },
): Promise<{ blob: Blob; filename: string }> {
  const controller = new AbortController()
  const externalSignal = options?.signal
  const onExternalAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException('Request aborted', 'AbortError')
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  let response: Response
  try {
    response = await fetch(`/api/admin/orders/export${query}`, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'x-admin-token': token, accept: 'text/csv, application/json' },
    })
  } catch (err) {
    if (externalSignal?.aborted) {
      throw err instanceof Error ? err : new DOMException('Request aborted', 'AbortError')
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new PayApiError('导出请求超时，请稍后重试', 'TIMEOUT')
    }
    throw new PayApiError('支付服务暂时连不上，请稍后再试', 'NETWORK_ERROR')
  } finally {
    window.clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }

  if (!response.ok) {
    let payload: Record<string, unknown> = {}
    try {
      payload = (await response.json()) as Record<string, unknown>
    } catch {
      /* 非 JSON 错误体使用状态码兜底 */
    }
    throw new PayApiError(
      String(payload.message ?? `导出失败（${response.status}）`),
      String(payload.code ?? response.status),
      payload.detail,
    )
  }

  const disposition = response.headers.get('content-disposition') ?? ''
  const fileMatch = /filename="([^"]+)"/i.exec(disposition)
  const rawName = fileMatch?.[1]?.replace(/[^A-Za-z0-9._-]/g, '') || ''
  const filename = rawName && rawName.endsWith('.csv') ? rawName : 'sakimu-orders.csv'
  const blob = await response.blob()
  return { blob, filename }
}
