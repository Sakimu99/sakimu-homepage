/**
 * 项目范围、参考工期与预算区间纯前端估算器（零外部依赖，供 React UI 与 Node 单测共用）。
 */

export const MAX_ESTIMATE_SUMMARY_CHARS = 200

export const ESTIMATOR_PROJECT_TYPES = Object.freeze([
  Object.freeze({
    id: 'ai-agent',
    label: 'AI 智能体 / 工作流',
    depositType: 'AI 应用',
    desc: '知识库问答、Agent 编排、自动化脚本或模型集成',
    minDays: 10,
    maxDays: 18,
    minBudget: 8000,
    maxBudget: 18000,
  }),
  Object.freeze({
    id: 'web-fullstack',
    label: 'Web 全栈应用 / 官网',
    depositType: '网站 / 官网',
    desc: '品牌官网、SaaS 门户、营销落地页或全栈业务系统',
    minDays: 7,
    maxDays: 14,
    minBudget: 5000,
    maxBudget: 12000,
  }),
  Object.freeze({
    id: 'miniapp',
    label: '微信 / 跨端小程序',
    depositType: '小程序',
    desc: '预约、电商、工具类小程序与配套后台',
    minDays: 10,
    maxDays: 16,
    minBudget: 6000,
    maxBudget: 15000,
  }),
  Object.freeze({
    id: 'admin-ops',
    label: '企业运维 / 云原生后台',
    depositType: '管理系统',
    desc: '内部管理台、监控告警、CI/CD 与容器化改造',
    minDays: 12,
    maxDays: 22,
    minBudget: 10000,
    maxBudget: 24000,
  }),
  Object.freeze({
    id: 'mobile-app',
    label: '移动端 App（iOS / Android）',
    depositType: '移动 App',
    desc: '跨端或原生移动应用、端云联调与上架辅助',
    minDays: 15,
    maxDays: 28,
    minBudget: 12000,
    maxBudget: 30000,
  }),
])

export const ESTIMATOR_MODULES = Object.freeze([
  Object.freeze({
    id: 'auth-rbac',
    label: '账号与权限体系',
    shortLabel: '账号权限',
    minDays: 2,
    maxDays: 4,
    minBudget: 2000,
    maxBudget: 4000,
  }),
  Object.freeze({
    id: 'payment',
    label: '支付宝 / 微信在线收款',
    shortLabel: '在线收款',
    minDays: 2,
    maxDays: 3,
    minBudget: 2000,
    maxBudget: 3500,
  }),
  Object.freeze({
    id: 'ai-rag',
    label: '知识库 / 模型接入调优',
    shortLabel: '知识库/模型',
    minDays: 3,
    maxDays: 5,
    minBudget: 3500,
    maxBudget: 7000,
  }),
  Object.freeze({
    id: 'ops-deploy',
    label: '自动化部署与监控告警',
    shortLabel: '部署监控',
    minDays: 1,
    maxDays: 3,
    minBudget: 1500,
    maxBudget: 3500,
  }),
  Object.freeze({
    id: 'ui-design',
    label: '定制视觉与交互设计',
    shortLabel: '定制视觉',
    minDays: 3,
    maxDays: 5,
    minBudget: 2500,
    maxBudget: 5000,
  }),
])

export const ESTIMATOR_URGENCIES = Object.freeze([
  Object.freeze({
    id: 'standard',
    label: '标准排期',
    hint: '按常规节奏推进与验收',
    daysFactor: 1.0,
    budgetFactor: 1.0,
  }),
  Object.freeze({
    id: 'fast',
    label: '加速交付',
    hint: '并行投入，优先压缩上线周期',
    daysFactor: 0.75,
    budgetFactor: 1.25,
  }),
  Object.freeze({
    id: 'flexible',
    label: '弹性排期',
    hint: '时间充裕，可更从容打磨细节',
    daysFactor: 1.2,
    budgetFactor: 0.9,
  }),
])

const TYPE_MAP = new Map(ESTIMATOR_PROJECT_TYPES.map((item) => [item.id, item]))
const MODULE_MAP = new Map(ESTIMATOR_MODULES.map((item) => [item.id, item]))
const URGENCY_MAP = new Map(ESTIMATOR_URGENCIES.map((item) => [item.id, item]))
const VALID_TARGETS = new Set(['estimator', 'deposit'])
const MAX_DEEP_LINK_QUERY_CHARS = 256

