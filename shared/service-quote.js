/**
 * /services 双方案并排对比与可打印报价简报纯逻辑（零外部依赖，零 DOM，严格整数 CNY 报价，UTF-8 码点安全截断）。
 */
export const MAX_SERVICE_QUOTE_BYTES = 16_384

const INVISIBLE_FORMAT_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
const WHITESPACE_RE = /\s+/g

export const SERVICE_QUOTE_TIER_SPECS = Object.freeze({
  'web-fullstack': Object.freeze({
    id: 'web-fullstack',
    name: '品牌官网启航版',
    badge: '高性价比',
    audience: '初创品牌 / 企业展示 / 营销获客落地页',
    deliverables: '响应式前端 + SEO/Sitemap + 咨询表单 + 完整源码',
    cycle: '7 ~ 14 工作日',
    support: '100% 源码移交 · 上线后 30 天免费修 Bug',
    minPriceYuan: 5000,
    maxPriceYuan: 12000,
    minDays: 7,
    maxDays: 14,
    typicalDays: 10,
  }),
  miniapp: Object.freeze({
    id: 'miniapp',
    name: '小程序业务版',
    badge: '常用推荐',
    audience: '预约下单 / 轻电商 / 会员服务小程序',
    deliverables: '微信/支付宝小程序 + 在线支付 + 管理后台 + 提审协助',
    cycle: '12 ~ 19 工作日',
    support: '100% 源码移交 · 30 天缺陷质保 + 备案指导',
    minPriceYuan: 8000,
    maxPriceYuan: 18500,
    minDays: 12,
    maxDays: 19,
    typicalDays: 16,
  }),
  'ai-agent': Object.freeze({
    id: 'ai-agent',
    name: 'AI 智能体实战版',
    badge: '热门方案',
    audience: '企业知识库问答 / 客服 Agent / 自动化工作流',
    deliverables: 'RAG 知识库 + 模型编排 + 速率成本控制 + 评测文档',
    cycle: '13 ~ 23 工作日',
    support: '100% 源码移交 · 30 天调优质保 + 提示词手册',
    minPriceYuan: 11500,
    maxPriceYuan: 25000,
    minDays: 13,
    maxDays: 23,
    typicalDays: 18,
  }),
  'admin-ops': Object.freeze({
    id: 'admin-ops',
    name: '全栈后台与运维版',
    badge: '企业定制',
    audience: '内部管理系统 / 多角色审批 / 监控告警中台',
    deliverables: '前后端源码 + RBAC 权限 + 报表导出 + 部署监控脚本',
    cycle: '15 ~ 29 工作日',
    support: '100% 源码移交 · 30 天缺陷质保 + 运维手册',
    minPriceYuan: 13500,
    maxPriceYuan: 31500,
    minDays: 15,
    maxDays: 29,
    typicalDays: 22,
  }),
})

function stripControlChars(input) {
  let out = ''
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    if ((code >= 0 && code <= 31) || (code >= 127 && code <= 159)) {
      out += ' '
    } else {
      out += input[i]
    }
  }
  return out
}

export function sanitizeServiceQuoteInline(raw, maxChars = 160) {
  if (typeof raw !== 'string') return ''
  const cleaned = stripControlChars(raw)
    .replace(INVISIBLE_FORMAT_RE, '')
    .replace(WHITESPACE_RE, ' ')
    .trim()
  if (!cleaned) return ''
  const cap = typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars > 0 ? Math.trunc(maxChars) : 160
  const chars = Array.from(cleaned)
  const bounded = chars.length > cap ? `${chars.slice(0, Math.max(1, cap - 1)).join('').trimEnd()}…` : cleaned
  return bounded
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('`', '\\`')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
}

