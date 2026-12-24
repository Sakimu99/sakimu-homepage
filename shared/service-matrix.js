/**
 * /services 交付能力与 SLA 承诺矩阵纯逻辑（零外部依赖，供 React UI 与 Node 单测共用）。
 */
import { buildBriefDeepLink } from './brief.js'

export const MAX_MATRIX_QUERY_CHARS = 80

export const SERVICE_DELIVERABLE_CATEGORIES = Object.freeze([
  '全部',
  '架构交付',
  '源码与运维',
  '合规与验收',
  '售后保障',
])

export const SERVICE_DELIVERABLE_MATRIX = Object.freeze([
  Object.freeze({
    id: 'arch-prototype',
    category: '架构交付',
    title: '分阶段原型与技术方案书',
    sla: '开工前 2–3 工作日内确认',
    scope: '需求拆项清单、信息架构、接口契约与核心数据模型，确认无误后进入编码。',
    keywords: Object.freeze(['原型', '架构', '接口', '方案', 'openapi']),
  }),
  Object.freeze({
    id: 'arch-responsive',
    category: '架构交付',
    title: '双端响应式与 Core Web Vitals 达标',
    sla: '桌面 1440px + 移动 390px 零横向溢出',
    scope: '路由级懒加载分包、首屏体积严控、可访问性地标与严格安全响应头 (CSP)。',
    keywords: Object.freeze(['响应式', '性能', 'csp', 'cwv', '移动端', 'a11y']),
  }),
  Object.freeze({
    id: 'code-handover',
    category: '源码与运维',
    title: '100% 源码移交与 Git 工程规范',
    sla: '尾款结清当日移交完整仓库',
    scope: '前后端完整 TypeScript/ESM 源码、环境变量模板（零明文密钥）与自动化构建脚本。',
    keywords: Object.freeze(['源码', 'git', 'typescript', '移交', '私有化']),
  }),
  Object.freeze({
    id: 'ops-deploy',
    category: '源码与运维',
    title: '部署手册与自动化回归自检脚本',
    sla: '含 1 次生产环境协助上线',
    scope: '支持 Cloudflare Pages / Workers、Docker 或独立 Linux 服务器部署，附健康探测与日志规范。',
    keywords: Object.freeze(['部署', '运维', 'cloudflare', 'docker', '监控', 'ci']),
  }),
  Object.freeze({
    id: 'compliance-milestone',
    category: '合规与验收',
    title: '每周可运行演示与里程碑验收单',
    sla: '每周至少 1 次在线演示',
    scope: '按里程碑逐项核对交付物，确认范围内调整不追加隐藏费用，超出范围先报价再执行。',
    keywords: Object.freeze(['演示', '里程碑', '验收', '报价', '透明']),
  }),
  Object.freeze({
    id: 'compliance-invoice-nda',
    category: '合规与验收',
    title: '保密协议 (NDA) 与正规增值税发票',
    sla: '签约即可签署 NDA · 验收后 3 工作日开票',
    scope: '主体「长丰咲梦信息科技工作室（个体工商户）」提供正规发票，客户业务数据与源码严格保密。',
    keywords: Object.freeze(['nda', '保密', '发票', '合同', '合规']),
  }),
  Object.freeze({
    id: 'support-warranty',
    category: '售后保障',
    title: '上线后 30 天免费缺陷质保',
    sla: '严重故障 4 小时内响应 · 一般问题 24 小时内修复',
    scope: '覆盖已交付功能范围内的 Bug 修复与运行异常排查，保障平稳过渡到业务运营期。',
    keywords: Object.freeze(['质保', '售后', 'bug', '修复', 'sla', '响应']),
  }),
  Object.freeze({
    id: 'support-deposit-refund',
    category: '售后保障',
    title: '定金透明抵扣与开工前可退保障',
    sla: '定金全额抵扣尾款 · 未开工随时全额原路退回',
    scope: '在线定金仅用于锁定档期与前期需求评估，开工前若方案未达成一致可无理由退款。',
    keywords: Object.freeze(['定金', '退款', '保障', '抵扣', '支付宝']),
  }),
])