/**
 * 构建带白名单参数的服务页 -> 首页估算器/定金表单深链（纯相对路径，零多余请求）。
 */
export function buildEstimatorDeepLink({
  projectTypeId = 'ai-agent',
  moduleIds = [],
  urgencyId = 'standard',
  target = 'estimator',
} = {}) {
  const safeType = TYPE_MAP.has(projectTypeId) ? projectTypeId : ESTIMATOR_PROJECT_TYPES[0].id
  const safeUrgency = URGENCY_MAP.has(urgencyId) ? urgencyId : 'standard'
  const safeTarget = VALID_TARGETS.has(target) ? target : 'estimator'

  const seen = new Set()
  const safeModules = []
  if (Array.isArray(moduleIds)) {
    for (const id of moduleIds) {
      if (typeof id !== 'string' || seen.has(id) || !MODULE_MAP.has(id)) continue
      seen.add(id)
      safeModules.push(id)
    }
  }

  const params = new URLSearchParams()
  params.set('est_type', safeType)
  if (safeModules.length > 0) params.set('est_mods', safeModules.join(','))
  if (safeUrgency !== 'standard') params.set('est_urgency', safeUrgency)
  return `/?${params.toString()}#${safeTarget}`
}

/**
 * 解析并按严格白名单校验来自 URL 的估算器预填参数，未知或超长参数安全回退。
 */
export function parseEstimatorDeepLink(rawSearch = '') {
  const fallback = {
    hasPreset: false,
    projectTypeId: ESTIMATOR_PROJECT_TYPES[0].id,
    moduleIds: [],
    urgencyId: 'standard',
  }
  if (!rawSearch) return fallback

  let params
  if (rawSearch instanceof URLSearchParams) {
    params = rawSearch
  } else if (typeof rawSearch === 'string') {
    const trimmed = rawSearch.trim()
    if (!trimmed || trimmed.length > MAX_DEEP_LINK_QUERY_CHARS) return fallback
    params = new URLSearchParams(trimmed.startsWith('?') ? trimmed.slice(1) : trimmed)
  } else {
    return fallback
  }

  const rawType = params.get('est_type')
  const rawMods = params.get('est_mods')
  const rawUrgency = params.get('est_urgency')

  const validType = rawType && TYPE_MAP.has(rawType) ? rawType : null
  const validUrgency = rawUrgency && URGENCY_MAP.has(rawUrgency) ? rawUrgency : null

  const seen = new Set()
  const validModules = []
  if (rawMods) {
    for (const part of rawMods.split(',')) {
      const id = part.trim()
      if (!id || seen.has(id) || !MODULE_MAP.has(id)) continue
      seen.add(id)
      validModules.push(id)
    }
  }

  const hasPreset = Boolean(validType || validModules.length > 0 || validUrgency)
  if (!hasPreset) return fallback

  return {
    hasPreset: true,
    projectTypeId: validType ?? ESTIMATOR_PROJECT_TYPES[0].id,
    moduleIds: validModules,
    urgencyId: validUrgency ?? 'standard',
  }
}

function roundTo500(value) {
  return Math.max(500, Math.round(value / 500) * 500)
}

export function formatCnyShort(amount) {
  const num = Number(amount)
  if (!Number.isFinite(num) || num < 0) return '¥0'
  if (num >= 10000) {
    const wan = num / 10000
    const formatted = Number.isInteger(wan) ? String(wan) : wan.toFixed(1).replace(/\.0$/, '')
    return `¥${formatted}万`
  }
  return `¥${Math.round(num).toLocaleString('en-US')}`
}

export function formatBudgetRange(minBudget, maxBudget) {
  return `${formatCnyShort(minBudget)} ~ ${formatCnyShort(maxBudget)}`
}

export const ESTIMATOR_MILESTONE_STAGES = Object.freeze([
  Object.freeze({
    id: 'kickoff',
    label: '立项启动',
    ratioPct: 20,
    note: '需求确认与原型排期',
  }),
  Object.freeze({
    id: 'midterm',
    label: '中期验收',
    ratioPct: 50,
    note: '核心功能联调与测试',
  }),
  Object.freeze({
    id: 'delivery',
    label: '交付上线',
    ratioPct: 30,
    note: '源码移交与正式部署',
  }),
])

function normalizeNonNegIntCents(raw) {
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.round(num)
}

