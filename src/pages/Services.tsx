import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, BadgeCheck, Calculator, Check, Clock3, Copy, FileCode2, Flower2, Layers, Mail, MapPin, Printer, Receipt, RotateCcw, Search } from 'lucide-react'
import PageShell from '@/components/PageShell'
import { usePageMeta } from '@/hooks/usePageMeta'
import { ADDONS, PRICING_NOTES, SERVICE_COMPARISON_PACKAGES, SERVICES } from '@/data/services'
import { COMPANY } from '@/data/legal'
import { buildEstimatorDeepLink, formatServiceComparisonMarkdown } from '../../shared/estimator.js'
import {
  buildDeliveryTimelinePreview,
  buildTimelineContactHref,
  DEFAULT_DELIVERY_TIMELINE_TIER_ID,
  DELIVERY_TIMELINE_TIERS,
  filterServiceDeliverables,
  MAX_MATRIX_QUERY_CHARS,
  SERVICE_DELIVERABLE_CATEGORIES,
  SERVICE_DELIVERABLE_MATRIX,
} from '../../shared/service-matrix.js'
import {
  buildServiceComparisonQuoteMarkdown,
  computeServicePackageDiff,
} from '../../shared/service-quote.js'

const SCOPE = ['网站建设', '小程序开发', 'Web 应用 / 管理系统', 'AI 应用', '移动应用', 'UI 设计']

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* 降级到 textarea 复制 */
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

