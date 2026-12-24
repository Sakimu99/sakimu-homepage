export declare const MAX_BRIEF_CONTACT_CHARS: number
export declare const BRIEF_GOAL_DETAILED_CHARS: number

export type BriefReadinessDimensionId = 'projectType' | 'goal' | 'budget' | 'timeline' | 'contact'
export type BriefReadinessDimensionStatus = 'complete' | 'partial' | 'invalid' | 'missing'
export type BriefReadinessLevel = '待补充' | '可评估' | '高质量需求'
export type BriefReadinessTier = 'low' | 'medium' | 'high'

export interface BriefReadinessInput {
  projectType?: string
  serviceType?: string
  goal?: string
  description?: string
  budget?: string
  timeline?: string
  contact?: string
}

export interface BriefReadinessDimensionResult {
  id: BriefReadinessDimensionId
  label: string
  points: number
  maxPoints: number
  status: BriefReadinessDimensionStatus
  suggestion: string
}

export interface BriefReadinessReport {
  score: number
  maxScore: 100
  level: BriefReadinessLevel
  tier: BriefReadinessTier
  completedCount: number
  totalDimensions: number
  dimensions: BriefReadinessDimensionResult[]
  missingItems: string[]
}

export declare const BRIEF_READINESS_DIMENSIONS: readonly {
  readonly id: BriefReadinessDimensionId
  readonly label: string
  readonly maxPoints: number
}[]

export declare function isValidBriefContact(raw: unknown): boolean
export declare function evaluateBriefReadiness(briefState?: BriefReadinessInput | null): BriefReadinessReport
