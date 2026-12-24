export declare const MAX_BRIEF_GOAL_CHARS: number
export declare const MAX_BRIEF_REF_CHARS: number
export declare const MAX_BRIEF_DEEP_LINK_QUERY_CHARS: number
export declare const BRIEF_MARKDOWN_FILENAME: string

export interface BriefProjectTypeOption {
  readonly value: string
  readonly estimatorTypeId: string
}

export interface ProjectBriefInput {
  projectType?: string
  scale?: string
  timeline?: string
  budget?: string
  goal?: string
  reference?: string
}

export interface ProjectBriefResult {
  projectType: string
  estimatorTypeId: string
  scale: string
  timeline: string
  budget: string
  goal: string
  reference: string
  briefText: string
  mailtoSubject: string
  estimatorHref: string
}

export declare const BRIEF_PROJECT_TYPES: readonly BriefProjectTypeOption[]
export declare const BRIEF_SCALES: readonly string[]
export declare const BRIEF_TIMELINES: readonly string[]
export declare const BRIEF_BUDGETS: readonly string[]

export interface BriefDeepLinkPreset {
  hasPreset: boolean
  projectType: string | null
  scale: string | null
  timeline: string | null
  budget: string | null
  goal: string
  reference: string
}

export interface BriefMarkdownDocument {
  filename: string
  markdown: string
  brief: ProjectBriefResult
}

export declare function sanitizeBriefText(raw: unknown, maxChars?: number): string
export declare function buildProjectBrief(input?: ProjectBriefInput): ProjectBriefResult
export declare function buildBriefDeepLink(input?: ProjectBriefInput): string
export declare function parseBriefDeepLink(search?: string): BriefDeepLinkPreset
export declare function buildBriefMarkdownDocument(input?: ProjectBriefInput): BriefMarkdownDocument
