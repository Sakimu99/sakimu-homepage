/**
 * 支付宝电脑网站支付核心：只用 WebCrypto + fetch，Node 与 Cloudflare Workers 共用。
 *
 * 签名规则（与官方 SDK 一致）：
 *  - 请求签名：剔除 sign、剔除空值，按 key ASCII 升序拼 `k=v&k=v`，sign_type 参与
 *  - 通知验签：再额外剔除 sign_type
 *  - 私钥允许 PKCS8 / PKCS1，公钥允许 SPKI / PKCS1，Base64 或 PEM 均可
 */
import { AlipayError } from './errors.js'

const SIGN_HASH = { RSA2: 'SHA-256', RSA: 'SHA-1' }
export const MAX_GATEWAY_RESPONSE_BYTES = 1024 * 1024
const FORBIDDEN_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')
const latin1Decoder = new TextDecoder('latin1')

async function readBoundedResponseText(response, maxBytes = MAX_GATEWAY_RESPONSE_BYTES) {
  const declared = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AlipayError('RESPONSE_TOO_LARGE', '支付宝网关响应体超过大小限制')
  }
  const reader = response.body?.getReader?.()
  if (!reader) {
    const text = await response.text()
    if (encoder.encode(text).byteLength > maxBytes) {
      throw new AlipayError('RESPONSE_TOO_LARGE', '支付宝网关响应体超过大小限制')
    }
    return text
  }
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new AlipayError('RESPONSE_TOO_LARGE', '支付宝网关响应体超过大小限制')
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
  return decoder.decode(combined)
}

/* ------------------------------ 编码工具 ------------------------------ */

export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  return base64ToBytes(body)
}

/** 把单行 Base64 / PEM / 带 \n 转义的密钥统一成 DER */
function rawToDerCandidates(raw) {
  const text = String(raw ?? '').trim().replace(/\\n/g, '\n')
  const out = []
  if (text.includes('-----BEGIN')) {
    try {
      out.push(pemToDer(text))
    } catch {
      /* 留给后续统一抛密钥格式错误 */
    }
    return out
  }
  const body = text.replace(/\s+/g, '')
  if (body) {
    try {
      out.push(base64ToBytes(body))
    } catch {
      /* 留给后续统一抛密钥格式错误 */
    }
  }
  return out
}

/* ------------------------------ 时间戳 ------------------------------ */

