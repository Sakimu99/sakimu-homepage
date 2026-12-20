/**
 * 公共 HTTP 安全头与输入校验：Node（server/index.mjs）与 Cloudflare Pages Functions 共用。
 */
import { ApiError } from './errors.js'

export const MAX_JSON_BYTES = 64 * 1024
export const MAX_NOTIFY_BYTES = 1024 * 1024
export const MAX_ADMIN_TOKEN_BYTES = 256
export const DEFAULT_ADMIN_LIMIT = 100
export const MAX_ADMIN_LIMIT = 500

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001f\u007f]+/g
const TEXT_ENCODER = new TextEncoder()

export const API_SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'x-permitted-cross-domain-policies': 'none',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
})

export const PAGE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; form-action 'self' https://*.alipay.com https://*.alipaydev.com; base-uri 'self'; frame-ancestors 'none'; object-src 'none'"

export const PAGE_SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'x-permitted-cross-domain-policies': 'none',
  'content-security-policy': PAGE_CSP,
})

export function isNoIndexPagePath(pathname) {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/deposit/admin' ||
    pathname.startsWith('/deposit/admin/') ||
    pathname === '/deposit/result' ||
    pathname.startsWith('/deposit/result/') ||
    pathname === '/pay' ||
    pathname.startsWith('/pay/')
  )
}

/** 校验跳转查询参数中的订单号（非法/超长/含控制字符时返回空串，避免被反射进 302 Location） */
export function sanitizeOrderIdParam(raw) {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed || trimmed.length > 128 || CONTROL_CHAR_RE.test(trimmed)) return ''
  return trimmed
}

/**
 * 固定长度 SHA-256 摘要逐字节恒定时间比较，杜绝口令长度/前缀时序侧信道与超大请求头 DoS。
 */
export async function safeTokenEqual(actual, expected) {
  const aStr = String(actual ?? '')
  const bStr = String(expected ?? '')
  if (!aStr || !bStr || aStr.length > MAX_ADMIN_TOKEN_BYTES || bStr.length > MAX_ADMIN_TOKEN_BYTES) {
    return false
  }
  const [aDigest, bDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(aStr)),
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(bStr)),
  ])
  const a = new Uint8Array(aDigest)
  const b = new Uint8Array(bDigest)
  let mismatch = a.length ^ b.length
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return mismatch === 0
}

export function safeDecodeParam(raw, label = '订单号') {
  let decoded
  try {
    decoded = decodeURIComponent(String(raw ?? ''))
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', `${label}格式不正确`)
  }
  const trimmed = decoded.trim()
  if (!trimmed || trimmed.length > 128 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new ApiError(400, 'BAD_REQUEST', `${label}格式不正确`)
  }
  return trimmed
}

export function validatePathParam(raw, label = '订单号') {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed || trimmed.length > 128 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new ApiError(400, 'BAD_REQUEST', `${label}格式不正确`)
  }
  return trimmed
}

export function parseAdminLimit(rawLimit) {
  if (rawLimit === undefined || rawLimit === null || rawLimit === '') return DEFAULT_ADMIN_LIMIT
  const text = String(rawLimit)
  if (!/^\d+$/.test(text)) {
    throw new ApiError(400, 'BAD_REQUEST', 'limit 必须是正整数')
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ApiError(400, 'BAD_REQUEST', 'limit 必须是正整数')
  }
  return Math.min(value, MAX_ADMIN_LIMIT)
}

/** 强制 JSON 接口仅接受 application/json（空请求体除外），阻断 text/plain 简单跨站表单 CSRF */
export function assertJsonContentType(contentType, hasBody) {
  if (!hasBody) return
  const mime = String(contentType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase()
  if (mime !== 'application/json' && !mime.endsWith('+json')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', '请求体仅支持 application/json')
  }
}

/** 清理日志字符串：剔除换行与控制字符，避免日志伪造 */
export function sanitizeLogValue(value, maxLen = 160) {
  return String(value ?? '')
    .replace(CONTROL_CHAR_GLOBAL_RE, ' ')
    .slice(0, maxLen)
}
