export declare const MAX_CSV_EXPORT_ROWS: number
export declare const CSV_HEADERS: readonly string[]

export interface ProjectTypeBreakdownItem {
  projectType: string
  totalCount: number
  paidCount: number
  paidCents: number
  paidAmount: string
  revenueSharePct: number
  conversionPct: number
}

export interface ProjectTypeBreakdownSummary {
  totalOrders: number
  totalPaidCount: number
  totalPaidCents: number
  totalPaidAmount: string
  items: ProjectTypeBreakdownItem[]
}

export interface FilteredShareSummary {
  filteredCount: number
  totalCount: number
  orderSharePct: number
  filteredPaidCount: number
  totalPaidCount: number
  filteredPaidCents: number
  totalPaidCents: number
  filteredPaidAmount: string
  totalPaidAmount: string
  revenueSharePct: number
  exportableCsvRows: number
  csvTruncated: boolean
}

export interface PeriodBucketStats {
  totalCount: number
  paidCount: number
  paidCents: number
  paidAmount: string
  conversionPct: number
}

export type PeriodComparisonTrend = 'up' | 'down' | 'flat' | 'new'

export interface PeriodComparisonSummary {
  windowDays: 7 | 30
  current: PeriodBucketStats
  prior: PeriodBucketStats
  deltaPaidCents: number
  deltaPaidAmount: string
  deltaPaidPct: number | null
  deltaOrders: number
  deltaPaidCount: number
  deltaConversionPctPoints: number
  trend: PeriodComparisonTrend
}

export interface RefundAndNetMetrics {
  paidOriginCount: number
  refundedOrderCount: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  aovCents: number
  netAovCents: number
  grossPaidAmount: string
  refundedAmount: string
  netPaidAmount: string
  aovAmount: string
  netAovAmount: string
  refundRatePct: number
  refundAmountRatePct: number
}

export declare function sanitizeCsvCell(raw: unknown): string
export declare function escapeCsvField(raw: unknown): string
export declare function buildOrdersCsv(orders?: readonly unknown[], statusLabels?: Record<string, string>): string
export declare function buildFilteredOrdersCsv(
  orders?: readonly unknown[],
  statusLabels?: Record<string, string>,
): string
export declare function computeRefundAndNetMetrics(orders?: readonly unknown[]): RefundAndNetMetrics
export declare function computeProjectTypeBreakdown(orders?: readonly unknown[]): ProjectTypeBreakdownSummary
export declare function computeFilteredShareSummary(
  filteredOrders?: readonly unknown[],
  allOrders?: readonly unknown[],
): FilteredShareSummary
export interface TierFunnelRow {
  tier: string
  totalOrders: number
  paidCount: number
  refundedCount: number
  conversionPct: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  grossPaidAmount: string
  refundedAmount: string
  netPaidAmount: string
  medianLatencyMinutes: number | null
}

export interface ConversionLatencyAndTierFunnel {
  paidWithLatencyCount: number
  medianMinutes: number | null
  p95Minutes: number | null
  avgMinutes: number | null
  tiers: TierFunnelRow[]
}

export declare function computePeriodComparison(
  orders?: readonly unknown[],
  windowDays?: 7 | 30 | number,
  nowMs?: number,
): PeriodComparisonSummary
export declare function computeConversionLatencyAndTierFunnel(
  orders?: readonly unknown[],
): ConversionLatencyAndTierFunnel

export declare const MAX_EXECUTIVE_DIGEST_BYTES: number

export interface AdminExecutiveDigestOptions {
  siteName?: string
  windowLabel?: string
  statusLabel?: string
  stalePendingHours?: number
  nowMs?: number
  maxBytes?: number
}

export interface AdminExecutiveDigestResult {
  markdown: string
  byteLength: number
  truncated: boolean
  totalOrders: number
  paidOriginCount: number
  pendingCount: number
  stalePendingCount: number
  netPaidAmount: string
  refundRatePct: number
  medianLatencyMinutes: number | null
  p95LatencyMinutes: number | null
  tierCount: number
}

