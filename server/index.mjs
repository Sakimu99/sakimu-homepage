/**
 * 咲梦工作室官网 · 支付服务
 *
 *  本地开发：npm run dev:api      （Vite 会把 /api 代理到本服务）
 *  生产部署：npm run build && npm run start   （同源同时托管 dist 静态站 + /api）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { config as defaultConfig, alipayReady as defaultAlipayReady, missingAlipayFields } from './config.mjs'
import { ApiError } from '../shared/errors.js'
import * as defaultService from './service.mjs'
import { parseNotifyBody } from '../shared/alipay-core.js'
import {
  API_SECURITY_HEADERS,
  MAX_ADMIN_LIMIT,
  MAX_JSON_BYTES,
  MAX_NOTIFY_BYTES,
  PAGE_SECURITY_HEADERS,
  assertJsonContentType,
  isNoIndexPagePath,
  parseAdminLimit,
  sanitizeLogValue,
  sanitizeOrderIdParam,
  validatePathParam,
} from '../shared/http-security.js'

const MAX_RATE_LIMIT_BUCKETS = 4096

function applyHeaders(res, headers) {
  for (const [key, value] of Object.entries(headers)) {
    res.setHeader(key, value)
  }
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.length > 0) return forwarded.split(',')[0].trim()
  return req.socket.remoteAddress ?? 'unknown'
}

function createRateLimiter({ limit, windowMs }) {
  const buckets = new Map()
  return (req, res, next) => {
    const key = `${req.path}|${clientIp(req)}`
    const now = Date.now()
    const hits = (buckets.get(key) ?? []).filter((time) => now - time < windowMs)
    if (hits.length >= limit) {
      return res.status(429).json({ ok: false, code: 'RATE_LIMITED', message: '操作太频繁，请稍后再试' })
    }
    hits.push(now)
    buckets.delete(key)
    buckets.set(key, hits)

    // 控制内存上限：定期清理过期记录并淘汰最老条目
    if (buckets.size > MAX_RATE_LIMIT_BUCKETS) {
      for (const [entryKey, times] of buckets) {
        if (times.length === 0 || now - times[times.length - 1] >= windowMs) {
          buckets.delete(entryKey)
        }
        if (buckets.size <= MAX_RATE_LIMIT_BUCKETS) break
      }
      while (buckets.size > MAX_RATE_LIMIT_BUCKETS) {
        const oldest = buckets.keys().next().value
        if (oldest === undefined) break
        buckets.delete(oldest)
      }
    }
    next()
  }
}

function methodNotAllowed(allow) {
  return (req, res) => {
    res.setHeader('allow', allow)
    res.status(405).json({ ok: false, code: 'METHOD_NOT_ALLOWED', message: `仅支持 ${allow}` })
  }
}

function textMethodNotAllowed(allow) {
  return (req, res) => {
    res.setHeader('allow', allow)
    res.status(405).type('text/plain; charset=utf-8').send('method not allowed')
  }
}

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next)

function requireJsonContentType(req, _res, next) {
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    const declaredLen = Number(req.headers['content-length'])
    const hasBody =
      (Number.isFinite(declaredLen) && declaredLen > 0) || Boolean(req.headers['transfer-encoding'])
    try {
      assertJsonContentType(req.headers['content-type'], hasBody)
    } catch (error) {
      return next(error)
    }
  }
  next()
}

function requireJsonObject(req, _res, next) {
  if (req.body !== undefined && req.body !== null && (typeof req.body !== 'object' || Array.isArray(req.body))) {
    return next(new ApiError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象'))
  }
  next()
}

export function createApp({
  config = defaultConfig,
  service = defaultService,
  alipayReady = defaultAlipayReady,
  enableRequestLog = true,
} = {}) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', true)

  // 所有 /api/* 响应统一附加安全响应头（与 CF Pages Functions 保持一致）
  app.use('/api', (_req, res, next) => {
    applyHeaders(res, API_SECURITY_HEADERS)
    next()
  })

  if (enableRequestLog) {
    app.use((req, res, next) => {
      const started = Date.now()
      res.on('finish', () => {
        if (!req.path.startsWith('/api/')) return
        console.log(
          `[${new Date().toISOString()}] ${req.method} ${sanitizeLogValue(req.path, 160)} -> ${res.statusCode} (${Date.now() - started}ms)`,
        )
      })
      next()
    })
  }

  /* ------------------------------------------------------------------ */
  /* 支付宝异步通知 / 同步跳转                                            */
  /* 注意：异步通知必须先拿到原始字节再按 charset 解码，不能先用 JSON 解析器 */
  /* ------------------------------------------------------------------ */

  app
    .route('/api/alipay/notify')
    .post(
      express.raw({ type: () => true, limit: MAX_NOTIFY_BYTES }),
      asyncRoute(async (req, res) => {
        const { params, charset } = parseNotifyBody(req.body, req.get('content-type') || '')
        try {
          const result = await service.handleNotify(params)
          if (!result.ok) {
            console.warn(`[notify] 拒绝：${sanitizeLogValue(result.reason, 32)} ${sanitizeLogValue(result.message, 120)}`, {
              out_trade_no: sanitizeLogValue(params.out_trade_no, 64),
              trade_status: sanitizeLogValue(params.trade_status, 32),
              charset: sanitizeLogValue(charset, 16),
            })
            // 返回 failure，支付宝会按策略重试
            return res.status(200).type('text/plain; charset=utf-8').send('failure')
          }
          console.log(
            `[notify] 处理成功 ${sanitizeLogValue(params.out_trade_no, 64)} ${sanitizeLogValue(params.trade_status, 32)}`,
          )
          return res.status(200).type('text/plain; charset=utf-8').send('success')
        } catch (error) {
          console.error('[notify] 处理异常', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
          return res.status(200).type('text/plain; charset=utf-8').send('failure')
        }
      }),
    )
    .all(textMethodNotAllowed('POST'))

  app
    .route('/api/alipay/return')
    .get(
      asyncRoute(async (req, res) => {
        const params = { ...req.query }
        const outTradeNo = sanitizeOrderIdParam(typeof params.out_trade_no === 'string' ? params.out_trade_no : '')
        const target = new URL(`${config.baseUrl}/deposit/result`)

        if (outTradeNo) {
          target.searchParams.set('out_trade_no', outTradeNo)
          // 同步跳转不可作为支付成功依据，这里主动查一次交易状态
          if (alipayReady) {
            try {
              const { order } = await service.syncOrder(outTradeNo)
              target.searchParams.set('status', order.status)
            } catch (error) {
              console.warn('[return] 主动查询失败：', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
            }
          }
        } else {
          target.searchParams.set('status', 'UNKNOWN')
        }

        return res.redirect(302, target.toString())
      }),
    )
    .all(methodNotAllowed('GET'))

  /* ------------------------------------------------------------------ */
  /* 前端接口                                                            */
  /* ------------------------------------------------------------------ */

  app.use('/api', requireJsonContentType, express.json({ limit: MAX_JSON_BYTES, strict: false }), requireJsonObject)

  const orderCreateLimiter = createRateLimiter({ limit: 10, windowMs: 60_000 })
  const orderSyncLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 })

  app
    .route('/api/health')
    .get((_req, res) => {
      res.json({
        ok: true,
        alipay_ready: alipayReady,
        env: config.alipay.env,
        deposit_amount: config.deposit.amount,
        time: new Date().toISOString(),
      })
    })
    .head((_req, res) => {
      res.type('application/json; charset=utf-8').status(200).end()
    })
    .all(methodNotAllowed('GET, HEAD'))

  app
    .route('/api/deposit/config')
    .get((_req, res) => {
      res.json({ ok: true, ...service.depositConfig() })
    })
    .all(methodNotAllowed('GET'))

  app
    .route('/api/deposit/orders')
    .post(
      orderCreateLimiter,
      asyncRoute(async (req, res) => {
        const result = await service.createDepositOrder(req.body, {
          userAgent: req.get('user-agent') ?? '',
        })
        res.status(201).json({ ok: true, ...result })
      }),
    )
    .all(methodNotAllowed('POST'))

  app
    .route('/api/deposit/orders/:outTradeNo')
    .get(
      asyncRoute(async (req, res) => {
        const outTradeNo = validatePathParam(req.params.outTradeNo, '订单号')
        const order = await service.findPublicOrder(outTradeNo)
        res.json({ ok: true, order })
      }),
    )
    .all(methodNotAllowed('GET'))

  // 用户手动刷新（或前端轮询兜底）：主动向支付宝查询一次，不依赖异步通知
  app
    .route('/api/deposit/orders/:outTradeNo/sync')
    .post(
      orderSyncLimiter,
      asyncRoute(async (req, res) => {
        const outTradeNo = validatePathParam(req.params.outTradeNo, '订单号')
        const { order } = await service.syncOrder(outTradeNo)
        res.json({ ok: true, order })
      }),
    )
    .all(methodNotAllowed('POST'))

  /* ------------------------------------------------------------------ */
  /* 运营后台接口（x-admin-token）                                        */
  /* ------------------------------------------------------------------ */

  async function adminGuard(req, _res, next) {
    try {
      await service.requireAdmin(req.get('x-admin-token'))
      next()
    } catch (error) {
      next(error)
    }
  }

  app.use('/api/admin', adminGuard)

  app
    .route('/api/admin/orders')
    .get(
      asyncRoute(async (req, res) => {
        const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined
        const limit = parseAdminLimit(typeof req.query.limit === 'string' ? req.query.limit : undefined)
        res.json({ ok: true, ...(await service.adminOrders({ status, limit })) })
      }),
    )
    .all(methodNotAllowed('GET'))

  app
    .route('/api/admin/orders/export')
    .get(
      asyncRoute(async (req, res) => {
        const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined
        const hasLimit = typeof req.query.limit === 'string' && req.query.limit !== ''
        const limit = hasLimit ? parseAdminLimit(req.query.limit) : MAX_ADMIN_LIMIT
        const { csv, filename } = await service.exportAdminOrdersCsv({ status, limit })
        res.setHeader('content-type', 'text/csv; charset=utf-8')
        res.setHeader('content-disposition', `attachment; filename="${filename}"`)
        res.status(200).send(csv)
      }),
    )
    .all(methodNotAllowed('GET'))

  app
    .route('/api/admin/orders/:outTradeNo/sync')
    .post(
      asyncRoute(async (req, res) => {
        const outTradeNo = validatePathParam(req.params.outTradeNo, '订单号')
        res.json({ ok: true, ...(await service.syncOrder(outTradeNo)) })
      }),
    )
    .all(methodNotAllowed('POST'))

  app
    .route('/api/admin/orders/:outTradeNo/close')
    .post(
      asyncRoute(async (req, res) => {
        const outTradeNo = validatePathParam(req.params.outTradeNo, '订单号')
        res.json({ ok: true, order: await service.closeOrder(outTradeNo) })
      }),
    )
    .all(methodNotAllowed('POST'))

  app
    .route('/api/admin/orders/:outTradeNo/refund')
    .post(
      asyncRoute(async (req, res) => {
        const outTradeNo = validatePathParam(req.params.outTradeNo, '订单号')
        const result = await service.refundOrder(outTradeNo, {
          amount: req.body?.amount,
          reason: req.body?.reason,
        })
        res.json({ ok: true, ...result })
      }),
    )
    .all(methodNotAllowed('POST'))

  app
    .route('/api/admin/refund-query')
    .get(
      asyncRoute(async (req, res) => {
        const outTradeNo = String(req.query.out_trade_no ?? '')
        const outRequestNo = String(req.query.out_request_no ?? '')
        res.json({ ok: true, refund: await service.queryRefund(outTradeNo, outRequestNo) })
      }),
    )
    .all(methodNotAllowed('GET'))

  app
    .route('/api/admin/bill')
    .get(
      asyncRoute(async (req, res) => {
        const billType = String(req.query.type ?? 'trade')
        const billDate = String(req.query.date ?? '')
        res.json({ ok: true, ...(await service.billDownloadUrl({ billType, billDate })) })
      }),
    )
    .all(methodNotAllowed('GET'))

  app.all('/api/*', (req, res) => {
    res.status(404).json({ ok: false, code: 'NOT_FOUND', message: `接口不存在：${sanitizeLogValue(req.path, 160)}` })
  })

  /* ------------------------------------------------------------------ */
  /* 静态站点 + SPA 路由                                                  */
  /* ------------------------------------------------------------------ */

  const hasDist = fs.existsSync(path.join(config.publicDir, 'index.html'))

  app.use((req, res, next) => {
    applyHeaders(res, PAGE_SECURITY_HEADERS)
    if (isNoIndexPagePath(req.path)) {
      res.setHeader('x-robots-tag', 'noindex, nofollow')
      res.setHeader('cache-control', 'no-store')
    }
    next()
  })

  if (hasDist) {
    app.use(
      express.static(config.publicDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          const normalized = filePath.replace(/\\/g, '/')
          if (normalized.endsWith('.html')) {
            res.setHeader('cache-control', 'no-cache')
          } else if (normalized.includes('/assets/')) {
            res.setHeader('cache-control', 'public, max-age=31536000, immutable')
          }
        },
      }),
    )
  }

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    if (!hasDist) {
      return res
        .status(503)
        .type('html')
        .send('<h1>前端尚未构建</h1><p>请先执行 <code>npm run build</code>，或使用 <code>npm run dev</code> 启动开发服务器。</p>')
    }
    if (!isNoIndexPagePath(req.path)) {
      res.setHeader('cache-control', 'no-cache')
    }
    res.sendFile(path.join(config.publicDir, 'index.html'))
  })

  app.use((_req, res) => {
    res.setHeader('allow', 'GET, HEAD')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-robots-tag', 'noindex, nofollow')
    res.status(405).type('text/plain; charset=utf-8').send('Method Not Allowed')
  })

  /* ------------------------------------------------------------------ */
  /* 错误处理                                                            */
  /* ------------------------------------------------------------------ */

  app.use((error, req, res, _next) => {
    if (req.path.startsWith('/api/')) {
      applyHeaders(res, API_SECURITY_HEADERS)
    }
    if (error instanceof ApiError) {
      return res.status(error.status).json({
        ok: false,
        code: error.code,
        message: error.message,
        detail: error.detail,
      })
    }
    if (error?.type === 'entity.too.large' || error?.status === 413) {
      return res.status(413).json({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: '请求体超过大小限制',
      })
    }
    if (error?.type === 'entity.parse.failed' || error instanceof URIError || error?.status === 400) {
      return res.status(400).json({
        ok: false,
        code: 'BAD_REQUEST',
        message: '请求格式不正确',
      })
    }
    console.error('[error]', sanitizeLogValue(error?.message ?? 'unknown_error', 200))
    res.status(500).json({ ok: false, code: 'INTERNAL_ERROR', message: '服务器开小差了，请稍后再试' })
  })

  return { app, hasDist }
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMainModule) {
  const { app, hasDist } = createApp()
  const server = app.listen(defaultConfig.port, () => {
    const lines = [
      '',
      '  咲梦工作室 · 支付服务已启动',
      `  地址        http://127.0.0.1:${defaultConfig.port}`,
      `  对外基址    ${defaultConfig.baseUrl}`,
      `  支付宝环境  ${defaultConfig.alipay.env}  ${defaultConfig.alipay.gateway}`,
      `  定金金额    ¥${defaultConfig.deposit.amount}`,
      `  通知地址    ${defaultConfig.alipay.notifyUrl}`,
      `  跳转地址    ${defaultConfig.alipay.returnUrl}`,
      `  静态目录    ${hasDist ? defaultConfig.publicDir : '（未构建，请运行 npm run build）'}`,
      `  后台口令    ${defaultConfig.adminToken ? '已启用 /deposit/admin' : '未启用（设置 ADMIN_TOKEN 后可用）'}`,
    ]
    if (!defaultAlipayReady) {
      lines.push(`  ⚠ 支付宝未配置完整，缺少：${missingAlipayFields().join(', ')}`)
      lines.push('    支付入口会提示「暂未开通」，其余页面正常可用。')
    }
    lines.push('')
    console.log(lines.join('\n'))
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000
}
