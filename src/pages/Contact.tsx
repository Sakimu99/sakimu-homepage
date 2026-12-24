import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import {
  ArrowRight,
  Calculator,
  CalendarClock,
  Check,
  Copy,
  Download,
  FileText,
  Flower2,
  Mail,
  MessagesSquare,
  Printer,
  RotateCcw,
  Send,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react'
import PageShell from '@/components/PageShell'
import { usePageMeta } from '@/hooks/usePageMeta'
import { fetchDepositConfig } from '@/lib/pay'
import { FAQS, STEPS } from '@/data/home'
import {
  BRIEF_BUDGETS,
  BRIEF_PROJECT_TYPES,
  BRIEF_SCALES,
  BRIEF_TIMELINES,
  MAX_BRIEF_GOAL_CHARS,
  MAX_BRIEF_REF_CHARS,
  buildBriefMarkdownDocument,
  buildProjectBrief,
  parseBriefDeepLink,
  type BriefDeepLinkPreset,
} from '../../shared/brief.js'
import {
  clearBriefDraft,
  readBriefDraft,
  resolveInitialBriefState,
  writeBriefDraft,
} from '../../shared/brief-draft.js'
import {
  evaluateBriefReadiness,
  MAX_BRIEF_CONTACT_CHARS,
} from '../../shared/brief-readiness.js'
import {
  buildDeliveryTimelinePreview,
  resolveDeliveryTimelineTierForProjectType,
} from '../../shared/service-matrix.js'

async function copyTextFallback(text: string): Promise<boolean> {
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

const EMAIL = 'Sakimu99@qq.com'

const MATERIALS = [
  '一句话说清想做什么（哪怕只是个想法）',
  '参考的网站 / App 或几张截图',
  '期望上线时间，以及是「越快越好」还是「不着急」',
  '大致预算区间，方便我们直接给可行的方案',
]

function BriefBuilderSection({ preset }: { preset: BriefDeepLinkPreset }) {
  const briefCopyTimerRef = useRef<number | undefined>(undefined)
  const activeBlobUrlsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  const initialState = useMemo(
    () => resolveInitialBriefState(preset, preset.hasPreset ? null : readBriefDraft()),
    [preset],
  )
  const [briefType, setBriefType] = useState<string>(initialState.projectType)
  const [briefScale, setBriefScale] = useState<string>(initialState.scale)
  const [briefTimeline, setBriefTimeline] = useState<string>(initialState.timeline)
  const [briefBudget, setBriefBudget] = useState<string>(initialState.budget)
  const [briefGoal, setBriefGoal] = useState(initialState.goal)
  const [briefRef, setBriefRef] = useState(initialState.reference)
  const [briefContact, setBriefContact] = useState('')
  const [briefStatus, setBriefStatus] = useState('')
  const [showPrefillNotice, setShowPrefillNotice] = useState(initialState.hasPreset)
  const [draftState, setDraftState] = useState<'none' | 'restored' | 'saved'>(
    initialState.restoredDraft ? 'restored' : 'none',
  )
  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(
    () => initialState.restoredDraft || Boolean(readBriefDraft()),
  )
  const userEditedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    const blobUrls = activeBlobUrlsRef.current
    return () => {
      mountedRef.current = false
      if (briefCopyTimerRef.current) window.clearTimeout(briefCopyTimerRef.current)
      for (const url of blobUrls) URL.revokeObjectURL(url)
      blobUrls.clear()
    }
  }, [])

  useEffect(() => {
    if (!userEditedRef.current) return
    const saved = writeBriefDraft({
      projectType: briefType,
      scale: briefScale,
      timeline: briefTimeline,
      budget: briefBudget,
      goal: briefGoal,
      reference: briefRef,
    })
    if (saved) {
      setHasSavedDraft(true)
      setDraftState('saved')
    }
  }, [briefType, briefScale, briefTimeline, briefBudget, briefGoal, briefRef])

  function updateBriefType(value: string) {
    userEditedRef.current = true
    setBriefType(value)
  }

  function updateBriefScale(value: string) {
    userEditedRef.current = true
    setBriefScale(value)
  }

  function updateBriefTimeline(value: string) {
    userEditedRef.current = true
    setBriefTimeline(value)
  }

  function updateBriefBudget(value: string) {
    userEditedRef.current = true
    setBriefBudget(value)
  }

  function updateBriefGoal(value: string) {
    userEditedRef.current = true
    setBriefGoal(value)
  }

  function updateBriefRef(value: string) {
    userEditedRef.current = true
    setBriefRef(value)
  }

  const brief = useMemo(
    () =>
      buildProjectBrief({
        projectType: briefType,
        scale: briefScale,
        timeline: briefTimeline,
        budget: briefBudget,
        goal: briefGoal,
        reference: briefRef,
      }),
    [briefType, briefScale, briefTimeline, briefBudget, briefGoal, briefRef],
  )

  const readiness = useMemo(
    () =>
      evaluateBriefReadiness({
        projectType: briefType,
        budget: briefBudget,
        timeline: briefTimeline,
        goal: briefGoal,
        contact: briefContact,
      }),
    [briefType, briefBudget, briefTimeline, briefGoal, briefContact],
  )

  const contactTimeline = useMemo(
    () => buildDeliveryTimelinePreview(resolveDeliveryTimelineTierForProjectType(briefType)),
    [briefType],
  )

  async function handleCopyBrief() {
    const ok = await copyTextFallback(brief.briefText)
    if (!mountedRef.current) return
    setBriefStatus(ok ? '需求简报已复制到剪贴板，可直接粘贴到邮件或微信发送' : '无法自动复制，请手动选中右侧简报文本复制')
    if (briefCopyTimerRef.current) window.clearTimeout(briefCopyTimerRef.current)
    briefCopyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setBriefStatus('')
    }, 2400)
  }

  function handleDownloadBriefMd() {
    const { filename, markdown } = buildBriefMarkdownDocument({
      projectType: briefType,
      scale: briefScale,
      timeline: briefTimeline,
      budget: briefBudget,
      goal: briefGoal,
      reference: briefRef,
    })
    try {
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
      const objectUrl = URL.createObjectURL(blob)
      activeBlobUrlsRef.current.add(objectUrl)
      try {
        const anchor = document.createElement('a')
        anchor.href = objectUrl
        anchor.download = filename
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      } finally {
        window.setTimeout(() => {
          if (activeBlobUrlsRef.current.delete(objectUrl)) {
            URL.revokeObjectURL(objectUrl)
          }
        }, 1000)
      }
      setBriefStatus(`已下载需求简报（${filename}）`)
      if (briefCopyTimerRef.current) window.clearTimeout(briefCopyTimerRef.current)
      briefCopyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setBriefStatus('')
      }, 2400)
    } catch {
      setBriefStatus('无法自动下载文件，请使用「复制需求简报」按钮')
    }
  }

  function handlePrintBrief() {
    setBriefStatus('已调起确认单打印视图')
    if (briefCopyTimerRef.current) window.clearTimeout(briefCopyTimerRef.current)
    briefCopyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setBriefStatus('')
    }, 2400)
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print()
    }
  }

  function handleResetBrief() {
    userEditedRef.current = false
    setBriefType(BRIEF_PROJECT_TYPES[3].value)
    setBriefScale(BRIEF_SCALES[1])
    setBriefTimeline(BRIEF_TIMELINES[1])
    setBriefBudget(BRIEF_BUDGETS[1])
    setBriefGoal('')
    setBriefRef('')
    setBriefContact('')
    setBriefStatus('')
    setShowPrefillNotice(false)
  }

  function handleClearLocalDraft() {
    userEditedRef.current = false
    clearBriefDraft()
    setHasSavedDraft(false)
    setDraftState('none')
    setBriefType(BRIEF_PROJECT_TYPES[3].value)
    setBriefScale(BRIEF_SCALES[1])
    setBriefTimeline(BRIEF_TIMELINES[1])
    setBriefBudget(BRIEF_BUDGETS[1])
    setBriefGoal('')
    setBriefRef('')
    setBriefContact('')
    setShowPrefillNotice(false)
    setBriefStatus('已清除本地保存的需求草稿')
    if (briefCopyTimerRef.current) window.clearTimeout(briefCopyTimerRef.current)
    briefCopyTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setBriefStatus('')
    }, 2400)
  }

  return (
    <section id="brief-builder" aria-labelledby="brief-heading" className="pb-14">
      <div className="mx-auto max-w-6xl px-4">
        <div className="reveal rounded-[2rem] border border-pink-100 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-[0.3em] text-[#f27dab]">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                BRIEF BUILDER
              </span>
              <h2 id="brief-heading" className="mt-2 text-2xl font-black text-[#2e3060] sm:text-3xl">
                1 分钟生成结构化项目需求简报
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-[#6b6e9e] sm:text-sm">
                勾选几项核心信息即可本地拼出清晰的需求简报，一键复制发邮件或直接跳转到估算器测算排期与预算（零额外网络请求）。
              </p>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2">
              {hasSavedDraft && (
                <button
                  type="button"
                  data-brief-draft-clear
                  onClick={handleClearLocalDraft}
                  className="no-print inline-flex items-center gap-1 rounded-full border border-pink-200 bg-pink-50 px-3.5 py-1.5 text-xs font-semibold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-white"
                >
                  清除本地草稿
                </button>
              )}
              <button
                type="button"
                onClick={handleResetBrief}
                className="inline-flex items-center gap-1 rounded-full border border-pink-100 px-3.5 py-1.5 text-xs font-semibold text-[#8b8fd0] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                重置选项
              </button>
            </div>
          </div>

          {showPrefillNotice && (
            <div
              role="status"
              aria-live="polite"
              data-brief-prefilled
              className="mt-4 rounded-2xl border border-purple-100 bg-purple-50/70 px-4 py-2.5 text-xs font-semibold text-[#6f48a3]"
            >
              已根据所选案例自动预填项目类型、周期、参考预算与参考方案，你可以直接微调或一键复制发送。
            </div>
          )}

          {draftState !== 'none' && (
            <div
              role="status"
              aria-live="polite"
              data-brief-draft-notice={draftState}
              className="no-print mt-3 rounded-2xl border border-pink-100 bg-[#fffafc] px-4 py-2 text-xs font-semibold text-[#4b4e9b]"
            >
              {draftState === 'restored'
                ? '已自动恢复你上次在本机填写的需求简报草稿（仅保存在当前浏览器，未上传服务器）。'
                : '需求草稿已自动保存在本机浏览器中，刷新页面后可直接恢复。'}
            </div>
          )}

          <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="space-y-4">
              <div>
                <div className="text-xs font-bold text-[#2e3060]">1. 项目类型</div>
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="选择需求项目类型">
                  {BRIEF_PROJECT_TYPES.map((item) => {
                    const active = briefType === item.value
                    return (
                      <button
                        key={item.value}
                        type="button"
                        data-brief-type={item.value}
                        aria-pressed={active}
                        onClick={() => updateBriefType(item.value)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#e2548f] bg-[#fff0f6] text-[#e2548f]'
                            : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#f27dab]'
                        }`}
                      >
                        {item.value}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs font-bold text-[#2e3060]">2. 目标规模</div>
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="选择项目规模">
                  {BRIEF_SCALES.map((item) => {
                    const active = briefScale === item
                    return (
                      <button
                        key={item}
                        type="button"
                        data-brief-scale={item}
                        aria-pressed={active}
                        onClick={() => updateBriefScale(item)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                            : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#d8c4f2]'
                        }`}
                      >
                        {item}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="text-xs font-bold text-[#2e3060]">3. 期望周期</div>
                  <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="选择期望周期">
                    {BRIEF_TIMELINES.map((item) => {
                      const active = briefTimeline === item
                      return (
                        <button
                          key={item}
                          type="button"
                          data-brief-timeline={item}
                          aria-pressed={active}
                          onClick={() => updateBriefTimeline(item)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            active
                              ? 'border-[#e2548f] bg-[#fff0f6] text-[#e2548f]'
                              : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#f27dab]'
                          }`}
                        >
                          {item}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-bold text-[#2e3060]">4. 参考预算</div>
                  <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="选择参考预算">
                    {BRIEF_BUDGETS.map((item) => {
                      const active = briefBudget === item
                      return (
                        <button
                          key={item}
                          type="button"
                          data-brief-budget={item}
                          aria-pressed={active}
                          onClick={() => updateBriefBudget(item)}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            active
                              ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                              : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#d8c4f2]'
                          }`}
                        >
                          {item}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="brief-goal" className="block text-xs font-bold text-[#2e3060]">
                    5. 核心诉求（选填）
                  </label>
                  <textarea
                    id="brief-goal"
                    rows={3}
                    maxLength={MAX_BRIEF_GOAL_CHARS}
                    value={briefGoal}
                    onChange={(event) => updateBriefGoal(event.target.value)}
                    placeholder="例如：希望做一个面向内部团队的知识库问答机器人，支持 PDF 上传与权限隔离"
                    className="mt-1.5 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-3.5 py-2.5 text-xs text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab]"
                  />
                </div>
                <div>
                  <label htmlFor="brief-ref" className="block text-xs font-bold text-[#2e3060]">
                    6. 参考产品或链接（选填）
                  </label>
                  <input
                    id="brief-ref"
                    type="text"
                    maxLength={MAX_BRIEF_REF_CHARS}
                    value={briefRef}
                    onChange={(event) => updateBriefRef(event.target.value)}
                    placeholder="例如：类似 Notion AI 或某官网风格"
                    className="mt-1.5 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-3.5 py-2.5 text-xs text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="brief-contact" className="block text-xs font-bold text-[#2e3060]">
                  7. 您的联系方式（选填，用于 24h 内直达回复，仅本页内存评估不落盘）
                </label>
                <input
                  id="brief-contact"
                  type="text"
                  maxLength={MAX_BRIEF_CONTACT_CHARS}
                  value={briefContact}
                  onChange={(event) => setBriefContact(event.target.value)}
                  placeholder="例如：name@example.com / 手机号 / 微信号"
                  className="mt-1.5 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-3.5 py-2.5 text-xs text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab]"
                />
              </div>
            </div>

            <div className="flex flex-col rounded-3xl border border-dashed border-pink-200 bg-[#fffafc] p-5">
              <div
                data-brief-readiness
                data-readiness-score={readiness.score}
                data-readiness-level={readiness.level}
                className="no-print mb-4 rounded-2xl border border-pink-100 bg-white p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#2e3060]">需求完整度评估</span>
                  <span
                    role="status"
                    aria-live="polite"
                    data-brief-readiness-status
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                      readiness.tier === 'high'
                        ? 'bg-emerald-50 text-emerald-700'
                        : readiness.tier === 'medium'
                          ? 'bg-purple-50 text-[#6f48a3]'
                          : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {readiness.score} / {readiness.maxScore} · {readiness.level}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="需求简报完整度评分"
                  aria-valuemin={0}
                  aria-valuemax={readiness.maxScore}
                  aria-valuenow={readiness.score}
                  className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100"
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      readiness.tier === 'high'
                        ? 'bg-emerald-500'
                        : readiness.tier === 'medium'
                          ? 'bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]'
                          : 'bg-amber-400'
                    }`}
                    style={{ width: `${readiness.score}%` }}
                  />
                </div>
                {readiness.missingItems.length > 0 ? (
                  <ul
                    data-brief-readiness-hints
                    className="mt-2 space-y-1 text-[11px] leading-relaxed text-[#6b6e9e]"
                  >
                    {readiness.missingItems.map((hint) => (
                      <li key={hint}>· {hint}</li>
                    ))}
                  </ul>
                ) : (
                  <p
                    data-brief-readiness-hints
                    className="mt-2 text-[11px] font-semibold text-emerald-700"
                  >
                    5 项关键维度已齐全，可直接复制或发邮件获取精准方案与排期。
                  </p>
                )}
              </div>

              <div className="text-xs font-bold text-[#8b5fbf]">实时生成的项目需求简报</div>
              <pre
                data-brief-preview
                className="mt-3 flex-1 whitespace-pre-wrap break-words rounded-2xl border border-pink-100 bg-white p-4 font-mono text-xs leading-relaxed text-[#2e3060]"
              >
                {brief.briefText}
              </pre>

              <div
                data-brief-sla-checklist
                className="mt-3 rounded-2xl border border-pink-100 bg-white p-3.5 text-[11px] leading-relaxed text-[#4b4e9b]"
              >
                <div className="font-black text-[#2e3060]">交付确认清单与 SLA 验收标准</div>
                <ul className="mt-1.5 space-y-1 text-[#6b6e9e]">
                  <li>· 里程碑节点：20% 方案与原型确认 → 50% 核心开发联调 → 30% 验收上线交付</li>
                  <li>· 交付物标准：完整源码 100% 归属客户、部署运维手册与环境配置清单</li>
                  <li>· 质量与安全：响应头/权限校验与核心流程回归通过，交付后享免费质保修复</li>
                </ul>
              </div>

              <div
                data-contact-timeline-preview={contactTimeline.tierId}
                className="mt-3 rounded-2xl border border-pink-100 bg-white p-3.5 text-[11px] leading-relaxed text-[#4b4e9b]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-black text-[#2e3060]">
                    预计 4 阶段交付节点（{contactTimeline.tierName}）
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-[#8b5fbf]">
                    共 {contactTimeline.totalDays} 工作日
                  </span>
                </div>
                <ol className="mt-2 space-y-1.5 text-[#6b6e9e]">
                  {contactTimeline.stages.map((stage) => (
                    <li
                      key={stage.id}
                      data-contact-timeline-stage={stage.id}
                      className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"
                    >
                      <span className="font-semibold text-[#2e3060]">
                        0{stage.index}. {stage.name}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#e2548f]">
                        {stage.dayRangeLabel}（{stage.durationDays}d）
                      </span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="no-print mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  data-brief-copy
                  onClick={() => void handleCopyBrief()}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-95"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  复制需求简报
                </button>
                <button
                  type="button"
                  data-brief-download
                  onClick={handleDownloadBriefMd}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-purple-200 bg-purple-50/70 px-4 py-2.5 text-xs font-bold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  下载简报 (.md)
                </button>
                <button
                  type="button"
                  data-brief-print
                  onClick={handlePrintBrief}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#e8dff0] bg-white px-4 py-2.5 text-xs font-bold text-[#2e3060] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  打印确认单
                </button>
                <Link
                  to={brief.estimatorHref}
                  data-brief-to-estimator
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#f2c4d8] bg-white px-4 py-2.5 text-xs font-bold text-[#e2548f] transition-colors hover:bg-pink-50"
                >
                  <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                  按此类型去估算
                </Link>
                <a
                  href={`mailto:${EMAIL}?subject=${encodeURIComponent(brief.mailtoSubject)}&body=${encodeURIComponent(brief.briefText)}`}
                  className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-[#e8dff0] bg-white px-4 py-2.5 text-xs font-bold text-[#4b4e9b] transition-colors hover:border-[#8b5fbf]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  带简报发邮件
                </a>
              </div>

              {briefStatus && (
                <div
                  role="status"
                  aria-live="polite"
                  data-brief-status
                  className="mt-3 rounded-2xl bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700"
                >
                  {briefStatus}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export default function Contact() {
  usePageMeta({
    title: '联系我们 · 咲梦信息科技工作室',
    description:
      '联系咲梦信息科技工作室：邮件 Sakimu99@qq.com，通常 24 小时内回复；也可以先付 ¥5 定金锁定项目档期。',
  })

  const { search } = useLocation()
  const briefPreset = useMemo(() => parseBriefDeepLink(search), [search])

  const [amount, setAmount] = useState('5.00')
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const controller = new AbortController()
    fetchDepositConfig({ signal: controller.signal })
      .then((cfg) => {
        if (!controller.signal.aborted) setAmount(cfg.amount)
      })
      .catch(() => {
        /* 卸载取消 */
      })
    return () => {
      mountedRef.current = false
      controller.abort()
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  async function copyEmail() {
    try {
      await navigator.clipboard.writeText(EMAIL)
      if (!mountedRef.current) return
      setCopied(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopied(false)
      }, 1800)
    } catch {
      if (mountedRef.current) window.location.href = `mailto:${EMAIL}`
    }
  }

  return (
    <PageShell>
      {/* 头部 */}
      <section className="relative overflow-hidden pt-32 pb-16 sm:pt-40 sm:pb-20">
        <div className="animate-blob absolute -left-32 top-10 h-80 w-80 rounded-full bg-pink-200/40 blur-3xl" />
        <div className="animate-blob absolute -right-24 top-24 h-72 w-72 rounded-full bg-purple-200/40 blur-3xl [animation-delay:-6s]" />
        <div className="bg-grid-sakura absolute inset-0 opacity-40" />

        <div className="relative mx-auto max-w-4xl px-4 text-center">
          <Flower2 className="mx-auto h-9 w-9 text-[#f27dab]" />
          <span className="mt-4 block text-xs font-bold tracking-[0.3em] text-[#f27dab]">CONTACT</span>
          <h1 className="mt-3 text-3xl font-black leading-tight text-[#2e3060] sm:text-5xl">
            说句话，<span className="text-gradient">就算开始了</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-sm leading-relaxed text-[#6b6e9e] md:text-base">
            邮件是最快的通道，通常 <strong className="text-[#e2548f]">24 小时内</strong> 收到回复。
            想直接锁档期，也可以先付 ¥{amount} 定金——开工前随时可退，尾款全额抵扣。
          </p>

          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={copyEmail}
              aria-live="polite"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-7 py-3.5 text-sm font-bold text-white shadow-lg shadow-pink-500/30 transition-transform hover:scale-105 sm:w-auto"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? '邮箱已复制' : `复制邮箱 ${EMAIL}`}
            </button>
            <a
              href={`mailto:${EMAIL}?subject=${encodeURIComponent('项目咨询 · 我的想法')}`}
              className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-[#f2c4d8] bg-white px-7 py-3.5 text-sm font-bold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-pink-50 sm:w-auto"
            >
              <Send className="h-4 w-4" />
              直接写邮件
            </a>
          </div>

          <p className="mt-4 text-xs text-[#b8bad8]">
            也可以先到 <Link to="/#deposit" className="font-bold text-[#e2548f] underline decoration-dotted">定金入口</Link> 下单，
            付款后会立刻进入交付队列。
          </p>
        </div>
      </section>

      {/* 三个渠道 */}
      <section className="relative pb-4">
        <div className="mx-auto max-w-6xl px-4">
          <div className="grid gap-5 md:grid-cols-3">
            <div className="reveal rounded-[1.75rem] border border-pink-100 bg-white p-6 shadow-sm">
              <div className="inline-flex rounded-2xl bg-gradient-to-br from-[#f27dab] to-[#8b5fbf] p-3 text-white shadow-md shadow-pink-200">
                <Mail className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-black text-[#2e3060]">邮件咨询</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#6b6e9e]">
                把你的想法、参考案例和时间预期写给我们，一句话也行。
              </p>
              <a
                href={`mailto:${EMAIL}`}
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[#e2548f] hover:underline"
              >
                {EMAIL}
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>

            <div className="reveal rounded-[1.75rem] border border-blue-100 bg-white p-6 shadow-sm">
              <div className="inline-flex rounded-2xl bg-[#1677FF] p-3 text-white shadow-md shadow-blue-200">
                <Wallet className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-black text-[#2e3060]">¥{amount} 定金锁档期</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#6b6e9e]">
                支付宝在线支付，付完立刻进入交付队列；开工前可退，尾款全额抵扣。
              </p>
              <Link
                to="/#deposit"
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[#1677FF] hover:underline"
              >
                去预定
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="reveal rounded-[1.75rem] border border-amber-100 bg-white p-6 shadow-sm">
              <div className="inline-flex rounded-2xl bg-gradient-to-br from-amber-400 to-orange-500 p-3 text-white shadow-md shadow-amber-200">
                <Zap className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-black text-[#2e3060]">加急 / 长期合作</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#6b6e9e]">
                邮件主题加上 <code className="rounded bg-pink-50 px-1 text-[#e2548f]">[加急]</code> 或{' '}
                <code className="rounded bg-pink-50 px-1 text-[#e2548f]">[长期]</code>，会优先排进当天的处理队列。
              </p>
              <a
                href={`mailto:${EMAIL}?subject=${encodeURIComponent('[加急] 项目咨询')}`}
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[#d97706] hover:underline"
              >
                发加急邮件
                <ArrowRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 时效 + 准备材料 */}
      <section className="py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="grid gap-5 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="reveal rounded-[1.75rem] border border-pink-100 bg-white p-7">
              <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">RESPONSE</span>
              <h2 className="mt-3 text-xl font-black text-[#2e3060]">回复节奏</h2>
              <ul className="mt-5 space-y-4 text-sm text-[#6b6e9e]">
                <li className="flex items-start gap-3">
                  <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                  <span>
                    <strong className="text-[#2e3060]">24 小时内首次回复</strong>，节假日可能稍慢，但不会不理你。
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <MessagesSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                  <span>需求聊清楚后，会给出明细化报价单；确认后再谈开工时间。</span>
                </li>
                <li className="flex items-start gap-3">
                  <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#e2548f]" />
                  <span>沟通方式以邮件为主，进入具体项目后可加微信 / 电话细聊。</span>
                </li>
              </ul>
            </div>

            <div className="reveal rounded-[1.75rem] border border-dashed border-pink-200 bg-pink-50/50 p-7">
              <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">CHECKLIST</span>
              <h2 className="mt-3 text-xl font-black text-[#2e3060]">发邮件时顺手写这些，能省一轮来回</h2>
              <ul className="mt-5 grid gap-3 sm:grid-cols-2">
                {MATERIALS.map((item) => (
                  <li
                    key={item}
                    className="flex items-start gap-2.5 rounded-2xl bg-white/80 px-4 py-3 text-xs leading-relaxed text-[#6b6e9e]"
                  >
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f27dab]" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* 交互式项目需求简报生成器（按 URL search key 重置初始预填态） */}
      <BriefBuilderSection key={search} preset={briefPreset} />

      {/* 合作流程 */}
      <section className="border-y border-pink-100 bg-white py-14">
        <div className="mx-auto max-w-6xl px-4">
          <div className="reveal text-center">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">PROCESS</span>
            <h2 className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">
              联系上之后，<span className="text-gradient">通常是这几步</span>
            </h2>
          </div>

          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((step, index) => (
              <li
                key={step.title}
                className="reveal relative rounded-3xl border border-pink-100 bg-gradient-to-b from-white to-[#fff7fa] p-5"
                style={{ ['--reveal-delay' as string]: `${index * 80}ms` }}
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-black text-[#f27dab]">
                  STEP {index + 1}
                </span>
                <h3 className="mt-2 text-sm font-bold text-[#2e3060]">{step.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#8b8fd0]">{step.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* FAQ 速览 */}
      <section className="py-14">
        <div className="mx-auto max-w-4xl px-4">
          <div className="reveal text-center">
            <span className="text-xs font-bold tracking-[0.3em] text-[#f27dab]">FAQ</span>
            <h2 className="mt-3 text-2xl font-black text-[#2e3060] sm:text-3xl">先看看这几个常问的</h2>
          </div>

          <div className="mt-8 space-y-4">
            {FAQS.slice(0, 3).map((item, index) => (
              <details
                key={item.q}
                className="reveal group rounded-3xl border border-pink-100 bg-white p-5 shadow-sm"
                open={index === 0}
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-bold text-[#2e3060]">
                  {item.q}
                  <span className="text-lg leading-none text-[#f27dab] transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-xs leading-relaxed text-[#6b6e9e]">{item.a}</p>
              </details>
            ))}
          </div>

          <div className="mt-8 text-center">
            <Link
              to="/#faq"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#e2548f] hover:underline"
            >
              查看全部常见问题
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </PageShell>
  )
}
