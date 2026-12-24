import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ArrowRight, BadgeCheck, Calculator, Check, Clock3, Copy, FileCode2, Flower2, Layers, Mail, MapPin, Receipt } from 'lucide-react'
import PageShell from '@/components/PageShell'
import { usePageMeta } from '@/hooks/usePageMeta'
import { ADDONS, PRICING_NOTES, SERVICE_COMPARISON_PACKAGES, SERVICES } from '@/data/services'
import { COMPANY } from '@/data/legal'
import { buildEstimatorDeepLink, formatServiceComparisonMarkdown } from '../../shared/estimator.js'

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
  const [matrixCopyStatus, setMatrixCopyStatus] = useState('')
  const [matrixCopied, setMatrixCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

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
