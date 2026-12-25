import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Search,
  Undo2,
  Wallet,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  adminCloseOrder,
  adminRefundOrder,
  adminSyncOrder,
  exportAdminOrdersCsv,
  fetchAdminOrders,
  fetchBillUrl,
  PayApiError,
  type AdminOrder,
  type AdminStats,
} from '@/lib/pay'
import { usePageMeta } from '@/hooks/usePageMeta'
import {
  classifyOrderAging,
  filterAdminOrders,
  filterAgingPendingOrders,
  filterOrdersByDateWindow,
  MAX_FILTER_QUERY_CHARS,
  ORDER_AGING_WARN_HOURS,
  sortAdminOrders,
  summarizeFilteredOrders,
  type AdminDateWindow,
  type AdminOrderSortKey,
} from '../../shared/filters.js'
import {
  buildAdminExecutiveDigestMarkdown,
  buildAdminExecutiveSnapshotJson,
  buildFilteredOrdersCsv,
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
  evaluateAdminOrderAnomalies,
  MAX_CSV_EXPORT_ROWS,
} from '../../shared/order-analytics.js'
import {
  buildOrderLifecycleSteps,
  formatAdminReconciliationSummary,
  formatFollowUpReminderText,
} from '../../shared/receipt.js'

const TOKEN_KEY = 'sakimu.admin.token'

function readStoredToken(): string {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

function writeStoredToken(value: string) {
  try {
    if (value) sessionStorage.setItem(TOKEN_KEY, value)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 隐私模式或禁用了存储时降级为仅内存持有 */
  }
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:'
  } catch {
    return false
  }
}

const STATUS_OPTIONS = [
  { value: '', label: '全部订单' },
  { value: 'PENDING', label: '待支付' },
  { value: 'PAID', label: '已支付' },
  { value: 'PARTIALLY_REFUNDED', label: '部分退款' },
  { value: 'REFUNDED', label: '已退款' },
  { value: 'CLOSED', label: '已关闭' },
]

const SORT_OPTIONS: { value: AdminOrderSortKey; label: string }[] = [
  { value: 'newest', label: '最新创建' },
  { value: 'oldest', label: '最早创建' },
  { value: 'amount_desc', label: '金额从高到低' },
  { value: 'amount_asc', label: '金额从低到高' },
  { value: 'status', label: '按状态分组' },
]

