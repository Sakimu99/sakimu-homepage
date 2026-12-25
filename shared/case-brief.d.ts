export declare const MAX_CASE_BRIEF_BYTES: number

export interface CaseBriefInput {
  id?: string
  name?: string
  kind?: string
  typicalCycle?: string
  summary?: string
  highlights?: readonly string[]
  architecture?: readonly string[]
  deliverables?: readonly string[]
  stack?: readonly string[]
  briefPreset?: {
    projectType?: string
    scale?: string
    timeline?: string
    budget?: string
    goal?: string
    reference?: string
  }
}

export interface CaseBriefOptions {
  maxBytes?: number
}

export interface CaseSpecMarkdownResult {
  markdown: string
  title: string
  byteLength: number
  truncated: boolean
}

export interface CaseComparisonBriefResult {
  markdown: string
  sharedStack: string[]
  byteLength: number
  truncated: boolean
}

export declare function sanitizeCaseMarkdownInline(raw: unknown, maxChars?: number): string

export declare function buildCaseSpecMarkdown(
  caseItem: CaseBriefInput,
  options?: CaseBriefOptions,
): CaseSpecMarkdownResult

export declare function buildComparisonBriefMarkdown(
  caseA: CaseBriefInput,
  caseB: CaseBriefInput,
  options?: CaseBriefOptions,
): CaseComparisonBriefResult
