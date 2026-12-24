/**
 * Cloudflare Pages Functions：/api/*
 * 与 Node 服务共用 shared/ 下的签名逻辑与业务流程，差异只在「配置来源」和「存储实现」。
 */
import { buildAlipayConfig } from '../../shared/config.js'
import { createKvStore } from '../../shared/store-kv.js'
import { createService } from '../../shared/service.js'
import { ApiError } from '../../shared/errors.js'
import { parseNotifyBody } from '../../shared/alipay-core.js'
import {
  API_SECURITY_HEADERS,
  MAX_ADMIN_LIMIT,
  MAX_JSON_BYTES,
  MAX_NOTIFY_BYTES,
  assertJsonContentType,
  parseAdminLimit,
  safeDecodeParam,
  sanitizeLogValue,
  sanitizeOrderIdParam,
} from '../../shared/http-security.js'

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...API_SECURITY_HEADERS,
      ...extraHeaders,
    },
  })
}

function textResponse(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      ...API_SECURITY_HEADERS,
      ...extraHeaders,
    },
  })
}

function methodNotAllowed(allow) {
  return json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: `仅支持 ${allow}` }, 405, {
    allow,
  })
}

function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown'
}

/**
 * 按字节上限安全读取请求体：同时校验 Content-Length 与流式实际字节数，防止超大包打爆内存。
 */
async function readBoundedBytes(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `请求体超过大小限制（最大 ${maxBytes} 字节）`)
  }

  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `请求体超过大小限制（最大 ${maxBytes} 字节）`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

async function readJson(request) {
  const bytes = await readBoundedBytes(request, MAX_JSON_BYTES)
  if (bytes.byteLength === 0) return {}
  assertJsonContentType(request.headers.get('content-type'), true)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', '请求体不是合法 UTF-8 编码')
  }
  try {
    const parsed = JSON.parse(text)
    if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) {
      throw new ApiError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象')
    }
    return parsed ?? {}
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(400, 'BAD_REQUEST', '请求体不是合法 JSON')
  }
}

