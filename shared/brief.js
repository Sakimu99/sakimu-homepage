/**
 * 联系页「项目需求简报生成器」纯逻辑（零外部依赖，供 React UI 与 Node 单测共用）。
 */
import { buildEstimatorDeepLink } from './estimator.js'

export const MAX_BRIEF_GOAL_CHARS = 300
export const MAX_BRIEF_REF_CHARS = 160
export const MAX_BRIEF_DEEP_LINK_QUERY_CHARS = 1024
export const BRIEF_MARKDOWN_FILENAME = 'sakimu-project-brief.md'

export const BRIEF_PROJECT_TYPES = Object.freeze([
  Object.freeze({ value: '网站 / 官网', estimatorTypeId: 'web-fullstack' }),
  Object.freeze({ value: '小程序', estimatorTypeId: 'miniapp' }),
  Object.freeze({ value: '移动 App', estimatorTypeId: 'mobile-app' }),
  Object.freeze({ value: 'AI 应用', estimatorTypeId: 'ai-agent' }),
  Object.freeze({ value: '管理系统', estimatorTypeId: 'admin-ops' }),
  Object.freeze({ value: '其他', estimatorTypeId: 'web-fullstack' }),
])

export const BRIEF_SCALES = Object.freeze([
  '轻量验证 (MVP)',
  '标准业务版',
  '企业定制 / 多端集成',
])

export const BRIEF_TIMELINES = Object.freeze([
  '越快越好 (2 周内)',
  '常规排期 (3~6 周)',
  '弹性推进 (2 个月内)',
])

export const BRIEF_BUDGETS = Object.freeze([
  '¥5,000 ~ ¥1万',
  '¥1万 ~ ¥3万',
  '¥3万以上 / 按模块评估',
])

const TYPE_LOOKUP = new Map(BRIEF_PROJECT_TYPES.map((item) => [item.value, item]))
const SCALE_SET = new Set(BRIEF_SCALES)
const TIMELINE_SET = new Set(BRIEF_TIMELINES)
const BUDGET_SET = new Set(BRIEF_BUDGETS)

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

export function sanitizeBriefText(raw, maxChars = MAX_BRIEF_GOAL_CHARS) {
  const limit = Number.isSafeInteger(maxChars) && maxChars > 0 ? maxChars : MAX_BRIEF_GOAL_CHARS
  return stripControlChars(raw)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
}

export function buildProjectBrief({
  projectType = 'AI 应用',
  scale = BRIEF_SCALES[1],
  timeline = BRIEF_TIMELINES[1],
  budget = BRIEF_BUDGETS[1],
  goal = '',
  reference = '',
} = {}) {
  const typeEntry = TYPE_LOOKUP.get(projectType) ?? BRIEF_PROJECT_TYPES[3]
  const safeScale = SCALE_SET.has(scale) ? scale : BRIEF_SCALES[1]
  const safeTimeline = TIMELINE_SET.has(timeline) ? timeline : BRIEF_TIMELINES[1]
  const safeBudget = BUDGET_SET.has(budget) ? budget : BRIEF_BUDGETS[1]
  const safeGoal = sanitizeBriefText(goal, MAX_BRIEF_GOAL_CHARS)
  const safeRef = sanitizeBriefText(reference, MAX_BRIEF_REF_CHARS)

  const lines = [
    '【项目需求简报 · 咲梦信息科技工作室】',
    `- 项目类型：${typeEntry.value}`,
    `- 目标规模：${safeScale}`,
    `- 期望周期：${safeTimeline}`,
    `- 参考预算：${safeBudget}`,
    `- 核心诉求：${safeGoal || '（待补充：一句话描述希望解决的业务问题）'}`,
  ]
  if (safeRef) {
    lines.push(`- 参考案例：${safeRef}`)
  }

  return {
    projectType: typeEntry.value,
    estimatorTypeId: typeEntry.estimatorTypeId,
    scale: safeScale,
    timeline: safeTimeline,
    budget: safeBudget,
    goal: safeGoal,
    reference: safeRef,
    briefText: lines.join('\n'),
    mailtoSubject: `项目需求简报 · ${typeEntry.value}`,
    estimatorHref: buildEstimatorDeepLink({
      projectTypeId: typeEntry.estimatorTypeId,
      target: 'estimator',
    }),
  }
}

/**
 * 构建带严格白名单参数的案例/页面 -> /contact 需求简报深链（纯相对路径，零多余请求）。
 */