const VALID_CATEGORIES = new Set(SERVICE_DELIVERABLE_CATEGORIES)

/**
 * 按能力分类与多词关键词离线筛选服务交付能力与 SLA 矩阵（纯函数、大小写不敏感）。
 */
export function filterServiceDeliverables(rows = SERVICE_DELIVERABLE_MATRIX, options = {}) {
  const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : []
  const rawCat = typeof options?.category === 'string' ? options.category.trim() : ''
  const activeCategory = rawCat && VALID_CATEGORIES.has(rawCat) ? rawCat : '全部'
  const rawQuery = typeof options?.query === 'string' ? options.query.trim().slice(0, MAX_MATRIX_QUERY_CHARS) : ''
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)

  const items = list.filter((row) => {
    if (activeCategory !== '全部' && row.category !== activeCategory) {
      return false
    }
    if (tokens.length === 0) return true
    const kw = Array.isArray(row.keywords) ? row.keywords.join(' ') : ''
    const haystack = `${row.title ?? ''} ${row.category ?? ''} ${row.sla ?? ''} ${row.scope ?? ''} ${kw}`.toLowerCase()
    return tokens.every((tok) => haystack.includes(tok))
  })

  return {
    items,
    totalCount: list.length,
    matchedCount: items.length,
    activeCategory,
    query: rawQuery,
  }
}

export const DEFAULT_DELIVERY_TIMELINE_TIER_ID = 'web-fullstack'