export async function onRequest(context) {
  const { request, env } = context
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '') || '/api'
  const method = request.method.toUpperCase()

  const config = buildAlipayConfig(env)
  const store = createKvStore(env.ORDERS)
  const service = createService({ config, store })

  try {
    /* ---------------- 支付宝回调 ---------------- */
    if (path === '/api/alipay/notify') {
      if (method !== 'POST') return textResponse('method not allowed', 405, { allow: 'POST' })
      const bytes = await readBoundedBytes(request, MAX_NOTIFY_BYTES)
      const { params, charset } = parseNotifyBody(bytes.buffer, request.headers.get('content-type') || '')
      try {
        const result = await service.handleNotify(params)
        if (!result.ok) {
          console.warn(
            `[notify] rejected: ${sanitizeLogValue(result.reason, 32)} ${sanitizeLogValue(result.message, 120)} out_trade_no=${sanitizeLogValue(params.out_trade_no, 64)} trade_status=${sanitizeLogValue(params.trade_status, 32)} charset=${sanitizeLogValue(charset, 16)}`,
          )
          return textResponse('failure', 200)
        }
        console.log(
          `[notify] ok ${sanitizeLogValue(params.out_trade_no, 64)} ${sanitizeLogValue(params.trade_status, 32)} ip=${sanitizeLogValue(clientIp(request), 64)}`,
        )
        return textResponse('success', 200)
      } catch (error) {
        console.error('[notify] error', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
        return textResponse('failure', 200)
      }
    }

    if (path === '/api/alipay/return') {
      if (method !== 'GET') return methodNotAllowed('GET')
      const outTradeNo = sanitizeOrderIdParam(url.searchParams.get('out_trade_no'))
      const target = new URL(`${config.baseUrl}/deposit/result`)
      if (outTradeNo) {
        target.searchParams.set('out_trade_no', outTradeNo)
        try {
          const { order } = await service.syncOrder(outTradeNo)
          target.searchParams.set('status', order.status)
        } catch (error) {
          console.warn('[return] 主动查询失败：', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
        }
      } else {
        target.searchParams.set('status', 'UNKNOWN')
      }
      return new Response(null, {
        status: 302,
        headers: {
          location: target.toString(),
          ...API_SECURITY_HEADERS,
        },
      })
    }

    /* ---------------- 前端接口 ---------------- */
    if (path === '/api/health') {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed('GET, HEAD')
      const payload = {
        ok: true,
        alipay_ready: service.alipayReady,
        env: config.alipay.env,
        deposit_amount: config.deposit.amount,
        runtime: 'cloudflare-pages',
        time: new Date().toISOString(),
      }
      return method === 'HEAD'
        ? new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', ...API_SECURITY_HEADERS } })
        : json(payload)
    }

    if (path === '/api/deposit/config') {
      if (method !== 'GET') return methodNotAllowed('GET')
      return json({ ok: true, ...service.depositConfig() })
    }

    if (path === '/api/deposit/orders') {
      if (method !== 'POST') return methodNotAllowed('POST')
      const body = await readJson(request)
      const result = await service.createDepositOrder(body, {
        userAgent: request.headers.get('user-agent') || '',
      })
      return json({ ok: true, ...result }, 201)
    }

    const orderMatch = /^\/api\/deposit\/orders\/([^/]+)(\/sync)?$/.exec(path)
    if (orderMatch) {
      const outTradeNo = safeDecodeParam(orderMatch[1], '订单号')
      if (orderMatch[2]) {
        if (method !== 'POST') return methodNotAllowed('POST')
        const { order } = await service.syncOrder(outTradeNo)
        return json({ ok: true, order })
      }
      if (method !== 'GET') return methodNotAllowed('GET')
      const order = await service.findPublicOrder(outTradeNo)
      return json({ ok: true, order })
    }

    /* ---------------- 运营后台 ---------------- */
    if (path.startsWith('/api/admin/')) {
      await service.requireAdmin(request.headers.get('x-admin-token'))

      if (path === '/api/admin/orders') {
        if (method !== 'GET') return methodNotAllowed('GET')
        const status = url.searchParams.get('status') || undefined
        const limit = parseAdminLimit(url.searchParams.get('limit'))
        return json({ ok: true, ...(await service.adminOrders({ status, limit })) })
      }

      if (path === '/api/admin/orders/export') {
        if (method !== 'GET') return methodNotAllowed('GET')
        const status = url.searchParams.get('status') || undefined
        const rawLimit = url.searchParams.get('limit')
        const limit = rawLimit !== null && rawLimit !== '' ? parseAdminLimit(rawLimit) : MAX_ADMIN_LIMIT
        const { csv, filename } = await service.exportAdminOrdersCsv({ status, limit })
        return new Response(csv, {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="${filename}"`,
            ...API_SECURITY_HEADERS,
          },
        })
      }

      const adminOrder = /^\/api\/admin\/orders\/([^/]+)\/(sync|close|refund)$/.exec(path)
      if (adminOrder) {
        if (method !== 'POST') return methodNotAllowed('POST')
        const outTradeNo = safeDecodeParam(adminOrder[1], '订单号')
        const action = adminOrder[2]
        if (action === 'sync') {
          return json({ ok: true, ...(await service.syncOrder(outTradeNo)) })
        }
        if (action === 'close') {
          return json({ ok: true, order: await service.closeOrder(outTradeNo) })
        }
        const body = await readJson(request)
        return json({ ok: true, ...(await service.refundOrder(outTradeNo, body)) })
      }

      if (path === '/api/admin/refund-query') {
        if (method !== 'GET') return methodNotAllowed('GET')
        const outTradeNo = url.searchParams.get('out_trade_no') || ''
        const outRequestNo = url.searchParams.get('out_request_no') || ''
        return json({ ok: true, refund: await service.queryRefund(outTradeNo, outRequestNo) })
      }

      if (path === '/api/admin/bill') {
        if (method !== 'GET') return methodNotAllowed('GET')
        const billType = url.searchParams.get('type') || 'trade'
        const billDate = url.searchParams.get('date') || ''
        return json({ ok: true, ...(await service.billDownloadUrl({ billType, billDate })) })
      }
    }

    return json({ ok: false, code: 'NOT_FOUND', message: '接口不存在' }, 404)
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ ok: false, code: error.code, message: error.message, detail: error.detail }, error.status)
    }
    console.error('[api] unhandled', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
    return json({ ok: false, code: 'INTERNAL_ERROR', message: '服务器开小差了，请稍后再试' }, 500)
  }
}