export default function Services() {
  const [highlightedPkgId, setHighlightedPkgId] = useState<string>(SERVICE_COMPARISON_PACKAGES[2].id)
  const [compareTierAId, setCompareTierAId] = useState<string>(SERVICE_COMPARISON_PACKAGES[0].id)
  const [compareTierBId, setCompareTierBId] = useState<string>(SERVICE_COMPARISON_PACKAGES[2].id)
  const [compareCopyStatus, setCompareCopyStatus] = useState('')
  const [compareCopied, setCompareCopied] = useState(false)
  const [timelineTierId, setTimelineTierId] = useState<string>(DEFAULT_DELIVERY_TIMELINE_TIER_ID)
  const [matrixCopyStatus, setMatrixCopyStatus] = useState('')
  const [matrixCopied, setMatrixCopied] = useState(false)
  const [slaCategory, setSlaCategory] = useState('全部')
  const [slaQuery, setSlaQuery] = useState('')
  const copyTimerRef = useRef<number | undefined>(undefined)
  const compareTimerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)

  const packageDiff = useMemo(() => {
    const pkgA = SERVICE_COMPARISON_PACKAGES.find((p) => p.id === compareTierAId) ?? SERVICE_COMPARISON_PACKAGES[0]
    const pkgB = SERVICE_COMPARISON_PACKAGES.find((p) => p.id === compareTierBId) ?? SERVICE_COMPARISON_PACKAGES[2]
    return computeServicePackageDiff(pkgA, pkgB)
  }, [compareTierAId, compareTierBId])

  const deliveryTimeline = useMemo(
    () => buildDeliveryTimelinePreview(timelineTierId),
    [timelineTierId],
  )

  const filteredDeliverables = useMemo(
    () => filterServiceDeliverables(SERVICE_DELIVERABLE_MATRIX, { category: slaCategory, query: slaQuery }),
    [slaCategory, slaQuery],
  )
  const hasSlaFilter = slaCategory !== '全部' || Boolean(slaQuery.trim())

  function handleResetSlaFilter() {
    setSlaCategory('全部')
    setSlaQuery('')
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
      if (compareTimerRef.current !== undefined) window.clearTimeout(compareTimerRef.current)
    }
  }, [])

  async function handleCopyCompareQuote() {
    const pkgA = SERVICE_COMPARISON_PACKAGES.find((p) => p.id === compareTierAId) ?? SERVICE_COMPARISON_PACKAGES[0]
    const pkgB = SERVICE_COMPARISON_PACKAGES.find((p) => p.id === compareTierBId) ?? SERVICE_COMPARISON_PACKAGES[2]
    const result = buildServiceComparisonQuoteMarkdown(pkgA, pkgB)
    const ok = await copyTextSafe(result.markdown)
    if (!mountedRef.current) return
    setCompareCopied(ok)
    setCompareCopyStatus(
      ok
        ? `已复制「${pkgA.name}」vs「${pkgB.name}」报价对比简报（Markdown），可直接粘贴给团队评审`
        : '无法自动复制报价对比简报，请检查浏览器剪贴板权限',
    )
    if (compareTimerRef.current !== undefined) window.clearTimeout(compareTimerRef.current)
    compareTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      setCompareCopied(false)
      setCompareCopyStatus('')
      compareTimerRef.current = undefined
    }, 2400)
  }

  async function handleCopyMatrix() {
    const md = formatServiceComparisonMarkdown(SERVICE_COMPARISON_PACKAGES)
    const ok = await copyTextSafe(md)
    if (!mountedRef.current) return
    setMatrixCopied(ok)
    setMatrixCopyStatus(
      ok
        ? '已复制 4 档服务方案对比清单（Markdown），可直接粘贴到文档或群聊'
        : '无法自动复制对比清单，请检查浏览器剪贴板权限',
    )
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      setMatrixCopied(false)
      setMatrixCopyStatus('')
      copyTimerRef.current = undefined
    }, 2400)
  }

  usePageMeta({
    title: '服务与报价 · 咲梦信息科技工作室',
    description:
      '咲梦信息科技工作室的服务清单与报价：企业官网 ¥3,800 起、小程序 ¥6,800 起、Web 应用 ¥12,800 起、AI 应用 ¥9,800 起，明码标价，按模块报价。',
  })

  return (
    <PageShell>
      {/* 头部 */}
      <section className="relative overflow-hidden pt-32 pb-14 sm:pt-40">
        <div className="animate-blob absolute -left-32 top-8 h-80 w-80 rounded-full bg-pink-200/40 blur-3xl" />
        <div className="bg-grid-sakura absolute inset-0 opacity-40" />

        <div className="relative mx-auto max-w-6xl px-4">
          <div className="flex items-center gap-2 text-xs text-[#8b8fd0]">
            <Link to="/" className="hover:text-[#e2548f]">首页</Link>
            <span>/</span>
            <span className="text-[#e2548f]">服务与报价</span>
          </div>

          <div className="mt-6 max-w-3xl">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">SERVICES &amp; PRICING</span>
            <h1 className="mt-3 text-3xl font-black leading-tight text-[#2e3060] sm:text-5xl">
              卖什么、多少钱、<span className="text-gradient">多久交付</span>
            </h1>
            <p className="mt-5 text-sm leading-relaxed text-[#6b6e9e] md:text-base">
              下面是本工作室在售的六类服务与起步价。报价按功能模块拆项，签确认单后开工；
              过程中不会追加隐藏费用，交付包含完整源码。
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              {SCOPE.map((item) => (
                <span
                  key={item}
                  className="rounded-full border border-pink-100 bg-white px-3 py-1.5 text-xs font-medium text-[#6b6e9e]"
                >
                  {item}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link
              to="/#deposit"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-7 py-3.5 text-sm font-bold text-white shadow-lg shadow-pink-500/30 transition-transform hover:scale-105"
            >
              付 ¥5 定金锁档期
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href={`mailto:${COMPANY.email}?subject=${encodeURIComponent('项目咨询 · 服务与报价')}`}
              className="inline-flex items-center justify-center gap-2 rounded-full border border-[#f2c4d8] bg-white px-7 py-3.5 text-sm font-bold text-[#e2548f] transition-colors hover:bg-pink-50"
            >
              <Mail className="h-4 w-4" />
              先聊需求
            </a>
          </div>
        </div>
      </section>

      {/* 服务清单 */}
      <section id="pricing" className="relative pb-6">
        <div className="mx-auto max-w-6xl px-4">
          <div className="grid gap-5 md:grid-cols-2">
            {SERVICES.map((service, index) => (
              <article
                key={service.code}
                className="reveal flex flex-col rounded-[1.75rem] border border-pink-100 bg-white p-6 shadow-sm transition-shadow hover:shadow-lg hover:shadow-pink-100/60 sm:p-7"
                style={{ ['--reveal-delay' as string]: `${index * 60}ms` }}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span
                      className={`inline-flex rounded-2xl bg-gradient-to-br ${service.accent} p-2.5 text-white shadow-md shadow-pink-200`}
                    >
                      <service.icon className="h-5 w-5" />
                    </span>
                    <div>
                      <h2 className="text-base font-black text-[#2e3060]">{service.name}</h2>
                      <p className="mt-0.5 text-xs text-[#8b8fd0]">{service.tagline}</p>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-end gap-x-4 gap-y-1 border-y border-dashed border-pink-100 py-3">
                  <div className="text-2xl font-black text-[#e2548f]">{service.price}</div>
                  <div className="flex items-center gap-1.5 text-xs text-[#8b8fd0]">
                    <Clock3 className="h-3.5 w-3.5" />
                    工期约 {service.cycle}
                  </div>
                </div>

                <div className="mt-4 grid gap-1.5">
                  {service.includes.map((item) => (
                    <div key={item} className="flex items-start gap-2 text-xs leading-relaxed text-[#6b6e9e]">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#22c55e]" />
                      {item}
                    </div>
                  ))}
                </div>

                <div className="mt-4 rounded-2xl bg-[#fffafc] px-4 py-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#8b5fbf]">
                    <FileCode2 className="h-3.5 w-3.5" />
                    交付内容
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b6e9e]">
                    {service.deliverables.join(' · ')}
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-4">
                  <Link
                    to={buildEstimatorDeepLink({ ...service.estimatorPreset, target: 'estimator' })}
                    className="inline-flex items-center gap-1.5 text-sm font-bold text-[#e2548f] hover:underline"
                  >
                    <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                    按这个方向估算
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/#deposit"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#8b8fd0] hover:text-[#2e3060]"
                  >
                    直接付 ¥5 锁档期
                  </Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 方案与交付物对比矩阵 */}
      <section id="comparison" aria-labelledby="comparison-heading" className="py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.3em] text-[#f27dab]">
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                COMPARE PACKAGES
              </span>
              <h2 id="comparison-heading" className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">
                常见方案与交付物对比矩阵
              </h2>
              <p className="mt-2 text-sm text-[#6b6e9e]">
                按业务形态快速对比交付物、周期与参考区间，点击任意方案即可零请求带入首页估算器继续微调。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="高亮对比方案">
              {SERVICE_COMPARISON_PACKAGES.map((pkg) => {
                const active = pkg.id === highlightedPkgId
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    data-compare-pkg={pkg.id}
                    aria-pressed={active}
                    onClick={() => setHighlightedPkgId(pkg.id)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                      active
                        ? 'border-[#e2548f] bg-[#fff0f6] text-[#e2548f]'
                        : 'border-pink-100 bg-white text-[#6b6e9e] hover:border-[#f27dab]'
                    }`}
                  >
                    {pkg.name}
                  </button>
                )
              })}
              <button
                type="button"
                data-services-copy-matrix
                onClick={() => void handleCopyMatrix()}
                className="inline-flex items-center gap-1.5 rounded-full border border-purple-200 bg-purple-50/70 px-3.5 py-1.5 text-xs font-bold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
              >
                {matrixCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{matrixCopied ? '已复制清单' : '复制方案对比清单'}</span>
              </button>
            </div>
          </div>

          {matrixCopyStatus && (
            <div
              role="status"
              aria-live="polite"
              data-services-copy-status
              className="mt-3 rounded-2xl bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-700"
            >
              {matrixCopyStatus}
            </div>
          )}

          <div className="mt-6 overflow-x-auto rounded-[1.75rem] border border-pink-100 bg-white shadow-sm">
            <table className="w-full min-w-[760px] text-left text-xs sm:text-sm">
              <thead className="bg-[#fff7fa] text-xs text-[#8b8fd0]">
                <tr>
                  <th className="px-5 py-3.5 font-bold">推荐方案</th>
                  <th className="px-5 py-3.5 font-bold">适用场景</th>
                  <th className="px-5 py-3.5 font-bold">核心交付物</th>
                  <th className="px-5 py-3.5 font-bold whitespace-nowrap">典型周期</th>
                  <th className="px-5 py-3.5 font-bold">保障与移交</th>
                  <th className="px-5 py-3.5 font-bold whitespace-nowrap">参考区间</th>
                  <th className="px-5 py-3.5 font-bold whitespace-nowrap">快速估算</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pink-50">
                {SERVICE_COMPARISON_PACKAGES.map((pkg) => {
                  const active = pkg.id === highlightedPkgId
                  return (
                    <tr
                      key={pkg.id}
                      data-compare-row={pkg.id}
                      data-highlighted={active ? 'true' : 'false'}
                      className={active ? 'bg-[#fff7fb]' : 'hover:bg-[#fffafc]'}
                    >
                      <td className="px-5 py-4 align-top">
                        <div className="font-black text-[#2e3060] whitespace-nowrap">{pkg.name}</div>
                        <span className="mt-1 inline-block rounded-full bg-pink-50 px-2 py-0.5 text-[11px] font-bold text-[#e2548f]">
                          {pkg.badge}
                        </span>
                      </td>
                      <td className="px-5 py-4 align-top text-xs leading-relaxed text-[#6b6e9e]">{pkg.audience}</td>
                      <td className="px-5 py-4 align-top text-xs leading-relaxed text-[#4b4e9b]">{pkg.deliverables}</td>
                      <td className="px-5 py-4 align-top text-xs font-semibold text-[#2e3060] whitespace-nowrap">{pkg.cycle}</td>
                      <td className="px-5 py-4 align-top text-xs leading-relaxed text-[#6b6e9e]">{pkg.support}</td>
                      <td className="px-5 py-4 align-top font-black text-[#e2548f] whitespace-nowrap">{pkg.priceRange}</td>
                      <td className="px-5 py-4 align-top whitespace-nowrap">
                        <Link
                          to={buildEstimatorDeepLink({ ...pkg.estimatorPreset, target: 'estimator' })}
                          data-service-estimate={pkg.id}
                          className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-95"
                        >
                          按此方案估算
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* 双方案并排差额对比与可打印报价简报 */}
          <div
            data-services-compare
            aria-label="双方案并排报价与工期对比"
            className="mt-6 rounded-[1.75rem] border border-pink-100 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <span className="text-[11px] font-bold tracking-[0.2em] text-[#f27dab]">SIDE-BY-SIDE QUOTE DIFF</span>
                <h3 className="mt-1.5 text-lg font-black text-[#2e3060]">
                  双方案并排报价与工期差额对比
                </h3>
                <p className="mt-1 text-xs text-[#6b6e9e]">
                  任选 2 个方案实时对比整数人民币预算差额、典型工期差额与交付物 SLA，支持一键复制 Markdown 或直接打印报价简报。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-services-compare-copy
                  onClick={() => void handleCopyCompareQuote()}
                  className="no-print inline-flex items-center gap-1.5 rounded-full border border-purple-200 bg-purple-50/70 px-3.5 py-1.5 text-xs font-bold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                >
                  {compareCopied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{compareCopied ? '已复制对比简报' : '复制报价对比 (.md)'}</span>
                </button>
                <button
                  type="button"
                  data-services-compare-print
                  onClick={() => window.print()}
                  className="no-print inline-flex items-center gap-1.5 rounded-full border border-pink-200 bg-white px-3.5 py-1.5 text-xs font-bold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-pink-50"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>打印报价简报</span>
                </button>
              </div>
            </div>

            {compareCopyStatus && (
              <div
                role="status"
                aria-live="polite"
                data-services-compare-status
                className="no-print mt-3 rounded-2xl bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-700"
              >
                {compareCopyStatus}
              </div>
            )}

            <div className="no-print mt-4 grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label htmlFor="services-compare-a" className="block text-[11px] font-bold text-[#8b8fd0]">
                  基准方案 A
                </label>
                <select
                  id="services-compare-a"
                  data-services-compare-select-a
                  value={compareTierAId}
                  onChange={(event) => setCompareTierAId(event.target.value)}
                  className="mt-1 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-3 py-2 text-xs font-semibold text-[#2e3060] outline-none focus:border-[#f27dab] focus:bg-white"
                >
                  {SERVICE_COMPARISON_PACKAGES.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name}（{pkg.priceRange}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label htmlFor="services-compare-b" className="block text-[11px] font-bold text-[#8b8fd0]">
                  对比方案 B
                </label>
                <select
                  id="services-compare-b"
                  data-services-compare-select-b
                  value={compareTierBId}
                  onChange={(event) => setCompareTierBId(event.target.value)}
                  className="mt-1 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-3 py-2 text-xs font-semibold text-[#2e3060] outline-none focus:border-[#f27dab] focus:bg-white"
                >
                  {SERVICE_COMPARISON_PACKAGES.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name}（{pkg.priceRange}）
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <div className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-4">
                <div className="text-[11px] font-bold text-[#8b8fd0]">方案 A · {packageDiff.tierA.badge}</div>
                <div className="mt-1 text-sm font-black text-[#2e3060]">{packageDiff.tierA.name}</div>
                <div className="mt-1.5 font-mono text-base font-black tabular-nums text-[#e2548f]">
                  {packageDiff.priceRangeA}
                </div>
                <div className="mt-1 font-mono text-xs tabular-nums text-[#4b4e9b]">
                  {packageDiff.tierA.cycle} · 典型 {packageDiff.tierA.typicalDays} 工作日
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e]">
                  <strong className="font-bold text-[#2e3060]">交付物：</strong>
                  {packageDiff.tierA.deliverables}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#8b8fd0]">
                  <strong className="font-bold text-[#2e3060]">SLA：</strong>
                  {packageDiff.tierA.support}
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-4">
                <div className="text-[11px] font-bold text-[#8b8fd0]">方案 B · {packageDiff.tierB.badge}</div>
                <div className="mt-1 text-sm font-black text-[#2e3060]">{packageDiff.tierB.name}</div>
                <div className="mt-1.5 font-mono text-base font-black tabular-nums text-[#e2548f]">
                  {packageDiff.priceRangeB}
                </div>
                <div className="mt-1 font-mono text-xs tabular-nums text-[#4b4e9b]">
                  {packageDiff.tierB.cycle} · 典型 {packageDiff.tierB.typicalDays} 工作日
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e]">
                  <strong className="font-bold text-[#2e3060]">交付物：</strong>
                  {packageDiff.tierB.deliverables}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-[#8b8fd0]">
                  <strong className="font-bold text-[#2e3060]">SLA：</strong>
                  {packageDiff.tierB.support}
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-pink-100 bg-[#fff7fb] p-4">
                <div className="text-[11px] font-bold text-[#e2548f]">预算与工期差额（B - A）</div>
                <div className="mt-2 space-y-1.5 font-mono text-xs tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#6b6e9e]">起步价差额</span>
                    <span className="font-black text-[#2e3060]" data-compare-price-delta>
                      {packageDiff.minPriceDeltaLabel}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#6b6e9e]">封顶价差额</span>
                    <span className="font-bold text-[#4b4e9b]">{packageDiff.maxPriceDeltaLabel}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#6b6e9e]">典型工期差额</span>
                    <span className="font-bold text-[#6f48a3]" data-compare-days-delta>
                      {packageDiff.typicalDaysDeltaLabel}
                    </span>
                  </div>
                </div>
                <div className="mt-3 border-t border-pink-100 pt-2.5 text-[11px] leading-relaxed text-[#6b6e9e]">
                  <div>
                    <strong className="font-bold text-[#2e3060]">方案 B 新增重点：</strong>
                    {packageDiff.onlyInB.length > 0 ? packageDiff.onlyInB.join(' · ') : '与方案 A 交付维度一致'}
                  </div>
                  <div className="mt-1">
                    <strong className="font-bold text-[#2e3060]">共同保障：</strong>
                    100% 源码移交 · 30 天质保 · 定金全额抵扣
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 分档位 4 阶段交付里程碑时间线预览 */}
      <section
        id="delivery-timeline"
        aria-labelledby="delivery-timeline-heading"
        data-delivery-timeline-section
        className="py-12"
      >
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.3em] text-[#f27dab]">
                <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                MILESTONE TIMELINE
              </span>
              <h2 id="delivery-timeline-heading" className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">
                分档位 4 阶段交付里程碑预览
              </h2>
              <p className="mt-2 text-sm text-[#6b6e9e]">
                切换服务档位查看每一阶段的起止工作日、核心交付物与验收标准，进度节点透明可核对。
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2" role="group" aria-label="切换交付里程碑参考档位">
              {DELIVERY_TIMELINE_TIERS.map((tier) => {
                const active = deliveryTimeline.tierId === tier.id
                return (
                  <button
                    key={tier.id}
                    type="button"
                    data-timeline-tier={tier.id}
                    aria-pressed={active}
                    onClick={() => setTimelineTierId(tier.id)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                      active
                        ? 'border-[#e2548f] bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] text-white'
                        : 'border-pink-100 bg-white text-[#6b6e9e] hover:border-[#f27dab]'
                    }`}
                  >
                    {tier.name}
                  </button>
                )
              })}
            </div>
          </div>

          <div
            role="status"
            aria-live="polite"
            data-timeline-summary
            className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-pink-100 bg-white px-4 py-3 text-xs"
          >
            <span className="font-bold text-[#2e3060]">
              当前预览：{deliveryTimeline.tierName}
            </span>
            <span className="font-mono font-semibold tabular-nums text-[#8b5fbf]">
              {deliveryTimeline.cycleLabel} · 共 {deliveryTimeline.totalDays} 工作日 · 4 阶段连续验收
            </span>
          </div>

          <ol className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {deliveryTimeline.stages.map((stage) => (
              <li
                key={stage.id}
                data-timeline-stage={stage.id}
                className="flex min-w-0 flex-col rounded-3xl border border-pink-100 bg-white p-5 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-pink-50 px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-[#e2548f]">
                    阶段 0{stage.index}
                  </span>
                  <span className="rounded-full bg-purple-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#6f48a3]">
                    {stage.dayRangeLabel} · {stage.durationDays}d
                  </span>
                </div>
                <h3 className="mt-3 text-sm font-black text-[#2e3060]">{stage.name}</h3>
                <p className="mt-2 text-xs leading-relaxed text-[#4b4e9b]">
                  <strong className="font-bold text-[#2e3060]">核心交付物：</strong>
                  {stage.deliverable}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#6b6e9e]">
                  <strong className="font-bold text-[#2e3060]">验收标准：</strong>
                  {stage.acceptanceCriteria}
                </p>
                <div className="mt-auto pt-3">
                  <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                    <span>阶段工期占比</span>
                    <span>{stage.sharePct}%</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]"
                      style={{ width: `${Math.min(100, Math.max(8, stage.sharePct))}%` }}
                    />
                  </div>
                </div>
              </li>
            ))}
          </ol>

          <div className="no-print mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-pink-200 bg-[#fffafc] px-4 py-3 text-xs">
            <span className="text-[#6b6e9e]">
              想按「<strong className="font-bold text-[#2e3060]">{deliveryTimeline.tierName}</strong>」的 4 阶段节奏排期？一键带入需求确认单即可免费评估。
            </span>
            <Link
              to={buildTimelineContactHref(deliveryTimeline.tierId)}
              data-timeline-to-contact={deliveryTimeline.tierId}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-4 py-2 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-95"
            >
              按此交付节奏发起评估
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* 交付能力与 SLA 承诺矩阵实时筛选 */}
      <section id="sla-matrix" aria-labelledby="sla-matrix-heading" data-service-sla-section className="py-12">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">DELIVERY SLA MATRIX</span>
            <h2 id="sla-matrix-heading" className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">
              交付能力与 SLA 承诺矩阵
            </h2>
            <p className="mt-2 text-sm text-[#6b6e9e]">
              按类别或关键词快速检索源码移交、响应时效、NDA 与验收标准，所有承诺均可写入正式合同。
            </p>
          </div>

          <div className="mt-6 flex flex-col gap-3 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按交付能力分类筛选">
              {SERVICE_DELIVERABLE_CATEGORIES.map((category) => {
                const active = slaCategory === category
                return (
                  <button
                    key={category}
                    type="button"
                    data-sla-category={category}
                    aria-pressed={active}
                    onClick={() => setSlaCategory(category)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                      active
                        ? 'border-[#e2548f] bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] text-white'
                        : 'border-pink-100 bg-[#fffafc] text-[#4b4e9b] hover:border-[#f27dab]'
                    }`}
                  >
                    {category}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:min-w-[260px]">
              <label htmlFor="sla-matrix-search" className="sr-only">
                搜索交付能力或 SLA 关键词
              </label>
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#b8bad8]"
                  aria-hidden="true"
                />
                <input
                  id="sla-matrix-search"
                  type="search"
                  data-sla-search
                  maxLength={MAX_MATRIX_QUERY_CHARS}
                  value={slaQuery}
                  onChange={(event) => setSlaQuery(event.target.value)}
                  placeholder="搜索 NDA / 源码 / 质保 / 部署"
                  className="w-full rounded-2xl border border-pink-100 bg-[#fffafc] py-2 pl-9 pr-3 text-base text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab] focus:bg-white sm:text-xs"
                />
              </div>
              {hasSlaFilter && (
                <button
                  type="button"
                  data-sla-reset
                  onClick={handleResetSlaFilter}
                  className="inline-flex items-center gap-1 rounded-2xl border border-[#e8dff0] px-3 py-2 text-xs font-semibold text-[#8b8fd0] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  重置
                </button>
              )}
            </div>
          </div>

          <p
            role="status"
            aria-live="polite"
            data-sla-count
            className="mt-4 text-xs font-medium text-[#8b8fd0]"
          >
            共展示 {filteredDeliverables.matchedCount} / {filteredDeliverables.totalCount} 项交付能力与 SLA 标准
          </p>

          {filteredDeliverables.items.length === 0 ? (
            <div className="mt-4 rounded-[1.75rem] border border-dashed border-pink-200 bg-white p-8 text-center">
              <p className="text-sm font-bold text-[#2e3060]">没有找到匹配的交付标准</p>
              <p className="mt-1 text-xs text-[#8b8fd0]">可以切换能力分类或清空关键词重新查看全部 SLA 承诺。</p>
              <button
                type="button"
                data-sla-empty-reset
                onClick={handleResetSlaFilter}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-2 text-xs font-bold text-white shadow-sm"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </button>
            </div>
          ) : (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {filteredDeliverables.items.map((row) => (
                <article
                  key={row.id}
                  data-sla-item={row.id}
                  className="rounded-3xl border border-pink-100 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-pink-50 px-2.5 py-0.5 text-[11px] font-bold text-[#e2548f]">
                      {row.category}
                    </span>
                    <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#6f48a3]">
                      {row.sla}
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-black text-[#2e3060]">{row.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#6b6e9e]">{row.scope}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 附加项 */}
      <section className="py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">ADD-ONS</span>
            <h2 className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">可选的附加项</h2>
            <p className="mt-3 text-sm text-[#6b6e9e]">按需加，不勾不收费。</p>
          </div>

          <div className="mt-8 overflow-hidden rounded-[1.75rem] border border-pink-100 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#fff7fa] text-xs text-[#8b8fd0]">
                <tr>
                  <th className="px-5 py-3 font-bold">项目</th>
                  <th className="px-5 py-3 font-bold whitespace-nowrap">价格</th>
                  <th className="px-5 py-3 font-bold">说明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pink-50">
                {ADDONS.map((item) => (
                  <tr key={item.name}>
                    <td className="px-5 py-3.5 font-bold text-[#2e3060] whitespace-nowrap">{item.name}</td>
                    <td className="px-5 py-3.5 text-[#e2548f] whitespace-nowrap">{item.price}</td>
                    <td className="px-5 py-3.5 text-xs leading-relaxed text-[#6b6e9e]">{item.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 报价说明 */}
      <section className="border-y border-pink-100 bg-white py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">HOW WE QUOTE</span>
            <h2 className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">报价与结算方式</h2>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {PRICING_NOTES.map((item, index) => (
              <div
                key={item.q}
                className="reveal rounded-3xl border border-pink-100 bg-[#fffafc] p-5"
                style={{ ['--reveal-delay' as string]: `${index * 60}ms` }}
              >
                <div className="flex items-center gap-2 text-sm font-bold text-[#2e3060]">
                  <BadgeCheck className="h-4 w-4 text-[#22c55e]" />
                  {item.q}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e]">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 主体信息（经营主体展示） */}
      <section className="py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal rounded-[1.75rem] border border-dashed border-pink-200 bg-white p-7">
            <div className="flex items-center gap-2 text-xs font-bold tracking-[0.2em] text-[#f27dab]">
              <Flower2 className="h-4 w-4" />
              SERVICE PROVIDER
            </div>
            <h2 className="mt-3 text-xl font-black text-[#2e3060]">经营主体</h2>
            <div className="mt-4 grid gap-3 text-sm text-[#6b6e9e] sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                <span>
                  <strong className="text-[#2e3060]">{COMPANY.fullName}</strong>
                  <br />
                  统一开具增值税普通发票
                </span>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                <span>{COMPANY.city}</span>
              </div>
              <div className="flex items-start gap-2">
                <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                <a href={`mailto:${COMPANY.email}`} className="hover:underline">{COMPANY.email}</a>
              </div>
              <div className="flex items-start gap-2">
                <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {COMPANY.icp}
                </a>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2 text-xs">
              <Link to="/legal/terms" className="rounded-full bg-pink-50 px-3 py-1.5 font-medium text-[#e2548f] hover:bg-pink-100">
                服务条款
              </Link>
              <Link to="/legal/refund" className="rounded-full bg-pink-50 px-3 py-1.5 font-medium text-[#e2548f] hover:bg-pink-100">
                退款政策
              </Link>
              <Link to="/legal/privacy" className="rounded-full bg-pink-50 px-3 py-1.5 font-medium text-[#e2548f] hover:bg-pink-100">
                隐私政策
              </Link>
            </div>
          </div>
        </div>
      </section>
    </PageShell>
  )
}