const DELIVERY_TIMELINE_CATALOG = Object.freeze({
  'web-fullstack': Object.freeze({
    tierId: 'web-fullstack',
    tierName: '品牌官网启航版',
    cycleLabel: '典型工期 10 个工作日',
    totalDays: 10,
    stages: Object.freeze([
      Object.freeze({
        id: 'discovery',
        name: '需求对齐与信息架构',
        startDay: 1,
        endDay: 2,
        deliverable: '页面结构树、品牌视觉基调与字段清单',
        acceptanceCriteria: '双方确认页面范围、文案槽位与交互原型后开工',
      }),
      Object.freeze({
        id: 'build',
        name: '响应式开发与组件落地',
        startDay: 3,
        endDay: 6,
        deliverable: '桌面/移动端响应式页面、表单逻辑与基础动画',
        acceptanceCriteria: '提供在线预览地址，双端 1440px / 390px 零横向溢出',
      }),
      Object.freeze({
        id: 'qa',
        name: 'SEO 调优与跨端回归',
        startDay: 7,
        endDay: 8,
        deliverable: 'Meta/Sitemap/JSON-LD、CSP 安全头与性能压测报告',
        acceptanceCriteria: '核心页面可访问性与安全响应头自检全部通过',
      }),
      Object.freeze({
        id: 'launch',
        name: '协助上线与源码移交',
        startDay: 9,
        endDay: 10,
        deliverable: '完整 Git 源码仓库、部署文档与 30 天质保确认单',
        acceptanceCriteria: '正式域名 HTTPS 生效并完成仓库权限交接',
      }),
    ]),
  }),
  miniapp: Object.freeze({
    tierId: 'miniapp',
    tierName: '小程序业务版',
    cycleLabel: '典型工期 16 个工作日',
    totalDays: 16,
    stages: Object.freeze([
      Object.freeze({
        id: 'discovery',
        name: '业务流程与接口契约',
        startDay: 1,
        endDay: 3,
        deliverable: '小程序交互原型、数据模型与支付/登录接口文档',
        acceptanceCriteria: '确认小程序类目资质、核心页面流与报价拆项单',
      }),
      Object.freeze({
        id: 'build',
        name: '双端核心功能与支付联调',
        startDay: 4,
        endDay: 10,
        deliverable: '小程序前端页面、订单/支付闭环与轻量管理后台',
        acceptanceCriteria: '体验版可完整走通登录、下单、支付与后台查单流程',
      }),
      Object.freeze({
        id: 'qa',
        name: '真机兼容与合规自检',
        startDay: 11,
        endDay: 14,
        deliverable: 'iOS/Android 真机走查清单、隐私弹窗与备案材料指引',
        acceptanceCriteria: '核心业务零阻塞缺陷，满足平台审核与隐私合规要求',
      }),
      Object.freeze({
        id: 'launch',
        name: '提审发布与全套移交',
        startDay: 15,
        endDay: 16,
        deliverable: '前后端完整源码、管理后台账号与运维交接手册',
        acceptanceCriteria: '审核通过正式发布并进入 30 天免费缺陷质保期',
      }),
    ]),
  }),
  'ai-agent': Object.freeze({
    tierId: 'ai-agent',
    tierName: 'AI 智能体实战版',
    cycleLabel: '典型工期 18 个工作日',
    totalDays: 18,
    stages: Object.freeze([
      Object.freeze({
        id: 'discovery',
        name: '语料梳理与 Agent 架构',
        startDay: 1,
        endDay: 3,
        deliverable: '知识库切片策略、工具调用契约与模型成本估算表',
        acceptanceCriteria: '明确召回评测样本集、权限边界与月度 Token 预算上限',
      }),
      Object.freeze({
        id: 'build',
        name: 'RAG 检索与流式工作流开发',
        startDay: 4,
        endDay: 11,
        deliverable: '文档入库管线、带引用溯源多轮对话与速率控制模块',
        acceptanceCriteria: '测试环境稳定输出带出处回答并记录脱敏调用审计',
      }),
      Object.freeze({
        id: 'qa',
        name: '评测集调优与幻觉护栏',
        startDay: 12,
        endDay: 15,
        deliverable: '提示词工程手册、召回准确率评测报告与限流压测',
        acceptanceCriteria: '核心问答集达标且越权/敏感提示词拦截验证通过',
      }),
      Object.freeze({
        id: 'launch',
        name: '私有化部署与调优交接',
        startDay: 16,
        endDay: 18,
        deliverable: '完整源码、向量库/模型配置模板（零明文密钥）与交接培训',
        acceptanceCriteria: '生产环境上线验收通过，启动 30 天效果调优质保',
      }),
    ]),
  }),
  'admin-ops': Object.freeze({
    tierId: 'admin-ops',
    tierName: '全栈后台与运维版',
    cycleLabel: '典型工期 22 个工作日',
    totalDays: 22,
    stages: Object.freeze([
      Object.freeze({
        id: 'discovery',
        name: '领域建模与 RBAC 方案',
        startDay: 1,
        endDay: 4,
        deliverable: '角色权限矩阵、数据库 ER 设计与 OpenAPI 接口规范',
        acceptanceCriteria: '审批流、组织架构与导出字段经业务方书面确认',
      }),
      Object.freeze({
        id: 'build',
        name: '前后端中台与审计开发',
        startDay: 5,
        endDay: 14,
        deliverable: '多角色管理台、安全报表导出、操作审计与告警钩子',
        acceptanceCriteria: '每周演示可运行版本，核心业务模块联调通过',
      }),
      Object.freeze({
        id: 'qa',
        name: '安全渗透自检与压测回归',
        startDay: 15,
        endDay: 19,
        deliverable: '权限越权单测、防公式注入 CSV 校验与健康探测脚本',
        acceptanceCriteria: '自动化单测与回归门禁 100% 通过，高危隐患清零',
      }),
      Object.freeze({
        id: 'launch',
        name: '生产部署与运维体系交付',
        startDay: 20,
        endDay: 22,
        deliverable: '前后端源码、Docker/CI 部署脚本、备份与应急运维手册',
        acceptanceCriteria: '生产环境试运行验收签字并完成完整技术移交',
      }),
    ]),
  }),
})

export const DELIVERY_TIMELINE_TIERS = Object.freeze(
  Object.values(DELIVERY_TIMELINE_CATALOG).map((entry) =>
    Object.freeze({
      id: entry.tierId,
      name: entry.tierName,
      cycleLabel: entry.cycleLabel,
      totalDays: entry.totalDays,
    }),
  ),
)

/**
 * 按服务档位返回确定性 4 阶段交付里程碑时间线预览（起止天区间连续且累计总天数严格守恒；未知档位安全回退默认档位）。
 */
