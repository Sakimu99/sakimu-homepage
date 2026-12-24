/**
 * /contact 需求完整度实时评估纯逻辑（零外部依赖，供 React UI 与 Node 单测共用）。
 * 按 5 个关键维度确定性计算 0..100 完整度得分与等级（待补充 / 可评估 / 高质量需求），
 * 仅作交互引导，不阻塞任何用户复制、下载、打印或发送操作。
 */
import {
  BRIEF_BUDGETS,
  BRIEF_PROJECT_TYPES,
  BRIEF_TIMELINES,
  MAX_BRIEF_GOAL_CHARS,
  sanitizeBriefText,
} from './brief.js'

export const MAX_BRIEF_CONTACT_CHARS = 80
export const BRIEF_GOAL_DETAILED_CHARS = 20

const PROJECT_TYPE_SET = new Set(BRIEF_PROJECT_TYPES.map((item) => item.value))
const BUDGET_SET = new Set(BRIEF_BUDGETS)
const TIMELINE_SET = new Set(BRIEF_TIMELINES)

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const CN_MOBILE_RE = /^(?:\+?86[-\s]?)?1[3-9]\d{9}$/
const PHONE_DIGITS_RE = /^[+\d][\d\s-]{6,20}$/
const QQ_RE = /^[1-9]\d{4,11}$/
const HANDLE_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{4,31}$/
const LABELED_CONTACT_RE =
  /(?:微信|wechat|wx|qq|电话|手机|邮箱|email|飞书|钉钉)[\s:：-]*[a-zA-Z0-9_.@+-]{4,}/i

export const BRIEF_READINESS_DIMENSIONS = Object.freeze([
  Object.freeze({ id: 'projectType', label: '服务类型', maxPoints: 15 }),
  Object.freeze({ id: 'goal', label: '需求描述详实度', maxPoints: 35 }),
  Object.freeze({ id: 'budget', label: '预算范围', maxPoints: 15 }),
  Object.freeze({ id: 'timeline', label: '期望周期', maxPoints: 15 }),
  Object.freeze({ id: 'contact', label: '有效联系方式', maxPoints: 20 }),
])

/**
 * 校验联系方式是否具备可回联的有效格式（邮箱 / 手机号 / 座机 / QQ / 微信号 / 带标签联系方式）。
 */
export function isValidBriefContact(raw) {
  const safe = sanitizeBriefText(raw ?? '', MAX_BRIEF_CONTACT_CHARS)
  if (!safe) return false
  if (EMAIL_RE.test(safe)) return true
  if (CN_MOBILE_RE.test(safe)) return true
  if (QQ_RE.test(safe)) return true
  if (HANDLE_RE.test(safe)) return true
  if (LABELED_CONTACT_RE.test(safe)) return true
  if (PHONE_DIGITS_RE.test(safe)) {
    const digits = safe.replace(/\D/g, '')
    if (digits.length >= 7 && digits.length <= 15) return true
  }
  return false
}

/**
 * 按 5 个关键维度确定性评估需求简报完整度（0..100 分，等级：待补充 / 可评估 / 高质量需求）。
 */
export function evaluateBriefReadiness(briefState = {}) {
  const src = briefState && typeof briefState === 'object' ? briefState : {}

  const rawType = sanitizeBriefText(src.projectType ?? src.serviceType ?? '', 64)
  const hasType = Boolean(rawType && (PROJECT_TYPE_SET.has(rawType) || [...rawType].length >= 2))
  const typePoints = hasType ? 15 : 0

  const safeGoal = sanitizeBriefText(src.goal ?? src.description ?? '', MAX_BRIEF_GOAL_CHARS)
  const goalLength = [...safeGoal].length
  let goalPoints = 0
  let goalStatus = 'missing'
  let goalSuggestion = `补充核心诉求（建议 ≥ ${BRIEF_GOAL_DETAILED_CHARS} 字，写明目标用户与关键功能）`
  if (goalLength >= BRIEF_GOAL_DETAILED_CHARS) {
    goalPoints = 35
    goalStatus = 'complete'
    goalSuggestion = ''
  } else if (goalLength > 0) {
    goalPoints = 15
    goalStatus = 'partial'
    goalSuggestion = `核心诉求偏简短（当前 ${goalLength} 字），补充至 ≥ ${BRIEF_GOAL_DETAILED_CHARS} 字可获得更精准报价`
  }

  const rawBudget = sanitizeBriefText(src.budget ?? '', 64)
  const hasBudget = Boolean(rawBudget && (BUDGET_SET.has(rawBudget) || [...rawBudget].length >= 2))
  const budgetPoints = hasBudget ? 15 : 0

  const rawTimeline = sanitizeBriefText(src.timeline ?? '', 64)
  const hasTimeline = Boolean(rawTimeline && (TIMELINE_SET.has(rawTimeline) || [...rawTimeline].length >= 2))
  const timelinePoints = hasTimeline ? 15 : 0

  const safeContact = sanitizeBriefText(src.contact ?? '', MAX_BRIEF_CONTACT_CHARS)
  const validContact = isValidBriefContact(safeContact)
  const contactPoints = validContact ? 20 : 0
  const contactStatus = validContact ? 'complete' : safeContact ? 'invalid' : 'missing'
  const contactSuggestion = validContact
    ? ''
    : safeContact
      ? '联系方式格式不完整，请填写有效邮箱、手机号或微信号（如 name@example.com）'
      : '填写有效联系方式（邮箱、手机号或微信号），方便 24 小时内直达回复'

  const dimensions = [
    {
      id: 'projectType',
      label: '服务类型',
      points: typePoints,
      maxPoints: 15,
      status: hasType ? 'complete' : 'missing',
      suggestion: hasType ? '' : '选择对应的服务 / 项目类型，便于匹配技术栈与交付模板',
    },
    {
      id: 'goal',
      label: '需求描述详实度',
      points: goalPoints,
      maxPoints: 35,
      status: goalStatus,
      suggestion: goalSuggestion,
    },
    {
      id: 'budget',
      label: '预算范围',
      points: budgetPoints,
      maxPoints: 15,
      status: hasBudget ? 'complete' : 'missing',
      suggestion: hasBudget ? '' : '选择大致预算范围，方便直接提供可行技术方案',
    },
    {
      id: 'timeline',
      label: '期望周期',
      points: timelinePoints,
      maxPoints: 15,
      status: hasTimeline ? 'complete' : 'missing',
      suggestion: hasTimeline ? '' : '选择期望上线周期，便于评估排期与里程碑节奏',
    },
    {
      id: 'contact',
      label: '有效联系方式',
      points: contactPoints,
      maxPoints: 20,
      status: contactStatus,
      suggestion: contactSuggestion,
    },
  ]

  const score = dimensions.reduce((sum, item) => sum + item.points, 0)
  const completedCount = dimensions.filter((item) => item.status === 'complete').length
  const missingItems = dimensions.filter((item) => item.suggestion).map((item) => item.suggestion)

  let level = '待补充'
  let tier = 'low'
  if (score >= 85) {
    level = '高质量需求'
    tier = 'high'
  } else if (score >= 60) {
    level = '可评估'
    tier = 'medium'
  }

  return {
    score,
    maxScore: 100,
    level,
    tier,
    completedCount,
    totalDimensions: dimensions.length,
    dimensions,
    missingItems,
  }
}
