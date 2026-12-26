import { PAYMENT_STATUSES, PAYMENT_STATUS_LABELS, isPaymentStatus } from "@/constants/payment-status";

describe("payment status", () => {
  it("has exactly Pending, Received and Cancelled", () => {
    expect(PAYMENT_STATUSES.map((s) => PAYMENT_STATUS_LABELS[s])).toEqual(["Pending", "Received", "Cancelled"]);
  });

  it("only accepts known statuses", () => {
    expect(isPaymentStatus("received")).toBe(true);
    expect(isPaymentStatus("approved")).toBe(false);
    expect(isPaymentStatus(undefined)).toBe(false);
  });
});