export function buildBriefDeepLink({
  projectType = '',
  scale = '',
  timeline = '',
  budget = '',
  goal = '',
  reference = '',
} = {}) {
  const params = new URLSearchParams()
  const safeType = TYPE_LOOKUP.has(projectType) ? projectType : BRIEF_PROJECT_TYPES[3].value
  params.set('brief_type', safeType)

  if (SCALE_SET.has(scale)) params.set('brief_scale', scale)
  if (TIMELINE_SET.has(timeline)) params.set('brief_timeline', timeline)
  if (BUDGET_SET.has(budget)) params.set('brief_budget', budget)

  const safeGoal = sanitizeBriefText(goal, MAX_BRIEF_GOAL_CHARS)
  if (safeGoal) params.set('brief_goal', safeGoal)

  const safeRef = sanitizeBriefText(reference, MAX_BRIEF_REF_CHARS)
  if (safeRef) params.set('brief_ref', safeRef)

  return `/contact?${params.toString()}#brief-builder`
}

/**
 * 严格白名单解析 /contact?brief_type=... 查询参数；自动清洗控制字符、裁剪长度并忽略恶意/未知参数。
 */
export function parseBriefDeepLink(search = '') {
  const empty = {
    hasPreset: false,
    projectType: null,
    scale: null,
    timeline: null,
    budget: null,
    goal: '',
    reference: '',
  }
  if (typeof search !== 'string' || !search || search.length > MAX_BRIEF_DEEP_LINK_QUERY_CHARS) {
    return empty
  }

  const raw = search.startsWith('?') ? search.slice(1) : search
  if (!raw) return empty
  const params = new URLSearchParams(raw)

  const rawType = params.get('brief_type')
  const projectType = rawType && TYPE_LOOKUP.has(rawType) ? rawType : null

  const rawScale = params.get('brief_scale')
  const scale = rawScale && SCALE_SET.has(rawScale) ? rawScale : null

  const rawTimeline = params.get('brief_timeline')
  const timeline = rawTimeline && TIMELINE_SET.has(rawTimeline) ? rawTimeline : null

  const rawBudget = params.get('brief_budget')
  const budget = rawBudget && BUDGET_SET.has(rawBudget) ? rawBudget : null

  const goal = sanitizeBriefText(params.get('brief_goal') ?? '', MAX_BRIEF_GOAL_CHARS)
  const reference = sanitizeBriefText(params.get('brief_ref') ?? '', MAX_BRIEF_REF_CHARS)

  const hasPreset = Boolean(projectType || scale || timeline || budget || goal || reference)
  return {
    hasPreset,
    projectType,
    scale,
    timeline,
    budget,
    goal,
    reference,
  }
}

function escapeMarkdownText(raw) {
  return String(raw ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('`', '\\`')
}

/**
 * 生成可下载的规范 Markdown 项目需求简报文档（严格清洗控制字符与 Markdown/HTML 注入，固定安全文件名）。
 */
export function buildBriefMarkdownDocument(input = {}) {
  const brief = buildProjectBrief(input)
  const safeGoal = brief.goal
    ? escapeMarkdownText(brief.goal)
    : '（待补充：一句话描述希望解决的业务问题与核心功能）'
  const safeRef = brief.reference ? escapeMarkdownText(brief.reference) : '（暂无，可在后续沟通中补充截图或参考链接）'

  const lines = [
    '# 项目需求简报 · 咲梦信息科技工作室',
    '',
    '> 本需求简报由 https://sakimu.cn/contact 本地离线生成，可直接附于邮件或协作文档中沟通方案。',
    '',
    '## 1. 基础信息',
    '',
    '| 项目 | 内容 |',
    '| --- | --- |',
    `| 项目类型 | ${escapeMarkdownText(brief.projectType)} |`,
    `| 目标规模 | ${escapeMarkdownText(brief.scale)} |`,
    `| 期望周期 | ${escapeMarkdownText(brief.timeline)} |`,
    `| 参考预算 | ${escapeMarkdownText(brief.budget)} |`,
    '',
    '## 2. 核心诉求',
    '',
    safeGoal,
    '',
    '## 3. 参考案例 / 链接',
    '',
    safeRef,
    '',
    '## 4. 下一步沟通建议',
    '',
    '- 将本文件或摘要发送至 `Sakimu99@qq.com`（通常 24 小时内回复）',
    '- 如需优先锁定排期，可前往 https://sakimu.cn/#deposit 支付 ¥5.00 定金（开工前随时可退，尾款全额抵扣）',
    '',
  ]

  return {
    filename: BRIEF_MARKDOWN_FILENAME,
    markdown: lines.join('\n'),
    brief,
  }
}
