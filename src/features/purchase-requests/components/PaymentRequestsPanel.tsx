import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/providers/AuthProvider";
import DeleteReasonModal from "@/components/dialogs/DeleteReasonModal";
import ListToolbar from "@/components/tables/ListToolbar";
import { useDateRangeContext } from "@/components/providers/DateRangeProvider";
import { filterByDateRange } from "@/lib/utils/dateRange";
import { exportToExcel } from "@/lib/utils/exportExcel";
import { formatMilitaryDateTime } from "@/lib/utils/format";
import { getErrorMessage } from "@/lib/utils/errorMessage";
import { useRequestsChanged } from "@/hooks/useRequestsChanged";
import PaymentStatusBadge from "@/features/purchase-requests/components/PaymentStatusBadge";
import { PAYMENT_STATUS_LABELS, type PaymentStatus } from "@/constants/payment-status";
import PaymentRequestEditForm from "@/features/purchase-requests/components/PaymentRequestEditForm";
import UrgentAttachmentLink from "@/features/requests/components/UrgentAttachmentLink";
import PaymentRequestFormFields from "@/features/requests/components/PaymentRequestFormFields";
import { urgentRequestAPI } from "@/lib/api";
import { createLogger } from "@/lib/client-logger";
import type { PaymentRequestForm, SubmittedPaymentRequest } from "@/types";

const log = createLogger("PaymentRequestsPanel");

export type PaymentRequestsView = "approval" | "pending" | "completed";

/**
 * Where a payment request sits, for the Staff/Manager pages:
 *  - approval:  waiting on the Manager (or declined by the Manager)
 *  - pending:   Manager approved it; AP Officer has not marked it Received/Cancelled
 *  - completed: AP Officer set the payment status to Received or Cancelled
 */
export function paymentRequestStage(row: SubmittedPaymentRequest): PaymentRequestsView {
  // AP Officer marked it Received or Cancelled: done.
  if ((row.payment_status ?? "pending") !== "pending") return "completed";
  // Approved by the Manager, waiting on AP Officer; otherwise still in Manager approval (or declined).
  return row.supervisor_status === "approved" ? "pending" : "approval";
}

// Where the request is in the approval chain (not the payment status).
function statusOf(row: SubmittedPaymentRequest): { text: string; className: string } {
  if (row.supervisor_status === "rejected") return { text: "Declined (Manager)", className: "bg-danger" };
  if (row.supervisor_status === "pending") return { text: "For Manager Approval", className: "bg-warning text-dark" };
  return { text: "Approved (Manager)", className: "bg-success" };
}

const headStyle = { padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 } as const;

/**
 * The Payment Request table used on the AP Officer\u0027s Approval Payment Request
 * page, reused for the Payment Requests tab on the Staff and Manager
 * Approval, Pending and Completed pages. Read-only: click a row to drop the
 * F-ACC-003 form down.
 */