function splitCentsThreeWay(totalCents) {
  const safeTotal = normalizeNonNegIntCents(totalCents)
  if (safeTotal === 0) return [0, 0, 0]
  const stage1 = Math.floor((safeTotal * ESTIMATOR_MILESTONE_STAGES[0].ratioPct) / 100)
  const stage2 = Math.floor((safeTotal * ESTIMATOR_MILESTONE_STAGES[1].ratioPct) / 100)
  const stage3 = safeTotal - stage1 - stage2
  return [stage1, stage2, stage3]
}

function splitDaysThreeWay(rawDays) {
  const days = Math.max(0, Math.round(Number(rawDays) || 0))
  if (days === 0) return [0, 0, 0]
  if (days === 1) return [1, 0, 0]
  if (days === 2) return [1, 1, 0]
  const d1 = Math.max(1, Math.round((days * 20) / 100))
  const d2 = Math.max(1, Math.min(days - d1 - 1, Math.round((days * 50) / 100)))
  const d3 = days - d1 - d2
  return [d1, d2, d3]
}

function formatMilestoneCentsDisplay(cents) {
  const safe = normalizeNonNegIntCents(cents)
  if (safe % 100 === 0) return formatCnyShort(safe / 100)
  return `¥${(safe / 100).toFixed(2)}`
}

function formatMilestoneCentsRange(minCents, maxCents) {
  const minText = formatMilestoneCentsDisplay(minCents)
  const maxText = formatMilestoneCentsDisplay(maxCents)
  return minCents === maxCents ? minText : `${minText} ~ ${maxText}`
}

function formatStageDaysHint(minStageDays, maxStageDays) {
  if (minStageDays <= 0 && maxStageDays <= 0) return '按阶段确认'
  if (minStageDays === maxStageDays) return `约 ${minStageDays} 工作日`
  return `约 ${minStageDays}~${maxStageDays} 工作日`
}

/**
 * 将预算区间（整数分）拆分为 20% / 50% / 30% 三阶段里程碑付款计划，
 * 通过尾差吸收保证三阶段整数分之和严格等于总预算（零分偏差）。
 */
export function buildMilestoneSchedule(minCents = 0, maxCents = 0, minDays = 0, maxDays = 0) {
  const totalMinCents = normalizeNonNegIntCents(minCents)
  const rawMaxCents = normalizeNonNegIntCents(maxCents)
  const totalMaxCents = Math.max(totalMinCents, rawMaxCents)

  const safeMinDays = Math.max(0, Math.round(Number(minDays) || 0))
  const safeMaxDays = Math.max(safeMinDays, Math.round(Number(maxDays) || 0))

  const minSplit = splitCentsThreeWay(totalMinCents)
  const maxSplit = splitCentsThreeWay(totalMaxCents)
  const minDaySplit = splitDaysThreeWay(safeMinDays)
  const maxDaySplit = splitDaysThreeWay(safeMaxDays)

  const stages = ESTIMATOR_MILESTONE_STAGES.map((stage, idx) => {
    const sMinCents = minSplit[idx]
    const sMaxCents = maxSplit[idx]
    const sMinDays = minDaySplit[idx]
    const sMaxDays = Math.max(sMinDays, maxDaySplit[idx])
    return {
      id: stage.id,
      label: stage.label,
      ratioPct: stage.ratioPct,
      note: stage.note,
      minCents: sMinCents,
      maxCents: sMaxCents,
      minYuan: (sMinCents / 100).toFixed(2),
      maxYuan: (sMaxCents / 100).toFixed(2),
      rangeText: formatMilestoneCentsRange(sMinCents, sMaxCents),
      minDays: sMinDays,
      maxDays: sMaxDays,
      daysHint: formatStageDaysHint(sMinDays, sMaxDays),
    }
  })

  return {
    totalMinCents,
    totalMaxCents,
    stages,
  }
}

function escapeServiceMdCell(raw) {
  const str = String(raw ?? '')
  let clean = ''
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i)
    if (code === 10 || code === 13) clean += ' '
    else if ((code >= 0 && code <= 31) || code === 127) clean += ''
    else clean += str[i]
  }
  return clean
    .replace(/\s+/g, ' ')
    .trim()
    .replaceAll('\\', '\\\\')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('`', '\\`')
}

/**
 * 将服务方案与交付物对比矩阵格式化为安全的 Markdown 清单（转义管道符与 HTML 标签，零外部依赖）。
 */
