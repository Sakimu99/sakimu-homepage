export declare const MAX_ESTIMATE_SUMMARY_CHARS: number

export interface EstimatorProjectType {
  readonly id: string
  readonly label: string
  readonly depositType: string
  readonly desc: string
  readonly minDays: number
  readonly maxDays: number
  readonly minBudget: number
  readonly maxBudget: number
}

export interface EstimatorModule {
  readonly id: string
  readonly label: string
  readonly shortLabel: string
  readonly minDays: number
  readonly maxDays: number
  readonly minBudget: number
  readonly maxBudget: number
}

export interface EstimatorUrgency {
  readonly id: string
  readonly label: string
  readonly hint: string
  readonly daysFactor: number
  readonly budgetFactor: number
}

export interface ProjectEstimateInput {
  projectTypeId?: string
  moduleIds?: string[]
  urgencyId?: string
}

export interface ProjectEstimateResult {
  projectTypeId: string
  projectTypeLabel: string
  depositType: string
  moduleIds: string[]
  moduleLabels: string[]
  urgencyId: string
  urgencyLabel: string
  minDays: number
  maxDays: number
  daysRangeText: string
  minBudget: number
  maxBudget: number
  budgetRangeText: string
  summaryText: string
}

export declare const ESTIMATOR_PROJECT_TYPES: readonly EstimatorProjectType[]
export declare const ESTIMATOR_MODULES: readonly EstimatorModule[]
export declare const ESTIMATOR_URGENCIES: readonly EstimatorUrgency[]

export interface EstimatorDeepLinkInput extends ProjectEstimateInput {
  target?: 'estimator' | 'deposit'
}

export interface ParsedEstimatorDeepLink {
  hasPreset: boolean
  projectTypeId: string
  moduleIds: string[]
  urgencyId: string
}

export interface EstimatorMilestoneStageDef {
  readonly id: 'kickoff' | 'midterm' | 'delivery'
  readonly label: string
  readonly ratioPct: number
  readonly note: string
}

export interface EstimatorMilestoneStage extends EstimatorMilestoneStageDef {
  minCents: number
  maxCents: number
  minYuan: string
  maxYuan: string
  rangeText: string
  minDays: number
  maxDays: number
  daysHint: string
}

export interface EstimatorMilestoneSchedule {
  totalMinCents: number
  totalMaxCents: number
  stages: EstimatorMilestoneStage[]
}

export declare const ESTIMATOR_MILESTONE_STAGES: readonly EstimatorMilestoneStageDef[]

export interface ServiceComparisonPackageLike {
  name?: string
  badge?: string
  audience?: string
  deliverables?: string
  cycle?: string
  support?: string
  priceRange?: string
}

export declare function formatCnyShort(amount: number): string
export declare function formatBudgetRange(minBudget: number, maxBudget: number): string
export declare function buildMilestoneSchedule(
  minCents?: number,
  maxCents?: number,
  minDays?: number,
  maxDays?: number,
): EstimatorMilestoneSchedule
export declare function formatServiceComparisonMarkdown(
  packages?: readonly ServiceComparisonPackageLike[],
): string
export declare function calculateProjectEstimate(input?: ProjectEstimateInput): ProjectEstimateResult
export declare function buildEstimatorDeepLink(input?: EstimatorDeepLinkInput): string
export declare function parseEstimatorDeepLink(rawSearch?: string | URLSearchParams): ParsedEstimatorDeepLink