const PaymentRequestsPanel: React.FC<{
  view: PaymentRequestsView;
  /** Manager (and other Manager-stage reviewers): shows Approve/Decline on requests still waiting on the Manager. */
  onManagerReview?: (id: number, decision: "approved" | "rejected", rejectionComment?: string) => Promise<boolean>;
}> = ({ view, onManagerReview }) => {
  const { user } = useAuth();
  // Anyone in the request's department (create_request) — and admin — may edit the details
  // and attachment until the Manager reviews the request. The server re-checks all of this.
  const canEditDetails = (row: SubmittedPaymentRequest) => {
    if (!user || !user.permissions.includes("create_request") || row.supervisor_status !== "pending") return false;
    if (user.role.trim().toLowerCase() === "admin") return true;
    return (row.department ?? "").trim().toUpperCase() === user.department.trim().toUpperCase();
  };
  const canReplaceAttachment = canEditDetails;
  const [declineTarget, setDeclineTarget] = useState<number | null>(null);
  const [rows, setRows] = useState<SubmittedPaymentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const { startDate, endDate } = useDateRangeContext();
  const [searchQuery, setSearchQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await urgentRequestAPI.getPaymentRequestRows();
      setRows(res.data);
    } catch (error) {
      log.error("Failed to load payment requests:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useRequestsChanged(
    useCallback(
      (payload) => {
        if (payload.type === "urgent") void load();
      },
      [load]
    )
  );

  // Cancelled requests also stay on the Approval view so the requester, Staff, Supervisor and
  // Manager see the cancellation and its reason where they track their requests.
  const viewRows = useMemo(
    () => rows.filter((row) => paymentRequestStage(row) === view || (view === "approval" && row.payment_status === "cancelled")),
    [rows, view]
  );
  const inRange = useMemo(
    () => filterByDateRange(viewRows, startDate, endDate, "created_at"),
    [viewRows, startDate, endDate]
  );
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return inRange;
    return inRange.filter((row) =>
      row.serial.toLowerCase().includes(q) ||
      (row.department || "").toLowerCase().includes(q) ||
      (row.payee || "").toLowerCase().includes(q)
    );
  }, [inRange, searchQuery]);

  const review = async (id: number, decision: "approved" | "rejected", reason?: string) => {
    if (!onManagerReview) return;
    if (await onManagerReview(id, decision, reason)) {
      setOpenId(null);
      setForm(null);
      await load();
    }
  };

  const [openId, setOpenId] = useState<number | null>(null);
  const [form, setForm] = useState<PaymentRequestForm | null>(null);
  const [loadingForm, setLoadingForm] = useState(false);

  const [editing, setEditing] = useState(false);

  const toggle = async (row: SubmittedPaymentRequest) => {
    setEditing(false);
    if (openId === row.request_id) {
      setOpenId(null);
      setForm(null);
      return;
    }
    setOpenId(row.request_id);
    await loadForm(row);
  };

  const loadForm = async (row: SubmittedPaymentRequest) => {
    setForm(null);
    setLoadingForm(true);
    try {
      const res = await urgentRequestAPI.getPaymentRequestForm(row.request_id);
      setForm(res.data);
    } catch (error: unknown) {
      alert("Error loading Payment Request Form: " + getErrorMessage(error));
      setOpenId(null);
    } finally {
      setLoadingForm(false);
    }
  };

  const handleExport = () =>
    exportToExcel(
      `payment-requests-${view}`,
      [
        { key: "serial", label: "Serial" },
        { key: "department", label: "Department" },
        { key: "payee", label: "Payee" },
        { key: "total_amount_due", label: "Total Amount" },
        { key: "approval", label: "Approval" },
        { key: "status", label: "Status" },
        { key: "created_at", label: "Created" },
      ],
      filtered.map((row) => ({
        serial: row.serial,
        department: row.department || "",
        payee: row.payee || "",
        total_amount_due: Number(row.total_amount_due || 0).toFixed(2),
        approval: statusOf(row).text,
        status: PAYMENT_STATUS_LABELS[(row.payment_status ?? "pending") as PaymentStatus] ?? "Pending",
        created_at: formatMilitaryDateTime(row.created_at),
      }))
    );

  return (
    <>
      <ListToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by Serial, Department, or Payee..."
        onExport={handleExport}
        exportDisabled={filtered.length === 0}
      />
      <div style={{ border: "1px solid #c4b5fd", borderRadius: "10px", overflow: "hidden" }}>
        {loading ? (
          <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>Loading...</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>
            <i className="bi bi-file-earmark-text" style={{ fontSize: "2.5rem", display: "block", marginBottom: "12px" }}></i>
            <p style={{ margin: 0, fontSize: "0.95rem" }}>No payment requests found.</p>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="simple-list-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
              <thead>
                <tr style={{ background: "#ede9fe", borderBottom: "2px solid #c4b5fd" }}>
                  <th style={{ width: "36px" }}></th>
                  <th style={headStyle}>Type</th>
                  <th style={headStyle}>Serial</th>
                  <th style={headStyle}>Department</th>
                  <th style={headStyle}>Payee</th>
                  <th style={{ ...headStyle, textAlign: "right" }}>Total Amount</th>
                  <th style={headStyle}>Created</th>
                  <th style={headStyle}>Approval</th>
                  <th style={headStyle}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row, i) => {
                  const expanded = openId === row.request_id;
                  const status = statusOf(row);
                  return (
                    <Fragment key={row.request_id}>
                      <tr
                        onClick={() => void toggle(row)}
                        style={{ borderBottom: expanded ? "none" : "1px solid #ddd6fe", background: expanded ? "#ede9fe" : i % 2 === 0 ? "#faf5ff" : "#fff", cursor: "pointer" }}
                      >
                        <td style={{ padding: "11px 0 11px 14px", color: "#5b21b6" }}>
                          <i className={`bi bi-chevron-${expanded ? "down" : "right"}`}></i>
                        </td>
                        <td data-label="Type" style={{ padding: "11px 16px" }}>
                          <span className="d-inline-flex align-items-center rounded-pill px-3 py-1 fw-semibold" style={{ backgroundColor: "#dbeafe", color: "#1d4ed8", fontSize: "0.75rem" }}>
                            Payment Request
                          </span>
                        </td>
                        <td data-label="Serial" style={{ padding: "11px 16px", fontFamily: "monospace", color: "#374151" }}>{row.serial}</td>
                        <td data-label="Department" style={{ padding: "11px 16px" }}>{row.department || "—"}</td>
                        <td data-label="Payee" style={{ padding: "11px 16px" }}>{row.payee || "—"}</td>
                        <td data-label="Total Amount" style={{ padding: "11px 16px", textAlign: "right", fontWeight: 600 }}>
                          ₱{Number(row.total_amount_due || 0).toFixed(2)}
                        </td>
                        <td data-label="Created" style={{ padding: "11px 16px", color: "#6b7280", whiteSpace: "nowrap" }}>
                          {formatMilitaryDateTime(row.created_at)}
                        </td>
                        <td data-label="Approval" style={{ padding: "11px 16px" }}>
                          <span className={`badge ${status.className}`}>{status.text}</span>
                        </td>
                        <td data-label="Status" style={{ padding: "11px 16px" }}>
                          <PaymentStatusBadge status={row.payment_status} />
                        </td>
                      </tr>
                      {expanded && (
                        <tr style={{ borderBottom: "1px solid #ddd6fe", background: "#fff" }}>
                          <td colSpan={9} style={{ padding: "16px 24px" }}>
                            {row.payment_status === "cancelled" && (
                              <div className="alert alert-danger py-2 px-3 mb-3" style={{ fontSize: "0.85rem" }}>
                                <strong>Cancelled</strong>
                                {row.payment_status_changed_by_name ? ` by ${row.payment_status_changed_by_name}` : ""}
                                {row.payment_status_changed_at ? ` on ${formatMilitaryDateTime(row.payment_status_changed_at)}` : ""}
                                <div className="mt-1">
                                  <strong>Reason:</strong>{" "}
                                  {row.payment_status_reason || <span className="text-muted">No reason recorded.</span>}
                                </div>
                              </div>
                            )}
                            <UrgentAttachmentLink
                              requestId={row.request_id}
                              attachmentName={row.attachment_name}
                              attachmentSize={row.attachment_size}
                              canReplace={canReplaceAttachment(row)}
                              onReplaced={() => void load()}
                            />
                            {loadingForm || !form ? (
                              <div className="p-3 text-muted">Loading...</div>
                            ) : editing ? (
                              <PaymentRequestEditForm
                                key={row.request_id}
                                requestId={row.request_id}
                                purpose={row.purpose ?? ""}
                                form={form}
                                onCancel={() => setEditing(false)}
                                onSaved={() => {
                                  setEditing(false);
                                  void load();
                                  void loadForm(row);
                                }}
                              />
                            ) : (
                              <PaymentRequestFormFields
                                key={row.request_id}
                                form={form}
                                requestSerial={row.serial}
                                saving={false}
                                detailsReadOnly
                                extraActions={
                                  canEditDetails(row) ? (
                                    <button className="btn btn-outline-primary" onClick={() => setEditing(true)}>
                                      <i className="bi bi-pencil-square me-1"></i>Edit Details
                                    </button>
                                  ) : undefined
                                }
                                onClose={() => {
                                  setOpenId(null);
                                  setForm(null);
                                }}
                                onSave={() => undefined}
                              />
                            )}
                            {onManagerReview && row.supervisor_status === "pending" && (
                              <div className="d-flex gap-2 mt-3">
                                <button className="btn btn-sm btn-success" onClick={() => void review(row.request_id, "approved")}>
                                  Approve
                                </button>
                                <button className="btn btn-sm btn-outline-danger" onClick={() => setDeclineTarget(row.request_id)}>
                                  Decline
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <DeleteReasonModal
        isOpen={declineTarget !== null}
        title="Decline Payment Request"
        onClose={() => setDeclineTarget(null)}
        onConfirm={(reason) => {
          if (declineTarget !== null) void review(declineTarget, "rejected", reason);
          setDeclineTarget(null);
        }}
      />
    </>
  );
};

export default PaymentRequestsPanel;