export function buildDeliveryTimelinePreview(tierId) {
  const normalized = typeof tierId === 'string' ? tierId.trim().toLowerCase() : ''
  const matched = Object.prototype.hasOwnProperty.call(DELIVERY_TIMELINE_CATALOG, normalized)
    ? DELIVERY_TIMELINE_CATALOG[normalized]
    : null
  const spec = matched || DELIVERY_TIMELINE_CATALOG[DEFAULT_DELIVERY_TIMELINE_TIER_ID]

  const stages = spec.stages.map((stage, idx) => {
    const durationDays = stage.endDay - stage.startDay + 1
    return {
      index: idx + 1,
      id: stage.id,
      name: stage.name,
      startDay: stage.startDay,
      endDay: stage.endDay,
      durationDays,
      dayRangeLabel: `Day ${stage.startDay}–${stage.endDay}`,
      sharePct: spec.totalDays > 0 ? Math.round((durationDays / spec.totalDays) * 100) : 0,
      deliverable: stage.deliverable,
      acceptanceCriteria: stage.acceptanceCriteria,
    }
  })

  return {
    tierId: spec.tierId,
    tierName: spec.tierName,
    cycleLabel: spec.cycleLabel,
    totalDays: spec.totalDays,
    isFallback: !matched,
    stages,
  }
}

const TIMELINE_BRIEF_PRESETS = Object.freeze({
  'web-fullstack': Object.freeze({
    projectType: '网站 / 官网',
    scale: '标准业务版',
    timeline: '越快越好 (2 周内)',
    budget: '¥5,000 ~ ¥1万',
  }),
  miniapp: Object.freeze({
    projectType: '小程序',
    scale: '标准业务版',
    timeline: '常规排期 (3~6 周)',
    budget: '¥1万 ~ ¥3万',
  }),
  'ai-agent': Object.freeze({
    projectType: 'AI 应用',
    scale: '标准业务版',
    timeline: '常规排期 (3~6 周)',
    budget: '¥1万 ~ ¥3万',
  }),
  'admin-ops': Object.freeze({
    projectType: '管理系统',
    scale: '企业定制 / 多端集成',
    timeline: '常规排期 (3~6 周)',
    budget: '¥1万 ~ ¥3万',
  }),
})

const PROJECT_TYPE_TO_TIMELINE_TIER = Object.freeze({
  '网站 / 官网': 'web-fullstack',
  小程序: 'miniapp',
  'AI 应用': 'ai-agent',
  管理系统: 'admin-ops',
  '移动 App': 'admin-ops',
})

/**
 * 将 /contact 需求简报项目类型映射为最匹配的 4 阶段交付时间线档位（未知类型安全回退默认档位）。
 */
export function resolveDeliveryTimelineTierForProjectType(projectType) {
  const key = typeof projectType === 'string' ? projectType.trim() : ''
  if (Object.prototype.hasOwnProperty.call(PROJECT_TYPE_TO_TIMELINE_TIER, key)) {
    return PROJECT_TYPE_TO_TIMELINE_TIER[key]
  }
  return DEFAULT_DELIVERY_TIMELINE_TIER_ID
}

/**
 * 构建 /services 交付里程碑时间线 -> /contact 需求确认单白名单深链（纯相对路径，未知档位安全回退默认档位）。
 */
export function buildTimelineContactHref(tierId) {
  const preview = buildDeliveryTimelinePreview(tierId)
  const preset = TIMELINE_BRIEF_PRESETS[preview.tierId] || TIMELINE_BRIEF_PRESETS[DEFAULT_DELIVERY_TIMELINE_TIER_ID]
  return buildBriefDeepLink({
    projectType: preset.projectType,
    scale: preset.scale,
    timeline: preset.timeline,
    budget: preset.budget,
    goal: `按「${preview.tierName}」4 阶段交付节奏（共 ${preview.totalDays} 个工作日）推进评估与落地`,
    reference: `交付时间线 · ${preview.tierName}（${preview.totalDays} 工作日）`,
  })
}
