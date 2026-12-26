/**
 * Payment processing status of a payment request, managed by the AP Officer
 * only. Separate from the approval stages (Manager / AP form submission):
 * changing it never approves or declines a request.
 */
export const PAYMENT_STATUSES = ["pending", "received", "cancelled"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Pending",
  received: "Received",
  cancelled: "Cancelled",
};

/** Bootstrap badge classes: yellow/orange, green, red. */
export const PAYMENT_STATUS_BADGE: Record<PaymentStatus, string> = {
  pending: "bg-warning text-dark",
  received: "bg-success",
  cancelled: "bg-danger",
};

export const isPaymentStatus = (value: unknown): value is PaymentStatus =>
  typeof value === "string" && (PAYMENT_STATUSES as readonly string[]).includes(value);
