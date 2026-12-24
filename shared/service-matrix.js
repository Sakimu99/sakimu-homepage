/**
 * /services 交付能力与 SLA 承诺矩阵纯逻辑（零外部依赖，供 React UI 与 Node 单测共用）。
 */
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
