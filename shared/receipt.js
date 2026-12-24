/**
 * 定金支付结果电子凭据纯格式化工具（零外部依赖，零额外网络请求，整数分精确计算）。
 */
import { classifyOrderAging, ORDER_AGING_WARN_HOURS } from './filters.js'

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

const PAID_GROSS_STATUSES = new Set(['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'])

function getOrderRefundedCents(order, amountCents) {
  let rawCents = 0
  if (order.refunded_amount !== undefined && order.refunded_amount !== null) {
    rawCents = formatReceiptAmountCents(order.refunded_amount)
  } else if (Array.isArray(order.refunds)) {
    for (const item of order.refunds) {
      rawCents += formatReceiptAmountCents(item?.amount)
    }
  }
  return Math.min(amountCents, rawCents)
}

/**
 * 为管理后台生成严格整数分财务对账汇总纯文本（零敏感凭据与明文隐私，支持空集合兜底）。
 */
export function formatAdminReconciliationSummary(filteredOrders = [], allOrders = [], filterContext = {}) {
  const filtered = Array.isArray(filteredOrders) ? filteredOrders.filter((o) => o && typeof o === 'object') : []
  const all = Array.isArray(allOrders) ? allOrders.filter((o) => o && typeof o === 'object') : []
  const ctx = filterContext && typeof filterContext === 'object' ? filterContext : {}
  const nowMs = typeof ctx.nowMs === 'number' && Number.isFinite(ctx.nowMs) ? ctx.nowMs : Date.now()

  let paidCount = 0
  let refundedCount = 0
  let pendingCount = 0
  let agingPendingCount = 0
  let closedCount = 0
  let paidCents = 0
  let refundedCents = 0

  const typeBuckets = new Map()

  for (const order of filtered) {
    const buyer = order.buyer && typeof order.buyer === 'object' ? order.buyer : {}
    const projectType = sanitizeReceiptField(buyer.type, 64) || '未分类'
    let bucket = typeBuckets.get(projectType)
    if (!bucket) {
      bucket = { projectType, totalCount: 0, paidCount: 0, paidCents: 0, refundedCents: 0, netPaidCents: 0 }
      typeBuckets.set(projectType, bucket)
    }
    bucket.totalCount += 1

    const amtCents = formatReceiptAmountCents(order.amount)
    if (PAID_GROSS_STATUSES.has(order.status)) {
      const refCents = getOrderRefundedCents(order, amtCents)
      const netCents = amtCents - refCents
      paidCount += 1
      paidCents += amtCents
      refundedCents += refCents
      if (refCents > 0 || order.status === 'REFUNDED' || order.status === 'PARTIALLY_REFUNDED') {
        refundedCount += 1
      }
      bucket.paidCount += 1
      bucket.paidCents += amtCents
      bucket.refundedCents += refCents
      bucket.netPaidCents += netCents
    } else if (order.status === 'PENDING') {
      pendingCount += 1
      const aging = classifyOrderAging(order, nowMs)
      if (aging.elapsedHours >= ORDER_AGING_WARN_HOURS) {
        agingPendingCount += 1
      }
    } else if (order.status === 'CLOSED') {
      closedCount += 1
    }
  }

  const netPaidCents = Math.max(0, paidCents - refundedCents)
  const paidYuan = (paidCents / 100).toFixed(2)
  const refundedYuan = (refundedCents / 100).toFixed(2)
  const netPaidYuan = (netPaidCents / 100).toFixed(2)

  const byProjectType = Array.from(typeBuckets.values())
    .map((b) => ({
      ...b,
      paidYuan: (b.paidCents / 100).toFixed(2),
      refundedYuan: (b.refundedCents / 100).toFixed(2),
      netPaidYuan: (b.netPaidCents / 100).toFixed(2),
    }))
    .sort(
      (a, b) =>
        b.netPaidCents - a.netPaidCents ||
        b.paidCount - a.paidCount ||
        b.totalCount - a.totalCount ||
        a.projectType.localeCompare(b.projectType, 'zh-CN'),
    )

  const statusLabel = sanitizeReceiptField(ctx.statusLabel, 40) || '全部订单'
  const dateWindowLabel = sanitizeReceiptField(ctx.dateWindowLabel, 40) || '全部时间'
  const agingLabel = ctx.agingOnly ? '仅超 24h 待付' : '不限账龄'
  const queryLabel = sanitizeReceiptField(ctx.query, 80)
  const scopeParts = [`状态:${statusLabel}`, `时间:${dateWindowLabel}`, agingLabel]
  if (queryLabel) scopeParts.push(`检索:${queryLabel}`)

  const generatedAt = formatReceiptShanghaiTime(new Date(nowMs).toISOString())
  const lines = [
    '【定金财务对账汇总 · 咲梦信息科技工作室】',
    `- 汇总时间：${generatedAt}`,
    `- 筛选范围：${scopeParts.join('｜')}`,
    `- 订单笔数：当前筛选 ${filtered.length} / 总计 ${all.length} 笔（已付款 ${paidCount} · 待支付 ${pendingCount} · 超24h待付 ${agingPendingCount} · 含退款 ${refundedCount} · 已关闭 ${closedCount}）`,
    `- 金额核算：已支付总额 ¥${paidYuan} CNY｜已退款总额 ¥${refundedYuan} CNY｜净实收 ¥${netPaidYuan} CNY`,
  ]
  if (byProjectType.length > 0) {
    lines.push('- 按业务类型拆解：')
    for (const item of byProjectType) {
      lines.push(
        `  · ${item.projectType}：${item.totalCount} 单（已付 ${item.paidCount}）｜净实收 ¥${item.netPaidYuan} CNY`,
      )
    }
  } else {
    lines.push('- 按业务类型拆解：当前筛选范围内无订单')
  }

  return {
    filteredCount: filtered.length,
    totalCount: all.length,
    paidCount,
    refundedCount,
    pendingCount,
    agingPendingCount,
    closedCount,
    paidCents,
    refundedCents,
    netPaidCents,
    paidYuan,
    refundedYuan,
    netPaidYuan,
    byProjectType,
    generatedAt,
    summaryText: lines.join('\n'),
  }
}

