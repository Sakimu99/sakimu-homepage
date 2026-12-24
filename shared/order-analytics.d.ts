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

export declare function sanitizeCsvCell(raw: unknown): string
export declare function escapeCsvField(raw: unknown): string
export declare function buildOrdersCsv(orders?: readonly unknown[], statusLabels?: Record<string, string>): string
export declare function computeProjectTypeBreakdown(orders?: readonly unknown[]): ProjectTypeBreakdownSummary
export declare function computeFilteredShareSummary(
  filteredOrders?: readonly unknown[],
  allOrders?: readonly unknown[],
): FilteredShareSummary
export declare function computePeriodComparison(
  orders?: readonly unknown[],
  windowDays?: 7 | 30 | number,
  nowMs?: number,
): PeriodComparisonSummary
