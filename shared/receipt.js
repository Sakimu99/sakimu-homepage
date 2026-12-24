/**
 * 定金支付结果电子凭据纯格式化工具（零外部依赖，零额外网络请求，整数分精确计算）。
 */

export const MAX_RECEIPT_FIELD_CHARS = 200

const RECEIPT_CONTACT_EMAIL = 'Sakimu99@qq.com'

function stripControlChars(raw) {
  const str = String(raw ?? '')
  let out = ''
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    if (code === 10 || code === 13) {
      out += ' '
    } else if ((code >= 0 && code <= 31) || code === 127) {
      out += ''
    } else {
      out += str[i]
    }
  }
  return out
}

export function sanitizeReceiptField(raw, maxChars = MAX_RECEIPT_FIELD_CHARS) {
  const limit = Number.isSafeInteger(maxChars) && maxChars > 0 ? maxChars : MAX_RECEIPT_FIELD_CHARS
  return stripControlChars(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

export function formatReceiptAmountCents(raw) {
  const num = Number(raw)
  if (!Number.isFinite(num) || num < 0) return 0
  return Math.round(num * 100)
}

export function formatReceiptAmountYuan(raw) {
  return (formatReceiptAmountCents(raw) / 100).toFixed(2)
}

export function formatReceiptShanghaiTime(iso) {
  if (typeof iso !== 'string' || !iso.trim()) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return sanitizeReceiptField(iso, 64) || '—'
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
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} (UTC+8)`
}

/**
 * 格式化定金订单电子凭据纯文本（仅包含公开/脱敏订单字段，绝不输出私钥或后台口令）。
 */
export function formatDepositReceiptText(order) {
  const safeOrder = order && typeof order === 'object' ? order : {}
  const buyer = safeOrder.buyer && typeof safeOrder.buyer === 'object' ? safeOrder.buyer : {}

  const outTradeNo = sanitizeReceiptField(safeOrder.out_trade_no, 128) || '—'
  const statusLabel = sanitizeReceiptField(safeOrder.status_label || safeOrder.status, 64) || '未知状态'
  const subject = sanitizeReceiptField(safeOrder.subject, 128) || '项目定金'
  const amountCents = formatReceiptAmountCents(safeOrder.amount)
  const amountYuan = (amountCents / 100).toFixed(2)
  const refundedCents = formatReceiptAmountCents(safeOrder.refunded_amount)
  const refundedYuan = (refundedCents / 100).toFixed(2)
  const projectType = sanitizeReceiptField(buyer.type, 64)
  const remark = sanitizeReceiptField(buyer.remark, MAX_RECEIPT_FIELD_CHARS)
  const tradeNo = sanitizeReceiptField(safeOrder.trade_no, 128)
  const createdAt = formatReceiptShanghaiTime(safeOrder.created_at)
  const paidAt = safeOrder.paid_at ? formatReceiptShanghaiTime(safeOrder.paid_at) : ''

  const lines = [
    '【定金电子凭据 · 咲梦信息科技工作室】',
    `- 商户订单号：${outTradeNo}`,
    `- 当前状态：${statusLabel}`,
    `- 订单标题：${subject}`,
    `- 定金金额：¥${amountYuan} CNY`,
  ]
  if (refundedCents > 0) {
    lines.push(`- 已退金额：¥${refundedYuan} CNY`)
  }
  if (projectType) {
    lines.push(`- 项目类型：${projectType}`)
  }
  if (remark) {
    lines.push(`- 需求备注：${remark}`)
  }
  lines.push(`- 下单时间：${createdAt}`)
  if (paidAt) {
    lines.push(`- 支付时间：${paidAt}`)
  }
  if (tradeNo) {
    lines.push(`- 支付宝交易号：${tradeNo}`)
  }
  lines.push(`- 联系邮箱：${RECEIPT_CONTACT_EMAIL}`)

  return {
    outTradeNo,
    statusLabel,
    subject,
    amountCents,
    amountYuan,
    refundedCents,
    refundedYuan,
    projectType,
    remark,
    tradeNo,
    createdAt,
    paidAt,
    receiptText: lines.join('\n'),
  }
}

/**
 * 为待支付订单生成可直接发送客户的礼貌中文跟进文案（整数分精确金额、控制字符清洗、零敏感凭据）。
 */
export function formatFollowUpReminderText(order) {
  const safeOrder = order && typeof order === 'object' ? order : {}
  const buyer = safeOrder.buyer && typeof safeOrder.buyer === 'object' ? safeOrder.buyer : {}

  const outTradeNo = sanitizeReceiptField(safeOrder.out_trade_no, 128) || '—'
  const buyerName = sanitizeReceiptField(buyer.name, 64)
  const projectType = sanitizeReceiptField(buyer.type, 64) || '项目定制'
  const amountCents = formatReceiptAmountCents(safeOrder.amount)
  const amountYuan = (amountCents / 100).toFixed(2)
  const createdAt = formatReceiptShanghaiTime(safeOrder.created_at)

  const greeting = buyerName ? `您好，${buyerName}：` : '您好：'
  const lines = [
    greeting,
    `您在咲梦信息科技工作室提交的「${projectType}」定金订单（订单号：${outTradeNo}，金额：¥${amountYuan} CNY，下单时间：${createdAt}）目前仍为待支付状态。`,
    `如需继续锁定排期，可直接完成定金支付；若需求有调整或需补充沟通方案，欢迎随时回复或发送邮件至 ${RECEIPT_CONTACT_EMAIL}。`,
  ]

  return {
    outTradeNo,
    buyerName,
    projectType,
    amountCents,
    amountYuan,
    createdAt,
    reminderText: lines.join('\n'),
  }
}
