import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  ESTIMATOR_MILESTONE_STAGES,
  ESTIMATOR_MODULES,
  ESTIMATOR_PROJECT_TYPES,
  MAX_ESTIMATE_SUMMARY_CHARS,
  buildEstimatorDeepLink,
  buildMilestoneSchedule,
  calculateProjectEstimate,
  formatBudgetRange,
  formatServiceComparisonMarkdown,
  parseEstimatorDeepLink,
} from '../shared/estimator.js'
import {
  ADMIN_DATE_WINDOWS,
  ADMIN_ORDER_SORT_KEYS,
  MAX_FILTER_QUERY_CHARS,
  ORDER_AGING_URGENT_HOURS,
  ORDER_AGING_WARN_HOURS,
  classifyOrderAging,
  extractCaseKinds,
  filterAdminOrders,
  filterAgingPendingOrders,
  filterCases,
  filterOrdersByDateWindow,
  sortAdminOrders,
  summarizeFilteredOrders,
} from '../shared/filters.js'
import {
  BRIEF_MARKDOWN_FILENAME,
  BRIEF_PROJECT_TYPES,
  MAX_BRIEF_DEEP_LINK_QUERY_CHARS,
  MAX_BRIEF_GOAL_CHARS,
  buildBriefDeepLink,
  buildBriefMarkdownDocument,
  buildProjectBrief,
  parseBriefDeepLink,
  sanitizeBriefText,
} from '../shared/brief.js'
import {
  BRIEF_DRAFT_STORAGE_KEY,
  MAX_BRIEF_DRAFT_BYTES,
  clearBriefDraft,
  parseBriefDraft,
  readBriefDraft,
  resolveInitialBriefState,
  serializeBriefDraft,
  writeBriefDraft,
} from '../shared/brief-draft.js'
import {
  BRIEF_READINESS_DIMENSIONS,
  evaluateBriefReadiness,
  isValidBriefContact,
} from '../shared/brief-readiness.js'
import {
  MAX_CASE_COMPARE,
  buildCaseComparisonMatrix,
  buildCompareContactHref,
  extractCaseTechFacets,
  filterCasesByTechStack,
  normalizeCaseCompareIds,
  toggleCaseCompare,
} from '../shared/case-compare.js'
import {
  ADMIN_OPS_SNAPSHOT_SCHEMA,
  CUSTOMER_COHORT_DEFS,
  MAX_ADMIN_OPS_SNAPSHOT_BYTES,
  MAX_CSV_EXPORT_ROWS,
  MAX_EXECUTIVE_DIGEST_BYTES,
  ORDER_DAYPART_DEFS,
  ORDER_WEEKTYPE_DEFS,
  PAYMENT_CHANNEL_DEFS,
  buildAdminExecutiveDigestMarkdown,
  buildAdminExecutiveSnapshotJson,
  buildFilteredOrdersCsv,
  buildOrdersCsv,
  computeConversionLatencyAndTierFunnel,
  computeCustomerFrequencyCohorts,
  computeFilteredShareSummary,
  computeLifecycleBottleneckReport,
  computeOrderAgingBucketsAndWeeklyTrend,
  computeOrderDaypartCadence,
  computeOrderReconciliationSummary,
  computePaymentChannelSplit,
  computePeriodComparison,
  computeProjectTypeBreakdown,
  computeRefundAndNetMetrics,
  enrichAdminStats,
  escapeCsvField,
  evaluateAdminOrderAnomalies,
  sanitizeCsvCell,
} from '../shared/order-analytics.js'
import {
  MAX_CASE_BRIEF_BYTES,
  buildCaseSpecMarkdown,
  buildComparisonBriefMarkdown,
} from '../shared/case-brief.js'
import {
  MAX_SERVICE_QUOTE_BYTES,
  buildServiceComparisonQuoteMarkdown,
  computeServicePackageDiff,
} from '../shared/service-quote.js'
import {
  DEFAULT_DELIVERY_TIMELINE_TIER_ID,
  DELIVERY_TIMELINE_TIERS,
  SERVICE_DELIVERABLE_CATEGORIES,
  SERVICE_DELIVERABLE_MATRIX,
  buildDeliveryTimelinePreview,
  buildTimelineContactHref,
  filterServiceDeliverables,
  resolveDeliveryTimelineTierForProjectType,
} from '../shared/service-matrix.js'
import {
  MAX_RECEIPT_FIELD_CHARS,
  buildOrderLifecycleSteps,
  formatAdminReconciliationSummary,
  formatDepositReceiptText,
  formatFollowUpReminderText,
  formatReceiptAmountYuan,
  sanitizeReceiptField,
} from '../shared/receipt.js'
import { PROJECT_TYPES, STATUS_LABEL } from '../shared/service.js'

describe('order analytics & CSV formula-injection defense', () => {
  it('enriches admin stats with accurate conversion_rate, unpaid_or_closed, and cent precision', () => {
    const empty = enrichAdminStats({ total: 0, pending: 0, paid: 0, closed: 0, refunded: 0, total_paid_amount: '0.00' })
    assert.deepEqual(empty, {
      total: 0,
      pending: 0,
      paid: 0,
      closed: 0,
      refunded: 0,
      unpaid_or_closed: 0,
      total_paid_amount: '0.00',
      conversion_rate: 0,
    })

    const mixed = enrichAdminStats({
      total: 3,
      pending: 1,
      paid: 1,
      closed: 1,
      refunded: 0,
      total_paid_amount: '15.05',
    })
    assert.equal(mixed.unpaid_or_closed, 2)
    assert.equal(mixed.conversion_rate, 33.3)
    assert.equal(mixed.total_paid_amount, '15.05')

    const sanitized = enrichAdminStats({
      total: -5,
      pending: Number.NaN,
      paid: 2,
      total_paid_amount: 'invalid',
    })
    assert.equal(sanitized.total, 0)
    assert.equal(sanitized.pending, 0)
    assert.equal(sanitized.total_paid_amount, '0.00')
    assert.equal(sanitized.conversion_rate, 0)
  })

  it('neutralizes all OWASP CSV formula prefixes (= + - @ \\t \\r and leading whitespace)', () => {
    const payloads = [
      '=CMD|\' /C calc\'!A0',
      '+13800001111',
      '-2+3',
      '@SUM(1+1)',
      '\t=1+1',
      '\r=1+1',
      '   =HYPERLINK("https://evil.example")',
      ' \t+100',
    ]
    for (const payload of payloads) {
      const sanitized = sanitizeCsvCell(payload)
      assert.ok(sanitized.startsWith("'"), `expected leading single quote for ${JSON.stringify(payload)}`)
    }

    assert.equal(sanitizeCsvCell('normal text'), 'normal text')
    assert.equal(sanitizeCsvCell('a\u0000b'), 'ab')
    assert.equal(sanitizeCsvCell(null), '')
    assert.equal(escapeCsvField('a, "b"\nc'), '"a, ""b""\nc"')
    assert.equal(escapeCsvField('=1+1,"x"'), '"\'=1+1,""x"""')
  })

  it('builds UTF-8 BOM RFC 4180 CSV, neutralizes malicious fields, and enforces row cap', () => {
    const orders = [
      {
        out_trade_no: 'SM202612240001',
        status: 'PAID',
        amount: '5.00',
        refunded_amount: '0.00',
        pay_method: 'page',
        buyer: {
          name: '=HYPERLINK("https://evil.example")',
          contact: '+8613800001111',
          type: 'AI 应用',
          remark: '@SUM(A1:A2),含"引号"',
        },
        trade_no: '202612240001',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:01:00.000Z',
      },
    ]

    const csv = buildOrdersCsv(orders, STATUS_LABEL)
    assert.ok(csv.startsWith('\uFEFF'))
    assert.ok(csv.endsWith('\r\n'))
    const lines = csv.slice(1).trimEnd().split('\r\n')
    assert.equal(lines.length, 2)
    assert.ok(lines[0].includes('订单号,状态,状态码,金额(CNY)'))
    assert.ok(lines[1].includes('"\'=HYPERLINK(""https://evil.example"")"'))
    assert.ok(lines[1].includes("'+8613800001111"))
    assert.ok(lines[1].includes('"\'@SUM(A1:A2),含""引号"""'))

    // Bounded row cap <= MAX_CSV_EXPORT_ROWS
    const oversized = Array.from({ length: MAX_CSV_EXPORT_ROWS + 25 }, (_, i) => ({
      out_trade_no: `SM${i}`,
      status: 'PENDING',
      amount: '5.00',
      buyer: { name: 'u', contact: '13800000000', type: '其他', remark: '' },
    }))
    const cappedLines = buildOrdersCsv(oversized, STATUS_LABEL).slice(1).trimEnd().split('\r\n')
    assert.equal(cappedLines.length, MAX_CSV_EXPORT_ROWS + 1)
  })
})

describe('interactive project scope & timeline estimator', () => {
  it('maps every estimator project type to a valid deposit PROJECT_TYPES value', () => {
    for (const pt of ESTIMATOR_PROJECT_TYPES) {
      assert.ok(PROJECT_TYPES.includes(pt.depositType), `${pt.id} depositType ${pt.depositType} must be valid`)
      const est = calculateProjectEstimate({ projectTypeId: pt.id })
      assert.equal(est.projectTypeId, pt.id)
      assert.ok(est.minDays >= 1 && est.maxDays > est.minDays)
      assert.ok(est.minBudget >= 500 && est.maxBudget > est.minBudget)
      assert.ok(est.summaryText.length <= MAX_ESTIMATE_SUMMARY_CHARS)
    }
  })

  it('adds deduplicated known modules, applies urgency factors, and caps summary <= 200 chars', () => {
    const base = calculateProjectEstimate({ projectTypeId: 'web-fullstack', moduleIds: [], urgencyId: 'standard' })
    const withMods = calculateProjectEstimate({
      projectTypeId: 'web-fullstack',
      moduleIds: ['payment', 'payment', 'ops-deploy', 'unknown-mod'],
      urgencyId: 'standard',
    })
    assert.deepEqual(withMods.moduleIds, ['payment', 'ops-deploy'])
    assert.ok(withMods.minDays > base.minDays)
    assert.ok(withMods.minBudget > base.minBudget)

    const fast = calculateProjectEstimate({
      projectTypeId: 'web-fullstack',
      moduleIds: ['payment', 'ops-deploy'],
      urgencyId: 'fast',
    })
    assert.ok(fast.maxDays < withMods.maxDays)
    assert.ok(fast.minBudget > withMods.minBudget)

    const flexible = calculateProjectEstimate({
      projectTypeId: 'web-fullstack',
      moduleIds: ['payment', 'ops-deploy'],
      urgencyId: 'flexible',
    })
    assert.ok(flexible.maxDays > withMods.maxDays)
    assert.ok(flexible.minBudget < withMods.minBudget)

    // All 5 modules selected + longest type name still fits <= 200 chars for #deposit-remark
    const allModules = calculateProjectEstimate({
      projectTypeId: 'mobile-app',
      moduleIds: ESTIMATOR_MODULES.map((m) => m.id),
      urgencyId: 'fast',
    })
    assert.equal(allModules.moduleIds.length, ESTIMATOR_MODULES.length)
    assert.ok(allModules.summaryText.length <= MAX_ESTIMATE_SUMMARY_CHARS)
    assert.equal(formatBudgetRange(8000, 18000), '¥8,000 ~ ¥1.8万')
  })

  it('falls back safely on unknown project type or urgency', () => {
    const est = calculateProjectEstimate({ projectTypeId: 'nonexistent', moduleIds: null, urgencyId: 'warp-speed' })
    assert.equal(est.projectTypeId, 'ai-agent')
    assert.equal(est.urgencyId, 'standard')
    assert.deepEqual(est.moduleIds, [])
  })

  it('builds and parses strictly whitelisted service-to-estimator deep links while rejecting tampered params', () => {
    const url = buildEstimatorDeepLink({
      projectTypeId: 'admin-ops',
      moduleIds: ['auth-rbac', 'ops-deploy', 'auth-rbac', '<script>'],
      urgencyId: 'fast',
      target: 'estimator',
    })
    assert.equal(url, '/?est_type=admin-ops&est_mods=auth-rbac%2Cops-deploy&est_urgency=fast#estimator')

    const parsed = parseEstimatorDeepLink(url.split('?')[1].split('#')[0])
    assert.deepEqual(parsed, {
      hasPreset: true,
      projectTypeId: 'admin-ops',
      moduleIds: ['auth-rbac', 'ops-deploy'],
      urgencyId: 'fast',
    })

    // Unknown target & unknown IDs fall back cleanly without injecting invalid values
    const sanitizedUrl = buildEstimatorDeepLink({
      projectTypeId: 'evil-type',
      moduleIds: ['bad-mod'],
      urgencyId: 'bad-urg',
      target: 'javascript:alert(1)',
    })
    assert.equal(sanitizedUrl, '/?est_type=ai-agent#estimator')

    assert.equal(parseEstimatorDeepLink('?est_type=unknown&est_mods=nope&est_urgency=nope').hasPreset, false)
    assert.equal(parseEstimatorDeepLink(`?est_type=${'a'.repeat(300)}`).hasPreset, false)
  })

  it('splits estimator budgets into 3 exact integer-cent milestones (20/50/30) with zero cent drift', () => {
    assert.deepEqual(
      ESTIMATOR_MILESTONE_STAGES.map((s) => s.ratioPct),
      [20, 50, 30],
    )

    // Standard estimate total (exact even cents)
    const sched = buildMilestoneSchedule(1_000_000, 2_400_000, 12, 22)
    assert.equal(sched.stages.length, 3)
    assert.equal(
      sched.stages.reduce((acc, s) => acc + s.minCents, 0),
      1_000_000,
    )
    assert.equal(
      sched.stages.reduce((acc, s) => acc + s.maxCents, 0),
      2_400_000,
    )
    assert.equal(sched.stages[0].minYuan, '2000.00')
    assert.equal(sched.stages[1].minYuan, '5000.00')
    assert.equal(sched.stages[2].minYuan, '3000.00')

    // Indivisible cent totals must reconcile remainder with zero cent drift
    for (const [minC, maxC] of [
      [333, 10001],
      [1, 7],
      [99999, 123457],
    ]) {
      const odd = buildMilestoneSchedule(minC, maxC, 10, 15)
      assert.equal(
        odd.stages.reduce((acc, s) => acc + s.minCents, 0),
        minC,
      )
      assert.equal(
        odd.stages.reduce((acc, s) => acc + s.maxCents, 0),
        maxC,
      )
      assert.equal(
        odd.stages.reduce((acc, s) => acc + s.minDays, 0),
        10,
      )
      assert.equal(
        odd.stages.reduce((acc, s) => acc + s.maxDays, 0),
        15,
      )
    }

    // Invalid / negative / reversed bounds degrade safely
    const zero = buildMilestoneSchedule(-500, Number.NaN, -3, 0)
    assert.equal(zero.totalMinCents, 0)
    assert.equal(zero.totalMaxCents, 0)
    assert.deepEqual(
      zero.stages.map((s) => s.minCents),
      [0, 0, 0],
    )
    const reversed = buildMilestoneSchedule(5000, 1000)
    assert.equal(reversed.totalMinCents, 5000)
    assert.equal(reversed.totalMaxCents, 5000)

    // Worst-case all-5-modules estimator -> /contact brief deep link stays within MAX_BRIEF_DEEP_LINK_QUERY_CHARS
    const maxEst = calculateProjectEstimate({
      projectTypeId: 'mobile-app',
      moduleIds: ESTIMATOR_MODULES.map((m) => m.id),
      urgencyId: 'fast',
    })
    const briefHref = buildBriefDeepLink({
      projectType: maxEst.depositType,
      goal: maxEst.summaryText,
      reference: '首页估算器',
    })
    const queryPart = briefHref.slice(briefHref.indexOf('?'), briefHref.indexOf('#'))
    assert.ok(queryPart.length <= MAX_BRIEF_DEEP_LINK_QUERY_CHARS)
    const parsedBrief = parseBriefDeepLink(queryPart)
    assert.equal(parsedBrief.hasPreset, true)
    assert.equal(parsedBrief.projectType, '移动 App')
  })
})

