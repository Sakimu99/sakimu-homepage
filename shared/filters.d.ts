export declare const MAX_FILTER_QUERY_CHARS: number

export interface CaseLike {
  name: string
  kind: string
  summary: string
  highlights?: string[]
  stack?: string[]
}

export interface AdminOrderLike {
  out_trade_no: string
  trade_no?: string | null
  status: string
  status_label?: string
  amount?: string | number
  created_at?: string | null
  subject?: string
  buyer?: {
    name?: string
    contact?: string
    type?: string
    remark?: string
  }
}

export type AdminOrderSortKey = 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'status'
export type AdminDateWindow = 'all' | '7d' | '30d'
export declare const ADMIN_ORDER_SORT_KEYS: readonly AdminOrderSortKey[]
export declare const ADMIN_DATE_WINDOWS: readonly AdminDateWindow[]
export declare const ORDER_AGING_WARN_HOURS: number
export declare const ORDER_AGING_URGENT_HOURS: number

export type OrderAgingTier = 'none' | 'fresh' | 'warn' | 'urgent'

export interface OrderAgingInfo {
  isPending: boolean
  elapsedHours: number
  tier: OrderAgingTier
  label: string
}

export interface FilteredOrdersSummary {
  matchedCount: number
  paidCount: number
  paidSubtotalCents: number
  paidSubtotal: string
}

export declare function extractCaseKinds(cases: readonly CaseLike[]): string[]
export declare function filterCases<T extends CaseLike>(
  cases: readonly T[],
  options?: { kind?: string; query?: string },
): T[]
export declare function filterAdminOrders<T extends AdminOrderLike>(
  orders: readonly T[],
  options?: { status?: string; query?: string },
): T[]
export declare function sortAdminOrders<T extends AdminOrderLike>(
  orders: readonly T[],
  sortKey?: AdminOrderSortKey | string,
): T[]
export declare function filterOrdersByDateWindow<T extends AdminOrderLike>(
  orders: readonly T[],
  windowKey?: AdminDateWindow | string,
  nowMs?: number,
): T[]
export declare function summarizeFilteredOrders(orders: readonly AdminOrderLike[]): FilteredOrdersSummary
export declare function classifyOrderAging(order: AdminOrderLike | null | undefined, nowMs?: number): OrderAgingInfo
export declare function filterAgingPendingOrders<T extends AdminOrderLike>(
  orders: readonly T[],
  thresholdHours?: number,
  nowMs?: number,
): T[]
