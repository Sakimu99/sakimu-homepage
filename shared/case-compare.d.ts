export declare const MAX_CASE_COMPARE: number

export interface ComparableCaseItem {
  id: string
  name: string
  kind: string
  typicalCycle: string
  highlights: readonly string[]
  stack: readonly string[]
  briefPreset?: {
    projectType?: string
    scale?: string
    timeline?: string
    budget?: string
    goal?: string
    reference?: string
  }
}

export interface ToggleCaseCompareResult {
  ids: string[]
  action: 'added' | 'removed' | 'replaced' | 'ignored'
  replacedId: string | null
}

export interface CaseComparisonRow {
  key: 'kind' | 'tier' | 'cycle' | 'stack' | 'outcomes'
  label: string
  values: string[]
}

export interface CaseComparisonMatrix<T extends ComparableCaseItem = ComparableCaseItem> {
  ids: string[]
  cases: T[]
  ready: boolean
  rows: CaseComparisonRow[]
  sharedStack: string[]
  contactHref: string
}

export declare function normalizeCaseCompareIds<T extends ComparableCaseItem>(
  selectedIds?: readonly string[],
  allCases?: readonly T[],
): string[]

export declare function toggleCaseCompare<T extends ComparableCaseItem>(
  selectedIds?: readonly string[],
  caseId?: string,
  allCases?: readonly T[],
): ToggleCaseCompareResult

export declare function buildCompareContactHref<T extends ComparableCaseItem>(
  cases?: readonly T[],
): string

export declare function buildCaseComparisonMatrix<T extends ComparableCaseItem>(
  selectedIds?: readonly string[],
  allCases?: readonly T[],
): CaseComparisonMatrix<T>

export interface CaseTechFacet {
  tag: string
  count: number
}

export declare function extractCaseTechFacets<T extends { stack?: readonly string[] }>(
  cases?: readonly T[],
): CaseTechFacet[]

export declare function filterCasesByTechStack<T extends { stack?: readonly string[] }>(
  cases?: readonly T[],
  techTag?: string,
): T[]
