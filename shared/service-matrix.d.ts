export declare const MAX_MATRIX_QUERY_CHARS: number
export declare const SERVICE_DELIVERABLE_CATEGORIES: readonly string[]

export interface ServiceDeliverableRow {
  readonly id: string
  readonly category: string
  readonly title: string
  readonly sla: string
  readonly scope: string
  readonly keywords: readonly string[]
}

export declare const SERVICE_DELIVERABLE_MATRIX: readonly ServiceDeliverableRow[]

export interface FilterServiceDeliverablesOptions {
  category?: string
  query?: string
}

export interface FilterServiceDeliverablesResult<T extends ServiceDeliverableRow = ServiceDeliverableRow> {
  items: T[]
  totalCount: number
  matchedCount: number
  activeCategory: string
  query: string
}

export declare function filterServiceDeliverables<T extends ServiceDeliverableRow = ServiceDeliverableRow>(
  rows?: readonly T[],
  options?: FilterServiceDeliverablesOptions,
): FilterServiceDeliverablesResult<T>