const DATE_WINDOW_OPTIONS: { value: AdminDateWindow; label: string }[] = [
  { value: 'all', label: '全部时间' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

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

function formatTime(iso: string | null) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

function todayString() {
  const now = new Date()
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '01'
  return `${get('year')}-${get('month')}-${get('day')}`
}

export default function Admin() {
  usePageMeta({
    title: '定金订单后台 · 咲梦信息科技工作室',
    robots: 'noindex, nofollow',
  })

  const [token, setToken] = useState(readStoredToken)
  const [tokenInput, setTokenInput] = useState('')
  const [orders, setOrders] = useState<AdminOrder[]>([])
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [status, setStatus] = useState('')
  const [dateWindow, setDateWindow] = useState<AdminDateWindow>('all')
  const [compareDays, setCompareDays] = useState<7 | 30>(7)
  const [agingOnly, setAgingOnly] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [sortKey, setSortKey] = useState<AdminOrderSortKey>('newest')
  const [searchQuery, setSearchQuery] = useState('')
  const [detailOrder, setDetailOrder] = useState<AdminOrder | null>(null)
  const [copiedOrderNo, setCopiedOrderNo] = useState('')
  const [copiedFollowUpOrderNo, setCopiedFollowUpOrderNo] = useState('')
  const [copiedReconciliation, setCopiedReconciliation] = useState(false)
  const [copiedDigest, setCopiedDigest] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)
  const followUpTimerRef = useRef<number | undefined>(undefined)
  const reconcileTimerRef = useRef<number | undefined>(undefined)
  const digestTimerRef = useRef<number | undefined>(undefined)
  const blobUrlsRef = useRef<Set<string>>(new Set())
  const blobTimersRef = useRef<Set<number>>(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const busyRef = useRef(false)
  const loadControllerRef = useRef<AbortController | null>(null)
  const actionControllerRef = useRef<AbortController | null>(null)
  const [billDate, setBillDate] = useState(todayString)
  const [billUrl, setBillUrl] = useState('')
  const [refundTarget, setRefundTarget] = useState<AdminOrder | null>(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundReason, setRefundReason] = useState('未开工，全额退回定金')

  const load = useCallback(
    async (activeToken: string, activeStatus: string) => {
      loadControllerRef.current?.abort()
      const controller = new AbortController()
      loadControllerRef.current = controller

      setLoading(true)
      setError('')
      try {
        const data = await fetchAdminOrders(activeToken, activeStatus || undefined, {
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setOrders(data.orders)
        setStats(data.stats)
        setNowMs(Date.now())
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof PayApiError && err.code === 'UNAUTHORIZED') {
          writeStoredToken('')
          setToken('')
          setError('后台口令已失效，请重新输入')
        } else {
          setError(err instanceof Error ? err.message : '读取订单失败')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (token) void load(token, status)
    return () => {
      loadControllerRef.current?.abort()
    }
  }, [token, status, load])

  useEffect(() => {
    const urls = blobUrlsRef.current
    const timers = blobTimersRef.current
    return () => {
      actionControllerRef.current?.abort()
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
      if (followUpTimerRef.current !== undefined) window.clearTimeout(followUpTimerRef.current)
      if (reconcileTimerRef.current !== undefined) window.clearTimeout(reconcileTimerRef.current)
      if (digestTimerRef.current !== undefined) window.clearTimeout(digestTimerRef.current)
      for (const timerId of timers) window.clearTimeout(timerId)
      timers.clear()
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])

  async function handleCopyFollowUp(order: AdminOrder) {
    const { reminderText } = formatFollowUpReminderText(order)
    const ok = await copyTextSafe(reminderText)
    if (!ok) {
      setError('无法自动复制跟进文案，请检查浏览器剪贴板权限')
      return
    }
    setError('')
    setCopiedFollowUpOrderNo(order.out_trade_no)
    setNotice(`已复制订单 ${order.out_trade_no} 的待付跟进文案`)
    if (followUpTimerRef.current !== undefined) window.clearTimeout(followUpTimerRef.current)
    followUpTimerRef.current = window.setTimeout(() => {
      setCopiedFollowUpOrderNo('')
      followUpTimerRef.current = undefined
    }, 2200)
  }

  async function handleCopyOrderNo(orderNo: string) {
    const ok = await copyTextSafe(orderNo)
    if (!ok) {
      setError('无法自动复制订单号，请手动选中复制')
      return
    }
    setCopiedOrderNo(orderNo)
    setNotice(`已复制订单号 ${orderNo}`)
    if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedOrderNo('')
      copyTimerRef.current = undefined
    }, 2200)
  }

  function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = tokenInput.trim()
    if (!value) {
      setError('请输入后台口令')
      return
    }
    writeStoredToken(value)
    setToken(value)
    setTokenInput('')
    setError('')
  }

  function handleLogout() {
    loadControllerRef.current?.abort()
    actionControllerRef.current?.abort()
    busyRef.current = false
    setBusy('')
    writeStoredToken('')
    setToken('')
    setOrders([])
    setStats(null)
    setSearchQuery('')
    setDateWindow('all')
    setCompareDays(7)
    setAgingOnly(false)
    setSortKey('newest')
    setCopiedOrderNo('')
    setCopiedFollowUpOrderNo('')
    setCopiedReconciliation(false)
    setCopiedDigest(false)
    setDetailOrder(null)
    setBillUrl('')
    setNotice('')
    setError('')
  }

  async function run(key: string, action: (signal: AbortSignal) => Promise<unknown>, successText: string) {
    if (busyRef.current) return
    busyRef.current = true
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    setBusy(key)
    setError('')
    setNotice('')
    try {
      await action(controller.signal)
      if (controller.signal.aborted) return
      setNotice(successText)
      await load(token, status)
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      if (actionControllerRef.current === controller) actionControllerRef.current = null
      if (!controller.signal.aborted) {
        busyRef.current = false
        setBusy('')
      }
    }
  }

  async function handleRefund() {
    if (!refundTarget) return
    const target = refundTarget
    await run(
      `refund:${target.out_trade_no}`,
      async (signal) => {
        await adminRefundOrder(token, target.out_trade_no, refundAmount.trim(), refundReason.trim(), { signal })
        if (signal.aborted) return
        setRefundTarget(null)
        setRefundAmount('')
      },
      '退款请求已提交',
    )
  }

  async function handleBill() {
    if (busyRef.current) return
    busyRef.current = true
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    setBusy('bill')
    setError('')
    setBillUrl('')
    try {
      const data = await fetchBillUrl(token, billDate, 'trade', { signal: controller.signal })
      if (controller.signal.aborted) return
      if (!isSafeHttpsUrl(data.bill_download_url)) {
        throw new Error('账单下载地址协议异常')
      }
      setBillUrl(data.bill_download_url)
      setNotice('账单地址已获取，可点击下载')
    } catch (err) {
      if (controller.signal.aborted) return
      setError(err instanceof Error ? err.message : '获取账单失败')
    } finally {
      if (actionControllerRef.current === controller) actionControllerRef.current = null
      if (!controller.signal.aborted) {
        busyRef.current = false
        setBusy('')
      }
    }
  }

  async function handleExportCsv() {
    if (busyRef.current) return
    busyRef.current = true
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    setBusy('export-csv')
    setError('')
    setNotice('')
    try {
      const { blob, filename } = await exportAdminOrdersCsv(token, status || undefined, {
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      const objectUrl = URL.createObjectURL(blob)
      try {
        const anchor = document.createElement('a')
        anchor.href = objectUrl
        anchor.download = filename
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      }
      setNotice(`已导出订单 CSV（${filename}）`)
    } catch (err) {
      if (controller.signal.aborted) return
      if (err instanceof PayApiError && err.code === 'UNAUTHORIZED') {
        writeStoredToken('')
        setToken('')
        setError('后台口令已失效，请重新输入')
      } else {
        setError(err instanceof Error ? err.message : '导出 CSV 失败')
      }
    } finally {
      if (actionControllerRef.current === controller) actionControllerRef.current = null
      if (!controller.signal.aborted) {
        busyRef.current = false
        setBusy('')
      }
    }
  }

  const agingPendingCount = useMemo(
    () => filterAgingPendingOrders(orders, ORDER_AGING_WARN_HOURS, nowMs).length,
    [orders, nowMs],
  )

  const filteredOrders = useMemo(() => {
    const byWindow = filterOrdersByDateWindow(orders, dateWindow, nowMs)
    const byAging = agingOnly ? filterAgingPendingOrders(byWindow, ORDER_AGING_WARN_HOURS, nowMs) : byWindow
    return sortAdminOrders(filterAdminOrders(byAging, { query: searchQuery }), sortKey)
  }, [orders, dateWindow, nowMs, agingOnly, searchQuery, sortKey])

  const filteredSummary = useMemo(() => summarizeFilteredOrders(filteredOrders), [filteredOrders])
  const filteredShare = useMemo(
    () => computeFilteredShareSummary(filteredOrders, orders),
    [filteredOrders, orders],
  )
  const refundNetMetrics = useMemo(
    () => computeRefundAndNetMetrics(filteredOrders),
    [filteredOrders],
  )
  const periodCompare = useMemo(
    () => computePeriodComparison(orders, compareDays, nowMs),
    [orders, compareDays, nowMs],
  )
  const typeBreakdown = useMemo(() => computeProjectTypeBreakdown(filteredOrders), [filteredOrders])
  const channelSplit = useMemo(() => computePaymentChannelSplit(filteredOrders), [filteredOrders])
  const customerCohorts = useMemo(() => computeCustomerFrequencyCohorts(filteredOrders), [filteredOrders])
  const daypartCadence = useMemo(() => computeOrderDaypartCadence(filteredOrders), [filteredOrders])
  const reconciliationHealth = useMemo(
    () =>
      computeOrderReconciliationSummary(filteredOrders, {
        nowMs,
        stalePendingHours: ORDER_AGING_WARN_HOURS,
      }),
    [filteredOrders, nowMs],
  )
  const lifecycleBottleneck = useMemo(
    () =>
      computeLifecycleBottleneckReport(filteredOrders, {
        nowMs,
        stalePendingHours: ORDER_AGING_WARN_HOURS,
      }),
    [filteredOrders, nowMs],
  )
  const latencyFunnel = useMemo(
    () => computeConversionLatencyAndTierFunnel(filteredOrders),
    [filteredOrders],
  )
  const orderAnomalies = useMemo(
    () => evaluateAdminOrderAnomalies(orders, { stalePendingHours: ORDER_AGING_WARN_HOURS, nowMs }),
    [orders, nowMs],
  )
  const agingAndWeekly = useMemo(
    () => computeOrderAgingBucketsAndWeeklyTrend(orders, { nowMs, weeks: 6 }),
    [orders, nowMs],
  )
  const detailLifecycle = useMemo(
    () => (detailOrder ? buildOrderLifecycleSteps(detailOrder) : []),
    [detailOrder],
  )

  function handleExportFilteredCsv() {
    if (filteredOrders.length === 0) {
      setError('')
      setNotice('当前筛选结果为空，暂无可导出的订单')
      return
    }
    const csv = buildFilteredOrdersCsv(filteredOrders)
    const exportedRows = Math.min(filteredOrders.length, MAX_CSV_EXPORT_ROWS)
    const filename = `sakimu-orders-filtered-${todayString()}.csv`
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const objectUrl = URL.createObjectURL(blob)
    blobUrlsRef.current.add(objectUrl)
    try {
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } finally {
      const timerId = window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl)
        blobUrlsRef.current.delete(objectUrl)
        blobTimersRef.current.delete(timerId)
      }, 1000)
      blobTimersRef.current.add(timerId)
    }
    setError('')
    setNotice(`已导出当前筛选 CSV（${exportedRows} 条，${filename}）`)
  }

  async function handleCopyReconciliation() {
    const statusLabel = STATUS_OPTIONS.find((opt) => opt.value === status)?.label ?? '全部订单'
    const dateWindowLabel = DATE_WINDOW_OPTIONS.find((opt) => opt.value === dateWindow)?.label ?? '全部时间'
    const summary = formatAdminReconciliationSummary(filteredOrders, orders, {
      statusLabel,
      dateWindowLabel,
      agingOnly,
      query: searchQuery,
      nowMs,
    })
    const ok = await copyTextSafe(summary.summaryText)
    if (!ok) {
      setError('无法自动复制对账汇总，请检查浏览器剪贴板权限')
      return
    }
    setError('')
    setCopiedReconciliation(true)
    setNotice(
      `已复制财务对账汇总（${summary.filteredCount} 笔 · 净实收 ¥${summary.netPaidYuan} CNY）`,
    )
    if (reconcileTimerRef.current !== undefined) window.clearTimeout(reconcileTimerRef.current)
    reconcileTimerRef.current = window.setTimeout(() => {
      setCopiedReconciliation(false)
      reconcileTimerRef.current = undefined
    }, 2200)
  }

  async function handleCopyExecutiveDigest() {
    const statusLabel = STATUS_OPTIONS.find((opt) => opt.value === status)?.label ?? '全部订单'
    const windowLabel = DATE_WINDOW_OPTIONS.find((opt) => opt.value === dateWindow)?.label ?? '全部时间'
    const digest = buildAdminExecutiveDigestMarkdown(filteredOrders, {
      windowLabel,
      statusLabel,
      stalePendingHours: ORDER_AGING_WARN_HOURS,
      nowMs,
    })
    const ok = await copyTextSafe(digest.markdown)
    if (!ok) {
      setError('无法自动复制经营周报，请检查浏览器剪贴板权限')
      return
    }
    setError('')
    setCopiedDigest(true)
    setNotice(
      `已复制脱敏经营周报 Markdown（${digest.totalOrders} 笔 · 净实收 ¥${digest.netPaidAmount} CNY · 超时待跟进 ${digest.stalePendingCount} 笔）`,
    )
    if (digestTimerRef.current !== undefined) window.clearTimeout(digestTimerRef.current)
    digestTimerRef.current = window.setTimeout(() => {
      setCopiedDigest(false)
      digestTimerRef.current = undefined
    }, 2200)
  }

  function handleExportOpsSnapshot() {
    const statusLabel = STATUS_OPTIONS.find((opt) => opt.value === status)?.label ?? '全部订单'
    const windowLabel = DATE_WINDOW_OPTIONS.find((opt) => opt.value === dateWindow)?.label ?? '全部时间'
    const snapshot = buildAdminExecutiveSnapshotJson(filteredOrders, {
      windowLabel,
      statusLabel,
      stalePendingHours: ORDER_AGING_WARN_HOURS,
      nowMs,
    })
    const blob = new Blob([snapshot.json], { type: 'application/json;charset=utf-8' })
    const objectUrl = URL.createObjectURL(blob)
    blobUrlsRef.current.add(objectUrl)
    try {
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = snapshot.filename
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
    } finally {
      const timerId = window.setTimeout(() => {
        URL.revokeObjectURL(objectUrl)
        blobUrlsRef.current.delete(objectUrl)
        blobTimersRef.current.delete(timerId)
      }, 1000)
      blobTimersRef.current.add(timerId)
    }
    setError('')
    setNotice(
      `已导出零 PII 经营快照 JSON（${snapshot.filename} · ${snapshot.totalOrders} 笔 · 净实收 ¥${snapshot.netPaidAmount} CNY）`,
    )
  }

  return (
    <main className="min-h-screen bg-[#faf7fc]">
      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#4b4e9b] transition-colors hover:text-[#e2548f]"
          >
            <ArrowLeft className="h-4 w-4" />
            返回首页
          </Link>
          <div className="flex items-center gap-2 text-xs text-[#8b8fd0]">
            <Wallet className="h-4 w-4" />
            定金运营后台
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-black text-[#2e3060]">定金订单</h1>
        <p className="mt-1 text-sm text-[#8b8fd0]">
          查询交易状态、关闭未付款订单、发起退款、对账下载。后台口令保存在本机 sessionStorage。
        </p>

        {!token ? (
          <form
            onSubmit={handleLogin}
            className="mt-8 max-w-md rounded-3xl border border-pink-100 bg-white p-6 shadow-xl shadow-pink-100/50"
          >
            <label htmlFor="admin-token" className="block text-xs font-bold text-[#4b4e9b]">
              后台口令
            </label>
            <input
              id="admin-token"
              type="password"
              autoComplete="current-password"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'admin-login-error' : undefined}
              className="mt-2 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-4 py-3 text-sm outline-none focus:border-[#f27dab] focus:ring-4 focus:ring-pink-100"
              placeholder=".env 中的 ADMIN_TOKEN"
              value={tokenInput}
              onChange={(event) => setTokenInput(event.target.value)}
            />
            <button
              type="submit"
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#f27dab] to-[#8b5fbf] px-5 py-3 text-sm font-bold text-white shadow-md shadow-pink-200"
            >
              <Search className="h-4 w-4" />
              进入后台
            </button>
            {error && (
              <div id="admin-login-error" role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs text-red-600">
                {error}
              </div>
            )}
          </form>
        ) : (
          <>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <select
                aria-label="按订单状态筛选"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
                className="rounded-2xl border border-pink-100 bg-white px-4 py-2.5 text-sm text-[#2e3060] outline-none focus:border-[#f27dab]"
              >
                {STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="按维度排序订单"
                data-admin-sort
                value={sortKey}
                onChange={(event) => setSortKey(event.target.value as AdminOrderSortKey)}
                className="rounded-2xl border border-pink-100 bg-white px-4 py-2.5 text-sm text-[#2e3060] outline-none focus:border-[#f27dab]"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    排序：{option.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void load(token, status)}
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-2xl border border-pink-100 bg-white px-4 py-2.5 text-sm font-semibold text-[#4b4e9b] transition-colors hover:border-[#f27dab] hover:text-[#e2548f] disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                刷新
              </button>

              <div className="relative flex-1 min-w-[200px] sm:max-w-xs">
                <label htmlFor="admin-order-search" className="sr-only">
                  检索订单号、客户、项目类型或备注
                </label>
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#b8bad8]"
                  aria-hidden="true"
                />
                <input
                  id="admin-order-search"
                  type="search"
                  maxLength={MAX_FILTER_QUERY_CHARS}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="检索订单号 / 项目类型 / 备注"
                  className="w-full rounded-2xl border border-pink-100 bg-white py-2.5 pl-9 pr-3 text-sm text-[#2e3060] outline-none placeholder:text-[#b8bad8] focus:border-[#f27dab]"
                />
              </div>

              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex items-center gap-1 rounded-2xl border border-[#e8dff0] px-3 py-2.5 text-xs font-semibold text-[#8b8fd0] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  清空检索
                </button>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label="对账单日期"
                  value={billDate}
                  onChange={(event) => setBillDate(event.target.value)}
                  className="rounded-2xl border border-pink-100 bg-white px-3 py-2.5 text-sm text-[#2e3060] outline-none focus:border-[#f27dab]"
                />
                <button
                  type="button"
                  data-admin-digest-copy
                  onClick={() => void handleCopyExecutiveDigest()}
                  className="inline-flex items-center gap-2 rounded-2xl border border-purple-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#8b5fbf] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                >
                  {copiedDigest ? (
                    <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  )}
                  {copiedDigest ? '已复制周报' : '复制经营周报 (.md)'}
                </button>
                <button
                  type="button"
                  data-admin-snapshot-export
                  onClick={handleExportOpsSnapshot}
                  className="inline-flex items-center gap-2 rounded-2xl border border-purple-200 bg-purple-50/70 px-4 py-2.5 text-sm font-semibold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  导出经营快照 (.json)
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  disabled={busy === 'export-csv'}
                  className="inline-flex items-center gap-2 rounded-2xl border border-pink-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-pink-50 disabled:opacity-60"
                >
                  {busy === 'export-csv' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" />
                  )}
                  导出 CSV
                </button>
                <button
                  type="button"
                  onClick={() => void handleBill()}
                  disabled={busy === 'bill'}
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#2e3060] px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  {busy === 'bill' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  对账单
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-2 rounded-2xl border border-[#e8dff0] px-4 py-2.5 text-sm font-semibold text-[#8b8fd0] transition-colors hover:text-[#e2548f]"
                >
                  <LogOut className="h-4 w-4" />
                  退出
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="快捷订单状态过滤">
              {STATUS_OPTIONS.map((option) => {
                const active = status === option.value
                return (
                  <button
                    key={option.value || 'ALL'}
                    type="button"
                    data-admin-status={option.value}
                    aria-pressed={active}
                    onClick={() => setStatus(option.value)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#e2548f] bg-[#fff0f6] text-[#e2548f]'
                        : 'border-pink-100 bg-white text-[#6b6e9e] hover:border-[#f27dab]'
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
              <span role="status" aria-live="polite" data-admin-match-count className="ml-auto text-xs text-[#8b8fd0]">
                当前显示 {filteredOrders.length} / {orders.length} 条
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2" role="group" aria-label="按创建时间窗口筛选">
              {DATE_WINDOW_OPTIONS.map((option) => {
                const active = dateWindow === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-admin-window={option.value}
                    aria-pressed={active}
                    onClick={() => setDateWindow(option.value)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#8b5fbf] bg-purple-50 text-[#8b5fbf]'
                        : 'border-pink-100 bg-white text-[#6b6e9e] hover:border-[#d8c4f2]'
                    }`}
                  >
                    {option.label}
                  </button>
                )
              })}
              <button
                type="button"
                data-admin-aging-toggle
                aria-pressed={agingOnly}
                onClick={() => setAgingOnly((prev) => !prev)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  agingOnly
                    ? 'border-amber-500 bg-amber-50 text-amber-800'
                    : 'border-pink-100 bg-white text-[#6b6e9e] hover:border-amber-300'
                }`}
              >
                超 {ORDER_AGING_WARN_HOURS}h 待付 ({agingPendingCount})
              </button>
              <span
                role="status"
                aria-live="polite"
                data-admin-filtered-summary
                className="ml-auto text-xs font-semibold text-[#4b4e9b]"
              >
                筛选结果：{filteredSummary.matchedCount} 条 · 已支付 {filteredSummary.paidCount} 笔 · 小计 ¥{filteredSummary.paidSubtotal}
              </span>
            </div>

            {stats && (
              <div
                aria-label="订单转化概览"
                className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7"
              >
                {[
                  { label: '总订单', value: String(stats.total) },
                  { label: '已支付', value: String(stats.paid) },
                  { label: '待支付 / 关闭', value: `${stats.pending} / ${stats.closed}` },
                  { label: '已退款', value: String(stats.refunded) },
                  { label: '已收定金 (CNY)', value: `¥${stats.total_paid_amount}` },
                  {
                    label: '支付转化率',
                    value: `${(Number.isFinite(stats.conversion_rate) ? stats.conversion_rate : 0).toFixed(1)}%`,
                  },
                  { label: '待处理占比', value: `${stats.total > 0 ? ((stats.unpaid_or_closed / stats.total) * 100).toFixed(1) : '0.0'}%` },
                ].map((item) => (
                  <div key={item.label} className="rounded-2xl border border-pink-100 bg-white px-4 py-3">
                    <div className="text-[11px] text-[#8b8fd0]">{item.label}</div>
                    <div className="mt-1 text-lg font-black text-[#2e3060]">{item.value}</div>
                  </div>
                ))}
              </div>
            )}

            {orders.length > 0 && (
              <div
                aria-label="净实收与客单价退款指标"
                data-admin-net-metrics
                className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3"
              >
                {[
                  {
                    label: '净实收 (CNY · 扣退款)',
                    value: `¥${refundNetMetrics.netPaidAmount}`,
                    hint: `已付总额 ¥${refundNetMetrics.grossPaidAmount} · 已退 ¥${refundNetMetrics.refundedAmount}`,
                  },
                  {
                    label: '平均客单价 AOV (CNY)',
                    value: `¥${refundNetMetrics.aovAmount}`,
                    hint: `基于 ${refundNetMetrics.paidOriginCount} 笔已付订单（净 AOV ¥${refundNetMetrics.netAovAmount}）`,
                  },
                  {
                    label: '退款率 (按已付单数)',
                    value: `${refundNetMetrics.refundRatePct.toFixed(1)}%`,
                    hint: `含退款 ${refundNetMetrics.refundedOrderCount} 笔 · 金额退款率 ${refundNetMetrics.refundAmountRatePct.toFixed(1)}%`,
                  },
                ].map((item) => (
                  <div key={item.label} className="min-w-0 rounded-2xl border border-pink-100 bg-white px-4 py-3">
                    <div className="text-[11px] text-[#8b8fd0]">{item.label}</div>
                    <div className="mt-1 font-mono text-lg font-black text-[#2e3060]">{item.value}</div>
                    <div className="mt-0.5 text-[11px] text-[#8b8fd0]">{item.hint}</div>
                  </div>
                ))}
              </div>
            )}

            {orders.length > 0 && (
              <section
                aria-label="资金对账健康评分卡"
                data-admin-reconciliation-scorecard
                data-reconciliation-status={reconciliationHealth.status}
                data-reconciliation-grade={reconciliationHealth.grade}
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                      资金对账健康评分卡（零 PII · 整数分守恒）
                    </h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                        reconciliationHealth.status === 'attention'
                          ? 'bg-rose-50 text-rose-700'
                          : reconciliationHealth.status === 'watch'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {reconciliationHealth.healthScore}/100 · 等级 {reconciliationHealth.grade}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                    下单总额 ¥{reconciliationHealth.grossBookedAmount} · 超 24h 卡单 {reconciliationHealth.stuckPendingCount} 笔
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    {
                      label: '净实收 (CNY)',
                      value: `¥${reconciliationHealth.netRealizedAmount}`,
                      sub: `回款率 ${reconciliationHealth.collectionRatePct.toFixed(1)}%`,
                    },
                    {
                      label: '应收待付 (CNY)',
                      value: `¥${reconciliationHealth.pendingReceivableAmount}`,
                      sub: `待付 ${reconciliationHealth.pendingCount} 笔`,
                    },
                    {
                      label: '累计退款 (CNY)',
                      value: `¥${reconciliationHealth.refundedAmount}`,
                      sub: `退款率 ${reconciliationHealth.refundRatePct.toFixed(1)}%`,
                    },
                    {
                      label: '关闭取消 (CNY)',
                      value: `¥${reconciliationHealth.cancelledAmount}`,
                      sub: `取消率 ${reconciliationHealth.cancellationRatePct.toFixed(1)}%`,
                    },
                  ].map((cell) => (
                    <div key={cell.label} className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3">
                      <div className="text-[11px] text-[#8b8fd0]">{cell.label}</div>
                      <div className="mt-1 font-mono text-base font-black tabular-nums text-[#2e3060]">
                        {cell.value}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        {cell.sub}
                      </div>
                    </div>
                  ))}
                </div>
                {reconciliationHealth.remediationHints.length > 0 && (
                  <ul className="mt-2.5 space-y-1 text-[11px] text-[#6b6e9e]">
                    {reconciliationHealth.remediationHints.map((hint) => (
                      <li key={hint} className="rounded-xl bg-[#fffafc] px-3 py-1.5">
                        · {hint}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {orders.length > 0 && (
              <section
                aria-label="订单生命周期漏损与瓶颈诊断"
                data-admin-lifecycle-bottleneck
                data-bottleneck-status={lifecycleBottleneck.status}
                data-dominant-leakage={lifecycleBottleneck.dominantLeakageStage}
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                      订单生命周期漏损与瓶颈诊断（零 PII · 阶段整数分守恒）
                    </h2>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                        lifecycleBottleneck.status === 'leaking'
                          ? 'bg-rose-50 text-rose-700'
                          : lifecycleBottleneck.status === 'watch'
                            ? 'bg-amber-50 text-amber-800'
                            : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {lifecycleBottleneck.status === 'leaking'
                        ? '存在漏损瓶颈'
                        : lifecycleBottleneck.status === 'watch'
                          ? '需持续观察'
                          : '生命周期健康'}{' '}
                      · {lifecycleBottleneck.dominantLeakageLabel}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                    净留存率 {lifecycleBottleneck.netRetentionPct.toFixed(1)}% · 下单总额 ¥{lifecycleBottleneck.grossBookedAmount}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    {
                      label: '净实收留存',
                      value: `¥${lifecycleBottleneck.netRealizedAmount}`,
                      sub: `占比 ${lifecycleBottleneck.netRetentionPct.toFixed(1)}% · ${lifecycleBottleneck.paidOriginCount} 笔已付`,
                      pct: lifecycleBottleneck.netRetentionPct,
                    },
                    {
                      label: '待付在途资金',
                      value: `¥${lifecycleBottleneck.pendingInFlightAmount}`,
                      sub: `待付 ${lifecycleBottleneck.pendingCount} 笔 · 超期 ${lifecycleBottleneck.stalePendingCount} 笔`,
                      pct: lifecycleBottleneck.pendingInFlightPct,
                    },
                    {
                      label: '付前关闭流失',
                      value: `¥${lifecycleBottleneck.prePaymentDropoffAmount}`,
                      sub: `流失 ${lifecycleBottleneck.prePaymentDropoffCount} 笔 · ${lifecycleBottleneck.prePaymentDropoffPct.toFixed(1)}%`,
                      pct: lifecycleBottleneck.prePaymentDropoffPct,
                    },
                    {
                      label: '付后退款漏损',
                      value: `¥${lifecycleBottleneck.postPaymentRefundAmount}`,
                      sub: `涉退 ${lifecycleBottleneck.postPaymentRefundCount} 笔 · ${lifecycleBottleneck.postPaymentRefundPct.toFixed(1)}%`,
                      pct: lifecycleBottleneck.postPaymentRefundPct,
                    },
                  ].map((stage) => (
                    <div key={stage.label} className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3">
                      <div className="text-[11px] text-[#8b8fd0]">{stage.label}</div>
                      <div className="mt-1 font-mono text-base font-black tabular-nums text-[#2e3060]">
                        {stage.value}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        {stage.sub}
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]"
                          style={{ width: `${Math.min(100, Math.max(0, stage.pct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {lifecycleBottleneck.packageBreakdown.length > 0 && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {lifecycleBottleneck.packageBreakdown.slice(0, 6).map((pkg) => (
                      <div
                        key={pkg.packageType}
                        data-bottleneck-package={pkg.packageType}
                        className="flex min-w-0 items-center justify-between gap-2 rounded-2xl border border-pink-50 bg-[#fffafc] px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold text-[#2e3060]">{pkg.packageType}</div>
                          <div className="font-mono tabular-nums text-[#8b8fd0]">
                            {pkg.totalOrders} 单 · 净留存 {pkg.netRetentionPct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <div className="font-bold text-[#e2548f]">漏损 ¥{pkg.leakageAmount}</div>
                          <div className="text-[#6b6e9e]">{pkg.dominantStageLabel}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {lifecycleBottleneck.recommendations.length > 0 && (
                  <ul className="mt-2.5 space-y-1 text-[11px] text-[#6b6e9e]">
                    {lifecycleBottleneck.recommendations.map((rec) => (
                      <li key={rec} className="rounded-xl bg-[#fffafc] px-3 py-1.5">
                        · {rec}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {orders.length > 0 && (
              <section
                aria-label="经营异常告警看板"
                role="status"
                aria-live="polite"
                data-admin-anomaly-banner
                data-anomaly-status={orderAnomalies.status}
                className={`mt-4 rounded-2xl border px-4 py-3 text-xs ${
                  orderAnomalies.status === 'critical'
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : orderAnomalies.status === 'attention'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{orderAnomalies.summaryText}</span>
                  <span className="rounded-full bg-white/80 px-2.5 py-0.5 text-[11px] font-semibold">
                    健康态：{orderAnomalies.status === 'critical' ? '高优告警' : orderAnomalies.status === 'attention' ? '需关注' : '正常'}
                  </span>
                </div>
                {orderAnomalies.alerts.length > 0 && (
                  <ul className="mt-2.5 space-y-2">
                    {orderAnomalies.alerts.map((alert) => (
                      <li
                        key={alert.code}
                        data-anomaly-code={alert.code}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/85 px-3 py-2 text-[#2e3060]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold">{alert.title}</span>
                          <span className="ml-2 text-[#6b6e9e]">{alert.summary}</span>
                          <div className="mt-0.5 text-[11px] text-[#8b8fd0]">建议：{alert.action}</div>
                        </div>
                        <button
                          type="button"
                          data-anomaly-action={alert.code}
                          onClick={() => {
                            setDateWindow('all')
                            setStatus(alert.filterPreset.status)
                            setAgingOnly(alert.filterPreset.agingOnly)
                          }}
                          className="rounded-full border border-pink-200 bg-white px-3 py-1 text-[11px] font-bold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-pink-50"
                        >
                          {alert.actionLabel}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {orders.length > 0 && (
              <div
                role="status"
                aria-live="polite"
                data-admin-share-banner
                className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-purple-100 bg-purple-50/50 px-4 py-2.5 text-xs text-[#4b4e9b]"
              >
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    筛选订单占比：
                    <strong className="ml-1 font-bold text-[#2e3060]">
                      {filteredShare.orderSharePct.toFixed(1)}%
                    </strong>
                    （{filteredShare.filteredCount}/{filteredShare.totalCount}）
                  </span>
                  <span>
                    实收金额占比：
                    <strong className="ml-1 font-bold text-[#e2548f]">
                      {filteredShare.revenueSharePct.toFixed(1)}%
                    </strong>
                    （¥{filteredShare.filteredPaidAmount} / ¥{filteredShare.totalPaidAmount}）
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#6f48a3]">
                    当前筛选 CSV 预览：将导出 {filteredShare.exportableCsvRows} 条
                    {filteredShare.csvTruncated ? '（已按 500 条上限截断）' : ''}
                  </span>
                  <button
                    type="button"
                    data-admin-export-filtered-csv
                    disabled={filteredOrders.length === 0}
                    onClick={handleExportFilteredCsv}
                    className="inline-flex items-center gap-1 rounded-full border border-pink-200 bg-white px-3 py-1 text-[11px] font-semibold text-[#e2548f] transition-colors hover:border-[#f27dab] hover:bg-pink-50 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3 w-3" aria-hidden="true" />
                    <span>导出当前筛选 CSV</span>
                  </button>
                  <button
                    type="button"
                    data-admin-copy-reconciliation
                    aria-live="polite"
                    onClick={() => void handleCopyReconciliation()}
                    className="inline-flex items-center gap-1 rounded-full border border-purple-200 bg-white px-3 py-1 text-[11px] font-semibold text-[#6f48a3] transition-colors hover:border-[#8b5fbf] hover:bg-purple-50"
                  >
                    {copiedReconciliation ? (
                      <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>{copiedReconciliation ? '已复制汇总' : '复制对账汇总'}</span>
                  </button>
                </div>
              </div>
            )}

            {orders.length > 0 && (
              <section
                aria-label="周期环比对照"
                data-admin-period-compare
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                      周期环比对照（近 {periodCompare.windowDays} 天 vs 前 {periodCompare.windowDays} 天）
                    </h2>
                    <span
                      data-compare-trend={periodCompare.trend}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        periodCompare.trend === 'up' || periodCompare.trend === 'new'
                          ? 'bg-emerald-50 text-emerald-700'
                          : periodCompare.trend === 'down'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-[#f7f4fb] text-[#6b6e9e]'
                      }`}
                    >
                      {periodCompare.trend === 'new'
                        ? '新增营收'
                        : periodCompare.trend === 'up'
                          ? '环比上升'
                          : periodCompare.trend === 'down'
                            ? '环比回落'
                            : '环比持平'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5" role="group" aria-label="选择环比周期天数">
                    {([7, 30] as const).map((days) => {
                      const active = compareDays === days
                      return (
                        <button
                          key={days}
                          type="button"
                          data-compare-days={days}
                          aria-pressed={active}
                          onClick={() => setCompareDays(days)}
                          className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                            active
                              ? 'border-[#e2548f] bg-[#fff0f6] text-[#e2548f]'
                              : 'border-pink-100 bg-[#fffafc] text-[#6b6e9e] hover:border-[#f27dab]'
                          }`}
                        >
                          {days}天环比
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                  <div className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3">
                    <div className="text-[11px] text-[#8b8fd0]">已支付实收环比 (CNY)</div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-base font-black text-[#e2548f]">
                        ¥{periodCompare.current.paidAmount}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#4b4e9b]">
                        {periodCompare.deltaPaidAmount}
                        {periodCompare.deltaPaidPct !== null
                          ? ` (${periodCompare.deltaPaidPct > 0 ? '+' : ''}${periodCompare.deltaPaidPct.toFixed(1)}%)`
                          : ' (上期 ¥0.00)'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8b8fd0]">
                      上期：¥{periodCompare.prior.paidAmount}（{periodCompare.prior.paidCount} 笔）
                    </div>
                  </div>
                  <div className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3">
                    <div className="text-[11px] text-[#8b8fd0]">订单笔数环比</div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-base font-black text-[#2e3060]">
                        {periodCompare.current.totalCount} 单
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#4b4e9b]">
                        {periodCompare.deltaOrders > 0 ? `+${periodCompare.deltaOrders}` : periodCompare.deltaOrders} 单
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8b8fd0]">
                      上期：{periodCompare.prior.totalCount} 单 · 本期已付 {periodCompare.current.paidCount} 笔
                    </div>
                  </div>
                  <div className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3">
                    <div className="text-[11px] text-[#8b8fd0]">支付转化率环比</div>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <span className="font-mono text-base font-black text-[#2e3060]">
                        {periodCompare.current.conversionPct.toFixed(1)}%
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[#4b4e9b]">
                        {periodCompare.deltaConversionPctPoints > 0 ? '+' : ''}
                        {periodCompare.deltaConversionPctPoints.toFixed(1)} pp
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8b8fd0]">
                      上期：{periodCompare.prior.conversionPct.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </section>
            )}

            {orders.length > 0 && (
              <section
                aria-label="待支付账龄分布与近 6 周商单趋势"
                data-admin-aging-weekly
                className="mt-4 grid gap-4 lg:grid-cols-2"
              >
                <div
                  data-admin-aging-buckets
                  className="min-w-0 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                      待支付订单 SLA 账龄分布（4 桶）
                    </h2>
                    <span className="font-mono text-[11px] font-semibold text-[#8b8fd0]">
                      待付 {agingAndWeekly.totalPending} 笔 · ¥{agingAndWeekly.totalPendingAmount}
                    </span>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {agingAndWeekly.agingBuckets.map((bucket) => (
                      <div key={bucket.id} data-aging-bucket={bucket.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[#2e3060]">{bucket.label}</span>
                          <span className="font-mono text-[11px] text-[#6b6e9e]">
                            {bucket.count} 笔 ({bucket.sharePct.toFixed(1)}%) · ¥{bucket.pendingAmount}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-pink-100">
                          <div
                            className={`h-full rounded-full ${
                              bucket.tone === 'critical'
                                ? 'bg-rose-500'
                                : bucket.tone === 'warn'
                                  ? 'bg-amber-500'
                                  : 'bg-[#f27dab]'
                            }`}
                            style={{ width: `${bucket.barPct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div
                  data-admin-weekly-trend
                  className="min-w-0 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                      近 6 个自然周商单趋势
                    </h2>
                    <span className="font-mono text-[11px] font-semibold text-[#8b8fd0]">
                      {agingAndWeekly.totalWindowOrders} 单 · 净收 ¥{agingAndWeekly.totalWindowNetAmount}
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {agingAndWeekly.weeks.map((week) => (
                      <div key={week.weekStart} data-weekly-bucket={week.weekStart} className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-[#2e3060]">{week.label} 周</span>
                          <span className="font-mono text-[11px] text-[#6b6e9e]">
                            {week.totalOrders} 单 / 已付 {week.paidCount} ({week.conversionPct.toFixed(1)}%) · 净 ¥{week.netPaidAmount}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-purple-100">
                          <div
                            className="h-full rounded-full bg-[#8b5fbf]"
                            style={{ width: `${week.barPct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {typeBreakdown.items.length > 0 && (
              <section
                aria-label="按业务类型转化与营收拆解"
                data-admin-type-breakdown
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                    按业务类型转化与营收拆解（当前筛选窗口）
                  </h2>
                  <span className="text-[11px] font-semibold text-[#8b8fd0]">
                    共 {typeBreakdown.items.length} 类 · {typeBreakdown.totalOrders} 单 · 已支付 ¥{typeBreakdown.totalPaidAmount}
                  </span>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {typeBreakdown.items.map((item) => (
                    <div
                      key={item.projectType}
                      data-breakdown-type={item.projectType}
                      className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-[#2e3060]">{item.projectType}</span>
                        <span className="shrink-0 font-mono font-bold text-[#e2548f]">
                          ¥{item.paidAmount}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#6b6e9e]">
                        <span>
                          订单 {item.totalCount} · 已支付 {item.paidCount}
                        </span>
                        <span>
                          转化 {item.conversionPct.toFixed(1)}% · 占比 {item.revenueSharePct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]"
                          style={{ width: `${Math.min(100, Math.max(0, item.revenueSharePct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {channelSplit.totalOrders > 0 && (
              <section
                aria-label="支付渠道转化与净收拆解"
                data-admin-channel-split
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                    支付渠道转化与净收拆解（PC page vs 移动 wap）
                  </h2>
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[#8b8fd0]">
                    共 {channelSplit.totalOrders} 单 · 已付 {channelSplit.totalPaidCount} · 转化{' '}
                    {channelSplit.overallConversionPct.toFixed(1)}% · 净收 ¥{channelSplit.totalNetPaidAmount}
                  </span>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                  {channelSplit.channels.map((ch) => (
                    <div
                      key={ch.channel}
                      data-channel-card={ch.channel}
                      className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-[#2e3060]">{ch.label}</span>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-[#e2548f]">
                          ¥{ch.netPaidAmount}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        <span>
                          订单 {ch.totalOrders} · 已付 {ch.paidCount} · 退款 {ch.refundedCount}
                        </span>
                        <span>
                          转化 {ch.conversionPct.toFixed(1)}% · 净收占比 {ch.netSharePct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                        毛收 ¥{ch.grossPaidAmount} · 退款 ¥{ch.refundedAmount}
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                        <div
                          className={`h-full rounded-full ${
                            ch.channel === 'page'
                              ? 'bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]'
                              : ch.channel === 'wap'
                                ? 'bg-[#1677FF]'
                                : 'bg-slate-400'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, ch.barPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {filteredOrders.length > 0 && (
              <section
                aria-label="新客与复购客户分层洞察"
                data-admin-customer-cohorts
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                    新客 vs 复购客户分层洞察（脱敏聚合 · 零明文 PII）
                  </h2>
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[#8b8fd0]">
                    独立付费客户 {customerCohorts.uniqueCustomers} · 复购率 {customerCohorts.repeatRatePct.toFixed(1)}% · 复购净收占比{' '}
                    {customerCohorts.repeatNetSharePct.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {customerCohorts.cohorts.map((cohort) => (
                    <div
                      key={cohort.id}
                      data-cohort-card={cohort.id}
                      className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-[#2e3060]">{cohort.label}</span>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-[#e2548f]">
                          ¥{cohort.netPaidAmount}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        <span>
                          客户 {cohort.customerCount} ({cohort.customerSharePct.toFixed(1)}%) · 订单 {cohort.orderCount}
                        </span>
                        <span>净收占比 {cohort.netSharePct.toFixed(1)}%</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                        毛收 ¥{cohort.grossPaidAmount} · 退款 ¥{cohort.refundedAmount}
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                        <div
                          className={`h-full rounded-full ${
                            cohort.id === 'repeat'
                              ? 'bg-gradient-to-r from-[#8b5fbf] to-[#e2548f]'
                              : 'bg-[#f27dab]'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, cohort.barPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {filteredOrders.length > 0 && (
              <section
                aria-label="下单时段与工作日周末转化节律"
                data-admin-daypart-cadence
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                    下单时段与工作日 / 周末转化节律（UTC+8 · 脱敏聚合）
                  </h2>
                  <span className="font-mono text-[11px] font-semibold tabular-nums text-[#8b8fd0]">
                    {daypartCadence.peakDaypart
                      ? `高峰时段：${daypartCadence.peakDaypart.label}（${daypartCadence.peakDaypart.totalOrders} 单 · 转化 ${daypartCadence.peakDaypart.conversionPct.toFixed(1)}%）`
                      : '暂无有效下单时间样本'}
                  </span>
                </div>
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {daypartCadence.dayparts.map((dp) => (
                    <div
                      key={dp.id}
                      data-daypart-card={dp.id}
                      className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-[#2e3060]">{dp.label}</span>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-[#e2548f]">
                          ¥{dp.netPaidAmount}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        <span>
                          订单 {dp.totalOrders} · 已付 {dp.paidCount}
                        </span>
                        <span>转化 {dp.conversionPct.toFixed(1)}%</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums text-[#8b8fd0]">
                        单量占比 {dp.orderSharePct.toFixed(1)}% · 净收占比 {dp.netSharePct.toFixed(1)}%
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-pink-100" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#f27dab] to-[#8b5fbf]"
                          style={{ width: `${Math.min(100, Math.max(0, dp.barPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                  {daypartCadence.weekTypes.map((wt) => (
                    <div
                      key={wt.id}
                      data-weektype-card={wt.id}
                      className="min-w-0 rounded-2xl border border-purple-100 bg-purple-50/40 p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-bold text-[#2e3060]">{wt.label}</span>
                        <span className="shrink-0 font-mono font-bold tabular-nums text-[#6f48a3]">
                          ¥{wt.netPaidAmount}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-[#6b6e9e]">
                        <span>
                          订单 {wt.totalOrders}（{wt.orderSharePct.toFixed(1)}%）· 已付 {wt.paidCount}
                        </span>
                        <span>转化 {wt.conversionPct.toFixed(1)}%</span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-purple-100" aria-hidden="true">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#8b5fbf] to-[#e2548f]"
                          style={{ width: `${Math.min(100, Math.max(0, wt.barPct))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {latencyFunnel.tiers.length > 0 && (
              <section
                aria-label="支付转化时效与套餐档位漏斗"
                data-admin-latency-funnel
                className="mt-4 rounded-3xl border border-pink-100 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-black tracking-wide text-[#2e3060]">
                    支付转化时效与套餐档位漏斗（当前筛选窗口）
                  </h2>
                  <span className="text-[11px] font-semibold text-[#8b8fd0]">
                    有效支付耗时样本：{latencyFunnel.paidWithLatencyCount} 笔
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {[
                    {
                      label: '中位支付耗时 (P50)',
                      value: latencyFunnel.medianMinutes !== null ? `${latencyFunnel.medianMinutes.toFixed(1)} 分钟` : '—',
                    },
                    {
                      label: 'P95 支付耗时',
                      value: latencyFunnel.p95Minutes !== null ? `${latencyFunnel.p95Minutes.toFixed(1)} 分钟` : '—',
                    },
                    {
                      label: '平均支付耗时',
                      value: latencyFunnel.avgMinutes !== null ? `${latencyFunnel.avgMinutes.toFixed(1)} 分钟` : '—',
                    },
                  ].map((stat) => (
                    <div key={stat.label} className="min-w-0 rounded-2xl border border-pink-50 bg-[#fffafc] px-3.5 py-2.5">
                      <div className="text-[11px] text-[#8b8fd0]">{stat.label}</div>
                      <div className="mt-0.5 font-mono text-base font-black text-[#2e3060]">{stat.value}</div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 overflow-x-auto rounded-2xl border border-pink-50">
                  <table className="w-full min-w-[540px] text-left text-xs">
                    <thead className="bg-[#fff7fa] text-[11px] text-[#8b8fd0]">
                      <tr>
                        <th className="px-3 py-2 font-semibold">套餐档位</th>
                        <th className="px-3 py-2 font-semibold">订单数</th>
                        <th className="px-3 py-2 font-semibold">已支付</th>
                        <th className="px-3 py-2 font-semibold">退款数</th>
                        <th className="px-3 py-2 font-semibold">转化率</th>
                        <th className="px-3 py-2 font-semibold">净实收 (CNY)</th>
                        <th className="px-3 py-2 font-semibold">中位耗时</th>
                      </tr>
                    </thead>
                    <tbody>
                      {latencyFunnel.tiers.map((row) => (
                        <tr key={row.tier} data-funnel-tier={row.tier} className="border-t border-pink-50">
                          <td className="px-3 py-2 font-bold text-[#2e3060]">{row.tier}</td>
                          <td className="px-3 py-2 font-mono text-[#4b4e9b]">{row.totalOrders}</td>
                          <td className="px-3 py-2 font-mono text-[#4b4e9b]">{row.paidCount}</td>
                          <td className="px-3 py-2 font-mono text-[#6b6e9e]">{row.refundedCount}</td>
                          <td className="px-3 py-2 font-mono text-[#4b4e9b]">{row.conversionPct.toFixed(1)}%</td>
                          <td className="px-3 py-2 font-mono font-bold text-[#e2548f]">¥{row.netPaidAmount}</td>
                          <td className="px-3 py-2 font-mono text-[#6b6e9e]">
                            {row.medianLatencyMinutes !== null ? `${row.medianLatencyMinutes.toFixed(1)}m` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {error && (
              <div role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-xs text-red-600">
                {error}
              </div>
            )}
            {notice && (
              <div role="status" aria-live="polite" className="mt-4 rounded-2xl bg-emerald-50 px-4 py-3 text-xs text-emerald-700">
                {notice}
              </div>
            )}
            {billUrl && (
              <div className="mt-3 rounded-2xl bg-white px-4 py-3 text-xs">
                <a
                  href={billUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-[#1677FF] break-all hover:underline"
                >
                  {billUrl}
                </a>
              </div>
            )}

            <div className="mt-5 overflow-x-auto rounded-3xl border border-pink-100 bg-white shadow-sm">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="bg-[#fff7fa] text-[11px] uppercase tracking-wider text-[#8b8fd0]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">订单号 / 时间</th>
                    <th className="px-4 py-3 font-semibold">客户</th>
                    <th className="px-4 py-3 font-semibold">金额</th>
                    <th className="px-4 py-3 font-semibold">状态</th>
                    <th className="px-4 py-3 font-semibold">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredOrders.length === 0 && (
                    <tr>
                      <td colSpan={5} role="status" aria-live="polite" className="px-4 py-10 text-center text-xs text-[#b8bad8]">
                        {loading ? '加载中…' : orders.length > 0 ? '没有匹配当前检索条件的订单' : '还没有订单'}
                      </td>
                    </tr>
                  )}
                  {filteredOrders.map((order) => {
                    const closable = order.status === 'PENDING'
                    const refundable = order.status === 'PAID' || order.status === 'PARTIALLY_REFUNDED'
                    const aging = classifyOrderAging(order, nowMs)
                    return (
                      <tr key={order.out_trade_no} className="border-t border-pink-50 align-top">
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-[#2e3060]">
                              {order.out_trade_no}
                            </span>
                            <button
                              type="button"
                              data-copy-order-no={order.out_trade_no}
                              aria-label={copiedOrderNo === order.out_trade_no ? `已复制订单号 ${order.out_trade_no}` : `复制订单号 ${order.out_trade_no}`}
                              onClick={() => void handleCopyOrderNo(order.out_trade_no)}
                              className="inline-flex items-center gap-0.5 rounded-lg border border-pink-100 bg-[#fffafc] px-1.5 py-0.5 text-[10px] font-semibold text-[#8b8fd0] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                            >
                              {copiedOrderNo === order.out_trade_no ? (
                                <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{copiedOrderNo === order.out_trade_no ? '已复制' : '复制'}</span>
                            </button>
                          </div>
                          <div className="mt-1 text-[11px] text-[#b8bad8]">
                            创建 {formatTime(order.created_at)}
                          </div>
                          {order.paid_at && (
                            <div className="text-[11px] text-emerald-600">
                              支付 {formatTime(order.paid_at)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="text-xs font-bold text-[#2e3060]">{order.buyer?.name}</div>
                          <div className="mt-0.5 text-[11px] text-[#8b8fd0]">{order.buyer?.contact}</div>
                          <div className="mt-0.5 text-[11px] text-[#b8bad8]">{order.buyer?.type}</div>
                          {order.buyer?.remark && (
                            <div className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[#6b6e9e]">
                              {order.buyer.remark}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="text-sm font-bold text-[#e2548f]">¥{order.amount}</div>
                          {Number(order.refunded_amount) > 0 && (
                            <div className="mt-1 text-[11px] text-[#8b5fbf]">
                              已退 ¥{order.refunded_amount}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <span className="rounded-full bg-[#f7f4fb] px-2.5 py-1 text-[11px] font-bold text-[#4b4e9b]">
                            {order.status_label}
                          </span>
                          {(aging.tier === 'warn' || aging.tier === 'urgent') && (
                            <div
                              data-order-aging={aging.tier}
                              className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                aging.tier === 'urgent'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {aging.label} · {aging.elapsedHours}h
                            </div>
                          )}
                          {order.last_trade_status && (
                            <div className="mt-1 text-[10px] text-[#b8bad8]">
                              {order.last_trade_status}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              data-order-detail={order.out_trade_no}
                              onClick={() => setDetailOrder(order)}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#e8dff0] px-2.5 py-1.5 text-[11px] font-semibold text-[#2e3060] transition-colors hover:border-[#f27dab] hover:text-[#e2548f]"
                            >
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              详情
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                void run(
                                  `sync:${order.out_trade_no}`,
                                  (signal) => adminSyncOrder(token, order.out_trade_no, { signal }),
                                  '已向支付宝同步交易状态',
                                )
                              }
                              disabled={busy === `sync:${order.out_trade_no}`}
                              className="inline-flex items-center gap-1 rounded-xl border border-[#e8dff0] px-2.5 py-1.5 text-[11px] font-semibold text-[#4b4e9b] transition-colors hover:border-[#1677FF] hover:text-[#1677FF] disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3" />
                              同步
                            </button>

                            {closable && (
                              <button
                                type="button"
                                data-copy-followup={order.out_trade_no}
                                aria-live="polite"
                                onClick={() => void handleCopyFollowUp(order)}
                                className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 transition-colors hover:border-amber-400 hover:bg-amber-50"
                              >
                                {copiedFollowUpOrderNo === order.out_trade_no ? (
                                  <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                )}
                                <span>
                                  {copiedFollowUpOrderNo === order.out_trade_no ? '已复制文案' : '跟进文案'}
                                </span>
                              </button>
                            )}

                            {closable && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (!window.confirm(`确认关闭订单 ${order.out_trade_no}？`)) return
                                  void run(
                                    `close:${order.out_trade_no}`,
                                    (signal) => adminCloseOrder(token, order.out_trade_no, { signal }),
                                    '交易已关闭',
                                  )
                                }}
                                disabled={busy === `close:${order.out_trade_no}`}
                                className="inline-flex items-center gap-1 rounded-xl border border-[#e8dff0] px-2.5 py-1.5 text-[11px] font-semibold text-[#8b8fd0] transition-colors hover:border-[#e2548f] hover:text-[#e2548f] disabled:opacity-50"
                              >
                                <Ban className="h-3 w-3" />
                                关闭
                              </button>
                            )}

                            {refundable && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRefundTarget(order)
                                  setRefundAmount(
                                    (
                                      Number(order.amount) - Number(order.refunded_amount || 0)
                                    ).toFixed(2),
                                  )
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-[#e8dff0] px-2.5 py-1.5 text-[11px] font-semibold text-[#8b5fbf] transition-colors hover:border-[#8b5fbf] disabled:opacity-50"
                              >
                                <Undo2 className="h-3 w-3" />
                                退款
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={Boolean(detailOrder)}
        onOpenChange={(open) => {
          if (!open) setDetailOrder(null)
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto rounded-3xl sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-[#2e3060]">订单详情</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#8b8fd0]">
              <span>{detailOrder?.out_trade_no}</span>
              {detailOrder && (
                <button
                  type="button"
                  data-drawer-copy-order-no={detailOrder.out_trade_no}
                  aria-live="polite"
                  onClick={() => void handleCopyOrderNo(detailOrder.out_trade_no)}
                  className="inline-flex items-center gap-1 rounded-full border border-pink-200 bg-[#fffafc] px-2.5 py-0.5 font-sans text-[11px] font-semibold text-[#e2548f] transition-colors hover:bg-pink-50"
                >
                  {copiedOrderNo === detailOrder.out_trade_no ? (
                    <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copiedOrderNo === detailOrder.out_trade_no ? '已复制单号' : '复制单号'}</span>
                </button>
              )}
            </DialogDescription>
          </DialogHeader>

          {detailOrder && (
            <div className="space-y-4 text-xs text-[#4b4e9b]">
              <section aria-label="订单生命周期进度" className="rounded-2xl border border-pink-100 bg-white p-3.5">
                <h3 className="text-[11px] font-black text-[#2e3060]">订单生命周期</h3>
                <ol data-order-lifecycle className="mt-2.5 grid gap-2 sm:grid-cols-3">
                  {detailLifecycle.map((step, idx) => (
                    <li
                      key={step.id}
                      data-lifecycle-step={step.id}
                      data-lifecycle-state={step.state}
                      className={`min-w-0 rounded-xl border px-3 py-2 ${
                        step.state === 'done'
                          ? 'border-emerald-200 bg-emerald-50/50'
                          : step.state === 'active'
                            ? 'border-amber-200 bg-amber-50/60'
                            : step.state === 'warn'
                              ? 'border-purple-200 bg-purple-50/60'
                              : 'border-pink-100 bg-[#faf7fc]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px] font-bold text-[#2e3060]">
                        <span>
                          {idx + 1}. {step.label}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] font-semibold text-[#e2548f]">{step.detail}</div>
                      <div className="mt-0.5 break-all text-[10px] text-[#8b8fd0]">{step.time}</div>
                    </li>
                  ))}
                </ol>
              </section>

              <dl className="grid grid-cols-2 gap-2 rounded-2xl bg-[#fffafc] p-4">
                <div>
                  <dt className="text-[11px] text-[#8b8fd0]">状态</dt>
                  <dd className="mt-0.5 font-bold text-[#2e3060]">
                    {detailOrder.status_label} ({detailOrder.status})
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#8b8fd0]">定金金额 / 已退</dt>
                  <dd className="mt-0.5 font-bold text-[#e2548f]">
                    ¥{detailOrder.amount} / ¥{detailOrder.refunded_amount}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#8b8fd0]">创建时间</dt>
                  <dd className="mt-0.5 font-medium text-[#2e3060]">{formatTime(detailOrder.created_at)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] text-[#8b8fd0]">支付时间</dt>
                  <dd className="mt-0.5 font-medium text-[#2e3060]">{formatTime(detailOrder.paid_at)}</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-[11px] text-[#8b8fd0]">支付宝交易号</dt>
                  <dd className="mt-0.5 break-all font-mono text-[#2e3060]">{detailOrder.trade_no || '—'}</dd>
                </div>
              </dl>

              <div className="rounded-2xl border border-pink-100 bg-white p-4">
                <h3 className="text-xs font-black text-[#2e3060]">客户与需求</h3>
                <dl className="mt-2 space-y-1.5">
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#8b8fd0]">称呼</dt>
                    <dd className="font-semibold text-[#2e3060]">{detailOrder.buyer?.name || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#8b8fd0]">联系方式</dt>
                    <dd className="break-all font-semibold text-[#2e3060]">{detailOrder.buyer?.contact || '—'}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-[#8b8fd0]">项目类型</dt>
                    <dd className="font-semibold text-[#2e3060]">{detailOrder.buyer?.type || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-[#8b8fd0]">需求简述</dt>
                    <dd className="mt-1 whitespace-pre-wrap break-words rounded-xl bg-[#faf7fc] p-2.5 text-[#2e3060]">
                      {detailOrder.buyer?.remark || '（未填写）'}
                    </dd>
                  </div>
                </dl>
              </div>

              {detailOrder.refunds.length > 0 && (
                <div className="rounded-2xl border border-purple-100 bg-purple-50/40 p-4">
                  <h3 className="text-xs font-black text-[#2e3060]">退款记录</h3>
                  <ul className="mt-2 space-y-1.5">
                    {detailOrder.refunds.map((ref) => (
                      <li key={ref.out_request_no} className="rounded-xl bg-white p-2.5">
                        <div className="font-mono font-semibold text-[#2e3060]">
                          {ref.out_request_no} · ¥{ref.amount}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#8b8fd0]">
                          {formatTime(ref.refunded_at)} · {ref.reason}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-2xl border border-pink-100 bg-white p-4">
                <h3 className="text-xs font-black text-[#2e3060]">审计事件时间线</h3>
                {detailOrder.events.length === 0 ? (
                  <p className="mt-2 text-[#b8bad8]">暂无事件记录</p>
                ) : (
                  <ol className="mt-2 space-y-2">
                    {detailOrder.events.map((evt, idx) => (
                      <li key={`${evt.at}-${idx}`} className="rounded-xl bg-[#faf7fc] px-3 py-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-[#8b8fd0]">
                          <span className="font-mono font-semibold text-[#4b4e9b]">{evt.type}</span>
                          <span>{formatTime(evt.at)}</span>
                        </div>
                        <div className="mt-0.5 text-[#2e3060]">{evt.message}</div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(refundTarget)}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null)
        }}
      >
        <DialogContent className="rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[#2e3060]">发起退款</DialogTitle>
            <DialogDescription className="text-[#8b8fd0]">
              订单 {refundTarget?.out_trade_no}，原路退回买家支付宝账户。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <label htmlFor="refund-amount" className="block text-xs font-bold text-[#4b4e9b]">
                退款金额（元）
              </label>
              <input
                id="refund-amount"
                value={refundAmount}
                onChange={(event) => setRefundAmount(event.target.value)}
                className="mt-1.5 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-4 py-2.5 text-sm outline-none focus:border-[#f27dab]"
              />
            </div>
            <div>
              <label htmlFor="refund-reason" className="block text-xs font-bold text-[#4b4e9b]">
                退款原因
              </label>
              <input
                id="refund-reason"
                value={refundReason}
                onChange={(event) => setRefundReason(event.target.value)}
                maxLength={80}
                className="mt-1.5 w-full rounded-2xl border border-pink-100 bg-[#fffafc] px-4 py-2.5 text-sm outline-none focus:border-[#f27dab]"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleRefund()}
              disabled={busy.startsWith('refund:')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#8b5fbf] to-[#6b45a0] px-5 py-3 text-sm font-bold text-white shadow-md disabled:opacity-60"
            >
              {busy.startsWith('refund:') ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Undo2 className="h-4 w-4" />
              )}
              确认退款
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  )
}
