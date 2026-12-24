import type { BriefDeepLinkPreset } from './brief.js'

export declare const BRIEF_DRAFT_STORAGE_KEY: 'sakimu.contact.briefDraft.v1'
export declare const MAX_BRIEF_DRAFT_BYTES: number
export declare const BRIEF_DRAFT_SCHEMA_VERSION: 1

export interface BriefDraft {
  version: number
  projectType: string
  scale: string
  timeline: string
  budget: string
  goal: string
  reference: string
  updatedAt: number
}

export interface BriefDraftStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface ResolvedInitialBriefState {
  source: 'deeplink' | 'draft' | 'default'
  projectType: string
  scale: string
  timeline: string
  budget: string
  goal: string
  reference: string
  restoredDraft: boolean
  hasPreset: boolean
}

export declare function sanitizeBriefDraftInput(raw?: Partial<BriefDraft>, nowMs?: number): BriefDraft
export declare function serializeBriefDraft(input?: Partial<BriefDraft>, nowMs?: number): string
export declare function parseBriefDraft(raw: unknown): BriefDraft | null
export declare function readBriefDraft(storage?: BriefDraftStorageLike | null): BriefDraft | null
export declare function writeBriefDraft(
  input?: Partial<BriefDraft>,
  storage?: BriefDraftStorageLike | null,
  nowMs?: number,
): boolean
export declare function clearBriefDraft(storage?: BriefDraftStorageLike | null): boolean
export declare function resolveInitialBriefState(
  preset?: BriefDeepLinkPreset | null,
  draft?: Partial<BriefDraft> | null,
): ResolvedInitialBriefState
