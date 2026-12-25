export declare const MAX_SERVICE_QUOTE_BYTES: number

export interface ServiceQuoteTierSpec {
  id: string
  name: string
  badge: string
  audience: string
  deliverables: string
  cycle: string
  support: string
  minPriceYuan: number
  maxPriceYuan: number
  minDays: number
  maxDays: number
  typicalDays: number
}

export declare const SERVICE_QUOTE_TIER_SPECS: Readonly<Record<string, Readonly<ServiceQuoteTierSpec>>>

export declare function sanitizeServiceQuoteInline(raw: unknown, maxChars?: number): string
export declare function formatExactYuan(amountYuan: number): string
export declare function formatSignedYuanDelta(deltaYuan: number): string
export declare function formatSignedDaysDelta(deltaDays: number): string

export interface ServicePackageDiff {
  tierA: ServiceQuoteTierSpec
  tierB: ServiceQuoteTierSpec
  isSameTier: boolean
  minPriceDeltaYuan: number
  maxPriceDeltaYuan: number
  midPriceAYuan: number
  midPriceBYuan: number
  midPriceDeltaYuan: number
  minPriceDeltaLabel: string
  maxPriceDeltaLabel: string
  minDaysDelta: number
  maxDaysDelta: number
  typicalDaysDelta: number
  typicalDaysDeltaLabel: string
  priceRangeA: string
  priceRangeB: string
  sharedDeliverables: string[]
  onlyInA: string[]
  onlyInB: string[]
}

export interface ServiceComparisonQuoteOptions {
  siteName?: string
  maxBytes?: number
}

export interface ServiceComparisonQuoteResult {
  markdown: string
  byteLength: number
  truncated: boolean
  diff: ServicePackageDiff
}

export declare function computeServicePackageDiff(
  tierA?: string | Partial<ServiceQuoteTierSpec>,
  tierB?: string | Partial<ServiceQuoteTierSpec>,
): ServicePackageDiff

export declare function buildServiceComparisonQuoteMarkdown(
  tierA?: string | Partial<ServiceQuoteTierSpec>,
  tierB?: string | Partial<ServiceQuoteTierSpec>,
  options?: ServiceComparisonQuoteOptions,
): ServiceComparisonQuoteResult
