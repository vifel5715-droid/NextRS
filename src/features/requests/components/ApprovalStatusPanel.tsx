import React from "react";
import { getBsStatusBadgeClass, formatStatusLabel } from "@/lib/utils/status";
import { sanitizeUserInput } from "@/lib/utils/sanitize";
import { formatPhtTime, toPhtDateString } from "@/lib/utils/timezone";

// Philippine Time date (YYYY-MM-DD), matching the PHT time shown beside it.
const formatIsoDateOnly = (value?: string | null): string =>
  toPhtDateString(value) || "—";

const formatTimeOnly = (value?: string | null): string =>
  formatPhtTime(value, "—");

interface ApprovalTierProps {
  status?: string | null;
  approvedByName?: string | null;
  approvedByRole?: string | null;
  approvedAt?: string | null;
}

// Tier statuses meaning this approver has actually acted. "closed" is the AP
// Officer's post-approval state, so its approval timestamp still applies.
// Anything else (pending, null, not_required) has no approval moment yet, so
// Date/Time stay blank even if a stale timestamp is present on the row.
const DECIDED_STATUSES = new Set(["approved", "rejected", "closed"]);

const ApprovalTier: React.FC<ApprovalTierProps> = ({ status, approvedByName, approvedByRole, approvedAt }) => {
  const decidedAt = status && DECIDED_STATUSES.has(status.trim().toLowerCase()) ? approvedAt : null;
  return (
  <div className="row g-2">
    <div className="col-12 col-sm-3">
      <div className="text-muted" style={{ fontSize: "0.72rem" }}>Status</div>
      {status ? (
        <span className={`badge ${getBsStatusBadgeClass(status)}`}>{formatStatusLabel(status)}</span>
      ) : (
        <span className="text-muted">—</span>
      )}
    </div>
    <div className="col-12 col-sm-3">
      <div className="text-muted" style={{ fontSize: "0.72rem" }}>
        {status === "rejected" ? "Declined By" : "Approved By"}
      </div>
      <div>{approvedByName || "—"}</div>
      {approvedByRole && (
        <div className="text-muted" style={{ fontSize: "0.72rem" }}>{formatStatusLabel(approvedByRole)}</div>
      )}
    </div>
    <div className="col-12 col-sm-3">
      <div className="text-muted" style={{ fontSize: "0.72rem" }}>Date</div>
      <div>{formatIsoDateOnly(decidedAt)}</div>
    </div>
    <div className="col-12 col-sm-3">
      <div className="text-muted" style={{ fontSize: "0.72rem" }}>Time</div>
      <div>{formatTimeOnly(decidedAt)}</div>
    </div>
  </div>
  );
};

export interface ApprovalStatusPanelProps {
  /** Defaults to "Supervisor" — pass "Supervisor And Manager" to match the
   * two call sites (StaffDashboard/CompleteRequestsPage item tabs) that show
   * that wording instead. Preserved as a prop rather than picking one during
   * this refactor, since the difference predates it and may be intentional. */
  supervisorLabel?: string;
  supervisorStatus?: string | null;
  supervisorApprovedByName?: string | null;
  supervisorApprovedByRole?: string | null;
  supervisorApprovedAt?: string | null;
  /** Defaults to "Custodian" — pass "Stockroom" for the Urgent Request
   * workflow's second tier (Stockroom is the existing Custodian role
   * wearing a different hat for that review step). */
  custodianLabel?: string;
  custodianStatus?: string | null;
  custodianApprovedByName?: string | null;
  custodianApprovedByRole?: string | null;
  custodianApprovedAt?: string | null;
  /** Skip the second tier entirely — for chains that go straight from the
   * Supervisor/Manager tier to the third tier (Reimbursement/Payment Request:
   * Manager → AP Officer). */
  hideCustodian?: boolean;
  /** Optional third tier — e.g. "AP Officer" for the Reimbursement Request
   * workflow's three-stage chain. Omit entirely for the standard two-tier
   * chains (Supervisor + Custodian/Stockroom); when `thirdLabel` is given,
   * renders a third block below the second tier's. */
  thirdLabel?: string;
  thirdStatus?: string | null;
  thirdApprovedByName?: string | null;
  thirdApprovedByRole?: string | null;
  thirdApprovedAt?: string | null;
  rejectionComment?: string | null;
  /** Rendered at the bottom of the panel — e.g. SupervisorDashboard's
   * Approve/Decline button. */
  children?: React.ReactNode;
}

/**
 * The read-only "who approved this, and when" breakdown — Supervisor tier
 * then Custodian tier, each with Status/Approved By/Approved Date, plus an
 * optional Declined Comment. Shown for every role (including admin, whose
 * own Action boxes elsewhere only offer controls like Reset, not this
 * history) on CustodianDashboard, StaffDashboard, and CompleteRequestsPage
 * for both item and service requests — was copy-pasted six times with minor
 * drift (see ApprovalStatusPanelProps.supervisorLabel) before this extraction.
 * SupervisorDashboard's own "Approval" panel is a genuinely different,
 * simpler design (single status + inline action button) and isn't built
 * from this component.
 */
const ApprovalStatusPanel: React.FC<ApprovalStatusPanelProps> = ({
  supervisorLabel = "Supervisor",
  supervisorStatus,
  supervisorApprovedByName,
  supervisorApprovedByRole,
  supervisorApprovedAt,
  custodianLabel = "Custodian",
  custodianStatus,
  custodianApprovedByName,
  custodianApprovedByRole,
  custodianApprovedAt,
  hideCustodian = false,
  thirdLabel,
  thirdStatus,
  thirdApprovedByName,
  thirdApprovedByRole,
  thirdApprovedAt,
  rejectionComment,
  children,
}) => (
  <div className="border rounded p-3 mb-3">
    <div className="fw-semibold text-secondary small text-uppercase mb-3">Approval Status</div>

    <div className="mb-3 pb-3 border-bottom">
      <div className="text-muted fw-semibold small mb-2">{supervisorLabel}</div>
      <ApprovalTier
        status={supervisorStatus}
        approvedByName={supervisorApprovedByName}
        approvedByRole={supervisorApprovedByRole}
        approvedAt={supervisorApprovedAt}
      />
    </div>

    {!hideCustodian && (
    <div className={thirdLabel ? "mb-3 pb-3 border-bottom" : ""}>
      <div className="text-muted fw-semibold small mb-2">{custodianLabel}</div>
      <ApprovalTier
        status={custodianStatus}
        approvedByName={custodianApprovedByName}
        approvedByRole={custodianApprovedByRole}
        approvedAt={custodianApprovedAt}
      />
    </div>
    )}

    {thirdLabel && (
      <div>
        <div className="text-muted fw-semibold small mb-2">{thirdLabel}</div>
        <ApprovalTier
          status={thirdStatus}
          approvedByName={thirdApprovedByName}
          approvedByRole={thirdApprovedByRole}
          approvedAt={thirdApprovedAt}
        />
      </div>
    )}

    {rejectionComment && (
      <div className="mt-3 pt-3 border-top">
        <div className="text-muted" style={{ fontSize: "0.72rem" }}>Declined Comment</div>
        <div className="text-danger fw-medium">{sanitizeUserInput(rejectionComment)}</div>
      </div>
    )}

    {children && <div className="mt-3">{children}</div>}
  </div>
);

export default ApprovalStatusPanel;
