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

export declare function sanitizeCsvCell(raw: unknown): string
export declare function escapeCsvField(raw: unknown): string
export declare function buildOrdersCsv(orders?: readonly unknown[], statusLabels?: Record<string, string>): string
export declare function computeProjectTypeBreakdown(orders?: readonly unknown[]): ProjectTypeBreakdownSummary
