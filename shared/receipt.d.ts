export declare const MAX_RECEIPT_FIELD_CHARS: number

export interface DepositReceiptSummary {
  outTradeNo: string
  statusLabel: string
  subject: string
  amountCents: number
  amountYuan: string
  refundedCents: number
  refundedYuan: string
  projectType: string
  remark: string
  tradeNo: string
  createdAt: string
  paidAt: string
  receiptText: string
}

export interface FollowUpReminderSummary {
  outTradeNo: string
  buyerName: string
  projectType: string
  amountCents: number
  amountYuan: string
  createdAt: string
  reminderText: string
}

export interface ReconciliationFilterContext {
  statusLabel?: string
  dateWindowLabel?: string
  agingOnly?: boolean
  query?: string
  nowMs?: number
}

export interface ReconciliationTypeItem {
  projectType: string
  totalCount: number
  paidCount: number
  paidCents: number
  refundedCents: number
  netPaidCents: number
  paidYuan: string
  refundedYuan: string
  netPaidYuan: string
}

export interface AdminReconciliationSummary {
  filteredCount: number
  totalCount: number
  paidCount: number
  refundedCount: number
  pendingCount: number
  agingPendingCount: number
  closedCount: number
  paidCents: number
  refundedCents: number
  netPaidCents: number
  paidYuan: string
  refundedYuan: string
  netPaidYuan: string
  byProjectType: ReconciliationTypeItem[]
  generatedAt: string
  summaryText: string
}

export type OrderLifecycleState = 'done' | 'active' | 'warn' | 'muted'

export interface OrderLifecycleStep {
  id: 'created' | 'payment' | 'refund'
  label: string
  state: OrderLifecycleState
  detail: string
  time: string
}

export declare function sanitizeReceiptField(raw: unknown, maxChars?: number): string
export declare function formatReceiptAmountCents(raw: unknown): number
export declare function formatReceiptAmountYuan(raw: unknown): string
export declare function formatReceiptShanghaiTime(iso: unknown): string
export declare function formatDepositReceiptText(order?: unknown): DepositReceiptSummary
export declare function formatFollowUpReminderText(order?: unknown): FollowUpReminderSummary
export declare function formatAdminReconciliationSummary(
  filteredOrders?: readonly unknown[],
  allOrders?: readonly unknown[],
  filterContext?: ReconciliationFilterContext,
): AdminReconciliationSummary
export declare function buildOrderLifecycleSteps(order?: unknown): OrderLifecycleStep[]
