/**
 * /contact 需求简报本地草稿持久化纯逻辑（零外部依赖，有界 <= 8 KiB，供 React UI 与 Node 单测共用）。
 * 优先级约定：URL 深链参数（来自 /services、/cases 或估算器）优先覆盖本地草稿；无 URL 参数时自动恢复本地草稿。
 */
import {
  BRIEF_BUDGETS,
  BRIEF_PROJECT_TYPES,
  BRIEF_SCALES,
  BRIEF_TIMELINES,
  MAX_BRIEF_GOAL_CHARS,
  MAX_BRIEF_REF_CHARS,
  sanitizeBriefText,
} from './brief.js'

export const BRIEF_DRAFT_STORAGE_KEY = 'sakimu.contact.briefDraft.v1'
export const MAX_BRIEF_DRAFT_BYTES = 8192
export const BRIEF_DRAFT_SCHEMA_VERSION = 1

const TYPE_SET = new Set(BRIEF_PROJECT_TYPES.map((item) => item.value))
const SCALE_SET = new Set(BRIEF_SCALES)
const TIMELINE_SET = new Set(BRIEF_TIMELINES)
const BUDGET_SET = new Set(BRIEF_BUDGETS)
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const DEFAULT_TYPE = BRIEF_PROJECT_TYPES[3].value
const DEFAULT_SCALE = BRIEF_SCALES[1]
const DEFAULT_TIMELINE = BRIEF_TIMELINES[1]
const DEFAULT_BUDGET = BRIEF_BUDGETS[1]

function utf8ByteLength(str) {
  return new TextEncoder().encode(str).byteLength
}

function getDefaultStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch {
    /* 隐私模式或禁用存储时安全降级 */
  }
  return null
}

/**
 * 清洗并规范化需求简报草稿字段（严格白名单枚举 + 控制字符剔除 + 字段长度截断）。
 */
export function sanitizeBriefDraftInput(raw = {}, nowMs = Date.now()) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const projectType = typeof src.projectType === 'string' && TYPE_SET.has(src.projectType) ? src.projectType : DEFAULT_TYPE
  const scale = typeof src.scale === 'string' && SCALE_SET.has(src.scale) ? src.scale : DEFAULT_SCALE
  const timeline = typeof src.timeline === 'string' && TIMELINE_SET.has(src.timeline) ? src.timeline : DEFAULT_TIMELINE
  const budget = typeof src.budget === 'string' && BUDGET_SET.has(src.budget) ? src.budget : DEFAULT_BUDGET
  const goal = sanitizeBriefText(src.goal ?? '', MAX_BRIEF_GOAL_CHARS)
  const reference = sanitizeBriefText(src.reference ?? '', MAX_BRIEF_REF_CHARS)
  const updatedAt =
    typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) && src.updatedAt > 0
      ? Math.trunc(src.updatedAt)
      : Math.trunc(typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now())

  return {
    version: BRIEF_DRAFT_SCHEMA_VERSION,
    projectType,
    scale,
    timeline,
    budget,
    goal,
    reference,
    updatedAt,
  }
}

/**
 * 序列化本地草稿为严格有界（<= 8 KiB UTF-8）JSON 字符串。
 */
export function serializeBriefDraft(input = {}, nowMs = Date.now()) {
  const draft = sanitizeBriefDraftInput(input, nowMs)
  let json = JSON.stringify(draft)
  if (utf8ByteLength(json) <= MAX_BRIEF_DRAFT_BYTES) {
    return json
  }
  // 极端多字节文本兜底码点安全裁剪
  let goalChars = [...draft.goal]
  let refChars = [...draft.reference]
  while (utf8ByteLength(json) > MAX_BRIEF_DRAFT_BYTES && (goalChars.length > 0 || refChars.length > 0)) {
    if (goalChars.length >= refChars.length) {
      goalChars = goalChars.slice(0, Math.floor(goalChars.length * 0.75))
    } else {
      refChars = refChars.slice(0, Math.floor(refChars.length * 0.75))
    }
    json = JSON.stringify({
      ...draft,
      goal: goalChars.join(''),
      reference: refChars.join(''),
    })
  }
  return json
}

/**
 * 安全解析本地草稿 JSON；超限（> 8 KiB）、损坏 JSON、非法结构或原型键均安全降级返回 null。
 */
export function parseBriefDraft(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  if (utf8ByteLength(raw) > MAX_BRIEF_DRAFT_BYTES) return null

  let parsed
  try {
    parsed = JSON.parse(raw, (key, value) => (FORBIDDEN_JSON_KEYS.has(key) ? undefined : value))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  if (parsed.version !== undefined && parsed.version !== BRIEF_DRAFT_SCHEMA_VERSION) return null

  const hasKnownField =
    typeof parsed.projectType === 'string' ||
    typeof parsed.scale === 'string' ||
    typeof parsed.timeline === 'string' ||
    typeof parsed.budget === 'string' ||
    typeof parsed.goal === 'string' ||
    typeof parsed.reference === 'string'
  if (!hasKnownField) return null

  return sanitizeBriefDraftInput(parsed)
}

export function readBriefDraft(storage = getDefaultStorage()) {
  if (!storage || typeof storage.getItem !== 'function') return null
  try {
    const raw = storage.getItem(BRIEF_DRAFT_STORAGE_KEY)
    return parseBriefDraft(raw)
  } catch {
    return null
  }
}

export function writeBriefDraft(input = {}, storage = getDefaultStorage(), nowMs = Date.now()) {
  if (!storage || typeof storage.setItem !== 'function') return false
  try {
    const payload = serializeBriefDraft(input, nowMs)
    storage.setItem(BRIEF_DRAFT_STORAGE_KEY, payload)
    return true
  } catch {
    return false
  }
}

export function clearBriefDraft(storage = getDefaultStorage()) {
  if (!storage || typeof storage.removeItem !== 'function') return false
  try {
    storage.removeItem(BRIEF_DRAFT_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}

/**
 * 解析 /contact 需求简报表单初始状态：
 * 1. URL 深链参数（preset.hasPreset === true）永远优先于本地草稿；
 * 2. 无 URL 深链参数时，若存在合法本地草稿则自动恢复；
 * 3. 否则回退默认值。
 */
export function resolveInitialBriefState(preset = null, draft = null) {
  if (preset && preset.hasPreset) {
    return {
      source: 'deeplink',
      projectType: preset.projectType ?? DEFAULT_TYPE,
      scale: preset.scale ?? DEFAULT_SCALE,
      timeline: preset.timeline ?? DEFAULT_TIMELINE,
      budget: preset.budget ?? DEFAULT_BUDGET,
      goal: typeof preset.goal === 'string' ? preset.goal : '',
      reference: typeof preset.reference === 'string' ? preset.reference : '',
      restoredDraft: false,
      hasPreset: true,
    }
  }

  if (draft && typeof draft === 'object') {
    const safe = sanitizeBriefDraftInput(draft)
    return {
      source: 'draft',
      projectType: safe.projectType,
      scale: safe.scale,
      timeline: safe.timeline,
      budget: safe.budget,
      goal: safe.goal,
      reference: safe.reference,
      restoredDraft: true,
      hasPreset: false,
    }
  }

  return {
    source: 'default',
    projectType: DEFAULT_TYPE,
    scale: DEFAULT_SCALE,
    timeline: DEFAULT_TIMELINE,
    budget: DEFAULT_BUDGET,
    goal: '',
    reference: '',
    restoredDraft: false,
    hasPreset: false,
  }
}