function clampUtf8CodePoints(text, maxBytes) {
  const encoder = new TextEncoder()
  const rawBytes = encoder.encode(text)
  if (rawBytes.byteLength <= maxBytes) {
    return { text, byteLength: rawBytes.byteLength, truncated: false }
  }
  const suffix = '\n\n> （已按 16 KiB 上限安全截断）\n'
  const suffixBytes = encoder.encode(suffix).byteLength
  const budget = Math.max(0, maxBytes - suffixBytes)
  let used = 0
  let out = ''
  for (const ch of text) {
    const chBytes = encoder.encode(ch).byteLength
    if (used + chBytes > budget) break
    out += ch
    used += chBytes
  }
  const finalText = `${out.trimEnd()}${suffix}`
  return {
    text: finalText,
    byteLength: encoder.encode(finalText).byteLength,
    truncated: true,
  }
}

function toSafeNonNegInt(value, fallback = 0) {
  const num = Number(value)
  if (!Number.isFinite(num) || num < 0) return fallback
  return Math.round(num)
}

export function formatExactYuan(amountYuan) {
  const safe = Math.round(Number(amountYuan) || 0)
  const abs = Math.abs(safe).toLocaleString('en-US')
  return safe < 0 ? `-¥${abs}` : `¥${abs}`
}

export function formatSignedYuanDelta(deltaYuan) {
  const safe = Math.round(Number(deltaYuan) || 0)
  if (safe === 0) return '¥0（持平）'
  const sign = safe > 0 ? '+' : '-'
  return `${sign}¥${Math.abs(safe).toLocaleString('en-US')}`
}

export function formatSignedDaysDelta(deltaDays) {
  const safe = Math.round(Number(deltaDays) || 0)
  if (safe === 0) return '0 工作日（持平）'
  return `${safe > 0 ? '+' : ''}${safe} 工作日`
}

function parseDeliverableTokens(raw) {
  if (typeof raw !== 'string') return []
  const parts = raw
    .split(/[+·、,，]+/)
    .map((s) => sanitizeServiceQuoteInline(s, 64))
    .filter(Boolean)
  const seen = new Set()
  const out = []
  for (const item of parts) {
    if (seen.has(item)) continue
    seen.add(item)
    out.push(item)
  }
  return out
}

function resolveTierSpec(input, fallbackId) {
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase()
    const known = Object.prototype.hasOwnProperty.call(SERVICE_QUOTE_TIER_SPECS, key)
      ? SERVICE_QUOTE_TIER_SPECS[key]
      : SERVICE_QUOTE_TIER_SPECS[fallbackId]
    return { ...known }
  }
  const obj = input && typeof input === 'object' ? input : {}
  const idKey = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : ''
  const known = Object.prototype.hasOwnProperty.call(SERVICE_QUOTE_TIER_SPECS, idKey)
    ? SERVICE_QUOTE_TIER_SPECS[idKey]
    : SERVICE_QUOTE_TIER_SPECS[fallbackId]

  const minPriceYuan =
    typeof obj.minPriceYuan === 'number' ? toSafeNonNegInt(obj.minPriceYuan, known.minPriceYuan) : known.minPriceYuan
  const maxPriceYuan = Math.max(
    minPriceYuan,
    typeof obj.maxPriceYuan === 'number' ? toSafeNonNegInt(obj.maxPriceYuan, known.maxPriceYuan) : known.maxPriceYuan,
  )
  const hasCustomDays = typeof obj.minDays === 'number' || typeof obj.maxDays === 'number'
  const minDays = typeof obj.minDays === 'number' ? toSafeNonNegInt(obj.minDays, known.minDays) : known.minDays
  const maxDays = Math.max(
    minDays,
    typeof obj.maxDays === 'number' ? toSafeNonNegInt(obj.maxDays, known.maxDays) : known.maxDays,
  )
  const typicalDays =
    typeof obj.typicalDays === 'number'
      ? toSafeNonNegInt(obj.typicalDays, known.typicalDays)
      : hasCustomDays
        ? Math.round((minDays + maxDays) / 2)
        : known.typicalDays

  return {
    id: idKey || known.id,
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : known.name,
    badge: typeof obj.badge === 'string' && obj.badge.trim() ? obj.badge : known.badge,
    audience: typeof obj.audience === 'string' && obj.audience.trim() ? obj.audience : known.audience,
    deliverables:
      typeof obj.deliverables === 'string' && obj.deliverables.trim() ? obj.deliverables : known.deliverables,
    cycle:
      typeof obj.cycle === 'string' && obj.cycle.trim() ? obj.cycle : `${minDays} ~ ${maxDays} 工作日`,
    support: typeof obj.support === 'string' && obj.support.trim() ? obj.support : known.support,
    minPriceYuan,
    maxPriceYuan,
    minDays,
    maxDays,
    typicalDays,
  }
}

