import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Eye,
  Flower2,
  Layers,
  PackageCheck,
  Printer,
  RotateCcw,
  Search,
} from 'lucide-react'
import PageShell from '@/components/PageShell'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { usePageMeta } from '@/hooks/usePageMeta'
import { CAPABILITIES, CASES, type CaseItem } from '@/data/services'
import { buildBriefDeepLink } from '../../shared/brief.js'
import {
  buildCaseComparisonMatrix,
  extractCaseTechFacets,
  filterCasesByTechStack,
  MAX_CASE_COMPARE,
  toggleCaseCompare,
} from '../../shared/case-compare.js'
import { extractCaseKinds, filterCases, MAX_FILTER_QUERY_CHARS } from '../../shared/filters.js'
import { buildCaseSpecMarkdown, buildComparisonBriefMarkdown } from '@/utils/case-brief'

async function copyCaseTextSafe(text: string): Promise<boolean> {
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

const CASE_KINDS = extractCaseKinds(CASES)
const CASE_TECH_FACETS = extractCaseTechFacets(CASES)

export default function Cases() {
  usePageMeta({
    title: '案例与交付样例 · 咲梦信息科技工作室',
    description:
      '咲梦信息科技工作室的交付样例：品牌官网、在线支付与订单后台、AI 知识库问答，含技术栈与实现要点。',
  })

  const [selectedKind, setSelectedKind] = useState('')
  const [selectedTech, setSelectedTech] = useState('')
  const [query, setQuery] = useState('')
  const [activeCase, setActiveCase] = useState<CaseItem | null>(null)
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [compareNotice, setCompareNotice] = useState('')
  const [copiedSpecId, setCopiedSpecId] = useState('')
  const [copiedCompareBrief, setCopiedCompareBrief] = useState(false)
  const specTimerRef = useRef<number | undefined>(undefined)
  const compareBriefTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => {
      if (specTimerRef.current !== undefined) window.clearTimeout(specTimerRef.current)
      if (compareBriefTimerRef.current !== undefined) window.clearTimeout(compareBriefTimerRef.current)
    }
  }, [])

  const filteredCases = useMemo(
    () => filterCasesByTechStack(filterCases(CASES, { kind: selectedKind, query }), selectedTech),
    [selectedKind, selectedTech, query],
  )
  const compareMatrix = useMemo(
    () => buildCaseComparisonMatrix(compareIds, CASES),
    [compareIds],
  )

  const hasActiveFilter = Boolean(selectedKind || selectedTech || query.trim())

  function handleReset() {
    setSelectedKind('')
    setSelectedTech('')
    setQuery('')
  }

  function handleToggleCompare(caseId: string) {
    const result = toggleCaseCompare(compareIds, caseId, CASES)
    setCompareIds(result.ids)
    if (result.action === 'added') {
      setCompareNotice(
        result.ids.length >= MAX_CASE_COMPARE
          ? `已选满 ${MAX_CASE_COMPARE} 个案例，下方已展开横向对比工作台`
          : `已加入对比（${result.ids.length} / ${MAX_CASE_COMPARE}），再选 1 个案例即可并排对比`,
      )
    } else if (result.action === 'replaced') {
      setCompareNotice(`对比上限为 ${MAX_CASE_COMPARE} 个，已自动替换为最新选中的 2 个案例`)
    } else if (result.action === 'removed') {
      setCompareNotice(
        result.ids.length > 0
          ? `已移出对比，当前剩余 ${result.ids.length} / ${MAX_CASE_COMPARE} 个案例`
          : '已清空案例对比列表',
      )
    }
  }

  function handleClearCompare() {
    setCompareIds([])
    setCompareNotice('已清空案例对比列表')
  }

  async function handleCopyCaseSpec(item: CaseItem) {
    const { markdown } = buildCaseSpecMarkdown(item)
    const ok = await copyCaseTextSafe(markdown)
    if (!ok) {
      setCompareNotice('剪贴板不可用，请手动复制或使用打印简报功能')
      return
    }
    setCopiedSpecId(item.id)
    setCompareNotice(`已复制「${item.name}」交付规格书 Markdown`)
    if (specTimerRef.current !== undefined) window.clearTimeout(specTimerRef.current)
    specTimerRef.current = window.setTimeout(() => {
      setCopiedSpecId('')
      specTimerRef.current = undefined
    }, 2200)
  }

  async function handleCopyCompareBrief() {
    if (compareMatrix.cases.length < 2) return
    const { markdown } = buildComparisonBriefMarkdown(compareMatrix.cases[0], compareMatrix.cases[1])
    const ok = await copyCaseTextSafe(markdown)
    if (!ok) {
      setCompareNotice('剪贴板不可用，请手动复制或使用打印简报功能')
      return
    }
    setCopiedCompareBrief(true)
    setCompareNotice('已复制双案例横向对比简报 Markdown')
    if (compareBriefTimerRef.current !== undefined) window.clearTimeout(compareBriefTimerRef.current)
    compareBriefTimerRef.current = window.setTimeout(() => {
      setCopiedCompareBrief(false)
      compareBriefTimerRef.current = undefined
    }, 2200)
  }

  function handlePrintCases() {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print()
    }
  }

  return (
    <PageShell>
      <section className="relative overflow-hidden pt-32 pb-12 sm:pt-40">
        <div className="animate-blob absolute -right-24 top-10 h-72 w-72 rounded-full bg-purple-200/40 blur-3xl" />
        <div className="bg-grid-sakura absolute inset-0 opacity-40" />

        <div className="relative mx-auto max-w-6xl px-4">
          <div className="flex items-center gap-2 text-xs text-[#8b8fd0]">
            <Link to="/" className="hover:text-[#e2548f]">首页</Link>
            <span>/</span>
            <span className="text-[#e2548f]">案例</span>
          </div>

          <div className="mt-6 max-w-3xl">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">WORK</span>
            <h1 className="mt-3 text-3xl font-black leading-tight text-[#2e3060] sm:text-5xl">
              做过什么，<span className="text-gradient">长什么样</span>
            </h1>
            <p className="mt-5 text-sm leading-relaxed text-[#6b6e9e] md:text-base">
              下面三件都是本工作室自研、可公开的产出（不含客户隐私信息）。
              客户项目受保密约定，细节需在沟通中提供。
            </p>
          </div>
        </div>
      </section>

      <section className="pb-8" aria-label="案例筛选与列表">
        <div className="mx-auto max-w-6xl px-4">
          {/* 分类胶囊 + 关键词检索 + 技术栈标签快捷筛选 */}
          <div className="no-print mb-6 space-y-3 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="按业务类别筛选案例">
                <button
                  type="button"
                  data-case-kind=""
                  aria-pressed={selectedKind === ''}
                  onClick={() => setSelectedKind('')}
                  className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                    selectedKind === ''
                      ? 'border-[#e2548f] bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] text-white'
                      : 'border-pink-100 bg-[#fffafc] text-[#4b4e9b] hover:border-[#f27dab]'
                  }`}
                >
                  全部 ({CASES.length})
                </button>
                {CASE_KINDS.map((kind) => {
                  const active = selectedKind === kind
                  return (
                    <button
                      key={kind}
                      type="button"
                      data-case-kind={kind}
                      aria-pressed={active}
                      onClick={() => setSelectedKind(kind)}
                      className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? 'border-[#e2548f] bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] text-white'
                          : 'border-pink-100 bg-[#fffafc] text-[#4b4e9b] hover:border-[#f27dab]'
                      }`}
                    >
                      {kind}
                    </button>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:min-w-[260px]">
                <label htmlFor="cases-search" className="sr-only">
                  搜索案例关键词
                </label>
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#b8bad8]"
                    aria-hidden="true"
                  />
                  <input
                    id="cases-search"
                    type="search"
                    maxLength={MAX_FILTER_QUERY_CHARS}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索技术栈或关键词（如 RAG / KV）"
                    className="w-full rounded-2xl border border-pink-100 bg-[#fffafc] py-2 pl-9 pr-3 text-base text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab] focus:bg-white sm:text-xs"
                  />
                </div>
                {hasActiveFilter && (
                  <button
                    type="button"
                    data-cases-reset
                    onClick={handleReset}
                    className="inline-flex items-center gap-1 rounded-2xl border border-[#e8dff0] px-3 py-2 text-xs font-semibold text-[#8b8fd0] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    重置
                  </button>
                )}
                <button
                  type="button"
                  data-cases-print
                  onClick={handlePrintCases}
                  className="no-print inline-flex items-center gap-1 rounded-2xl border border-[#e8dff0] bg-white px-3 py-2 text-xs font-semibold text-[#6b6e9e] transition-colors hover:border-[#8b5fbf] hover:text-[#8b5fbf]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  打印案例简报
                </button>
              </div>
            </div>

            <div
              className="flex flex-wrap items-center gap-1.5 border-t border-pink-50 pt-3"
              role="group"
              aria-label="按技术栈标签筛选案例"
            >
              <span className="mr-1 text-[11px] font-bold text-[#8b8fd0]">技术栈：</span>
              <button
                type="button"
                data-case-tech=""
                aria-pressed={selectedTech === ''}
                onClick={() => setSelectedTech('')}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  selectedTech === ''
                    ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                    : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#d8c4f2]'
                }`}
              >
                全部技术栈
              </button>
              {CASE_TECH_FACETS.map((facet) => {
                const active = selectedTech === facet.tag
                return (
                  <button
                    key={facet.tag}
                    type="button"
                    data-case-tech={facet.tag}
                    aria-pressed={active}
                    onClick={() => setSelectedTech(active ? '' : facet.tag)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                      active
                        ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                        : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#d8c4f2]'
                    }`}
                  >
                    {facet.tag} ({facet.count})
                  </button>
                )
              })}
            </div>
          </div>

          <p
            role="status"
            aria-live="polite"
            data-cases-count
            className="mb-4 text-xs font-medium text-[#8b8fd0]"
          >
            共展示 {filteredCases.length} / {CASES.length} 个交付样例
          </p>

          {filteredCases.length === 0 ? (
            <div className="rounded-[1.75rem] border border-dashed border-pink-200 bg-white p-10 text-center">
              <p className="text-sm font-bold text-[#2e3060]">没有找到匹配的案例</p>
              <p className="mt-1 text-xs text-[#8b8fd0]">可以切换业务类别或清空关键词重新查看全部样例。</p>
              <button
                type="button"
                data-cases-empty-reset
                onClick={handleReset}
                className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-2.5 text-xs font-bold text-white shadow-sm"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置筛选
              </button>
            </div>
          ) : (
            <div className="grid gap-5 lg:grid-cols-3">
              {filteredCases.map((item) => (
                <article
                  key={item.name}
                  data-case-card
                  className="flex flex-col rounded-[1.75rem] border border-pink-100 bg-white p-6 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-pink-50 px-3 py-1 text-[11px] font-bold text-[#e2548f]">
                      {item.kind}
                    </span>
                    <Flower2 className="h-4 w-4 text-[#f2c4d8]" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 text-lg font-black text-[#2e3060]">{item.name}</h2>
                  <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e]">{item.summary}</p>

                  <ul className="mt-4 space-y-1.5">
                    {item.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-2 text-[11px] leading-relaxed text-[#8b8fd0]">
                        <Layers className="mt-0.5 h-3 w-3 shrink-0 text-[#8b5fbf]" aria-hidden="true" />
                        {h}
                      </li>
                    ))}
                  </ul>

                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {item.stack.map((tech) => (
                      <span key={tech} className="rounded-md bg-[#fff7fa] px-2 py-1 text-[10px] font-medium text-[#8b8fd0]">
                        {tech}
                      </span>
                    ))}
                  </div>

                  <div className="no-print mt-auto flex flex-wrap items-center justify-between gap-2 pt-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-case-detail={item.id}
                        onClick={() => setActiveCase(item)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#f2c4d8] bg-[#fffafc] px-3.5 py-1.5 text-xs font-bold text-[#e2548f] transition-colors hover:border-[#e2548f] hover:bg-pink-50"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        查看详情
                      </button>
                      <button
                        type="button"
                        data-case-copy-spec={item.id}
                        onClick={() => void handleCopyCaseSpec(item)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#e8dff0] bg-white px-3 py-1.5 text-xs font-bold text-[#6b6e9e] transition-colors hover:border-[#8b5fbf] hover:text-[#8b5fbf]"
                      >
                        {copiedSpecId === item.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedSpecId === item.id ? '已复制规格书' : '复制案例规格书'}
                      </button>
                      <button
                        type="button"
                        data-case-compare-toggle={item.id}
                        aria-pressed={compareIds.includes(item.id)}
                        onClick={() => handleToggleCompare(item.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                          compareIds.includes(item.id)
                            ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                            : 'border-[#e8dff0] bg-white text-[#6b6e9e] hover:border-[#8b5fbf] hover:text-[#8b5fbf]'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        {compareIds.includes(item.id) ? '取消对比' : '加入对比'}
                      </button>
                    </div>

                    {item.link && (
                      item.link.href.startsWith('http') ? (
                        <a
                          href={item.link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8b5fbf] hover:underline"
                        >
                          {item.link.label}
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      ) : (
                        <Link
                          to={item.link.href}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8b5fbf] hover:underline"
                        >
                          {item.link.label}
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      )
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}

          <p
            role="status"
            aria-live="polite"
            data-case-compare-status
            className="mt-4 text-xs font-medium text-[#8b5fbf]"
          >
            {compareNotice}
          </p>

          {compareMatrix.cases.length > 0 && (
            <div
              data-case-compare-panel
              className="mt-3 rounded-[1.75rem] border border-purple-100 bg-white p-5 shadow-sm sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-[11px] font-bold tracking-[0.2em] text-[#8b5fbf]">CASE COMPARE</span>
                  <h2 className="mt-1 text-base font-black text-[#2e3060]">
                    案例横向对比工作台（已选 {compareMatrix.cases.length} / {MAX_CASE_COMPARE}）
                  </h2>
                  <p className="mt-1 text-xs text-[#6b6e9e]">
                    {compareMatrix.ready
                      ? '已并排展开 5 项核心交付与技术维度，方便评估最适合你团队的落地方案。'
                      : '再从上方任意案例卡片点击「加入对比」，即可生成并排对比表。'}
                  </p>
                </div>

                <div className="no-print flex flex-wrap items-center gap-2">
                  {compareMatrix.ready && (
                    <button
                      type="button"
                      data-case-compare-copy
                      onClick={() => void handleCopyCompareBrief()}
                      className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#8b5fbf] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                    >
                      {copiedCompareBrief ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedCompareBrief ? '已复制简报' : '复制对比简报 (.md)'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-case-compare-print
                    onClick={handlePrintCases}
                    className="no-print inline-flex items-center gap-1 rounded-full border border-[#e8dff0] px-3.5 py-2 text-xs font-semibold text-[#6b6e9e] transition-colors hover:border-[#8b5fbf] hover:text-[#8b5fbf]"
                  >
                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                    打印案例简报
                  </button>
                  <button
                    type="button"
                    data-case-compare-clear
                    onClick={handleClearCompare}
                    className="inline-flex items-center gap-1 rounded-full border border-[#e8dff0] px-3.5 py-2 text-xs font-semibold text-[#6b6e9e] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    清空对比
                  </button>
                  {compareMatrix.ready && (
                    <Link
                      to={compareMatrix.contactHref}
                      data-case-compare-cta
                      className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-4 py-2 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-95"
                    >
                      参考这组案例发起咨询
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  )}
                </div>
              </div>

              {compareMatrix.ready && (
                <div className="mt-4 overflow-x-auto">
                  <table
                    data-case-compare-table
                    className="w-full min-w-[560px] border-collapse text-left text-xs"
                  >
                    <thead>
                      <tr className="border-b border-pink-100 text-[#8b8fd0]">
                        <th className="w-36 py-2.5 pr-3 font-bold">对比维度</th>
                        {compareMatrix.cases.map((item) => (
                          <th key={item.id} className="py-2.5 px-3 font-black text-[#2e3060]">
                            {item.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {compareMatrix.rows.map((row) => (
                        <tr key={row.key} data-case-compare-row={row.key} className="border-b border-pink-50 align-top">
                          <th scope="row" className="py-2.5 pr-3 font-bold text-[#4b4e9b]">
                            {row.label}
                          </th>
                          {row.values.map((val, idx) => (
                            <td key={`${row.key}-${compareMatrix.cases[idx]?.id ?? idx}`} className="py-2.5 px-3 leading-relaxed text-[#6b6e9e]">
                              {val}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">HOW WE WORK</span>
            <h2 className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">合作时的四条硬承诺</h2>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {CAPABILITIES.map((item, index) => (
              <div
                key={item.title}
                className="reveal rounded-3xl border border-pink-100 bg-white p-5"
                style={{ ['--reveal-delay' as string]: `${index * 60}ms` }}
              >
                <h3 className="text-sm font-bold text-[#2e3060]">{item.title}</h3>
                <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e]">{item.desc}</p>
              </div>
            ))}
          </div>

          <div className="reveal mt-10 flex flex-col items-center gap-3 rounded-[1.75rem] border border-pink-100 bg-white p-7 text-center sm:flex-row sm:justify-between sm:text-left">
            <div>
              <div className="text-base font-black text-[#2e3060]">想聊你的项目？</div>
              <div className="mt-1 text-xs text-[#8b8fd0]">服务清单与起步价在「服务与报价」里，定金 ¥5 可锁档期。</div>
            </div>
            <div className="flex gap-2">
              <Link
                to="/services"
                className="inline-flex items-center gap-1.5 rounded-full border border-[#f2c4d8] px-5 py-2.5 text-xs font-bold text-[#e2548f] hover:bg-pink-50"
              >
                看服务与报价
              </Link>
              <Link
                to="/#deposit"
                className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-2.5 text-xs font-bold text-white shadow-md shadow-pink-200"
              >
                付 ¥5 定金
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>
      <Dialog
        open={Boolean(activeCase)}
        onOpenChange={(open) => {
          if (!open) setActiveCase(null)
        }}
      >
        <DialogContent
          data-case-dialog
          className="max-h-[85vh] overflow-y-auto rounded-[1.75rem] border-pink-100 bg-white sm:max-w-xl"
        >
          {activeCase && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-pink-50 px-3 py-1 text-[11px] font-bold text-[#e2548f]">
                    {activeCase.kind}
                  </span>
                  <span className="rounded-full bg-purple-50 px-3 py-1 text-[11px] font-semibold text-[#8b5fbf]">
                    参考周期：{activeCase.typicalCycle}
                  </span>
                </div>
                <DialogTitle className="mt-2 text-xl font-black text-[#2e3060]">
                  {activeCase.name}
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed text-[#6b6e9e]">
                  {activeCase.summary}
                </DialogDescription>
              </DialogHeader>

              <div className="mt-2 space-y-5 text-xs">
                <div className="rounded-2xl border border-pink-100 bg-[#fffafc] p-4">
                  <div className="flex items-center gap-1.5 font-bold text-[#2e3060]">
                    <Cpu className="h-4 w-4 text-[#e2548f]" aria-hidden="true" />
                    技术架构要点
                  </div>
                  <ul className="mt-2.5 space-y-2 text-[#6b6e9e]">
                    {activeCase.architecture.map((point) => (
                      <li key={point} className="flex items-start gap-2 leading-relaxed">
                        <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8b5fbf]" aria-hidden="true" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-2xl border border-purple-100 bg-purple-50/40 p-4">
                  <div className="flex items-center gap-1.5 font-bold text-[#2e3060]">
                    <PackageCheck className="h-4 w-4 text-[#8b5fbf]" aria-hidden="true" />
                    标准交付清单
                  </div>
                  <ul className="mt-2.5 space-y-2 text-[#4b4e9b]">
                    {activeCase.deliverables.map((item) => (
                      <li key={item} className="flex items-start gap-2 leading-relaxed">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e2548f]" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div className="font-bold text-[#2e3060]">核心技术栈</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {activeCase.stack.map((tech) => (
                      <span
                        key={tech}
                        className="rounded-lg border border-pink-100 bg-[#fff7fa] px-2.5 py-1 text-[11px] font-medium text-[#6b6e9e]"
                      >
                        {tech}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pink-100 pt-4">
                  <button
                    type="button"
                    onClick={() => setActiveCase(null)}
                    className="rounded-full border border-[#e8dff0] px-4 py-2 text-xs font-semibold text-[#6b6e9e] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                  >
                    关闭
                  </button>
                  <Link
                    to={buildBriefDeepLink(activeCase.briefPreset)}
                    data-case-to-brief={activeCase.id}
                    onClick={() => setActiveCase(null)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-2 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-95"
                  >
                    按此类方案定制咨询
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}
