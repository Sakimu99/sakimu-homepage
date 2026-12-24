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

export type DeliveryTimelineTierId = 'web-fullstack' | 'miniapp' | 'ai-agent' | 'admin-ops'
export type DeliveryMilestoneStageId = 'discovery' | 'build' | 'qa' | 'launch'

export interface DeliveryTimelineTierSummary {
  readonly id: DeliveryTimelineTierId
  readonly name: string
  readonly cycleLabel: string
  readonly totalDays: number
}

export interface DeliveryMilestoneStage {
  index: number
  id: DeliveryMilestoneStageId
  name: string
  startDay: number
  endDay: number
  durationDays: number
  dayRangeLabel: string
  sharePct: number
  deliverable: string
  acceptanceCriteria: string
}

export interface DeliveryTimelinePreview {
  tierId: DeliveryTimelineTierId
  tierName: string
  cycleLabel: string
  totalDays: number
  isFallback: boolean
  stages: DeliveryMilestoneStage[]
}

export declare const DEFAULT_DELIVERY_TIMELINE_TIER_ID: DeliveryTimelineTierId
export declare const DELIVERY_TIMELINE_TIERS: readonly DeliveryTimelineTierSummary[]

export declare function buildDeliveryTimelinePreview(tierId?: string | null): DeliveryTimelinePreview
export declare function resolveDeliveryTimelineTierForProjectType(projectType?: string | null): DeliveryTimelineTierId
export declare function buildTimelineContactHref(tierId?: string | null): string
