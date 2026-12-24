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
