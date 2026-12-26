import { getBsStatusBadgeClass } from "@/lib/utils/status";
import type { ReimbursementRequest, UrgentRequest } from "@/types";

/** Urgent/Reimbursement share one Supervisor/Manager stage — name it after whoever actually acted on it. */
export const supervisorStageLabel = (approverRole?: string) =>
  approverRole?.toLowerCase().trim() === "manager" ? "Manager" : "Supervisor";

/** Status badge of an urgent request — shared by every list that shows one. */
export const urgentStatus = (row: UrgentRequest) => ({
  badgeClass: getBsStatusBadgeClass(row.stockroom_status === "approved" ? "approved" : row.supervisor_status),
  text:
    row.supervisor_status === "rejected"
      ? `Declined (${supervisorStageLabel(row.supervisor_approved_by_role)})`
      : row.stockroom_status === "rejected"
      ? "Declined (Stockroom)"
      : row.stockroom_status === "approved"
      ? "Approved"
      : row.supervisor_status === "approved"
      ? `Approved (${supervisorStageLabel(row.supervisor_approved_by_role)})`
      : "Pending",
});

/** Status badge of a reimbursement request — shared by every list that shows one. */
export const reimbursementStatus = (row: ReimbursementRequest) => ({
  badgeClass: getBsStatusBadgeClass(
    row.ap_status === "closed"
      ? "closed"
      : row.ap_status === "approved"
      ? "approved"
      : row.supervisor_status
  ),
  text:
    row.supervisor_status === "rejected"
      ? `Declined (${supervisorStageLabel(row.supervisor_approved_by_role)})`
      : row.purchaser_status === "rejected"
      ? "Declined (Purchaser)"
      : row.ap_status === "rejected"
      ? "Declined (AP Officer)"
      : row.ap_status === "closed"
      ? "Closed"
      : row.ap_status === "approved"
      ? "Approved"
      : row.supervisor_status === "approved"
      ? `Approved (${supervisorStageLabel(row.supervisor_approved_by_role)})`
      : "Pending",
});

/**
 * Second approval tier shown on an urgent request. Payment requests skip
 * Stockroom (Manager -> AP Officer), so the tier is the AP Officer: Required
 * until AP completes and submits the F-ACC-003 form. Spread onto ApprovalStatusPanel.
 */
export const urgentSecondTier = (row: UrgentRequest) =>
  row.is_payment_request
    ? {
        custodianLabel: "AP Officer",
        custodianStatus: row.payment_form_submitted ? "approved" : "required",
        custodianApprovedByName: row.payment_form_submitted_by_name,
        custodianApprovedAt: row.payment_form_submitted_at,
      }
    : {
        custodianLabel: "Stockroom",
        custodianStatus: row.stockroom_status,
        custodianApprovedByName: row.stockroom_approved_by_name,
        custodianApprovedAt: row.stockroom_approved_at,
      };
