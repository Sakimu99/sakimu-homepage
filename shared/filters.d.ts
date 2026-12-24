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
export declare const ADMIN_ORDER_SORT_KEYS: readonly AdminOrderSortKey[]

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
