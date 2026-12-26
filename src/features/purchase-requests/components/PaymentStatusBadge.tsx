import React from "react";
import { PAYMENT_STATUS_BADGE, PAYMENT_STATUS_LABELS, isPaymentStatus } from "@/constants/payment-status";

/** Read-only payment status badge: Pending (yellow), Received (green), Cancelled (red). */
const PaymentStatusBadge: React.FC<{ status?: string | null }> = ({ status }) => {
  const value = isPaymentStatus(status) ? status : "pending";
  return <span className={`badge ${PAYMENT_STATUS_BADGE[value]}`}>{PAYMENT_STATUS_LABELS[value]}</span>;
};

export default PaymentStatusBadge;
