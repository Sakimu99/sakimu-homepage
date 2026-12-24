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
  subject?: string
  buyer?: {
    name?: string
    contact?: string
    type?: string
    remark?: string
  }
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