/** 支付宝要求 timestamp 为北京时间 yyyy-MM-dd HH:mm:ss */
export function beijingTimestamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type) => parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`
}

/* ------------------------------ 密钥 ------------------------------ */

const MAX_KEY_CACHE_SIZE = 16
const keyCache = new Map()

function rememberKey(cacheKey, key) {
  if (keyCache.size >= MAX_KEY_CACHE_SIZE) {
    const oldest = keyCache.keys().next().value
    if (oldest !== undefined) keyCache.delete(oldest)
  }
  keyCache.set(cacheKey, key)
}

async function loadKey(raw, { privateKey }, signType) {
  const hash = SIGN_HASH[signType] ?? SIGN_HASH.RSA2
  const cacheKey = `${privateKey ? 'priv' : 'pub'}|${hash}|${raw}`
  const cached = keyCache.get(cacheKey)
  if (cached) return cached

  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash }
  let lastError
  for (const der of rawToDerCandidates(raw, { privateKey })) {
    try {
      const key = privateKey
        ? await crypto.subtle.importKey('pkcs8', der, algorithm, false, ['sign'])
        : await crypto.subtle.importKey('spki', der, algorithm, false, ['verify'])
      rememberKey(cacheKey, key)
      return key
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(
    `${privateKey ? 'ALIPAY_PRIVATE_KEY' : 'ALIPAY_PUBLIC_KEY'} 解析失败：${lastError?.message ?? '格式不支持'}`,
  )
}

/* ------------------------------ 签名 / 验签 ------------------------------ */

export function buildSignContent(params, { excludeSignType = false } = {}) {
  return Object.keys(params)
    .filter((key) => key !== 'sign')
    .filter((key) => !(excludeSignType && key === 'sign_type'))
    .filter((key) => {
      const value = params[key]
      return value !== undefined && value !== null && String(value) !== ''
    })
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&')
}

export async function signParams(params, cfg, { excludeSignType = false } = {}) {
  const signType = cfg.signType ?? 'RSA2'
  const key = await loadKey(cfg.privateKey, { privateKey: true }, signType)
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    encoder.encode(buildSignContent(params, { excludeSignType })),
  )
  return bytesToBase64(new Uint8Array(signature))
}

export async function verifyParams(params, cfg) {
  const signature = params?.sign
  if (!signature) return false
  const signType = String(params.sign_type || cfg.signType || 'RSA2').toUpperCase()
  try {
    const key = await loadKey(cfg.alipayPublicKey, { privateKey: false }, signType)
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      base64ToBytes(signature),
      encoder.encode(buildSignContent(params, { excludeSignType: true })),
    )
  } catch {
    return false
  }
}

/* ------------------------------ 请求组装 ------------------------------ */

/**
 * 两种收银台：
 *  - page：电脑网站支付 alipay.trade.page.pay / FAST_INSTANT_TRADE_PAY
 *  - wap ：手机网站支付 alipay.trade.wap.pay  / QUICK_WAP_WAY（需签约「手机网站支付」）
 * 签名规则完全一致，只有 method 与 product_code 不同。
 */
export const PAY_METHODS = {
  page: { method: 'alipay.trade.page.pay', productCode: 'FAST_INSTANT_TRADE_PAY' },
  wap: { method: 'alipay.trade.wap.pay', productCode: 'QUICK_WAP_WAY' },
}

export function publicParams(method, cfg) {
  return {
    app_id: cfg.appId,
    method,
    format: 'JSON',
    charset: 'utf-8',
    sign_type: cfg.signType ?? 'RSA2',
    timestamp: beijingTimestamp(),
    version: '1.0',
  }
}

/**
 * 生成收银台请求参数（page / wap 通用）。
 * 返回 gateway + params，由浏览器拼表单提交。
 */
export async function buildPayForm({
  cfg,
  outTradeNo,
  totalAmount,
  subject,
  body,
  timeoutExpress,
  payMethod = 'page',
  quitUrl,
}) {
  const spec = PAY_METHODS[payMethod] ?? PAY_METHODS.page
  const bizContent = {
    out_trade_no: outTradeNo,
    total_amount: totalAmount,
    subject,
    product_code: spec.productCode,
  }
  if (body) bizContent.body = body
  if (timeoutExpress) bizContent.timeout_express = timeoutExpress

  const params = publicParams(spec.method, cfg)
  params.notify_url = cfg.notifyUrl
  params.return_url = cfg.returnUrl
  // 手机网站支付支持 quit_url：用户在 H5 收银台点「返回」时回到我们的结果页
  if (payMethod === 'wap' && quitUrl) params.quit_url = quitUrl
  params.biz_content = JSON.stringify(bizContent)
  params.sign = await signParams(params, cfg)

  return { gateway: `${cfg.gateway}?charset=utf-8`, params, payMethod, method: spec.method }
}

/** 兼容旧调用：等价于 buildPayForm({ payMethod: 'page' }) */
export function buildPagePay(options) {
  return buildPayForm({ ...options, payMethod: 'page' })
}

/** 移动端 UA 判定（够用即可，避免过度细分） */
export function isMobileUserAgent(userAgent = '') {
  return /Android|iPhone|iPad|iPod|Windows Phone|Mobile|HarmonyOS|MicroMessenger/i.test(String(userAgent))
}

/** 网关类接口（form POST + JSON 响应）；code 非 10000 抛 AlipayError */
export async function execute({ cfg, method, bizContent = {}, timeoutMs = 15000, fetchImpl = fetch }) {
  const params = publicParams(method, cfg)
  if (bizContent && Object.keys(bizContent).length > 0) {
    params.biz_content = JSON.stringify(bizContent)
  }
  params.sign = await signParams(params, cfg)

  const form = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) form.append(key, value)

  let response
  try {
    response = await fetchImpl(cfg.gateway, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: form.toString(),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new AlipayError('TIMEOUT', `调用 ${method} 超时`)
    }
    throw new AlipayError('NETWORK_ERROR', `调用 ${method} 失败：${error.message}`)
  }

  if (!response.ok) {
    throw new AlipayError('HTTP_ERROR', `支付宝网关 HTTP ${response.status}`)
  }

  const text = await readBoundedResponseText(response)
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new AlipayError('BAD_RESPONSE', '支付宝返回非 JSON 响应')
  }

  const nodeKey = `${method.replace(/\./g, '_')}_response`
  const node = payload[nodeKey]
  if (!node) {
    const gatewayError = payload.error_response
    throw new AlipayError(
      gatewayError?.code ?? 'NO_RESPONSE_NODE',
      gatewayError?.sub_msg ?? gatewayError?.msg ?? `支付宝响应缺少 ${nodeKey}`,
      gatewayError,
    )
  }
  if (node.code !== '10000') {
    throw new AlipayError(node.sub_code || node.code, node.sub_msg || node.msg, node)
  }
  return node
}

/* ------------------------------ 报文解析 ------------------------------ */

function decodePercentBytes(rawPart, charsetDecoder) {
  const plusAsSpace = rawPart.replace(/\+/g, ' ')
  const out = []
  for (let i = 0; i < plusAsSpace.length; i += 1) {
    if (plusAsSpace[i] === '%' && i + 2 < plusAsSpace.length) {
      const hex = plusAsSpace.slice(i + 1, i + 3)
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(Number.parseInt(hex, 16))
        i += 2
        continue
      }
    }
    out.push(plusAsSpace.charCodeAt(i) & 0xff)
  }
  return charsetDecoder.decode(new Uint8Array(out))
}

/**
 * 解析异步通知 / 同步跳转报文。
 * 按报文声明的 charset 解码（支付宝可能回 GBK），否则验签会假失败。
 */
export function parseNotifyBody(body, contentType = '') {
  let bytes
  if (body instanceof Uint8Array) bytes = body
  else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body)
  else bytes = encoder.encode(String(body ?? ''))

  const ascii = latin1Decoder.decode(bytes)
  const declared =
    /(?:^|&)charset=([A-Za-z0-9_-]+)/.exec(ascii)?.[1]?.toLowerCase() ||
    /charset=([A-Za-z0-9_-]+)/i.exec(contentType)?.[1]?.toLowerCase() ||
    'utf-8'

  let charsetDecoder
  try {
    charsetDecoder = new TextDecoder(declared)
  } catch {
    charsetDecoder = decoder
  }

  const params = Object.create(null)
  if (declared === 'utf-8' || declared === 'utf8') {
    for (const [key, value] of new URLSearchParams(charsetDecoder.decode(bytes))) {
      if (!FORBIDDEN_PARAM_KEYS.has(key)) params[key] = value
    }
    return { params, charset: declared }
  }

  // 非 UTF-8（如 GBK）时需先还原 %XX 原始字节再按目标字符集解码
  for (const pair of ascii.split('&')) {
    if (!pair) continue
    const eq = pair.indexOf('=')
    const rawKey = eq === -1 ? pair : pair.slice(0, eq)
    const rawVal = eq === -1 ? '' : pair.slice(eq + 1)
    const key = decodePercentBytes(rawKey, charsetDecoder)
    if (FORBIDDEN_PARAM_KEYS.has(key)) continue
    const val = decodePercentBytes(rawVal, charsetDecoder)
    params[key] = val
  }
  return { params, charset: declared }
}

/* ------------------------------ 接口封装 ------------------------------ */

export const tradeQuery = (cfg, outTradeNo) =>
  execute({ cfg, method: 'alipay.trade.query', bizContent: { out_trade_no: outTradeNo } })

export const tradeClose = (cfg, outTradeNo) =>
  execute({ cfg, method: 'alipay.trade.close', bizContent: { out_trade_no: outTradeNo } })

export function tradeRefund(cfg, { outTradeNo, refundAmount, outRequestNo, refundReason }) {
  const biz = { out_trade_no: outTradeNo, refund_amount: refundAmount }
  if (outRequestNo) biz.out_request_no = outRequestNo
  if (refundReason) biz.refund_reason = refundReason
  return execute({ cfg, method: 'alipay.trade.refund', bizContent: biz })
}

export function refundQuery(cfg, { outTradeNo, outRequestNo }) {
  return execute({
    cfg,
    method: 'alipay.trade.fastpay.refund.query',
    bizContent: { out_trade_no: outTradeNo, out_request_no: outRequestNo },
  })
}

export function billDownloadUrl(cfg, { billType = 'trade', billDate }) {
  return execute({
    cfg,
    method: 'alipay.data.dataservice.bill.downloadurl.query',
    bizContent: { bill_type: billType, bill_date: billDate },
  })
}