/**
 * 计算两个服务方案之间的严格整数报价差额、工期差额与交付物差异（零浮点误差）。
 */
export function computeServicePackageDiff(tierA, tierB) {
  const a = resolveTierSpec(tierA, 'web-fullstack')
  const b = resolveTierSpec(tierB, 'ai-agent')

  const minPriceDeltaYuan = b.minPriceYuan - a.minPriceYuan
  const maxPriceDeltaYuan = b.maxPriceYuan - a.maxPriceYuan
  const midPriceAYuan = Math.round((a.minPriceYuan + a.maxPriceYuan) / 2)
  const midPriceBYuan = Math.round((b.minPriceYuan + b.maxPriceYuan) / 2)
  const midPriceDeltaYuan = midPriceBYuan - midPriceAYuan

  const minDaysDelta = b.minDays - a.minDays
  const maxDaysDelta = b.maxDays - a.maxDays
  const typicalDaysDelta = b.typicalDays - a.typicalDays

  const itemsA = parseDeliverableTokens(a.deliverables)
  const itemsB = parseDeliverableTokens(b.deliverables)
  const setA = new Set(itemsA.map((s) => s.toLowerCase()))
  const setB = new Set(itemsB.map((s) => s.toLowerCase()))

  const sharedDeliverables = itemsA.filter((item) => setB.has(item.toLowerCase()))
  const onlyInA = itemsA.filter((item) => !setB.has(item.toLowerCase()))
  const onlyInB = itemsB.filter((item) => !setA.has(item.toLowerCase()))

  return {
    tierA: a,
    tierB: b,
    isSameTier: a.id === b.id,
    minPriceDeltaYuan,
    maxPriceDeltaYuan,
    midPriceAYuan,
    midPriceBYuan,
    midPriceDeltaYuan,
    minPriceDeltaLabel: formatSignedYuanDelta(minPriceDeltaYuan),
    maxPriceDeltaLabel: formatSignedYuanDelta(maxPriceDeltaYuan),
    minDaysDelta,
    maxDaysDelta,
    typicalDaysDelta,
    typicalDaysDeltaLabel: formatSignedDaysDelta(typicalDaysDelta),
    priceRangeA: `${formatExactYuan(a.minPriceYuan)} ~ ${formatExactYuan(a.maxPriceYuan)}`,
    priceRangeB: `${formatExactYuan(b.minPriceYuan)} ~ ${formatExactYuan(b.maxPriceYuan)}`,
    sharedDeliverables,
    onlyInA,
    onlyInB,
  }
}

/**
 * 生成双服务方案并排报价与工期对比 Markdown 简报（HTML/Markdown 转义、剥离控制与双向字符、严格整数报价、UTF-8 码点安全 <= 16 KiB）。
 */