export declare function buildAdminExecutiveDigestMarkdown(
  orders?: readonly unknown[],
  options?: AdminExecutiveDigestOptions,
): AdminExecutiveDigestResult

export type AdminAnomalyCode =
  | 'REFUND_SPIKE'
  | 'STALE_PENDING_BACKLOG'
  | 'SLOW_CONVERSION_P95'
  | 'LOW_CONVERSION_RATE'

export type AdminAnomalyOverallStatus = 'healthy' | 'attention' | 'critical'

export interface AdminOrderAnomalyItem {
  code: AdminAnomalyCode
  severity: 'warn' | 'critical'
  title: string
  summary: string
  action: string
  actionLabel: string
  filterPreset: {
    status: string
    agingOnly: boolean
  }
}

export interface AdminOrderAnomalyOptions {
  nowMs?: number
  stalePendingHours?: number
  refundRateThresholdPct?: number
  minRefundedOrders?: number
  minStalePendingOrders?: number
  p95LatencyThresholdMinutes?: number
  minConversionSampleOrders?: number
  lowConversionThresholdPct?: number
}

export interface AdminOrderAnomalyReport {
  status: AdminAnomalyOverallStatus
  alerts: AdminOrderAnomalyItem[]
  summaryText: string
  metrics: {
    totalOrders: number
    paidOriginCount: number
    refundedOrderCount: number
    refundRatePct: number
    stalePendingCount: number
    p95LatencyMinutes: number | null
    conversionRatePct: number
  }
}

export declare function evaluateAdminOrderAnomalies(
  orders?: readonly unknown[],
  options?: AdminOrderAnomalyOptions,
): AdminOrderAnomalyReport

export interface OrderAgingBucket {
  id: 'under_1h' | '1h_to_24h' | '24h_to_72h' | 'over_72h'
  label: string
  tone: 'fresh' | 'normal' | 'warn' | 'critical'
  count: number
  sharePct: number
  barPct: number
  pendingCents: number
  pendingAmount: string
}

export interface WeeklyOrderTrendPoint {
  weekStart: string
  label: string
  totalOrders: number
  paidCount: number
  conversionPct: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  netPaidAmount: string
  barPct: number
}

export interface OrderAgingAndWeeklyTrendReport {
  totalPending: number
  totalPendingCents: number
  totalPendingAmount: string
  agingBuckets: OrderAgingBucket[]
  weeks: WeeklyOrderTrendPoint[]
  totalWindowOrders: number
  totalWindowNetCents: number
  totalWindowNetAmount: string
}

export declare const ORDER_AGING_BUCKET_DEFS: readonly {
  readonly id: 'under_1h' | '1h_to_24h' | '24h_to_72h' | 'over_72h'
  readonly label: string
  readonly tone: 'fresh' | 'normal' | 'warn' | 'critical'
}[]

export declare function computeOrderAgingBucketsAndWeeklyTrend(
  orders?: readonly unknown[],
  options?: { nowMs?: number; weeks?: number },
): OrderAgingAndWeeklyTrendReport

export type PaymentChannelKey = 'page' | 'wap' | 'other'

export interface PaymentChannelSplitItem {
  channel: PaymentChannelKey
  label: string
  shortLabel: string
  totalOrders: number
  paidCount: number
  refundedCount: number
  conversionPct: number
  orderSharePct: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  grossPaidAmount: string
  refundedAmount: string
  netPaidAmount: string
  netSharePct: number
  barPct: number
}

export interface PaymentChannelSplitReport {
  totalOrders: number
  totalPaidCount: number
  totalRefundedCount: number
  overallConversionPct: number
  totalGrossPaidCents: number
  totalRefundedCents: number
  totalNetPaidCents: number
  totalGrossPaidAmount: string
  totalRefundedAmount: string
  totalNetPaidAmount: string
  barMetric: 'net_revenue' | 'order_volume'
  channels: PaymentChannelSplitItem[]
}