export function formatServiceComparisonMarkdown(packages = []) {
  const list = Array.isArray(packages) ? packages.filter((item) => item && typeof item === 'object') : []
  const lines = [
    '# 咲梦信息科技工作室 · 服务方案与交付物对比清单',
    '',
    '> 来源：https://sakimu.cn/services （本地离线生成，最终报价以一对一需求确认单为准）',
    '',
  ]

  if (list.length === 0) {
    lines.push('暂无可导出的服务方案。')
    return lines.join('\n')
  }

  lines.push('| 推荐方案 | 适用场景 | 核心交付物 | 典型周期 | 保障与移交 | 参考区间 |')
  lines.push('| --- | --- | --- | --- | --- | --- |')
  for (const pkg of list) {
    const namePart = escapeServiceMdCell(pkg.name) || '未命名方案'
    const badgePart = escapeServiceMdCell(pkg.badge)
    const nameCell = badgePart ? `${namePart}（${badgePart}）` : namePart
    lines.push(
      `| ${nameCell} | ${escapeServiceMdCell(pkg.audience) || '—'} | ${escapeServiceMdCell(pkg.deliverables) || '—'} | ${escapeServiceMdCell(pkg.cycle) || '—'} | ${escapeServiceMdCell(pkg.support) || '—'} | ${escapeServiceMdCell(pkg.priceRange) || '—'} |`,
    )
  }
  lines.push('')
  lines.push('- 咨询邮箱：Sakimu99@qq.com（通常 24 小时内回复）')
  lines.push('- 在线定金锁档期：https://sakimu.cn/#deposit（开工前随时可退，尾款全额抵扣）')
  return lines.join('\n')
}

/**
 * 根据项目类型、附加能力模块与紧急度计算参考工期与参考报价区间，
 * 并生成严格不超过 200 字符的咨询摘要以便一键带入定金表单。
 */
export function calculateProjectEstimate({ projectTypeId = 'ai-agent', moduleIds = [], urgencyId = 'standard' } = {}) {
  const projectType = TYPE_MAP.get(projectTypeId) ?? ESTIMATOR_PROJECT_TYPES[0]
  const urgency = URGENCY_MAP.get(urgencyId) ?? ESTIMATOR_URGENCIES[0]

  const seenModules = new Set()
  const selectedModules = []
  if (Array.isArray(moduleIds)) {
    for (const id of moduleIds) {
      if (typeof id !== 'string' || seenModules.has(id)) continue
      const mod = MODULE_MAP.get(id)
      if (!mod) continue
      seenModules.add(id)
      selectedModules.push(mod)
    }
  }

  let rawMinDays = projectType.minDays
  let rawMaxDays = projectType.maxDays
  let rawMinBudget = projectType.minBudget
  let rawMaxBudget = projectType.maxBudget

  for (const mod of selectedModules) {
    rawMinDays += mod.minDays
    rawMaxDays += mod.maxDays
    rawMinBudget += mod.minBudget
    rawMaxBudget += mod.maxBudget
  }

  const minDays = Math.max(1, Math.round(rawMinDays * urgency.daysFactor))
  const maxDays = Math.max(minDays + 1, Math.round(rawMaxDays * urgency.daysFactor))
  const minBudget = roundTo500(rawMinBudget * urgency.budgetFactor)
  const maxBudget = Math.max(minBudget + 500, roundTo500(rawMaxBudget * urgency.budgetFactor))

  const budgetRangeText = formatBudgetRange(minBudget, maxBudget)
  const daysRangeText = `${minDays} ~ ${maxDays} 工作日`
  const modulePart =
    selectedModules.length > 0
      ? `｜模块:${selectedModules.map((m) => m.shortLabel).join('/')}`
      : ''
  const rawSummary = `[估算] ${projectType.label}${modulePart}｜排期:${urgency.label}｜参考:${minDays}~${maxDays}工作日 / ${budgetRangeText}`
  const summaryText = rawSummary.slice(0, MAX_ESTIMATE_SUMMARY_CHARS)

  return {
    projectTypeId: projectType.id,
    projectTypeLabel: projectType.label,
    depositType: projectType.depositType,
    moduleIds: selectedModules.map((m) => m.id),
    moduleLabels: selectedModules.map((m) => m.label),
    urgencyId: urgency.id,
    urgencyLabel: urgency.label,
    minDays,
    maxDays,
    daysRangeText,
    minBudget,
    maxBudget,
    budgetRangeText,
    summaryText,
  }
}