describe('case-study & admin order filter helpers', () => {
  const sampleCases = [
    {
      name: '咲梦工作室官网',
      kind: '品牌站点',
      summary: 'React 19 官网与定金系统',
      highlights: ['多页面结构'],
      stack: ['React 19', 'Cloudflare Pages'],
    },
    {
      name: '在线支付与订单后台',
      kind: '支付模块',
      summary: '双通道支付宝定金',
      highlights: ['RSA2 验签'],
      stack: ['Node.js', 'KV'],
    },
    {
      name: 'AI 知识库问答样例',
      kind: 'AI 应用',
      summary: '检索增强问答助手',
      highlights: ['原文出处回溯'],
      stack: ['RAG', 'Function Calling'],
    },
  ]

  it('extracts unique case kinds and filters by kind + case-insensitive multi-token query', () => {
    assert.deepEqual(extractCaseKinds(sampleCases), ['品牌站点', '支付模块', 'AI 应用'])
    assert.equal(filterCases(sampleCases, { kind: 'AI 应用' }).length, 1)
    assert.equal(filterCases(sampleCases, { query: 'rag 出处' }).length, 1)
    assert.equal(filterCases(sampleCases, { kind: '支付模块', query: 'kv rsa2' }).length, 1)
    assert.equal(filterCases(sampleCases, { kind: 'AI 应用', query: 'kv' }).length, 0)
    assert.equal(filterCases(sampleCases, { query: 'x'.repeat(MAX_FILTER_QUERY_CHARS + 50) }).length, 0)
  })

  it('filters admin orders by status and keyword across order no, project type, buyer, and remark', () => {
    const orders = [
      {
        out_trade_no: 'SM202612240001',
        trade_no: '202612249901',
        status: 'PAID',
        status_label: '已支付',
        buyer: { name: '小林', contact: '13800001111', type: 'AI 应用', remark: '[估算] 智能体' },
      },
      {
        out_trade_no: 'SM202612240002',
        trade_no: null,
        status: 'PENDING',
        status_label: '待支付',
        buyer: { name: '阿明', contact: '13900002222', type: '管理系统', remark: '云原生监控' },
      },
    ]

    assert.equal(filterAdminOrders(orders, { status: 'PAID' }).length, 1)
    assert.equal(filterAdminOrders(orders, { query: 'SM202612240002' }).length, 1)
    assert.equal(filterAdminOrders(orders, { query: '管理系统 云原生' }).length, 1)
    assert.equal(filterAdminOrders(orders, { query: 'ai 智能体' }).length, 1)
    assert.equal(filterAdminOrders(orders, { status: 'PAID', query: '云原生' }).length, 0)
  })

  it('sorts admin orders deterministically across all 5 sort keys without mutating input', () => {
    assert.deepEqual(ADMIN_ORDER_SORT_KEYS, ['newest', 'oldest', 'amount_desc', 'amount_asc', 'status'])
    const sample = [
      { out_trade_no: 'SM003', status: 'PENDING', amount: '5.00', created_at: '2026-12-24T09:00:00.000Z' },
      { out_trade_no: 'SM001', status: 'PAID', amount: '15.00', created_at: '2026-12-24T11:00:00.000Z' },
      { out_trade_no: 'SM002', status: 'CLOSED', amount: '5.00', created_at: '2026-12-24T09:00:00.000Z' },
      { out_trade_no: 'SM004', status: 'REFUNDED', amount: '8.50', created_at: null },
    ]
    const originalIds = sample.map((o) => o.out_trade_no)

    // newest: valid dates desc, tie-break by out_trade_no asc, invalid/null dates last
    assert.deepEqual(
      sortAdminOrders(sample, 'newest').map((o) => o.out_trade_no),
      ['SM001', 'SM002', 'SM003', 'SM004'],
    )
    // oldest: valid dates asc, tie-break by out_trade_no asc, invalid/null dates last
    assert.deepEqual(
      sortAdminOrders(sample, 'oldest').map((o) => o.out_trade_no),
      ['SM002', 'SM003', 'SM001', 'SM004'],
    )
    // amount_desc & amount_asc with deterministic tie-break on SM002 vs SM003
    assert.deepEqual(
      sortAdminOrders(sample, 'amount_desc').map((o) => o.out_trade_no),
      ['SM001', 'SM004', 'SM002', 'SM003'],
    )
    assert.deepEqual(
      sortAdminOrders(sample, 'amount_asc').map((o) => o.out_trade_no),
      ['SM002', 'SM003', 'SM004', 'SM001'],
    )
    // status rank: PAID -> PENDING -> REFUNDED -> CLOSED
    assert.deepEqual(
      sortAdminOrders(sample, 'status').map((o) => o.out_trade_no),
      ['SM001', 'SM003', 'SM004', 'SM002'],
    )
    // Unknown sort key falls back to newest; input array not mutated
    assert.deepEqual(
      sortAdminOrders(sample, 'unknown_key').map((o) => o.out_trade_no),
      ['SM001', 'SM002', 'SM003', 'SM004'],
    )
    assert.deepEqual(
      sample.map((o) => o.out_trade_no),
      originalIds,
    )
  })

  it('filters orders by 7d/30d date windows and computes cent-exact paid subtotals without float drift', () => {
    assert.deepEqual(ADMIN_DATE_WINDOWS, ['all', '7d', '30d'])
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z')
    const orders = [
      { out_trade_no: 'SM1', status: 'PAID', amount: '0.10', created_at: '2026-12-22T12:00:00.000Z' }, // 2d ago
      { out_trade_no: 'SM2', status: 'PARTIALLY_REFUNDED', amount: '0.20', created_at: '2026-12-10T12:00:00.000Z' }, // 14d ago
      { out_trade_no: 'SM3', status: 'PAID', amount: '5.00', created_at: '2026-11-01T12:00:00.000Z' }, // 53d ago
      { out_trade_no: 'SM4', status: 'PENDING', amount: '5.00', created_at: '2026-12-23T12:00:00.000Z' }, // 1d ago, unpaid
      { out_trade_no: 'SM5', status: 'PAID', amount: '5.00', created_at: null }, // invalid date
    ]

    assert.equal(filterOrdersByDateWindow(orders, 'all', nowMs).length, 5)
    assert.deepEqual(
      filterOrdersByDateWindow(orders, '7d', nowMs).map((o) => o.out_trade_no),
      ['SM1', 'SM4'],
    )
    assert.deepEqual(
      filterOrdersByDateWindow(orders, '30d', nowMs).map((o) => o.out_trade_no),
      ['SM1', 'SM2', 'SM4'],
    )

    // 0.10 + 0.20 must be exact 0.30 (30 cents), excluding PENDING SM4
    const summary30d = summarizeFilteredOrders(filterOrdersByDateWindow(orders, '30d', nowMs))
    assert.deepEqual(summary30d, {
      matchedCount: 3,
      paidCount: 2,
      paidSubtotalCents: 30,
      paidSubtotal: '0.30',
    })
  })

  it('builds sanitized project requirement briefs aligned to PROJECT_TYPES with whitelisted estimator deep links', () => {
    for (const item of BRIEF_PROJECT_TYPES) {
      assert.ok(PROJECT_TYPES.includes(item.value), `${item.value} must exist in PROJECT_TYPES`)
    }
    const brief = buildProjectBrief({
      projectType: '管理系统',
      goal: '  需要多角色权限\x00与报表导出\n支持私有部署  ',
      reference: 'https://sakimu.cn',
    })
    assert.equal(brief.projectType, '管理系统')
    assert.equal(brief.estimatorTypeId, 'admin-ops')
    assert.equal(brief.estimatorHref, '/?est_type=admin-ops#estimator')
    assert.ok(brief.briefText.includes('- 项目类型：管理系统'))
    assert.ok(brief.briefText.includes('需要多角色权限与报表导出 支持私有部署'))
    assert.ok(brief.briefText.includes('- 参考案例：https://sakimu.cn'))

    // Unknown options fall back cleanly; goal text capped to MAX_BRIEF_GOAL_CHARS
    const fallback = buildProjectBrief({ projectType: 'invalid', scale: 'bad', timeline: 'bad', budget: 'bad' })
    assert.equal(fallback.projectType, 'AI 应用')
    assert.equal(sanitizeBriefText('a'.repeat(MAX_BRIEF_GOAL_CHARS + 50)).length, MAX_BRIEF_GOAL_CHARS)
  })

  it('builds and parses strictly whitelisted /cases -> /contact brief deep links and rejects tampered/oversized queries', () => {
    const href = buildBriefDeepLink({
      projectType: '管理系统',
      scale: '标准业务版',
      timeline: '常规排期 (3~6 周)',
      budget: '¥1万 ~ ¥3万',
      goal: '在线支付\x00与订单后台\n对账导出',
      reference: '在线支付与订单后台样例',
    })
    assert.ok(href.startsWith('/contact?'))
    assert.ok(href.endsWith('#brief-builder'))

    const parsed = parseBriefDeepLink(href.slice(href.indexOf('?'), href.indexOf('#')))
    assert.deepEqual(parsed, {
      hasPreset: true,
      projectType: '管理系统',
      scale: '标准业务版',
      timeline: '常规排期 (3~6 周)',
      budget: '¥1万 ~ ¥3万',
      goal: '在线支付与订单后台 对账导出',
      reference: '在线支付与订单后台样例',
    })

    // Unknown/malicious values ignored; oversized query string rejected cleanly
    const tampered = parseBriefDeepLink(
      '?brief_type=<script>&brief_scale=huge&brief_timeline=never&brief_budget=free&evil=1',
    )
    assert.equal(tampered.hasPreset, false)
    assert.equal(tampered.projectType, null)

    const oversized = parseBriefDeepLink(`?brief_goal=${'x'.repeat(MAX_BRIEF_DEEP_LINK_QUERY_CHARS + 10)}`)
    assert.equal(oversized.hasPreset, false)
  })

  it('computes integer-cent project-type revenue & conversion breakdown with deterministic ordering', () => {
    assert.deepEqual(computeProjectTypeBreakdown(null), {
      totalOrders: 0,
      totalPaidCount: 0,
      totalPaidCents: 0,
      totalPaidAmount: '0.00',
      items: [],
    })

    const breakdown = computeProjectTypeBreakdown([
      { status: 'PAID', amount: '0.10', buyer: { type: 'AI 应用' } },
      { status: 'PARTIALLY_REFUNDED', amount: '0.20', buyer: { type: 'AI 应用' } },
      { status: 'PENDING', amount: '5.00', buyer: { type: 'AI 应用' } },
      { status: 'PAID', amount: '15.00', buyer: { type: '管理系统' } },
      { status: 'CLOSED', amount: '5.00', buyer: { type: '管理系统' } },
      { status: 'PENDING', amount: '5.00', buyer: {} },
    ])

    assert.equal(breakdown.totalOrders, 6)
    assert.equal(breakdown.totalPaidCount, 3)
    assert.equal(breakdown.totalPaidCents, 1530)
    assert.equal(breakdown.totalPaidAmount, '15.30')
    assert.deepEqual(
      breakdown.items.map((item) => item.projectType),
      ['管理系统', 'AI 应用', '未分类'],
    )
    assert.equal(breakdown.items[0].paidAmount, '15.00')
    assert.equal(breakdown.items[0].conversionPct, 50)
    assert.equal(breakdown.items[0].revenueSharePct, 98)
    assert.equal(breakdown.items[1].paidCents, 30)
    assert.equal(breakdown.items[1].paidAmount, '0.30')
    assert.equal(breakdown.items[1].conversionPct, 66.7)
    assert.equal(breakdown.items[1].revenueSharePct, 2)
    assert.equal(breakdown.items[2].paidCents, 0)
    assert.equal(breakdown.items[2].conversionPct, 0)
  })

  it('formats sanitized deposit receipts with integer-cent precision and Shanghai timestamps', () => {
    const receipt = formatDepositReceiptText({
      out_trade_no: 'SM202612240099',
      status: 'PAID',
      status_label: '已支付',
      subject: '咲梦工作室定金\x00\n项目锁定',
      amount: '5.5',
      refunded_amount: '0.20',
      trade_no: '202612242200149999',
      created_at: '2026-12-24T04:30:00.000Z',
      paid_at: '2026-12-24T04:31:15.000Z',
      buyer: {
        type: 'AI 应用',
        remark: '内部知识库\r\n与\x07监控面板',
      },
    })

    assert.equal(receipt.amountCents, 550)
    assert.equal(receipt.amountYuan, '5.50')
    assert.equal(receipt.refundedCents, 20)
    assert.equal(receipt.refundedYuan, '0.20')
    assert.ok(receipt.receiptText.includes('商户订单号：SM202612240099'))
    assert.ok(receipt.receiptText.includes('定金金额：¥5.50 CNY'))
    assert.ok(receipt.receiptText.includes('已退金额：¥0.20 CNY'))
    assert.ok(receipt.receiptText.includes('项目类型：AI 应用'))
    assert.ok(receipt.receiptText.includes('需求备注：内部知识库 与监控面板'))
    assert.ok(receipt.receiptText.includes('2026-12-24 12:30:00 (UTC+8)'))
    assert.ok(receipt.receiptText.includes('2026-12-24 12:31:15 (UTC+8)'))
    assert.equal(formatReceiptAmountYuan('-12'), '0.00')
    assert.equal(formatReceiptAmountYuan('bad'), '0.00')
    assert.equal(sanitizeReceiptField('x'.repeat(MAX_RECEIPT_FIELD_CHARS + 50)).length, MAX_RECEIPT_FIELD_CHARS)
  })

  it('computes filtered order/revenue share summary with integer cents, zero-denominator safety, and CSV cap', () => {
    const empty = computeFilteredShareSummary([], [])
    assert.deepEqual(empty, {
      filteredCount: 0,
      totalCount: 0,
      orderSharePct: 0,
      filteredPaidCount: 0,
      totalPaidCount: 0,
      filteredPaidCents: 0,
      totalPaidCents: 0,
      filteredPaidAmount: '0.00',
      totalPaidAmount: '0.00',
      revenueSharePct: 0,
      exportableCsvRows: 0,
      csvTruncated: false,
    })

    const allOrders = [
      { status: 'PAID', amount: '0.10' },
      { status: 'PARTIALLY_REFUNDED', amount: '0.20' },
      { status: 'PAID', amount: '0.70' },
      { status: 'PENDING', amount: '5.00' },
    ]
    const filtered = [allOrders[0], allOrders[1], allOrders[3]]
    const share = computeFilteredShareSummary(filtered, allOrders)
    assert.equal(share.filteredCount, 3)
    assert.equal(share.totalCount, 4)
    assert.equal(share.orderSharePct, 75)
    assert.equal(share.filteredPaidCents, 30)
    assert.equal(share.totalPaidCents, 100)
    assert.equal(share.filteredPaidAmount, '0.30')
    assert.equal(share.totalPaidAmount, '1.00')
    assert.equal(share.revenueSharePct, 30)
    assert.equal(share.exportableCsvRows, 3)
    assert.equal(share.csvTruncated, false)

    const large = Array.from({ length: MAX_CSV_EXPORT_ROWS + 12 }, () => ({ status: 'PENDING', amount: '5.00' }))
    const capped = computeFilteredShareSummary(large, large)
    assert.equal(capped.exportableCsvRows, MAX_CSV_EXPORT_ROWS)
    assert.equal(capped.csvTruncated, true)
  })

  it('classifies and filters aging pending orders (>24h warn / >72h urgent) while ignoring non-PENDING and invalid dates', () => {
    assert.equal(ORDER_AGING_WARN_HOURS, 24)
    assert.equal(ORDER_AGING_URGENT_HOURS, 72)
    const nowMs = Date.parse('2026-12-24T12:00:00.000Z')
    const orders = [
      { out_trade_no: 'SM_FRESH', status: 'PENDING', created_at: '2026-12-24T00:30:00.000Z' }, // 11.5h
      { out_trade_no: 'SM_WARN', status: 'PENDING', created_at: '2026-12-23T11:00:00.000Z' }, // 25h
      { out_trade_no: 'SM_URGENT', status: 'PENDING', created_at: '2026-12-20T12:00:00.000Z' }, // 96h
      { out_trade_no: 'SM_PAID_OLD', status: 'PAID', created_at: '2026-12-10T12:00:00.000Z' }, // non-PENDING
      { out_trade_no: 'SM_BAD_DATE', status: 'PENDING', created_at: 'not-a-date' },
      { out_trade_no: 'SM_FUTURE', status: 'PENDING', created_at: '2026-12-25T12:00:00.000Z' },
    ]

    assert.deepEqual(classifyOrderAging(orders[0], nowMs), {
      isPending: true,
      elapsedHours: 11,
      tier: 'fresh',
      label: '',
    })
    assert.deepEqual(classifyOrderAging(orders[1], nowMs), {
      isPending: true,
      elapsedHours: 25,
      tier: 'warn',
      label: '超 24h 待付',
    })
    assert.deepEqual(classifyOrderAging(orders[2], nowMs), {
      isPending: true,
      elapsedHours: 96,
      tier: 'urgent',
      label: '超 72h 待付',
    })
    assert.equal(classifyOrderAging(orders[3], nowMs).tier, 'none')
    assert.equal(classifyOrderAging(orders[4], nowMs).tier, 'fresh')
    assert.equal(classifyOrderAging(orders[5], nowMs).elapsedHours, 0)

    assert.deepEqual(
      filterAgingPendingOrders(orders, 24, nowMs).map((o) => o.out_trade_no),
      ['SM_WARN', 'SM_URGENT'],
    )
    assert.deepEqual(
      filterAgingPendingOrders(orders, 72, nowMs).map((o) => o.out_trade_no),
      ['SM_URGENT'],
    )
    assert.deepEqual(filterAgingPendingOrders(null, 24, nowMs), [])
  })

  it('formats control-char-sanitized Chinese pending-payment follow-up reminders with integer-cent amounts and zero secrets', () => {
    const reminder = formatFollowUpReminderText({
      out_trade_no: 'SM202612240123',
      status: 'PENDING',
      amount: '5.5',
      created_at: '2026-12-24T04:00:00.000Z',
      buyer: {
        name: '王\x00先生\r\n',
        type: 'AI 应用\t',
        contact: '13800001111',
      },
      admin_token: 'SHOULD_NEVER_LEAK',
    })

    assert.equal(reminder.outTradeNo, 'SM202612240123')
    assert.equal(reminder.buyerName, '王先生')
    assert.equal(reminder.projectType, 'AI 应用')
    assert.equal(reminder.amountCents, 550)
    assert.equal(reminder.amountYuan, '5.50')
    assert.ok(reminder.reminderText.includes('您好，王先生：'))
    assert.ok(reminder.reminderText.includes('「AI 应用」'))
    assert.ok(reminder.reminderText.includes('SM202612240123'))
    assert.ok(reminder.reminderText.includes('¥5.50 CNY'))
    assert.ok(reminder.reminderText.includes('2026-12-24 12:00:00 (UTC+8)'))
    assert.ok(!reminder.reminderText.includes('SHOULD_NEVER_LEAK'))
    assert.ok(!reminder.reminderText.includes('13800001111'))

    // Graceful fallback on empty/null order
    const empty = formatFollowUpReminderText(null)
    assert.equal(empty.amountYuan, '0.00')
    assert.ok(empty.reminderText.startsWith('您好：'))
  })

  it('computes integer-cent financial reconciliation summaries without float drift, leaks, or empty crashes', () => {
    const nowMs = Date.parse('2026-12-25T04:00:00.000Z')
    const empty = formatAdminReconciliationSummary([], [], { nowMs })
    assert.equal(empty.filteredCount, 0)
    assert.equal(empty.paidYuan, '0.00')
    assert.equal(empty.refundedYuan, '0.00')
    assert.equal(empty.netPaidYuan, '0.00')
    assert.ok(empty.summaryText.includes('当前筛选范围内无订单'))

    const orders = [
      { status: 'PAID', amount: '0.10', refunded_amount: '0.00', buyer: { type: 'AI 应用', contact: '13800001111' } },
      { status: 'PARTIALLY_REFUNDED', amount: '0.20', refunded_amount: '0.05', buyer: { type: 'AI 应用' } },
      { status: 'REFUNDED', amount: '5.00', refunded_amount: '5.00', buyer: { type: '管理系统' } },
      {
        status: 'PENDING',
        amount: '5.00',
        created_at: '2026-12-23T00:00:00.000Z', // > 24h aging
        buyer: { type: '小程序' },
      },
      { status: 'CLOSED', amount: '5.00', buyer: { type: '小程序' } },
    ]

    const rec = formatAdminReconciliationSummary(orders, orders, {
      statusLabel: '全部订单\x00',
      dateWindowLabel: '近 7 天',
      agingOnly: false,
      query: 'AI\n测试',
      nowMs,
    })

    // Gross paid: 10 + 20 + 500 = 530 cents (5.30); refunded: 5 + 500 = 505 cents (5.05); net: 25 cents (0.25)
    assert.equal(rec.paidCents, 530)
    assert.equal(rec.refundedCents, 505)
    assert.equal(rec.netPaidCents, 25)
    assert.equal(rec.paidYuan, '5.30')
    assert.equal(rec.refundedYuan, '5.05')
    assert.equal(rec.netPaidYuan, '0.25')
    assert.equal(rec.pendingCount, 1)
    assert.equal(rec.agingPendingCount, 1)
    assert.equal(rec.closedCount, 1)
    assert.ok(rec.summaryText.includes('已支付总额 ¥5.30 CNY'))
    assert.ok(rec.summaryText.includes('已退款总额 ¥5.05 CNY'))
    assert.ok(rec.summaryText.includes('净实收 ¥0.25 CNY'))
    assert.ok(rec.summaryText.includes('AI 应用：2 单（已付 2）｜净实收 ¥0.25 CNY'))
    assert.ok(!rec.summaryText.includes('13800001111'))

    // Lifecycle timeline steps for PENDING vs PARTIALLY_REFUNDED
    const pendingSteps = buildOrderLifecycleSteps({
      out_trade_no: 'SM1',
      status: 'PENDING',
      amount: '5.00',
      created_at: '2026-12-24T04:00:00.000Z',
    })
    assert.deepEqual(
      pendingSteps.map((s) => `${s.id}:${s.state}`),
      ['created:done', 'payment:active', 'refund:muted'],
    )

    const partialSteps = buildOrderLifecycleSteps({
      out_trade_no: 'SM2',
      status: 'PARTIALLY_REFUNDED',
      amount: '5.00',
      refunded_amount: '1.50',
      created_at: '2026-12-24T04:00:00.000Z',
      paid_at: '2026-12-24T04:05:00.000Z',
      refunds: [{ amount: '1.50', refunded_at: '2026-12-24T05:00:00.000Z' }],
    })
    assert.deepEqual(
      partialSteps.map((s) => `${s.id}:${s.state}`),
      ['created:done', 'payment:done', 'refund:warn'],
    )
    assert.equal(partialSteps[2].detail, '已退 ¥1.50')
  })

  it('builds sanitized downloadable Markdown brief documents with fixed safe filename and HTML/pipe escaping', () => {
    const doc = buildBriefMarkdownDocument({
      projectType: 'AI 应用',
      scale: '标准业务版',
      timeline: '常规排期 (3~6 周)',
      budget: '¥1万 ~ ¥3万',
      goal: '构建 <script>alert(1)</script> | 知识库\x00检索',
      reference: '`https://sakimu.cn`',
    })
    assert.equal(doc.filename, BRIEF_MARKDOWN_FILENAME)
    assert.equal(doc.filename, 'sakimu-project-brief.md')
    assert.ok(doc.markdown.startsWith('# 项目需求简报 · 咲梦信息科技工作室'))
    assert.ok(doc.markdown.includes('| 项目类型 | AI 应用 |'))
    assert.ok(doc.markdown.includes('&lt;script&gt;alert(1)&lt;/script&gt; \\| 知识库检索'))
    assert.ok(!doc.markdown.includes('<script>'))
    assert.ok(doc.markdown.includes('\\`https://sakimu.cn\\`'))
  })

  it('computes integer-cent 7d/30d period comparisons with safe zero-prior null pct and invalid-date filtering', () => {
    const nowMs = Date.parse('2026-12-25T12:00:00.000Z')
    const orders = [
      // Current 7d: 2 orders, 1 paid (0.10) + 1 partially refunded (0.20) => 30 cents, 2/3 paid = 66.7%
      { status: 'PAID', amount: '0.10', created_at: '2026-12-24T12:00:00.000Z' },
      { status: 'PARTIALLY_REFUNDED', amount: '0.20', created_at: '2026-12-20T12:00:00.000Z' },
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-22T12:00:00.000Z' },
      // Prior 7d ([12-11, 12-18)): 2 orders, 1 paid (0.20) => 20 cents, 50.0%
      { status: 'PAID', amount: '0.20', created_at: '2026-12-15T12:00:00.000Z' },
      { status: 'CLOSED', amount: '5.00', created_at: '2026-12-12T12:00:00.000Z' },
      // Older than 14d (inside 30d current window, outside 7d comparison): 1 paid (1.00)
      { status: 'PAID', amount: '1.00', created_at: '2026-12-01T12:00:00.000Z' },
      // Invalid & future dates must be ignored safely
      { status: 'PAID', amount: '99.00', created_at: 'bad-date' },
      { status: 'PAID', amount: '99.00', created_at: '2026-12-30T00:00:00.000Z' },
    ]

    const cmp7 = computePeriodComparison(orders, 7, nowMs)
    assert.equal(cmp7.windowDays, 7)
    assert.equal(cmp7.current.totalCount, 3)
    assert.equal(cmp7.current.paidCount, 2)
    assert.equal(cmp7.current.paidCents, 30)
    assert.equal(cmp7.current.paidAmount, '0.30')
    assert.equal(cmp7.current.conversionPct, 66.7)
    assert.equal(cmp7.prior.totalCount, 2)
    assert.equal(cmp7.prior.paidCount, 1)
    assert.equal(cmp7.prior.paidCents, 20)
    assert.equal(cmp7.deltaPaidCents, 10)
    assert.equal(cmp7.deltaPaidAmount, '+0.10')
    assert.equal(cmp7.deltaPaidPct, 50)
    assert.equal(cmp7.deltaConversionPctPoints, 16.7)
    assert.equal(cmp7.trend, 'up')

    // 30d window: prior 30d has 0 orders -> deltaPaidPct must be null (never NaN/Infinity), trend = 'new'
    const cmp30 = computePeriodComparison(orders, 30, nowMs)
    assert.equal(cmp30.windowDays, 30)
    assert.equal(cmp30.current.paidCents, 150)
    assert.equal(cmp30.prior.paidCents, 0)
    assert.equal(cmp30.deltaPaidPct, null)
    assert.equal(cmp30.trend, 'new')

    // Downward trend & empty fallback
    const down = computePeriodComparison(
      [{ status: 'PAID', amount: '5.00', created_at: '2026-12-14T12:00:00.000Z' }],
      7,
      nowMs,
    )
    assert.equal(down.deltaPaidCents, -500)
    assert.equal(down.deltaPaidAmount, '-5.00')
    assert.equal(down.deltaPaidPct, -100)
    assert.equal(down.trend, 'down')

    const empty = computePeriodComparison(null, 99, nowMs)
    assert.equal(empty.windowDays, 7)
    assert.equal(empty.deltaPaidPct, null)
    assert.equal(empty.trend, 'flat')
  })

  it('formats service package comparison matrix as pipe/HTML-escaped Markdown with safe empty fallback', () => {
    const md = formatServiceComparisonMarkdown([
      {
        name: 'AI 方案 | Pro',
        badge: '<script>x</script>',
        audience: '企业\n团队\x00',
        deliverables: 'RAG `code` | 源码',
        cycle: '10 ~ 20 工作日',
        support: '30 天质保',
        priceRange: '¥1万 ~ ¥2万',
      },
    ])
    assert.ok(md.startsWith('# 咲梦信息科技工作室 · 服务方案与交付物对比清单'))
    assert.ok(md.includes('AI 方案 \\| Pro（&lt;script&gt;x&lt;/script&gt;）'))
    assert.ok(md.includes('RAG \\`code\\` \\| 源码'))
    assert.ok(!md.includes('<script>'))

    const emptyMd = formatServiceComparisonMarkdown([])
    assert.ok(emptyMd.includes('暂无可导出的服务方案'))
  })

  it('builds OWASP CWE-1236 formula-safe RFC 4180 filtered CSV with UTF-8 BOM, CRLF, and zero secret leaks', () => {
    const csv = buildFilteredOrdersCsv([
      {
        out_trade_no: 'SM202612250001',
        status: 'PAID',
        amount: '5.50',
        refunded_amount: '0.00',
        pay_method: 'page',
        buyer: {
          name: '=CMD|\' /C calc\'!A0',
          contact: '+13800001111',
          type: '-2+3',
          remark: '@SUM(A1:A2), "quoted"\nline2',
        },
        trade_no: '   =HYPERLINK("https://evil.example")',
        created_at: '\t=1+1',
        paid_at: '\r=2+2',
        admin_token: 'SUPER_SECRET_SHOULD_NOT_APPEAR',
      },
    ])

    assert.ok(csv.startsWith('\uFEFF订单号,状态,状态码,金额(CNY)'))
    assert.ok(csv.includes('\r\n'))
    assert.ok(csv.includes('已支付'))
    // All 6 OWASP CWE-1236 vectors (=, +, -, @, \t, \r) + leading whitespace formula neutralized with leading "'"
    assert.ok(csv.includes("'=CMD|"))
    assert.ok(csv.includes("'+13800001111"))
    assert.ok(csv.includes("'-2+3"))
    assert.ok(csv.includes('"\'@SUM(A1:A2), ""quoted""\nline2"'))
    assert.ok(csv.includes('"\'   =HYPERLINK(""https://evil.example"")"'))
    assert.ok(csv.includes('"\'\t=1+1"'))
    assert.ok(csv.includes('"\'\r=2+2"'))
    assert.ok(!csv.includes('SUPER_SECRET_SHOULD_NOT_APPEAR'))
  })

  it('computes integer-cent net revenue, AOV, and refund rate with strict zero-denominator safety', () => {
    const empty = computeRefundAndNetMetrics([])
    assert.deepEqual(empty, {
      paidOriginCount: 0,
      refundedOrderCount: 0,
      grossPaidCents: 0,
      refundedCents: 0,
      netPaidCents: 0,
      aovCents: 0,
      netAovCents: 0,
      grossPaidAmount: '0.00',
      refundedAmount: '0.00',
      netPaidAmount: '0.00',
      aovAmount: '0.00',
      netAovAmount: '0.00',
      refundRatePct: 0,
      refundAmountRatePct: 0,
    })

    const metrics = computeRefundAndNetMetrics([
      { status: 'PAID', amount: '10.00', refunded_amount: '0.00' },
      { status: 'PARTIALLY_REFUNDED', amount: '20.00', refunded_amount: '5.00' },
      { status: 'REFUNDED', amount: '30.00', refunded_amount: '30.00' },
      { status: 'PENDING', amount: '100.00' },
      { status: 'CLOSED', amount: '100.00' },
    ])

    // Paid origin: 3 orders, gross 6000c (60.00), refunded 3500c (35.00), net 2500c (25.00)
    // AOV = 6000/3 = 2000c (20.00), netAOV = round(2500/3) = 833c (8.33)
    // refundRatePct = 2/3 = 66.7%, refundAmountRatePct = 3500/6000 = 58.3%
    assert.equal(metrics.paidOriginCount, 3)
    assert.equal(metrics.refundedOrderCount, 2)
    assert.equal(metrics.grossPaidCents, 6000)
    assert.equal(metrics.refundedCents, 3500)
    assert.equal(metrics.netPaidCents, 2500)
    assert.equal(metrics.aovCents, 2000)
    assert.equal(metrics.netAovCents, 833)
    assert.equal(metrics.grossPaidAmount, '60.00')
    assert.equal(metrics.refundedAmount, '35.00')
    assert.equal(metrics.netPaidAmount, '25.00')
    assert.equal(metrics.aovAmount, '20.00')
    assert.equal(metrics.netAovAmount, '8.33')
    assert.equal(metrics.refundRatePct, 66.7)
    assert.equal(metrics.refundAmountRatePct, 58.3)
    assert.deepEqual(computeRefundAndNetMetrics(null), empty)
  })

  it('computes conversion latency (median/p95/avg) ignoring negative/invalid timestamps and integer-cent tier funnel', () => {
    const empty = computeConversionLatencyAndTierFunnel([])
    assert.deepEqual(empty, {
      paidWithLatencyCount: 0,
      medianMinutes: null,
      p95Minutes: null,
      avgMinutes: null,
      tiers: [],
    })
    assert.deepEqual(computeConversionLatencyAndTierFunnel(null), empty)

    // Single valid paid sample
    const single = computeConversionLatencyAndTierFunnel([
      {
        status: 'PAID',
        amount: '12.50',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:04:30.000Z', // 4.5 min
        buyer: { type: 'AI 应用' },
      },
    ])
    assert.equal(single.paidWithLatencyCount, 1)
    assert.equal(single.medianMinutes, 4.5)
    assert.equal(single.p95Minutes, 4.5)
    assert.equal(single.avgMinutes, 4.5)
    assert.equal(single.tiers[0].netPaidAmount, '12.50')
    assert.equal(single.tiers[0].medianLatencyMinutes, 4.5)

    // Multi-sample with negative delta, missing paid_at, partial/full refunds, and pending orders
    const funnel = computeConversionLatencyAndTierFunnel([
      // AI 应用: 2 paid (2m, 10m), 1 partial refund (20.00 - 5.00 = 15.00), 1 pending -> total 3, paid 2, conv 66.7%
      {
        status: 'PAID',
        amount: '10.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:02:00.000Z', // 2m
        buyer: { type: 'AI 应用' },
      },
      {
        status: 'PARTIALLY_REFUNDED',
        amount: '20.00',
        refunded_amount: '5.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:10:00.000Z', // 10m
        buyer: { type: 'AI 应用' },
      },
      {
        status: 'PENDING',
        amount: '5.00',
        created_at: '2026-12-24T10:00:00.000Z',
        buyer: { type: 'AI 应用' },
      },
      // 管理系统: 1 paid (30m), 1 paid with negative clock skew (ignored for latency), 1 full refund (no paid_at)
      {
        status: 'PAID',
        amount: '50.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:30:00.000Z', // 30m
        buyer: { type: '管理系统' },
      },
      {
        status: 'PAID',
        amount: '10.00',
        created_at: '2026-12-24T10:20:00.000Z',
        paid_at: '2026-12-24T10:15:00.000Z', // negative delta -> must be ignored!
        buyer: { type: '管理系统' },
      },
      {
        status: 'REFUNDED',
        amount: '15.00',
        refunded_amount: '15.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: null,
        buyer: { type: '管理系统' },
      },
    ])

    // Valid latencies: [2, 10, 30] -> count=3, median=10, p95=30, avg=14.0
    assert.equal(funnel.paidWithLatencyCount, 3)
    assert.equal(funnel.medianMinutes, 10)
    assert.equal(funnel.p95Minutes, 30)
    assert.equal(funnel.avgMinutes, 14)

    // Sorted by netPaidCents DESC: 管理系统 (60.00) > AI 应用 (25.00)
    assert.deepEqual(
      funnel.tiers.map((t) => t.tier),
      ['管理系统', 'AI 应用'],
    )
    assert.equal(funnel.tiers[0].totalOrders, 3)
    assert.equal(funnel.tiers[0].paidCount, 3)
    assert.equal(funnel.tiers[0].refundedCount, 1)
    assert.equal(funnel.tiers[0].conversionPct, 100)
    assert.equal(funnel.tiers[0].netPaidCents, 6000)
    assert.equal(funnel.tiers[0].netPaidAmount, '60.00')
    assert.equal(funnel.tiers[0].medianLatencyMinutes, 30)

    assert.equal(funnel.tiers[1].totalOrders, 3)
    assert.equal(funnel.tiers[1].paidCount, 2)
    assert.equal(funnel.tiers[1].refundedCount, 1)
    assert.equal(funnel.tiers[1].conversionPct, 66.7)
    assert.equal(funnel.tiers[1].netPaidCents, 2500)
    assert.equal(funnel.tiers[1].netPaidAmount, '25.00')
    assert.equal(funnel.tiers[1].medianLatencyMinutes, 6)
  })

  it('manages bounded 2-case comparison queue (dedup, FIFO replacement, 5 rows, /contact brief href)', () => {
    const cases = [
      {
        id: 'studio-site',
        name: '咲梦工作室官网',
        kind: '品牌站点',
        typicalCycle: '7 ~ 14 工作日',
        highlights: ['多页面结构', '在线定金'],
        stack: ['React 19', 'TypeScript', 'Cloudflare Pages'],
        briefPreset: { projectType: '网站 / 官网', scale: '标准业务版', timeline: '常规排期 (3~6 周)', budget: '¥5,000 ~ ¥1万' },
      },
      {
        id: 'payment-admin',
        name: '在线支付与订单后台',
        kind: '支付模块',
        typicalCycle: '2 ~ 4 周',
        highlights: ['RSA2 签名', '自动补录'],
        stack: ['Node.js', 'Cloudflare Pages', 'KV'],
        briefPreset: { projectType: '管理系统', scale: '标准业务版', timeline: '常规排期 (3~6 周)', budget: '¥1万 ~ ¥3万' },
      },
      {
        id: 'ai-rag-demo',
        name: 'AI 知识库问答样例',
        kind: 'AI 应用',
        typicalCycle: '3 ~ 6 周',
        highlights: ['文档切片', '带出处回答'],
        stack: ['RAG', '向量检索'],
        briefPreset: { projectType: 'AI 应用', scale: '标准业务版', timeline: '常规排期 (3~6 周)', budget: '¥1万 ~ ¥3万' },
      },
    ]

    assert.equal(MAX_CASE_COMPARE, 2)
    assert.deepEqual(normalizeCaseCompareIds(['studio-site', 'studio-site', 'unknown', 'payment-admin', 'ai-rag-demo'], cases), [
      'studio-site',
      'payment-admin',
    ])

    const s1 = toggleCaseCompare([], 'studio-site', cases)
    assert.equal(s1.action, 'added')
    assert.deepEqual(s1.ids, ['studio-site'])

    const s2 = toggleCaseCompare(s1.ids, 'payment-admin', cases)
    assert.equal(s2.action, 'added')
    assert.deepEqual(s2.ids, ['studio-site', 'payment-admin'])

    // 3rd selection FIFO-replaces oldest to stay strictly <= 2
    const s3 = toggleCaseCompare(s2.ids, 'ai-rag-demo', cases)
    assert.equal(s3.action, 'replaced')
    assert.equal(s3.replacedId, 'studio-site')
    assert.deepEqual(s3.ids, ['payment-admin', 'ai-rag-demo'])

    // Toggle existing removes it cleanly; unknown ID ignored
    const s4 = toggleCaseCompare(s3.ids, 'payment-admin', cases)
    assert.equal(s4.action, 'removed')
    assert.deepEqual(s4.ids, ['ai-rag-demo'])
    assert.equal(toggleCaseCompare(s4.ids, 'nonexistent', cases).action, 'ignored')

    const matrix = buildCaseComparisonMatrix(['studio-site', 'payment-admin'], cases)
    assert.equal(matrix.ready, true)
    assert.equal(matrix.rows.length, 5)
    assert.deepEqual(matrix.sharedStack, ['Cloudflare Pages'])
    assert.ok(matrix.contactHref.startsWith('/contact?brief_type='))
    assert.ok(matrix.contactHref.endsWith('#brief-builder'))
    assert.equal(buildCompareContactHref([]), '/contact#brief-builder')
  })

  it('builds sanitized PII-free Admin executive digest Markdown with integer-cent metrics, escaping, and 32 KiB cap', () => {
    const refNow = Date.parse('2026-12-25T12:00:00.000Z')
    const empty = buildAdminExecutiveDigestMarkdown([], { nowMs: refNow })
    assert.equal(empty.totalOrders, 0)
    assert.equal(empty.netPaidAmount, '0.00')
    assert.equal(empty.stalePendingCount, 0)
    assert.ok(empty.markdown.includes('暂无订单记录'))

    const orders = [
      {
        out_trade_no: 'SM202612240001',
        status: 'PAID',
        amount: '10.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:05:00.000Z',
        buyer: {
          name: '绝密客户张三',
          contact: 'secret.client@example.com / 13800138000',
          type: 'AI <script>|`应用`',
          remark: '不要泄露任何客户备注内容',
        },
      },
      {
        out_trade_no: 'SM202612240002',
        status: 'PARTIALLY_REFUNDED',
        amount: '20.00',
        refunded_amount: '5.00',
        created_at: '2026-12-24T10:00:00.000Z',
        paid_at: '2026-12-24T10:15:00.000Z',
        buyer: {
          name: '李四',
          contact: '13912345678',
          type: '管理系统',
          remark: '内部测试备注',
        },
      },
      {
        out_trade_no: 'SM202612220003',
        status: 'PENDING',
        amount: '5.00',
        created_at: '2026-12-22T08:00:00.000Z', // > 24h stale pending
        buyer: {
          name: '王五',
          contact: 'wangwu@corp.example',
          type: '管理系统',
          remark: '超时待跟进私密备注',
        },
      },
    ]

    const digest = buildAdminExecutiveDigestMarkdown(orders, {
      nowMs: refNow,
      windowLabel: '近 7 天 <img onerror=1>',
      statusLabel: '全部订单',
      stalePendingHours: 24,
    })

    assert.equal(digest.totalOrders, 3)
    assert.equal(digest.paidOriginCount, 2)
    assert.equal(digest.stalePendingCount, 1)
    assert.equal(digest.netPaidAmount, '25.00')
    assert.equal(digest.refundRatePct, 50)
    assert.equal(digest.medianLatencyMinutes, 10)
    assert.equal(digest.p95LatencyMinutes, 15)
    assert.equal(digest.truncated, false)
    assert.ok(digest.byteLength <= MAX_EXECUTIVE_DIGEST_BYTES)

    // Markdown & HTML injection escaped cleanly
    assert.ok(digest.markdown.includes('AI &lt;script&gt;\\|\\`应用\\`'))
    assert.ok(digest.markdown.includes('近 7 天 &lt;img onerror=1&gt;'))
    assert.ok(!digest.markdown.includes('<script>'))

    // ZERO PII leakage (names, emails, phones, remarks, order numbers never appear!)
    for (const secret of [
      '绝密客户张三',
      'secret.client@example.com',
      '13800138000',
      '不要泄露任何客户备注内容',
      '13912345678',
      'wangwu@corp.example',
      'SM202612240001',
      'SM202612220003',
    ]) {
      assert.ok(!digest.markdown.includes(secret), `digest must not leak PII: ${secret}`)
    }

    // Codepoint-safe UTF-8 clamping when exceeding maxBytes (no U+FFFD replacement chars)
    const manyTiers = Array.from({ length: 400 }, (_, i) => ({
      status: 'PAID',
      amount: '5.00',
      created_at: '2026-12-24T10:00:00.000Z',
      paid_at: '2026-12-24T10:02:00.000Z',
      buyer: { type: `定制档位🚀-${i}-${'超长描述'.repeat(6)}` },
    }))
    const clamped = buildAdminExecutiveDigestMarkdown(manyTiers, { nowMs: refNow, maxBytes: 1024 })
    assert.equal(clamped.truncated, true)
    assert.ok(clamped.byteLength <= 1024)
    assert.ok(!clamped.markdown.includes('\uFFFD'))
  })

  it('evaluates Admin order anomalies (REFUND_SPIKE, STALE_PENDING_BACKLOG, SLOW_CONVERSION_P95, LOW_CONVERSION_RATE) deterministically', () => {
    const refNow = Date.parse('2026-12-25T12:00:00.000Z')
    const empty = evaluateAdminOrderAnomalies([], { nowMs: refNow })
    assert.equal(empty.status, 'healthy')
    assert.deepEqual(empty.alerts, [])

    // Healthy orders: 100% paid fast, 0 refunds, 0 stale
    const healthy = evaluateAdminOrderAnomalies(
      [
        { status: 'PAID', amount: '5.00', created_at: '2026-12-25T10:00:00.000Z', paid_at: '2026-12-25T10:05:00.000Z' },
        { status: 'PAID', amount: '5.00', created_at: '2026-12-25T10:10:00.000Z', paid_at: '2026-12-25T10:14:00.000Z' },
      ],
      { nowMs: refNow },
    )
    assert.equal(healthy.status, 'healthy')
    assert.equal(healthy.alerts.length, 0)

    // Attention state: stale pending backlog (2 stale) + slow P95 (>= 120m) + low conversion (< 30% on 8 orders)
    const attentionOrders = [
      { status: 'PAID', amount: '5.00', created_at: '2026-12-25T08:00:00.000Z', paid_at: '2026-12-25T10:30:00.000Z' }, // 150m
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-23T08:00:00.000Z' }, // stale >24h
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-23T09:00:00.000Z' }, // stale >24h
      { status: 'CLOSED', amount: '5.00', created_at: '2026-12-24T08:00:00.000Z' },
      { status: 'CLOSED', amount: '5.00', created_at: '2026-12-24T09:00:00.000Z' },
      { status: 'CLOSED', amount: '5.00', created_at: '2026-12-24T10:00:00.000Z' },
    ]
    const attention = evaluateAdminOrderAnomalies(attentionOrders, { nowMs: refNow })
    assert.equal(attention.status, 'attention')
    const attCodes = attention.alerts.map((a) => a.code)
    assert.ok(attCodes.includes('STALE_PENDING_BACKLOG'))
    assert.ok(attCodes.includes('SLOW_CONVERSION_P95'))
    assert.ok(attCodes.includes('LOW_CONVERSION_RATE'))
    assert.ok(!attCodes.includes('REFUND_SPIKE'))

    // Critical state: REFUND_SPIKE (2/4 = 50% >= 15% and refundedOrderCount >= 2)
    const criticalOrders = [
      { status: 'REFUNDED', amount: '5.00', refunded_amount: '5.00', created_at: '2026-12-25T09:00:00.000Z' },
      { status: 'PARTIALLY_REFUNDED', amount: '10.00', refunded_amount: '3.00', created_at: '2026-12-25T09:30:00.000Z' },
      { status: 'PAID', amount: '5.00', created_at: '2026-12-25T10:00:00.000Z', paid_at: '2026-12-25T10:02:00.000Z' },
      { status: 'PAID', amount: '5.00', created_at: '2026-12-25T10:10:00.000Z', paid_at: '2026-12-25T10:12:00.000Z' },
    ]
    const critical = evaluateAdminOrderAnomalies(criticalOrders, { nowMs: refNow })
    assert.equal(critical.status, 'critical')
    assert.ok(critical.alerts.some((a) => a.code === 'REFUND_SPIKE' && a.severity === 'critical'))
  })

  it('filters /services SLA deliverable matrix by category and multi-token case-insensitive query', () => {
    assert.equal(SERVICE_DELIVERABLE_CATEGORIES.length, 5)
    const all = filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX)
    assert.equal(all.matchedCount, SERVICE_DELIVERABLE_MATRIX.length)
    assert.equal(all.activeCategory, '全部')

    const byCat = filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX, { category: '源码与运维' })
    assert.equal(byCat.matchedCount, 2)
    assert.ok(byCat.items.every((r) => r.category === '源码与运维'))

    const byQuery = filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX, { query: 'nda 发票' })
    assert.equal(byQuery.matchedCount, 1)
    assert.equal(byQuery.items[0].id, 'compliance-invoice-nda')

    // Unknown category safely falls back to '全部'; unmatched query returns 0
    const badCat = filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX, { category: '不存在的分类', query: 'csp' })
    assert.equal(badCat.activeCategory, '全部')
    assert.equal(badCat.matchedCount, 1)
    assert.equal(filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX, { query: 'zzzznomatch' }).matchedCount, 0)
  })

  it('persists /contact brief drafts safely (<= 8 KiB, corrupt JSON fallback, throwing storage guard, URL deep-link precedence)', () => {
    const store = new Map()
    const memStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    }

    const saved = writeBriefDraft(
      {
        projectType: '小程序',
        scale: '企业定制 / 多端集成',
        timeline: '越快越好 (2 周内)',
        budget: '¥3万以上 / 按模块评估',
        goal: '  需要预约\x00与会员系统\n多门店  ',
        reference: 'https://sakimu.cn\t参考',
      },
      memStorage,
      1766620800000,
    )
    assert.equal(saved, true)
    assert.ok(store.has(BRIEF_DRAFT_STORAGE_KEY))
    assert.ok(new TextEncoder().encode(store.get(BRIEF_DRAFT_STORAGE_KEY)).byteLength <= MAX_BRIEF_DRAFT_BYTES)

    const loaded = readBriefDraft(memStorage)
    assert.ok(loaded)
    assert.equal(loaded.projectType, '小程序')
    assert.equal(loaded.goal, '需要预约与会员系统 多门店')
    assert.equal(loaded.reference, 'https://sakimu.cn参考')

    // URL deep-link ALWAYS wins over saved local draft; absent URL preset restores local draft
    const deepPreset = parseBriefDeepLink('?brief_type=%E7%AE%A1%E7%90%86%E7%B3%BB%E7%BB%9F&brief_goal=%E6%9D%A5%E8%87%AA%E6%A1%88%E4%BE%8B')
    const fromDeepLink = resolveInitialBriefState(deepPreset, loaded)
    assert.equal(fromDeepLink.source, 'deeplink')
    assert.equal(fromDeepLink.projectType, '管理系统')
    assert.equal(fromDeepLink.goal, '来自案例')
    assert.equal(fromDeepLink.restoredDraft, false)

    const emptyPreset = parseBriefDeepLink('')
    const fromDraft = resolveInitialBriefState(emptyPreset, loaded)
    assert.equal(fromDraft.source, 'draft')
    assert.equal(fromDraft.projectType, '小程序')
    assert.equal(fromDraft.restoredDraft, true)

    // Oversized (> 8 KiB), corrupt JSON, wrong version, and __proto__ rejected/sanitized safely
    assert.equal(parseBriefDraft('{broken'), null)
    assert.equal(parseBriefDraft('{"version":99,"projectType":"小程序"}'), null)
    assert.equal(parseBriefDraft('{"goal":"' + 'a'.repeat(MAX_BRIEF_DRAFT_BYTES + 10) + '"}'), null)
    const protoDraft = parseBriefDraft('{"projectType":"小程序","__proto__":{"polluted":true}}')
    assert.equal(protoDraft?.projectType, '小程序')
    assert.equal({}.polluted, undefined)

    // Serialized draft strictly capped <= 8 KiB even on extreme inputs
    const bigSerialized = serializeBriefDraft({ goal: '汉'.repeat(5000), reference: '例'.repeat(5000) })
    assert.ok(new TextEncoder().encode(bigSerialized).byteLength <= MAX_BRIEF_DRAFT_BYTES)

    // Throwing/restricted storage never throws
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      },
    }
    assert.equal(readBriefDraft(brokenStorage), null)
    assert.equal(writeBriefDraft({ projectType: '小程序' }, brokenStorage), false)
    assert.equal(clearBriefDraft(brokenStorage), false)

    assert.equal(clearBriefDraft(memStorage), true)
    assert.equal(readBriefDraft(memStorage), null)
  })

  it('computes mutually exclusive 4-bucket pending SLA aging (sum === totalPending) and 6-week integer-cent net order trend', () => {
    const refNow = Date.parse('2026-12-25T12:00:00.000Z') // Friday 20:00 UTC+8
    const empty = computeOrderAgingBucketsAndWeeklyTrend([], { nowMs: refNow })
    assert.equal(empty.totalPending, 0)
    assert.equal(empty.agingBuckets.length, 4)
    assert.equal(empty.agingBuckets.reduce((s, b) => s + b.count, 0), 0)
    assert.equal(empty.weeks.length, 6)
    assert.equal(empty.totalWindowOrders, 0)
    assert.equal(empty.totalWindowNetCents, 0)

    const orders = [
      // 4 PENDING orders spanning all 4 mutually exclusive aging buckets
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-25T11:30:00.000Z' }, // 0.5h -> under_1h
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-25T02:00:00.000Z' }, // 10h -> 1h_to_24h
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-23T12:00:00.000Z' }, // 48h -> 24h_to_72h
      { status: 'PENDING', amount: '5.00', created_at: '2026-12-20T00:00:00.000Z' }, // >72h -> over_72h
      // Paid & partially refunded orders in current week & prior week (integer-cent exactness)
      { status: 'PAID', amount: '0.10', created_at: '2026-12-24T10:00:00.000Z' }, // +10c current week
      {
        status: 'PARTIALLY_REFUNDED',
        amount: '10.00',
        refunded_amount: '3.25',
        created_at: '2026-12-23T10:00:00.000Z',
      }, // +675c current week
      {
        status: 'REFUNDED',
        amount: '5.00',
        refunded_amount: '5.00',
        created_at: '2026-12-16T08:00:00.000Z',
      }, // +0c net prior week
      { status: 'PAID', amount: '2.50', created_at: '2026-12-15T08:00:00.000Z' }, // +250c prior week
      { status: 'CLOSED', amount: '5.00', created_at: '2026-12-24T12:00:00.000Z' }, // non-pending excluded from aging
    ]

    const rep = computeOrderAgingBucketsAndWeeklyTrend(orders, { nowMs: refNow, weeks: 6 })
    assert.equal(rep.totalPending, 4)
    assert.equal(rep.totalPendingCents, 2000)
    assert.equal(rep.totalPendingAmount, '20.00')
    assert.deepEqual(
      rep.agingBuckets.map((b) => [b.id, b.count, b.sharePct]),
      [
        ['under_1h', 1, 25],
        ['1h_to_24h', 1, 25],
        ['24h_to_72h', 1, 25],
        ['over_72h', 1, 25],
      ],
    )
    assert.equal(rep.agingBuckets.reduce((s, b) => s + b.count, 0), rep.totalPending)

    assert.equal(rep.weeks.length, 6)
    const currentWeek = rep.weeks[5]
    const priorWeek = rep.weeks[4]
    assert.equal(currentWeek.weekStart, '2026-12-21')
    assert.equal(currentWeek.totalOrders, 6) // 3 pending + 1 paid + 1 partial refund + 1 closed
    assert.equal(currentWeek.paidCount, 2)
    assert.equal(currentWeek.netPaidCents, 685)
    assert.equal(currentWeek.netPaidAmount, '6.85')
    assert.equal(priorWeek.weekStart, '2026-12-14')
    assert.equal(priorWeek.totalOrders, 3) // 1 over_72h pending (12-20) + 1 refunded (12-16) + 1 paid (12-15)
    assert.equal(priorWeek.paidCount, 2)
    assert.equal(priorWeek.netPaidCents, 250)
    assert.equal(priorWeek.netPaidAmount, '2.50')
    assert.equal(rep.totalWindowNetCents, 935)
    assert.equal(rep.totalWindowNetAmount, '9.35')
  })

  it('evaluates /contact brief readiness deterministically across 5 dimensions (0 empty -> partial -> 100 full)', () => {
    assert.equal(BRIEF_READINESS_DIMENSIONS.length, 5)
    assert.equal(
      BRIEF_READINESS_DIMENSIONS.reduce((sum, d) => sum + d.maxPoints, 0),
      100,
    )

    // 0-score empty state
    const empty = evaluateBriefReadiness({})
    assert.equal(empty.score, 0)
    assert.equal(empty.maxScore, 100)
    assert.equal(empty.level, '待补充')
    assert.equal(empty.tier, 'low')
    assert.equal(empty.completedCount, 0)
    assert.equal(empty.missingItems.length, 5)
    assert.equal(evaluateBriefReadiness(null).score, 0)

    // Partial state: 3 core selects (45) + short goal (15) + invalid contact (0) => 60 ('可评估')
    const partial = evaluateBriefReadiness({
      projectType: 'AI 应用',
      budget: '¥1万 ~ ¥3万',
      timeline: '常规排期 (3~6 周)',
      goal: '做一个知识库机器人',
      contact: '123',
    })
    assert.equal(partial.score, 60)
    assert.equal(partial.level, '可评估')
    assert.equal(partial.tier, 'medium')
    assert.equal(partial.completedCount, 3)
    assert.equal(partial.missingItems.length, 2)
    assert.ok(partial.missingItems.some((m) => m.includes('≥ 20 字')))
    assert.ok(partial.missingItems.some((m) => m.includes('联系方式格式不完整')))

    // 80-score rich goal without contact => still '可评估'
    const richNoContact = evaluateBriefReadiness({
      serviceType: '管理系统',
      budget: '¥3万以上 / 按模块评估',
      timeline: '越快越好 (2 周内)',
      description: '需要建设支持多角色权限隔离、审批流与实时告警监控的内部运维平台',
      contact: '',
    })
    assert.equal(richNoContact.score, 80)
    assert.equal(richNoContact.level, '可评估')
    assert.equal(richNoContact.completedCount, 4)
    assert.equal(richNoContact.missingItems.length, 1)

    // 100-score full boundary state => '高质量需求'
    const full = evaluateBriefReadiness({
      projectType: '管理系统',
      budget: '¥3万以上 / 按模块评估',
      timeline: '越快越好 (2 周内)',
      goal: '需要建设支持多角色权限隔离、审批流与实时告警监控的内部运维平台',
      contact: 'client@sakimu.cn',
    })
    assert.equal(full.score, 100)
    assert.equal(full.level, '高质量需求')
    assert.equal(full.tier, 'high')
    assert.equal(full.completedCount, 5)
    assert.deepEqual(full.missingItems, [])

    // Contact format validator boundaries
    assert.equal(isValidBriefContact('user@example.com'), true)
    assert.equal(isValidBriefContact('13800138000'), true)
    assert.equal(isValidBriefContact('wechat_dev01'), true)
    assert.equal(isValidBriefContact('微信: sakimu_2026'), true)
    assert.equal(isValidBriefContact('123456789'), true)
    assert.equal(isValidBriefContact(''), false)
    assert.equal(isValidBriefContact('ab'), false)
    assert.equal(isValidBriefContact('123'), false)
  })

  it('computes payment channel split (page / wap / other) with exact integer-cent conservation and zero-denominator safety', () => {
    assert.deepEqual(
      PAYMENT_CHANNEL_DEFS.map((d) => d.channel),
      ['page', 'wap', 'other'],
    )

    // Empty & null safety (zero NaN / Infinity)
    const empty = computePaymentChannelSplit([])
    assert.equal(empty.totalOrders, 0)
    assert.equal(empty.totalPaidCount, 0)
    assert.equal(empty.totalRefundedCount, 0)
    assert.equal(empty.overallConversionPct, 0)
    assert.equal(empty.totalGrossPaidCents, 0)
    assert.equal(empty.totalRefundedCents, 0)
    assert.equal(empty.totalNetPaidCents, 0)
    assert.equal(empty.totalNetPaidAmount, '0.00')
    assert.equal(empty.channels.length, 3)
    for (const ch of empty.channels) {
      assert.equal(ch.conversionPct, 0)
      assert.equal(ch.netSharePct, 0)
      assert.equal(ch.barPct, 0)
    }
    assert.deepEqual(computePaymentChannelSplit(null), empty)

    // Mixed page / wap / other orders with integer-cent exactness
    const orders = [
      { status: 'PAID', pay_method: 'page', amount: '10.10', refunded_amount: '0.00' }, // +1010c net
      { status: 'PARTIALLY_REFUNDED', pay_method: 'PAGE', amount: '20.20', refunded_amount: '5.10' }, // +1510c net
      { status: 'PENDING', pay_method: 'page', amount: '5.00' }, // unpaid
      { status: 'PAID', pay_method: 'wap', amount: '5.55', refunded_amount: '0.00' }, // +555c net
      { status: 'REFUNDED', pay_method: 'wap', amount: '5.00', refunded_amount: '5.00' }, // 0c net, refunded
      { status: 'PAID', pay_method: 'unknown', amount: '4.25', refunded_amount: '0.00' }, // other +425c net
      { status: 'CLOSED', pay_method: '', amount: '5.00' }, // other unpaid
    ]

    const split = computePaymentChannelSplit(orders)
    assert.equal(split.totalOrders, 7)
    assert.equal(split.totalPaidCount, 5)
    assert.equal(split.totalRefundedCount, 2)
    assert.equal(split.overallConversionPct, 71.4)
    // Gross: 1010 + 2020 + 555 + 500 + 425 = 4510c; Refunded: 510 + 500 = 1010c; Net: 3500c
    assert.equal(split.totalGrossPaidCents, 4510)
    assert.equal(split.totalRefundedCents, 1010)
    assert.equal(split.totalNetPaidCents, 3500)
    assert.equal(split.totalGrossPaidAmount, '45.10')
    assert.equal(split.totalRefundedAmount, '10.10')
    assert.equal(split.totalNetPaidAmount, '35.00')
    assert.equal(split.barMetric, 'net_revenue')

    const byChannel = Object.fromEntries(split.channels.map((c) => [c.channel, c]))
    assert.equal(byChannel.page.totalOrders, 3)
    assert.equal(byChannel.page.paidCount, 2)
    assert.equal(byChannel.page.refundedCount, 1)
    assert.equal(byChannel.page.conversionPct, 66.7)
    assert.equal(byChannel.page.grossPaidCents, 3030)
    assert.equal(byChannel.page.refundedCents, 510)
    assert.equal(byChannel.page.netPaidCents, 2520)
    assert.equal(byChannel.page.netPaidAmount, '25.20')
    assert.equal(byChannel.page.netSharePct, 72)

    assert.equal(byChannel.wap.totalOrders, 2)
    assert.equal(byChannel.wap.paidCount, 2)
    assert.equal(byChannel.wap.refundedCount, 1)
    assert.equal(byChannel.wap.conversionPct, 100)
    assert.equal(byChannel.wap.grossPaidCents, 1055)
    assert.equal(byChannel.wap.refundedCents, 500)
    assert.equal(byChannel.wap.netPaidCents, 555)
    assert.equal(byChannel.wap.netPaidAmount, '5.55')
    assert.equal(byChannel.wap.netSharePct, 15.9)

    assert.equal(byChannel.other.totalOrders, 2)
    assert.equal(byChannel.other.paidCount, 1)
    assert.equal(byChannel.other.refundedCount, 0)
    assert.equal(byChannel.other.conversionPct, 50)
    assert.equal(byChannel.other.netPaidCents, 425)
    assert.equal(byChannel.other.netSharePct, 12.1)

    // Strict conservation across all 3 channels
    assert.equal(
      split.channels.reduce((s, c) => s + c.totalOrders, 0),
      split.totalOrders,
    )
    assert.equal(
      split.channels.reduce((s, c) => s + c.paidCount, 0),
      split.totalPaidCount,
    )
    assert.equal(
      split.channels.reduce((s, c) => s + c.refundedCount, 0),
      split.totalRefundedCount,
    )
    assert.equal(
      split.channels.reduce((s, c) => s + c.grossPaidCents, 0),
      split.totalGrossPaidCents,
    )
    assert.equal(
      split.channels.reduce((s, c) => s + c.refundedCents, 0),
      split.totalRefundedCents,
    )
    assert.equal(
      split.channels.reduce((s, c) => s + c.netPaidCents, 0),
      split.totalNetPaidCents,
    )
    assert.equal(split.totalGrossPaidCents - split.totalRefundedCents, split.totalNetPaidCents)

    // All-PENDING fallback bar mode uses order_volume without division by zero
    const pendingOnly = computePaymentChannelSplit([{ status: 'PENDING', pay_method: 'page', amount: '5.00' }])
    assert.equal(pendingOnly.barMetric, 'order_volume')
    assert.equal(pendingOnly.channels[0].netSharePct, 0)
    assert.equal(pendingOnly.channels[0].barPct, 100)
  })

  it('computes PII-free first-time vs repeat customer frequency cohorts with exact integer-cent conservation', () => {
    assert.deepEqual(
      CUSTOMER_COHORT_DEFS.map((d) => d.id),
      ['first_time', 'repeat'],
    )

    // Empty & null safety (zero NaN / Infinity)
    const empty = computeCustomerFrequencyCohorts([])
    assert.equal(empty.uniqueCustomers, 0)
    assert.equal(empty.firstTimeCustomers, 0)
    assert.equal(empty.repeatCustomers, 0)
    assert.equal(empty.repeatRatePct, 0)
    assert.equal(empty.repeatNetSharePct, 0)
    assert.equal(empty.totalNetPaidCents, 0)
    assert.equal(empty.cohorts.length, 2)
    assert.deepEqual(computeCustomerFrequencyCohorts(null), empty)

    // First-time only (including anonymous fallback orders that must NOT merge into a repeat buyer)
    const firstOnly = computeCustomerFrequencyCohorts([
      { out_trade_no: 'SM_A1', status: 'PAID', amount: '5.00', buyer: { contact: 'alice@example.com' } },
      { out_trade_no: 'SM_A2', status: 'PAID', amount: '5.00', buyer: {} },
      { out_trade_no: 'SM_A3', status: 'PAID', amount: '5.00', buyer: {} },
      { out_trade_no: 'SM_A4', status: 'PENDING', amount: '99.00', buyer: { contact: 'alice@example.com' } },
    ])
    assert.equal(firstOnly.uniqueCustomers, 3)
    assert.equal(firstOnly.firstTimeCustomers, 3)
    assert.equal(firstOnly.repeatCustomers, 0)
    assert.equal(firstOnly.repeatRatePct, 0)
    assert.equal(firstOnly.totalNetPaidCents, 1500)

    // Mixed first-time + repeat customers with case-insensitive contact match & partial refund
    const mixedOrders = [
      { out_trade_no: 'SM_R1', status: 'PAID', amount: '10.10', buyer: { name: '张三', contact: 'VIP@Example.com' } },
      {
        out_trade_no: 'SM_R2',
        status: 'PARTIALLY_REFUNDED',
        amount: '20.20',
        refunded_amount: '5.30',
        buyer: { name: '张三', contact: '  vip@example.com ' },
      }, // repeat customer #1: gross 3030c, refunded 530c, net 2500c
      { out_trade_no: 'SM_F1', status: 'PAID', amount: '15.00', buyer: { name: '李四', contact: '13800138000' } }, // first-time #1: net 1500c
      { out_trade_no: 'SM_F2', status: 'REFUNDED', amount: '5.00', refunded_amount: '5.00', buyer: { name: '王五', contact: 'wx_wang5' } }, // first-time #2: gross 500c, ref 500c, net 0c
      { out_trade_no: 'SM_P1', status: 'PENDING', amount: '50.00', buyer: { contact: '13800138000' } }, // unpaid excluded
    ]
    const rep = computeCustomerFrequencyCohorts(mixedOrders)
    assert.equal(rep.uniqueCustomers, 3)
    assert.equal(rep.firstTimeCustomers, 2)
    assert.equal(rep.repeatCustomers, 1)
    assert.equal(rep.repeatRatePct, 33.3)
    assert.equal(rep.totalPaidOrders, 4)
    assert.equal(rep.totalGrossPaidCents, 5030)
    assert.equal(rep.totalRefundedCents, 1030)
    assert.equal(rep.totalNetPaidCents, 4000)
    assert.equal(rep.totalNetPaidAmount, '40.00')
    assert.equal(rep.repeatNetSharePct, 62.5) // 2500 / 4000 = 62.5%

    // Strict conservation across both cohorts
    assert.equal(
      rep.cohorts.reduce((s, c) => s + c.customerCount, 0),
      rep.uniqueCustomers,
    )
    assert.equal(
      rep.cohorts.reduce((s, c) => s + c.orderCount, 0),
      rep.totalPaidOrders,
    )
    assert.equal(
      rep.cohorts.reduce((s, c) => s + c.grossPaidCents, 0),
      rep.totalGrossPaidCents,
    )
    assert.equal(
      rep.cohorts.reduce((s, c) => s + c.refundedCents, 0),
      rep.totalRefundedCents,
    )
    assert.equal(
      rep.cohorts.reduce((s, c) => s + c.netPaidCents, 0),
      rep.totalNetPaidCents,
    )

    // Zero PII leak check across the entire serialized report
    const serialized = JSON.stringify(rep)
    for (const secret of ['vip@example.com', 'VIP@Example.com', '13800138000', 'wx_wang5', '张三', '李四', '王五', 'SM_R1']) {
      assert.ok(!serialized.includes(secret), `PII leaked into cohort report: ${secret}`)
    }
  })

  it('extracts deterministic /cases tech-stack facets with per-case dedup and filters cases accurately', () => {
    const sample = [
      { id: 'c1', stack: ['TypeScript', 'React 19', 'TypeScript'] },
      { id: 'c2', stack: ['Node.js', 'TypeScript', 'KV'] },
      { id: 'c3', stack: ['RAG', 'Function Calling'] },
    ]
    const facets = extractCaseTechFacets(sample)
    assert.equal(facets[0].tag, 'TypeScript')
    assert.equal(facets[0].count, 2)
    assert.equal(facets.length, 6)
    assert.deepEqual(extractCaseTechFacets(null), [])

    assert.equal(filterCasesByTechStack(sample, '').length, 3)
    assert.deepEqual(
      filterCasesByTechStack(sample, 'typescript').map((c) => c.id),
      ['c1', 'c2'],
    )
    assert.deepEqual(
      filterCasesByTechStack(sample, 'RAG').map((c) => c.id),
      ['c3'],
    )
    assert.deepEqual(filterCasesByTechStack(sample, 'NoSuchTech'), [])
  })

  it('computes UTC+8 4-daypart & weekday/weekend order cadence with exact cent conservation and zero PII', () => {
    assert.equal(ORDER_DAYPART_DEFS.length, 4)
    assert.equal(ORDER_WEEKTYPE_DEFS.length, 2)

    const empty = computeOrderDaypartCadence([])
    assert.equal(empty.validTimestampOrders, 0)
    assert.equal(empty.skippedTimestampOrders, 0)
    assert.equal(empty.totalPaidCount, 0)
    assert.equal(empty.overallConversionPct, 0)
    assert.equal(empty.totalNetPaidCents, 0)
    assert.equal(empty.peakDaypart, null)
    assert.equal(empty.dayparts.length, 4)
    assert.equal(empty.weekTypes.length, 2)
    assert.deepEqual(computeOrderDaypartCadence(null), empty)

    // 2026-12-25 is Friday (weekday), 2026-12-26 is Saturday (weekend), 2026-12-27 is Sunday (weekend)
    const sample = [
      // 2026-12-25 02:30+08:00 (UTC 2026-12-24T18:30Z) -> late_night + weekday, PAID 10.10
      {
        out_trade_no: 'SM_DP1',
        status: 'PAID',
        amount: '10.10',
        created_at: '2026-12-24T18:30:00.000Z',
        buyer: { name: '张三', contact: 'zhang@example.com' },
      },
      // 2026-12-25 09:15+08:00 -> morning + weekday, PARTIALLY_REFUNDED 20.20 - 5.20 = 15.00
      {
        out_trade_no: 'SM_DP2',
        status: 'PARTIALLY_REFUNDED',
        amount: '20.20',
        refunded_amount: '5.20',
        created_at: '2026-12-25T09:15:00+08:00',
        buyer: { name: '李四', contact: '13900139000' },
      },
      // 2026-12-26 14:00+08:00 -> afternoon + weekend, PAID 30.00
      {
        out_trade_no: 'SM_DP3',
        status: 'PAID',
        amount: '30.00',
        created_at: '2026-12-26T14:00:00+08:00',
        buyer: { name: '王五', contact: 'wx_wang5' },
      },
      // 2026-12-26 20:45+08:00 -> evening + weekend, PENDING 50.00
      {
        out_trade_no: 'SM_DP4',
        status: 'PENDING',
        amount: '50.00',
        created_at: '2026-12-26T20:45:00+08:00',
        buyer: { name: '赵六', contact: 'zhao@example.com' },
      },
      // 2026-12-27 22:10+08:00 -> evening + weekend, PAID 15.00
      {
        out_trade_no: 'SM_DP5',
        status: 'PAID',
        amount: '15.00',
        created_at: '2026-12-27T22:10:00+08:00',
      },
      // Invalid timestamp -> skipped safely
      { out_trade_no: 'SM_BAD', status: 'PAID', amount: '99.00', created_at: 'not-a-date' },
    ]

    const rep = computeOrderDaypartCadence(sample)
    assert.equal(rep.validTimestampOrders, 5)
    assert.equal(rep.skippedTimestampOrders, 1)
    assert.equal(rep.totalPaidCount, 4)
    assert.equal(rep.overallConversionPct, 80)
    assert.equal(rep.totalGrossPaidCents, 7530)
    assert.equal(rep.totalRefundedCents, 520)
    assert.equal(rep.totalNetPaidCents, 7010)
    assert.equal(rep.totalNetPaidAmount, '70.10')

    // Peak daypart: evening has 2 orders (1 paid, 50% conv, ¥15.00)
    assert.equal(rep.peakDaypart?.id, 'evening')
    assert.equal(rep.peakDaypart?.totalOrders, 2)
    assert.equal(rep.peakDaypart?.paidCount, 1)
    assert.equal(rep.peakDaypart?.conversionPct, 50)
    assert.equal(rep.peakDaypart?.netPaidAmount, '15.00')

    // Exact conservation across 4 dayparts AND 2 weekTypes
    assert.equal(rep.dayparts.reduce((s, b) => s + b.totalOrders, 0), rep.validTimestampOrders)
    assert.equal(rep.dayparts.reduce((s, b) => s + b.paidCount, 0), rep.totalPaidCount)
    assert.equal(rep.dayparts.reduce((s, b) => s + b.netPaidCents, 0), rep.totalNetPaidCents)
    assert.equal(rep.weekTypes.reduce((s, b) => s + b.totalOrders, 0), rep.validTimestampOrders)
    assert.equal(rep.weekTypes.reduce((s, b) => s + b.paidCount, 0), rep.totalPaidCount)
    assert.equal(rep.weekTypes.reduce((s, b) => s + b.netPaidCents, 0), rep.totalNetPaidCents)

    const weekday = rep.weekTypes.find((w) => w.id === 'weekday')
    const weekend = rep.weekTypes.find((w) => w.id === 'weekend')
    assert.equal(weekday?.totalOrders, 2)
    assert.equal(weekday?.paidCount, 2)
    assert.equal(weekday?.netPaidCents, 2510)
    assert.equal(weekend?.totalOrders, 3)
    assert.equal(weekend?.paidCount, 2)
    assert.equal(weekend?.netPaidCents, 4500)

    // Strict zero-PII check
    const rawJson = JSON.stringify(rep)
    for (const pii of ['zhang@example.com', '13900139000', 'wx_wang5', 'zhao@example.com', '张三', '李四', 'SM_DP1']) {
      assert.ok(!rawJson.includes(pii), `PII leaked into daypart cadence report: ${pii}`)
    }
  })

  it('builds deterministic 4-stage delivery milestone timelines with contiguous day conservation and safe fallback', () => {
    assert.equal(DELIVERY_TIMELINE_TIERS.length, 4)

    for (const tier of DELIVERY_TIMELINE_TIERS) {
      const preview = buildDeliveryTimelinePreview(tier.id)
      assert.equal(preview.tierId, tier.id)
      assert.equal(preview.isFallback, false)
      assert.equal(preview.stages.length, 4)
      assert.equal(preview.stages[0].startDay, 1)

      let sumDays = 0
      for (let i = 0; i < preview.stages.length; i += 1) {
        const st = preview.stages[i]
        assert.equal(st.index, i + 1)
        assert.equal(st.durationDays, st.endDay - st.startDay + 1)
        assert.ok(st.durationDays >= 1)
        assert.ok(st.deliverable.length > 0 && st.acceptanceCriteria.length > 0)
        if (i > 0) {
          assert.equal(st.startDay, preview.stages[i - 1].endDay + 1)
        }
        sumDays += st.durationDays
      }
      assert.equal(sumDays, preview.totalDays)
      assert.equal(preview.stages[3].endDay, preview.totalDays)
    }

    // Case-insensitive match and safe fallback for unknown/null/invalid inputs
    const upper = buildDeliveryTimelinePreview('  AI-AGENT ')
    assert.equal(upper.tierId, 'ai-agent')
    assert.equal(upper.isFallback, false)
    assert.equal(upper.totalDays, 18)

    for (const bad of ['unknown-tier', '', null, undefined, '__proto__']) {
      const fb = buildDeliveryTimelinePreview(bad)
      assert.equal(fb.tierId, DEFAULT_DELIVERY_TIMELINE_TIER_ID)
      assert.equal(fb.isFallback, true)
      assert.equal(fb.stages.length, 4)
      assert.equal(fb.stages.reduce((s, st) => s + st.durationDays, 0), fb.totalDays)
    }
  })

  it('builds unified PII-free Admin executive ops snapshot JSON (<= 64 KiB, all analytics modules, exact cents)', () => {
    const emptySnap = buildAdminExecutiveSnapshotJson([], { nowMs: Date.parse('2026-12-25T10:00:00Z') })
    assert.equal(emptySnap.schema, ADMIN_OPS_SNAPSHOT_SCHEMA)
    assert.equal(emptySnap.totalOrders, 0)
    assert.equal(emptySnap.netPaidAmount, '0.00')
    assert.equal(emptySnap.anomalyStatus, 'healthy')
    assert.equal(emptySnap.truncated, false)
    assert.ok(emptySnap.byteLength <= MAX_ADMIN_OPS_SNAPSHOT_BYTES)
    const emptyParsed = JSON.parse(emptySnap.json)
    assert.equal(emptyParsed.schema, ADMIN_OPS_SNAPSHOT_SCHEMA)
    assert.equal(emptyParsed.privacyPolicy, 'aggregated-metrics-only-zero-pii')

    const orders = [
      {
        out_trade_no: 'SM_SNAP_01',
        trade_no: '202612250001',
        status: 'PAID',
        amount: '30.50',
        pay_method: 'page',
        created_at: '2026-12-24T02:00:00.000Z',
        paid_at: '2026-12-24T02:05:00.000Z',
        buyer: { name: '绝密客户甲', contact: 'secret-vip@example.com', type: 'AI 应用', remark: '内部机密备注 13900139000' },
      },
      {
        out_trade_no: 'SM_SNAP_02',
        trade_no: '202612250002',
        status: 'PARTIALLY_REFUNDED',
        amount: '20.00',
        refunded_amount: '5.50',
        pay_method: 'wap',
        created_at: '2026-12-25T12:00:00.000Z',
        paid_at: '2026-12-25T12:15:00.000Z',
        buyer: { name: '绝密客户甲', contact: 'secret-vip@example.com', type: 'AI 应用', remark: '二次复购' },
      },
      {
        out_trade_no: 'SM_SNAP_03',
        status: 'PENDING',
        amount: '5.00',
        pay_method: 'page',
        created_at: '2026-12-25T13:00:00.000Z',
        buyer: { name: '新客户乙', contact: '13800138999', type: '管理系统' },
      },
    ]

    const snap = buildAdminExecutiveSnapshotJson(orders, {
      nowMs: Date.parse('2026-12-25T14:00:00.000Z'),
      windowLabel: '近 7 天',
      statusLabel: '全部订单',
    })
    assert.equal(snap.schema, ADMIN_OPS_SNAPSHOT_SCHEMA)
    assert.equal(snap.totalOrders, 3)
    assert.equal(snap.paidOriginCount, 2)
    assert.equal(snap.netPaidAmount, '45.00')
    assert.ok(snap.byteLength <= MAX_ADMIN_OPS_SNAPSHOT_BYTES)

    const doc = JSON.parse(snap.json)
    assert.equal(doc.netMetrics.netPaidCents, 4500)
    assert.equal(doc.channelSplit.totalNetPaidCents, 4500)
    assert.equal(doc.customerCohorts.uniqueCustomers, 1)
    assert.equal(doc.customerCohorts.repeatCustomers, 1)
    assert.equal(doc.daypartCadence.validTimestampOrders, 3)
    assert.equal(doc.agingAndWeekly.totalPending, 1)
    assert.equal(doc.latencyAndFunnel.tiers.length, 2)

    // Strict zero-PII check across entire serialized JSON snapshot
    for (const secret of [
      'SM_SNAP_01',
      'SM_SNAP_02',
      '202612250001',
      '绝密客户甲',
      '新客户乙',
      'secret-vip@example.com',
      '13900139000',
      '13800138999',
      '内部机密备注',
    ]) {
      assert.ok(!snap.json.includes(secret), `PII leaked into ops snapshot JSON: ${secret}`)
    }
  })

  it('builds whitelisted /services timeline -> /contact brief deep links and maps project types to timeline tiers', () => {
    const aiHref = buildTimelineContactHref('ai-agent')
    assert.ok(aiHref.startsWith('/contact?brief_type='))
    assert.ok(aiHref.endsWith('#brief-builder'))
    const parsedAi = parseBriefDeepLink(aiHref.slice('/contact'.length, aiHref.indexOf('#')))
    assert.equal(parsedAi.hasPreset, true)
    assert.equal(parsedAi.projectType, 'AI 应用')
    assert.ok(parsedAi.goal.includes('18 个工作日'))
    assert.ok(parsedAi.reference.includes('AI 智能体实战版'))

    // Unknown tier safely falls back to default tier
    const fbHref = buildTimelineContactHref('unknown-tier')
    const parsedFb = parseBriefDeepLink(fbHref.slice('/contact'.length, fbHref.indexOf('#')))
    assert.equal(parsedFb.projectType, '网站 / 官网')
    assert.ok(parsedFb.goal.includes('10 个工作日'))

    assert.equal(resolveDeliveryTimelineTierForProjectType('网站 / 官网'), 'web-fullstack')
    assert.equal(resolveDeliveryTimelineTierForProjectType('小程序'), 'miniapp')
    assert.equal(resolveDeliveryTimelineTierForProjectType('AI 应用'), 'ai-agent')
    assert.equal(resolveDeliveryTimelineTierForProjectType('管理系统'), 'admin-ops')
    assert.equal(resolveDeliveryTimelineTierForProjectType('其他'), DEFAULT_DELIVERY_TIMELINE_TIER_ID)
  })

  it('computes PII-free integer-cent order reconciliation scorecard with exact conservation, grading, and digest/snapshot wiring', () => {
    const refNow = Date.parse('2026-12-25T16:00:00.000Z')
    const empty = computeOrderReconciliationSummary([], refNow)
    assert.equal(empty.status, 'idle')
    assert.equal(empty.grade, 'A')
    assert.equal(empty.healthScore, 100)
    assert.equal(empty.grossBookedCents, 0)
    assert.equal(empty.collectionRatePct, 0)

    const orders = [
      {
        out_trade_no: 'SM_REC_01',
        status: 'PAID',
        amount: '30.50',
        created_at: '2026-12-25T10:00:00.000Z',
        paid_at: '2026-12-25T10:05:00.000Z',
        buyer: { name: '保密客户A', contact: 'vip-a@example.com', type: 'AI 应用' },
      },
      {
        out_trade_no: 'SM_REC_02',
        status: 'PARTIALLY_REFUNDED',
        amount: '20.00',
        refunded_amount: '5.50',
        created_at: '2026-12-24T09:00:00.000Z',
        paid_at: '2026-12-24T09:10:00.000Z',
        buyer: { name: '保密客户B', contact: '13911112222', type: '管理系统' },
      },
      {
        out_trade_no: 'SM_REC_03',
        status: 'PENDING',
        amount: '15.00',
        created_at: '2026-12-23T08:00:00.000Z', // > 24h stuck
        buyer: { name: '保密客户C', contact: '13811112222', type: '网站 / 官网' },
      },
      {
        out_trade_no: 'SM_REC_04',
        status: 'CLOSED',
        amount: '10.00',
        created_at: '2026-12-22T08:00:00.000Z',
        buyer: { name: '保密客户D', contact: 'closed@example.com', type: '小程序' },
      },
    ]

    const rec = computeOrderReconciliationSummary(orders, refNow)
    assert.equal(rec.totalOrders, 4)
    assert.equal(rec.grossBookedCents, 7550)
    assert.equal(rec.netRealizedCents, 4500)
    assert.equal(rec.refundedCents, 550)
    assert.equal(rec.pendingReceivableCents, 1500)
    assert.equal(rec.cancelledCents, 1000)
    assert.equal(
      rec.netRealizedCents + rec.refundedCents + rec.pendingReceivableCents + rec.cancelledCents,
      rec.grossBookedCents,
    )
    assert.equal(rec.stuckPendingCount, 1)
    assert.equal(rec.collectionRatePct, 59.6)
    assert.equal(rec.refundRatePct, 10.9)
    assert.equal(rec.cancellationRatePct, 25)
    assert.equal(rec.healthScore, 64)
    assert.equal(rec.grade, 'D')
    assert.equal(rec.status, 'attention')
    assert.ok(rec.remediationHints.length >= 2)

    const digest = buildAdminExecutiveDigestMarkdown(orders, { nowMs: refNow })
    assert.ok(digest.markdown.includes('## 3. 资金对账健康评分卡'))
    assert.ok(digest.markdown.includes('64/100'))
    const snap = buildAdminExecutiveSnapshotJson(orders, { nowMs: refNow })
    const snapDoc = JSON.parse(snap.json)
    assert.equal(snapDoc.reconciliationHealth.grossBookedCents, 7550)
    assert.equal(snapDoc.reconciliationHealth.healthScore, 64)
    const combined = JSON.stringify(rec) + digest.markdown + snap.json
    for (const pii of ['SM_REC_01', '保密客户A', 'vip-a@example.com', '13911112222', 'closed@example.com']) {
      assert.ok(!combined.includes(pii), `PII leaked: ${pii}`)
    }
  })

  it('builds sanitized HTML/Markdown-escaped /cases spec sheet and 2-case comparison brief with UTF-8 clamping', () => {
    const caseA = {
      id: 'studio-site',
      name: '咲梦官网 <script>x</script>',
      kind: '品牌站点 | Web',
      typicalCycle: '7 ~ 14 工作日',
      summary: '高转化官网\u202E与在线定金闭环。',
      highlights: ['多页面结构', '支付宝定金'],
      architecture: ['React 19 懒加载'],
      deliverables: ['完整源码', '部署文档'],
      stack: ['React 19', 'TypeScript', 'Cloudflare Pages'],
      briefPreset: { scale: '标准业务版', budget: '¥5,000 ~ ¥1万' },
    }
    const caseB = {
      id: 'payment-admin',
      name: '支付与订单后台',
      kind: '支付模块',
      typicalCycle: '2 ~ 4 周',
      summary: '双通道收银台与运营后台。',
      highlights: ['RSA2 验签', '自动补录'],
      architecture: ['Web Crypto API'],
      deliverables: ['前后端源码', '对账脚本'],
      stack: ['Node.js', 'Cloudflare Pages', 'KV'],
      briefPreset: { scale: '标准业务版', budget: '¥1万 ~ ¥3万' },
    }

    const spec = buildCaseSpecMarkdown(caseA)
    assert.equal(spec.truncated, false)
    assert.ok(spec.byteLength <= MAX_CASE_BRIEF_BYTES)
    assert.ok(spec.markdown.includes('&lt;script&gt;x&lt;/script&gt;'))
    assert.ok(!spec.markdown.includes('<script>'))
    assert.ok(!spec.markdown.includes('\u202E'))
    assert.ok(spec.markdown.includes('品牌站点 \\| Web'))
    assert.ok(spec.markdown.includes('## 标准交付清单'))
    assert.ok(spec.markdown.includes('React 19 · TypeScript · Cloudflare Pages'))

    const cmp = buildComparisonBriefMarkdown(caseA, caseB)
    assert.equal(cmp.truncated, false)
    assert.deepEqual(cmp.sharedStack, ['Cloudflare Pages'])
    assert.ok(cmp.markdown.includes('| 对比维度 |'))
    assert.ok(cmp.markdown.includes('共同技术栈：Cloudflare Pages'))
    assert.ok(!cmp.markdown.includes('<script>'))

    const clamped = buildCaseSpecMarkdown(
      { ...caseA, summary: '中文长描述🚀'.repeat(80) },
      { maxBytes: 300 },
    )
    assert.equal(clamped.truncated, true)
    assert.ok(clamped.byteLength <= 300)
    assert.ok(!clamped.markdown.includes('\uFFFD'))
  })

  it('computes PII-free integer-cent lifecycle bottleneck report with exact conservation and digest/snapshot wiring', () => {
    const refNow = Date.parse('2026-12-25T16:00:00.000Z')

    // 1. Empty / null safety -> idle
    const empty = computeLifecycleBottleneckReport([], refNow)
    assert.equal(empty.status, 'idle')
    assert.equal(empty.dominantLeakageStage, 'none')
    assert.equal(empty.grossBookedCents, 0)
    assert.equal(empty.netRetentionPct, 0)
    assert.deepEqual(computeLifecycleBottleneckReport(null, refNow), empty)

    // 2. All PAID -> healthy (100% retention)
    const healthy = computeLifecycleBottleneckReport(
      [
        {
          out_trade_no: 'SM_BN_H1',
          status: 'PAID',
          amount: '10.00',
          created_at: '2026-12-25T10:00:00.000Z',
          buyer: { type: 'AI 应用', name: '健康客户', contact: 'h@example.com' },
        },
      ],
      refNow,
    )
    assert.equal(healthy.status, 'healthy')
    assert.equal(healthy.dominantLeakageStage, 'none')
    assert.equal(healthy.netRetentionPct, 100)

    // 3. Mixed leaking orders -> exact conservation globally & per-package
    const orders = [
      {
        out_trade_no: 'SM_BN_01',
        status: 'PAID',
        amount: '30.50',
        created_at: '2026-12-25T10:00:00.000Z',
        buyer: { name: '隐秘甲', contact: 'sec-a@example.com', type: 'AI 应用' },
      },
      {
        out_trade_no: 'SM_BN_02',
        status: 'PARTIALLY_REFUNDED',
        amount: '40.00',
        refunded_amount: '25.50',
        created_at: '2026-12-24T10:00:00.000Z',
        buyer: { name: '隐秘乙', contact: '13922223333', type: 'AI 应用' },
      },
      {
        out_trade_no: 'SM_BN_03',
        status: 'PENDING',
        amount: '15.00',
        created_at: '2026-12-23T08:00:00.000Z', // > 24h stale
        buyer: { name: '隐秘丙', contact: '13822223333', type: '管理系统' },
      },
      {
        out_trade_no: 'SM_BN_04',
        status: 'CLOSED',
        amount: '20.00',
        created_at: '2026-12-22T08:00:00.000Z',
        buyer: { name: '隐秘丁', contact: 'drop@example.com', type: '小程序' },
      },
    ]

    const rep = computeLifecycleBottleneckReport(orders, refNow)
    assert.equal(rep.totalOrders, 4)
    assert.equal(rep.grossBookedCents, 10550)
    assert.equal(rep.netRealizedCents, 4500) // 3050 + (4000 - 2550)
    assert.equal(rep.pendingInFlightCents, 1500)
    assert.equal(rep.stalePendingCount, 1)
    assert.equal(rep.stalePendingCents, 1500)
    assert.equal(rep.prePaymentDropoffCents, 2000)
    assert.equal(rep.postPaymentRefundCents, 2550)
    assert.equal(
      rep.netRealizedCents +
        rep.pendingInFlightCents +
        rep.prePaymentDropoffCents +
        rep.postPaymentRefundCents,
      rep.grossBookedCents,
    )
    assert.equal(rep.netRetentionPct, 42.7)
    assert.equal(rep.dominantLeakageStage, 'post_payment_refund')
    assert.equal(rep.status, 'leaking')
    assert.equal(rep.packageBreakdown.length, 3)

    // Strict per-package integer-cent conservation
    for (const pkg of rep.packageBreakdown) {
      assert.equal(
        pkg.netRealizedCents +
          pkg.pendingInFlightCents +
          pkg.prePaymentDropoffCents +
          pkg.postPaymentRefundCents,
        pkg.grossBookedCents,
      )
    }

    // Dominant stage checks for pre_payment_dropoff & pending_stall
    const preDrop = computeLifecycleBottleneckReport(
      [{ status: 'CLOSED', amount: '20.00', buyer: { type: '网站 / 官网' } }],
      refNow,
    )
    assert.equal(preDrop.dominantLeakageStage, 'pre_payment_dropoff')
    assert.equal(preDrop.status, 'leaking')

    const pendingStall = computeLifecycleBottleneckReport(
      [
        {
          status: 'PENDING',
          amount: '25.00',
          created_at: '2026-12-23T00:00:00.000Z',
          buyer: { type: '管理系统' },
        },
      ],
      refNow,
    )
    assert.equal(pendingStall.dominantLeakageStage, 'pending_stall')
    assert.equal(pendingStall.status, 'leaking')

    // Wired into Digest Markdown & Snapshot JSON with zero PII leaks
    const digest = buildAdminExecutiveDigestMarkdown(orders, { nowMs: refNow })
    assert.ok(digest.markdown.includes('## 4. 生命周期漏损与瓶颈诊断'))
    assert.ok(digest.markdown.includes('付后退款漏损'))
    const snap = buildAdminExecutiveSnapshotJson(orders, { nowMs: refNow })
    const snapDoc = JSON.parse(snap.json)
    assert.equal(snapDoc.lifecycleBottleneck.grossBookedCents, 10550)
    assert.equal(snapDoc.lifecycleBottleneck.dominantLeakageStage, 'post_payment_refund')

    const combined = JSON.stringify(rep) + digest.markdown + snap.json
    for (const pii of ['SM_BN_01', '隐秘甲', 'sec-a@example.com', '13922223333', 'drop@example.com']) {
      assert.ok(!combined.includes(pii), `PII leaked into lifecycle bottleneck output: ${pii}`)
    }
  })

  it('computes exact integer /services 2-package diff and sanitized Markdown quote brief with UTF-8 clamping', () => {
    const diff = computeServicePackageDiff('web-fullstack', 'admin-ops')
    assert.equal(diff.minPriceDeltaYuan, 8500) // 13500 - 5000
    assert.equal(diff.maxPriceDeltaYuan, 19500) // 31500 - 12000
    assert.equal(diff.minPriceDeltaLabel, '+¥8,500')
    assert.equal(diff.maxPriceDeltaLabel, '+¥19,500')
    assert.equal(diff.typicalDaysDelta, 12) // 22 - 10
    assert.equal(diff.typicalDaysDeltaLabel, '+12 工作日')
    assert.equal(diff.isSameTier, false)

    const reverse = computeServicePackageDiff('admin-ops', 'web-fullstack')
    assert.equal(reverse.minPriceDeltaYuan, -8500)
    assert.equal(reverse.minPriceDeltaLabel, '-¥8,500')
    assert.equal(reverse.typicalDaysDelta, -12)

    const same = computeServicePackageDiff('miniapp', 'miniapp')
    assert.equal(same.isSameTier, true)
    assert.equal(same.minPriceDeltaLabel, '¥0（持平）')
    assert.equal(same.typicalDaysDeltaLabel, '0 工作日（持平）')

    const quote = buildServiceComparisonQuoteMarkdown(
      {
        id: 'web-fullstack',
        name: '官网 <script>alert(1)</script>',
        audience: '品牌展示 | 获客\u202E',
      },
      'ai-agent',
    )
    assert.equal(quote.truncated, false)
    assert.ok(quote.byteLength <= MAX_SERVICE_QUOTE_BYTES)
    assert.ok(quote.markdown.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.ok(!quote.markdown.includes('<script>'))
    assert.ok(!quote.markdown.includes('\u202E'))
    assert.ok(quote.markdown.includes('品牌展示 \\| 获客'))
    assert.ok(quote.markdown.includes('+¥6,500'))
    assert.ok(quote.markdown.includes('+8 工作日'))

    const clamped = buildServiceComparisonQuoteMarkdown(
      { id: 'web-fullstack', deliverables: '交付模块🚀'.repeat(100) },
      'admin-ops',
      { maxBytes: 300 },
    )
    assert.equal(clamped.truncated, true)
    assert.ok(clamped.byteLength <= 300)
    assert.ok(!clamped.markdown.includes('\uFFFD'))
  })
})