export declare const PAYMENT_CHANNEL_DEFS: readonly {
  readonly channel: PaymentChannelKey
  readonly label: string
  readonly shortLabel: string
}[]

export declare function computePaymentChannelSplit(
  orders?: readonly unknown[],
): PaymentChannelSplitReport

export type CustomerCohortId = 'first_time' | 'repeat'

export interface CustomerCohortItem {
  id: CustomerCohortId
  label: string
  customerCount: number
  orderCount: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  grossPaidAmount: string
  refundedAmount: string
  netPaidAmount: string
  customerSharePct: number
  netSharePct: number
  barPct: number
}

export interface CustomerFrequencyCohortReport {
  uniqueCustomers: number
  firstTimeCustomers: number
  repeatCustomers: number
  repeatRatePct: number
  totalPaidOrders: number
  totalGrossPaidCents: number
  totalRefundedCents: number
  totalNetPaidCents: number
  totalGrossPaidAmount: string
  totalRefundedAmount: string
  totalNetPaidAmount: string
  repeatNetSharePct: number
  cohorts: CustomerCohortItem[]
}

export declare const CUSTOMER_COHORT_DEFS: readonly {
  readonly id: CustomerCohortId
  readonly label: string
}[]

export declare function computeCustomerFrequencyCohorts(
  orders?: readonly unknown[],
): CustomerFrequencyCohortReport

export type OrderDaypartId = 'late_night' | 'morning' | 'afternoon' | 'evening'
export type OrderWeekTypeId = 'weekday' | 'weekend'

export interface OrderCadenceBucket<TId extends string = string> {
  id: TId
  label: string
  shortLabel: string
  totalOrders: number
  paidCount: number
  refundedCount: number
  conversionPct: number
  orderSharePct: number
  grossPaidCents: number
  refundedCents: number
  netPaidCents: number
  grossPaidAmount: string
  refundedAmount: string
  netPaidAmount: string
  netSharePct: number
  barPct: number
}

export interface OrderPeakDaypartSummary {
  id: OrderDaypartId
  label: string
  totalOrders: number
  paidCount: number
  conversionPct: number
  netPaidCents: number
  netPaidAmount: string
}

export interface OrderDaypartCadenceReport {
  validTimestampOrders: number
  skippedTimestampOrders: number
  totalPaidCount: number
  overallConversionPct: number
  totalGrossPaidCents: number
  totalRefundedCents: number
  totalNetPaidCents: number
  totalGrossPaidAmount: string
  totalRefundedAmount: string
  totalNetPaidAmount: string
  peakDaypart: OrderPeakDaypartSummary | null
  dayparts: OrderCadenceBucket<OrderDaypartId>[]
  weekTypes: OrderCadenceBucket<OrderWeekTypeId>[]
}

export declare const ORDER_DAYPART_DEFS: readonly {
  readonly id: OrderDaypartId
  readonly label: string
  readonly shortLabel: string
  readonly startHour: number
  readonly endHour: number
}[]

export declare const ORDER_WEEKTYPE_DEFS: readonly {
  readonly id: OrderWeekTypeId
  readonly label: string
  readonly shortLabel: string
}[]

export declare function computeOrderDaypartCadence(
  orders?: readonly unknown[],
): OrderDaypartCadenceReport

export declare const ADMIN_OPS_SNAPSHOT_SCHEMA: 'sakimu-admin-ops-snapshot-1'
export declare const MAX_ADMIN_OPS_SNAPSHOT_BYTES: number

export interface AdminExecutiveSnapshotOptions {
  siteName?: string
  windowLabel?: string
  statusLabel?: string
  stalePendingHours?: number
  nowMs?: number
  maxBytes?: number
}