/**
 * 构建订单详情页 3 阶段声明式生命周期进度条数据（创建 -> 支付/关闭 -> 退款，北京时间）。
 */
export function buildOrderLifecycleSteps(order) {
  const safeOrder = order && typeof order === 'object' ? order : {}
  const outTradeNo = sanitizeReceiptField(safeOrder.out_trade_no, 128) || '—'
  const status = typeof safeOrder.status === 'string' ? safeOrder.status : ''
  const amtCents = formatReceiptAmountCents(safeOrder.amount)
  const amountYuan = (amtCents / 100).toFixed(2)
  const refCents = getOrderRefundedCents(safeOrder, amtCents)
  const refundedYuan = (refCents / 100).toFixed(2)

  const createdStep = {
    id: 'created',
    label: '创建订单',
    state: safeOrder.created_at ? 'done' : 'muted',
    detail: `单号 ${outTradeNo}`,
    time: formatReceiptShanghaiTime(safeOrder.created_at),
  }

  let paymentStep
  if (PAID_GROSS_STATUSES.has(status)) {
    paymentStep = {
      id: 'payment',
      label: '支付完成',
      state: 'done',
      detail: `已付 ¥${amountYuan}`,
      time: formatReceiptShanghaiTime(safeOrder.paid_at),
    }
  } else if (status === 'CLOSED') {
    const closeEvt = Array.isArray(safeOrder.events)
      ? safeOrder.events.find((e) => e && typeof e.type === 'string' && e.type.toLowerCase().includes('close'))
      : null
    paymentStep = {
      id: 'payment',
      label: '交易关闭',
      state: 'muted',
      detail: '未付款关闭',
      time: closeEvt?.at ? formatReceiptShanghaiTime(closeEvt.at) : '—',
    }
  } else {
    paymentStep = {
      id: 'payment',
      label: '等待支付',
      state: 'active',
      detail: `待付 ¥${amountYuan}`,
      time: '待客户支付',
    }
  }

  const latestRefund =
    Array.isArray(safeOrder.refunds) && safeOrder.refunds.length > 0
      ? safeOrder.refunds[safeOrder.refunds.length - 1]
      : null

  let refundStep
  if (status === 'REFUNDED') {
    refundStep = {
      id: 'refund',
      label: '全额退款',
      state: 'warn',
      detail: `已退 ¥${refundedYuan}`,
      time: latestRefund?.refunded_at ? formatReceiptShanghaiTime(latestRefund.refunded_at) : '—',
    }
  } else if (status === 'PARTIALLY_REFUNDED' || refCents > 0) {
    refundStep = {
      id: 'refund',
      label: '部分退款',
      state: 'warn',
      detail: `已退 ¥${refundedYuan}`,
      time: latestRefund?.refunded_at ? formatReceiptShanghaiTime(latestRefund.refunded_at) : '—',
    }
  } else {
    refundStep = {
      id: 'refund',
      label: '退款处理',
      state: 'muted',
      detail: '无退款',
      time: '—',
    }
  }

  return [createdStep, paymentStep, refundStep]
}
