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

export declare function sanitizeReceiptField(raw: unknown, maxChars?: number): string
export declare function formatReceiptAmountCents(raw: unknown): number
export declare function formatReceiptAmountYuan(raw: unknown): string
export declare function formatReceiptShanghaiTime(iso: unknown): string
export declare function formatDepositReceiptText(order?: unknown): DepositReceiptSummary
export declare function formatFollowUpReminderText(order?: unknown): FollowUpReminderSummary