export interface AdminExecutiveSnapshotResult {
  schema: 'sakimu-admin-ops-snapshot-1'
  filename: string
  json: string
  byteLength: number
  truncated: boolean
  totalOrders: number
  paidOriginCount: number
  netPaidAmount: string
  anomalyStatus: AdminAnomalyOverallStatus
}

export declare function buildAdminExecutiveSnapshotJson(
  orders?: readonly unknown[],
  options?: AdminExecutiveSnapshotOptions,
): AdminExecutiveSnapshotResult

export type ReconciliationHealthStatus = 'idle' | 'healthy' | 'watch' | 'attention'
export type ReconciliationGrade = 'A' | 'B' | 'C' | 'D' | 'F'

export interface OrderReconciliationSummaryOptions {
  nowMs?: number
  stalePendingHours?: number
}

export interface OrderReconciliationSummary {
  totalOrders: number
  grossBookedCents: number
  netRealizedCents: number
  pendingReceivableCents: number
  refundedCents: number
  cancelledCents: number
  grossBookedAmount: string
  netRealizedAmount: string
  pendingReceivableAmount: string
  refundedAmount: string
  cancelledAmount: string
  paidCount: number
  pendingCount: number
  stuckPendingCount: number
  refundedCount: number
  cancelledCount: number
  collectionRatePct: number
  refundRatePct: number
  cancellationRatePct: number
  healthScore: number
  grade: ReconciliationGrade
  status: ReconciliationHealthStatus
  remediationHints: string[]
}

export declare function computeOrderReconciliationSummary(
  orders?: readonly unknown[],
  nowMsOrOptions?: number | OrderReconciliationSummaryOptions,
): OrderReconciliationSummary

export type LifecycleDominantLeakageStage =
  | 'none'
  | 'pre_payment_dropoff'
  | 'pending_stall'
  | 'post_payment_refund'

export type LifecycleBottleneckStatus = 'idle' | 'healthy' | 'watch' | 'leaking'

export interface LifecyclePackageLeakageItem {
  packageType: string
  totalOrders: number
  grossBookedCents: number
  netRealizedCents: number
  pendingInFlightCents: number
  stalePendingCount: number
  stalePendingCents: number
  prePaymentDropoffCents: number
  postPaymentRefundCents: number
  leakageCents: number
  grossBookedAmount: string
  netRealizedAmount: string
  pendingInFlightAmount: string
  stalePendingAmount: string
  prePaymentDropoffAmount: string
  postPaymentRefundAmount: string
  leakageAmount: string
  netRetentionPct: number
  dominantStage: LifecycleDominantLeakageStage
  dominantStageLabel: string
}

export interface LifecycleBottleneckReport {
  totalOrders: number
  paidOriginCount: number
  pendingCount: number
  stalePendingCount: number
  prePaymentDropoffCount: number
  postPaymentRefundCount: number
  grossBookedCents: number
  netRealizedCents: number
  pendingInFlightCents: number
  stalePendingCents: number
  prePaymentDropoffCents: number
  postPaymentRefundCents: number
  grossBookedAmount: string
  netRealizedAmount: string
  pendingInFlightAmount: string
  stalePendingAmount: string
  prePaymentDropoffAmount: string
  postPaymentRefundAmount: string
  netRetentionPct: number
  pendingInFlightPct: number
  prePaymentDropoffPct: number
  postPaymentRefundPct: number
  leakageSharePct: number
  dominantLeakageStage: LifecycleDominantLeakageStage
  dominantLeakageLabel: string
  status: LifecycleBottleneckStatus
  packageBreakdown: LifecyclePackageLeakageItem[]
  recommendations: string[]
}

export declare function computeLifecycleBottleneckReport(
  orders?: readonly unknown[],
  nowMsOrOptions?: number | OrderReconciliationSummaryOptions,
): LifecycleBottleneckReport
