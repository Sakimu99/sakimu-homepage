/**
 * /cases 公开案例双选横向对比工作台纯逻辑（零外部依赖，供 React UI 与 Node 单测共用）。
 */
import { buildBriefDeepLink } from './brief.js'

export const MAX_CASE_COMPARE = 2

function isValidCase(item) {
  return Boolean(item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim())
}

function buildCaseIndex(allCases = []) {
  const index = new Map()
  if (!Array.isArray(allCases)) return index
  for (const item of allCases) {
    if (!isValidCase(item)) continue
    const id = item.id.trim()
    if (!index.has(id)) index.set(id, item)
  }
  return index
}

/**
 * 规范化对比队列：按输入顺序去重、仅保留有效案例 ID、严格上限 MAX_CASE_COMPARE (2)。
 */
export function normalizeCaseCompareIds(selectedIds = [], allCases = []) {
  const index = buildCaseIndex(allCases)
  const result = []
  const seen = new Set()
  if (!Array.isArray(selectedIds)) return result
  for (const rawId of selectedIds) {
    if (typeof rawId !== 'string') continue
    const id = rawId.trim()
    if (!id || seen.has(id) || !index.has(id)) continue
    seen.add(id)
    result.push(id)
    if (result.length >= MAX_CASE_COMPARE) break
  }
  return result
}

/**
 * 切换单个案例的对比选中状态：
 * - 已选中则移出；
 * - 未满 2 项则加入；
 * - 已满 2 项时按 FIFO 替换最早选中的一项，避免重复且严格维持 <= 2 项上限。
 */
export function toggleCaseCompare(selectedIds = [], caseId = '', allCases = []) {
  const index = buildCaseIndex(allCases)
  const current = normalizeCaseCompareIds(selectedIds, allCases)
  const id = typeof caseId === 'string' ? caseId.trim() : ''
  if (!id || !index.has(id)) {
    return { ids: current, action: 'ignored', replacedId: null }
  }

  if (current.includes(id)) {
    return {
      ids: current.filter((item) => item !== id),
      action: 'removed',
      replacedId: null,
    }
  }

  if (current.length < MAX_CASE_COMPARE) {
    return {
      ids: [...current, id],
      action: 'added',
      replacedId: null,
    }
  }

  const replacedId = current[0] ?? null
  return {
    ids: [...current.slice(1), id],
    action: 'replaced',
    replacedId,
  }
}

/**
 * 基于对比案例安全构造 /contact 需求简报深链（复用白名单 buildBriefDeepLink）。
 */
export function buildCompareContactHref(cases = []) {
  const list = Array.isArray(cases) ? cases.filter(isValidCase).slice(0, MAX_CASE_COMPARE) : []
  if (list.length === 0) return '/contact#brief-builder'

  const primary = list[0]
  const preset = primary.briefPreset && typeof primary.briefPreset === 'object' ? primary.briefPreset : {}
  const names = list.map((item) => String(item.name ?? item.id).trim()).filter(Boolean)
  const kinds = Array.from(new Set(list.map((item) => String(item.kind ?? '').trim()).filter(Boolean)))
  const reference = names.length > 1 ? `案例横向对比：${names.join(' vs ')}` : names[0] || ''
  const goal =
    names.length > 1
      ? `参考「${names.join('」与「')}」（${kinds.join(' / ')}）方案，希望评估组合落地周期与报价`
      : String(preset.goal ?? '')

  return buildBriefDeepLink({
    projectType: preset.projectType ?? '',
    scale: preset.scale ?? '',
    timeline: preset.timeline ?? '',
    budget: preset.budget ?? '',
    goal,
    reference,
  })
}

function formatTierAndBudget(item) {
  const preset = item.briefPreset && typeof item.briefPreset === 'object' ? item.briefPreset : {}
  const parts = [preset.scale, preset.budget].filter((v) => typeof v === 'string' && v.trim())
  return parts.length > 0 ? parts.join(' · ') : '按需求模块评估'
}

function formatStringList(list, sep) {
  if (!Array.isArray(list)) return '—'
  const clean = list.map((v) => String(v ?? '').trim()).filter(Boolean)
  return clean.length > 0 ? clean.join(sep) : '—'
}

/**
 * 生成最多 2 个案例的横向对比矩阵（5 大核心业务与技术维度 + 共同技术栈 + /contact 询盘深链）。
 */
export function buildCaseComparisonMatrix(selectedIds = [], allCases = []) {
  const index = buildCaseIndex(allCases)
  const ids = normalizeCaseCompareIds(selectedIds, allCases)
  const cases = ids.map((id) => index.get(id)).filter(Boolean)

  const rows = [
    {
      key: 'kind',
      label: '行业 / 业务类别',
      values: cases.map((item) => String(item.kind ?? '—').trim() || '—'),
    },
    {
      key: 'tier',
      label: '服务档位与预算',
      values: cases.map(formatTierAndBudget),
    },
    {
      key: 'cycle',
      label: '参考交付周期',
      values: cases.map((item) => String(item.typicalCycle ?? '—').trim() || '—'),
    },
    {
      key: 'stack',
      label: '核心技术栈',
      values: cases.map((item) => formatStringList(item.stack, ' · ')),
    },
    {
      key: 'outcomes',
      label: '核心成效与交付要点',
      values: cases.map((item) => formatStringList(item.highlights, '；')),
    },
  ]

  let sharedStack = []
  if (cases.length === 2) {
    const stackB = new Set((Array.isArray(cases[1].stack) ? cases[1].stack : []).map((s) => String(s).trim()))
    sharedStack = (Array.isArray(cases[0].stack) ? cases[0].stack : [])
      .map((s) => String(s).trim())
      .filter((s) => s && stackB.has(s))
  }

  return {
    ids,
    cases,
    ready: cases.length === MAX_CASE_COMPARE,
    rows,
    sharedStack,
    contactHref: buildCompareContactHref(cases),
  }
}

/**
 * 提取公开案例库中的技术栈标签及精确项目计数（单案例内去重；按出现次数降序 -> 标签升序确定性排列）。
 */
export function extractCaseTechFacets(cases = []) {
  if (!Array.isArray(cases)) return []
  const counts = new Map()
  for (const item of cases) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.stack)) continue
    const seen = new Set()
    for (const raw of item.stack) {
      if (typeof raw !== 'string') continue
      const tag = raw.trim()
      if (!tag) continue
      const norm = tag.toLowerCase()
      if (seen.has(norm)) continue
      seen.add(norm)
      const prev = counts.get(norm)
      if (prev) prev.count += 1
      else counts.set(norm, { tag, count: 1 })
    }
  }
  return Array.from(counts.values()).sort(
    (a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'),
  )
}

/**
 * 按精确技术栈标签筛选案例列表（大小写不敏感；空标签返回全部合法案例，不修改原数组）。
 */
export function filterCasesByTechStack(cases = [], techTag = '') {
  if (!Array.isArray(cases)) return []
  const target = typeof techTag === 'string' ? techTag.trim().toLowerCase() : ''
  if (!target) return cases.slice()
  return cases.filter((item) => {
    if (!item || typeof item !== 'object' || !Array.isArray(item.stack)) return false
    return item.stack.some((raw) => typeof raw === 'string' && raw.trim().toLowerCase() === target)
  })
}
