/**
 * 公共 HTTP 安全头与输入校验：Node（server/index.mjs）与 Cloudflare Pages Functions 共用。
 */
import { ApiError } from './errors.js'

export const MAX_JSON_BYTES = 64 * 1024
export const MAX_NOTIFY_BYTES = 1024 * 1024
export const DEFAULT_ADMIN_LIMIT = 100
export const MAX_ADMIN_LIMIT = 500

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001f\u007f]+/g

export const API_SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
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
    pathname === '/deposit/admin' ||
    pathname.startsWith('/deposit/admin/') ||
    pathname === '/deposit/result' ||
    pathname.startsWith('/deposit/result/') ||
    pathname === '/pay' ||
    pathname.startsWith('/pay/')
  )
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
