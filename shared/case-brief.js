/**
 * /cases 公开案例可打印规格书与双案例对比 Markdown 简报纯逻辑（零外部依赖，零 DOM，UTF-8 安全截断）。
 */
export const MAX_CASE_BRIEF_BYTES = 16_384

const INVISIBLE_FORMAT_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
const WHITESPACE_RE = /\s+/g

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

export function sanitizeCaseMarkdownInline(raw, maxChars = 160) {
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

function sanitizeStringList(list, maxItems = 12, maxItemChars = 160) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    const cleaned = sanitizeCaseMarkdownInline(raw, maxItemChars)
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= maxItems) break
  }
  return out
}

function resolveTierAndBudget(item) {
  const preset = item && typeof item.briefPreset === 'object' && item.briefPreset ? item.briefPreset : {}
  const parts = [
    sanitizeCaseMarkdownInline(preset.scale, 48),
    sanitizeCaseMarkdownInline(preset.budget, 48),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : '按需求模块评估'
}

/**
 * 生成单个案例的脱敏结构化 Markdown 规格书（HTML/Markdown 转义、剥离控制与双向覆盖字符、UTF-8 码点安全 <= 16 KiB）。
 */
export function buildCaseSpecMarkdown(caseItem, options = {}) {
  const item = caseItem && typeof caseItem === 'object' ? caseItem : {}
  const maxBytes =
    typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 256
      ? Math.min(Math.trunc(options.maxBytes), MAX_CASE_BRIEF_BYTES)
      : MAX_CASE_BRIEF_BYTES

  const name = sanitizeCaseMarkdownInline(item.name, 96) || '未命名案例'
  const kind = sanitizeCaseMarkdownInline(item.kind, 48) || '通用方案'
  const cycle = sanitizeCaseMarkdownInline(item.typicalCycle, 48) || '按需评估'
  const summary = sanitizeCaseMarkdownInline(item.summary, 280)
  const tierBudget = resolveTierAndBudget(item)
  const highlights = sanitizeStringList(item.highlights, 10, 180)
  const architecture = sanitizeStringList(item.architecture, 10, 220)
  const deliverables = sanitizeStringList(item.deliverables, 10, 180)
  const stack = sanitizeStringList(item.stack, 16, 48)

  const lines = [
    `# ${name} · 交付规格书`,
    '',
    `- 业务类别：${kind}`,
    `- 参考周期：${cycle}`,
    `- 建议档位与预算：${tierBudget}`,
  ]

  if (summary) {
    lines.push('', '## 方案概述', '', summary)
  }

  if (highlights.length > 0) {
    lines.push('', '## 核心亮点', '')
    for (const h of highlights) lines.push(`- ${h}`)
  }

  if (architecture.length > 0) {
    lines.push('', '## 技术架构要点', '')
    for (const a of architecture) lines.push(`- ${a}`)
  }

  if (deliverables.length > 0) {
    lines.push('', '## 标准交付清单', '')
    for (const d of deliverables) lines.push(`- [x] ${d}`)
  }

  if (stack.length > 0) {
    lines.push('', '## 核心技术栈', '', stack.join(' · '))
  }

  lines.push('', '---', '来源：咲梦信息科技工作室 (https://sakimu.cn/cases)')

  const clamped = clampUtf8CodePoints(`${lines.join('\n')}\n`, maxBytes)
  return {
    markdown: clamped.text,
    title: name,
    byteLength: clamped.byteLength,
    truncated: clamped.truncated,
  }
}

/**
 * 生成双案例横向对比 Markdown 简报（HTML/Markdown 转义、剥离控制字符、UTF-8 码点安全 <= 16 KiB）。
 */
export function buildComparisonBriefMarkdown(caseA, caseB, options = {}) {
  const a = caseA && typeof caseA === 'object' ? caseA : {}
  const b = caseB && typeof caseB === 'object' ? caseB : {}
  const maxBytes =
    typeof options.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 256
      ? Math.min(Math.trunc(options.maxBytes), MAX_CASE_BRIEF_BYTES)
      : MAX_CASE_BRIEF_BYTES

  const nameA = sanitizeCaseMarkdownInline(a.name, 80) || '案例 A'
  const nameB = sanitizeCaseMarkdownInline(b.name, 80) || '案例 B'
  const kindA = sanitizeCaseMarkdownInline(a.kind, 48) || '—'
  const kindB = sanitizeCaseMarkdownInline(b.kind, 48) || '—'
  const cycleA = sanitizeCaseMarkdownInline(a.typicalCycle, 48) || '—'
  const cycleB = sanitizeCaseMarkdownInline(b.typicalCycle, 48) || '—'
  const tierA = resolveTierAndBudget(a)
  const tierB = resolveTierAndBudget(b)
  const stackA = sanitizeStringList(a.stack, 12, 40)
  const stackB = sanitizeStringList(b.stack, 12, 40)
  const stackBSet = new Set(stackB.map((s) => s.toLowerCase()))
  const sharedStack = stackA.filter((s) => stackBSet.has(s.toLowerCase()))
  const highlightsA = sanitizeStringList(a.highlights, 6, 120).join('；') || '—'
  const highlightsB = sanitizeStringList(b.highlights, 6, 120).join('；') || '—'
  const delivA = sanitizeStringList(a.deliverables, 6, 120).join('；') || '—'
  const delivB = sanitizeStringList(b.deliverables, 6, 120).join('；') || '—'

  const lines = [
    `# 案例横向对比简报：${nameA} vs ${nameB}`,
    '',
    `| 对比维度 | ${nameA} | ${nameB} |`,
    '| --- | --- | --- |',
    `| 业务类别 | ${kindA} | ${kindB} |`,
    `| 建议档位与预算 | ${tierA} | ${tierB} |`,
    `| 参考交付周期 | ${cycleA} | ${cycleB} |`,
    `| 核心技术栈 | ${stackA.join(' · ') || '—'} | ${stackB.join(' · ') || '—'} |`,
    `| 核心亮点 | ${highlightsA} | ${highlightsB} |`,
    `| 标准交付物 | ${delivA} | ${delivB} |`,
    '',
    `- 共同技术栈：${sharedStack.length > 0 ? sharedStack.join(' · ') : '两者面向不同技术栈场景'}`,
    '- 咨询入口：https://sakimu.cn/contact',
  ]

  const clamped = clampUtf8CodePoints(`${lines.join('\n')}\n`, maxBytes)
  return {
    markdown: clamped.text,
    sharedStack,
    byteLength: clamped.byteLength,
    truncated: clamped.truncated,
  }
}