export function buildServiceComparisonQuoteMarkdown(tierA, tierB, options = {}) {
  const maxBytes =
    typeof options?.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 256
      ? Math.min(Math.trunc(options.maxBytes), MAX_SERVICE_QUOTE_BYTES)
      : MAX_SERVICE_QUOTE_BYTES
  const siteName = sanitizeServiceQuoteInline(options?.siteName || '咲梦信息科技工作室', 64) || '咲梦信息科技工作室'

  const diff = computeServicePackageDiff(tierA, tierB)
  const a = diff.tierA
  const b = diff.tierB

  const nameA = sanitizeServiceQuoteInline(a.name, 80) || '方案 A'
  const nameB = sanitizeServiceQuoteInline(b.name, 80) || '方案 B'
  const badgeA = sanitizeServiceQuoteInline(a.badge, 32) || '—'
  const badgeB = sanitizeServiceQuoteInline(b.badge, 32) || '—'
  const audienceA = sanitizeServiceQuoteInline(a.audience, 140) || '—'
  const audienceB = sanitizeServiceQuoteInline(b.audience, 140) || '—'
  const delivA = sanitizeServiceQuoteInline(a.deliverables, 180) || '—'
  const delivB = sanitizeServiceQuoteInline(b.deliverables, 180) || '—'
  const supportA = sanitizeServiceQuoteInline(a.support, 160) || '—'
  const supportB = sanitizeServiceQuoteInline(b.support, 160) || '—'
  const cycleA = sanitizeServiceQuoteInline(a.cycle, 48) || `${a.minDays} ~ ${a.maxDays} 工作日`
  const cycleB = sanitizeServiceQuoteInline(b.cycle, 48) || `${b.minDays} ~ ${b.maxDays} 工作日`

  const priceDeltaSummary = `起步 ${diff.minPriceDeltaLabel} / 封顶 ${diff.maxPriceDeltaLabel}`
  const cycleDeltaSummary = `典型工期 ${diff.typicalDaysDeltaLabel}（区间 ${formatSignedDaysDelta(diff.minDaysDelta)} ~ ${formatSignedDaysDelta(diff.maxDaysDelta)}）`

  const lines = [
    `# ${siteName} · 服务方案报价与工期对比简报`,
    '',
    `- 对比方案：**${nameA}** vs **${nameB}**`,
    '- 计价口径：严格整数人民币（CNY），按功能模块拆项报价，签确认单后开工，无隐藏增项。',
    '',
    '## 1. 核心维度横向对比',
    '',
    `| 对比维度 | ${nameA} | ${nameB} | 差额（B - A） |`,
    '| --- | --- | --- | --- |',
    `| 方案定位 | ${badgeA} | ${badgeB} | — |`,
    `| 适用场景 | ${audienceA} | ${audienceB} | — |`,
    `| 参考报价区间 (CNY) | ${diff.priceRangeA} | ${diff.priceRangeB} | ${priceDeltaSummary} |`,
    `| 参考交付周期 | ${cycleA}（典型 ${a.typicalDays}d） | ${cycleB}（典型 ${b.typicalDays}d） | ${cycleDeltaSummary} |`,
    `| 核心交付物 | ${delivA} | ${delivB} | 见下方差异清单 |`,
    `| 保障与 SLA 承诺 | ${supportA} | ${supportB} | 均含 100% 源码移交与 30 天质保 |`,
    '',
    '## 2. 交付物差异速览',
    '',
    `- 共同包含：${diff.sharedDeliverables.length > 0 ? diff.sharedDeliverables.join(' · ') : '两者面向不同业务形态，各自聚焦核心模块'}`,
    `- 仅「${nameA}」重点包含：${diff.onlyInA.length > 0 ? diff.onlyInA.join(' · ') : '无额外独有项（与对比方案一致）'}`,
    `- 仅「${nameB}」重点包含：${diff.onlyInB.length > 0 ? diff.onlyInB.join(' · ') : '无额外独有项（与对比方案一致）'}`,
    '',
    '## 3. 结算与质保约定',
    '',
    '- 排期定金：在线支付 ¥5 锁定档期与前期需求评估，开工前未达成一致可全额原路退回。',
    '- 分期比例：常规按 20%（立项启动）/ 50%（中期验收）/ 30%（交付上线）三阶段结算。',
    '- 发票与合规：主体「长丰咲梦信息科技工作室（个体工商户）」，支持签约 NDA 与正规增值税发票。',
    '',
    '---',
    '来源：咲梦信息科技工作室 (https://sakimu.cn/services)',
  ]

  const clamped = clampUtf8CodePoints(`${lines.join('\n')}\n`, maxBytes)
  return {
    markdown: clamped.text,
    byteLength: clamped.byteLength,
    truncated: clamped.truncated,
    diff,
  }
}
