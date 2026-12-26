import React, { Fragment, useMemo, useState } from "react";
import { useAuth } from "@/components/providers/AuthProvider";
import Layout from "@/components/layout/Layout";
import ListToolbar from "@/components/tables/ListToolbar";
import DateRangeFilter from "@/components/forms/DateRangeFilter";
import { useDateRangeContext } from "@/components/providers/DateRangeProvider";
import { filterByDateRange } from "@/lib/utils/dateRange";
import { exportToExcel } from "@/lib/utils/exportExcel";
import { formatMilitaryDateTime } from "@/lib/utils/format";
import { getErrorMessage } from "@/lib/utils/errorMessage";
import { useSubmittedPaymentRequests } from "@/features/purchase-requests/hooks/useSubmittedPaymentRequests";
import PaymentStatusBadge from "@/features/purchase-requests/components/PaymentStatusBadge";
import { PAYMENT_STATUSES, PAYMENT_STATUS_LABELS, type PaymentStatus } from "@/constants/payment-status";
import UrgentAttachmentLink from "@/features/requests/components/UrgentAttachmentLink";
import PaymentRequestFormFields, { type FormFields } from "@/features/requests/components/PaymentRequestFormFields";
import { urgentRequestAPI, itemRequestAPI } from "@/lib/api";
import type { PaymentRequestForm, ItemPaymentRequestForm, SubmittedPaymentRequest } from "@/types";

const SOURCE_LABELS: Record<SubmittedPaymentRequest["source"], string> = {
  urgent: "Urgent Request",
  item: "Item Request (IRS)",
};

/**
 * "Submitted Payment Request" — every F-ACC-003 Payment Request Form the
 * Purchaser (or, for the IRS workflow, Custodian) has submitted, from both
 * sources (see useSubmittedPaymentRequests.ts). Purchaser sees this
 * read-only from here on; AP Officer (and Operations Manager/admin, via the
 * same ap_officer_dashboard Edit grant) can still open a row and edit it —
 * see PaymentRequestFormFields.tsx's canEditAfterSubmit.
 */
const SubmittedPaymentRequestsPage: React.FC = () => {
  const { user } = useAuth();
  const hasPermission = (key: string) => user?.permissions.includes(key) ?? false;
  const canEdit = hasPermission("ap_officer_dashboard");
  // AP Officer sees every request detail read-only (Received By aside).
  const isApOfficer = user?.role?.toLowerCase().trim() === "ap_officer";

  const { requests, loading, reload } = useSubmittedPaymentRequests();
  const { startDate, endDate } = useDateRangeContext();
  const [searchQuery, setSearchQuery] = useState("");

  // "For Approval" = Manager-approved, waiting for AP Officer to complete and
  // submit the form; "Submitted" = the form is done (read-only).
  const [tab, setTab] = useState<"approval" | "submitted">(canEdit ? "approval" : "submitted");

  const requestsInRange = useMemo(
    // Rows still waiting on AP Officer have no submission time yet — date them by creation.
    () => filterByDateRange(requests.map((row) => ({ ...row, listed_at: row.submitted_at ?? row.created_at })), startDate, endDate, "listed_at"),
    [requests, startDate, endDate]
  );

  const forApprovalCount = requestsInRange.filter((row) => !row.submitted).length;
  const submittedCount = requestsInRange.length - forApprovalCount;
  const tabRows = useMemo(
    () => requestsInRange.filter((row) => (tab === "approval" ? !row.submitted : row.submitted)),
    [requestsInRange, tab]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tabRows;
    return tabRows.filter((row) =>
      row.serial.toLowerCase().includes(q) ||
      (row.department || "").toLowerCase().includes(q) ||
      (row.payee || "").toLowerCase().includes(q) ||
      (row.submitted_by_name || "").toLowerCase().includes(q)
    );
  }, [tabRows, searchQuery]);

  const handleExport = () =>
    exportToExcel(
      "submitted-payment-requests",
      [
        { key: "source_label", label: "Type" },
        { key: "serial", label: "Serial" },
        { key: "department", label: "Department" },
        { key: "payee", label: "Payee" },
        { key: "total_amount_due", label: "Total Amount" },
        { key: "submitted_by_name", label: "Submitted By" },
        { key: "submitted_at", label: "Submitted At" },
        { key: "payment_status", label: "Status" },
      ],
      filteredRequests.map((row) => ({
        source_label: SOURCE_LABELS[row.source],
        serial: row.serial,
        department: row.department || "",
        payee: row.payee || "",
        total_amount_due: row.total_amount_due ? Number(row.total_amount_due).toFixed(2) : "0.00",
        submitted_by_name: row.submitted_by_name || "",
        submitted_at: row.submitted_at ? formatMilitaryDateTime(row.submitted_at) : "",
        payment_status: row.source === "urgent" ? PAYMENT_STATUS_LABELS[(row.payment_status ?? "pending") as PaymentStatus] ?? "Pending" : "",
      }))
    );

  // Payment Request Form modal — loads the real form (with its Particulars
  // table) for whichever row was clicked, keyed by source since the two
  // workflows are separate API resources (see shared/types's
  // PaymentRequestForm/ItemPaymentRequestForm).
  const [openRow, setOpenRow] = useState<SubmittedPaymentRequest | null>(null);
  const [form, setForm] = useState<PaymentRequestForm | ItemPaymentRequestForm | null>(null);
  const [loadingForm, setLoadingForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Click a row to drop its form down; click again (or Close) to fold it up.
  const toggleRow = (row: SubmittedPaymentRequest) => {
    if (openRow && openRow.source === row.source && openRow.request_id === row.request_id) {
      closeForm();
      return;
    }
    void openForm(row);
  };

  const openForm = async (row: SubmittedPaymentRequest) => {
    setOpenRow(row);
    setForm(null);
    setLoadingForm(true);
    try {
      const res = row.source === "urgent"
        ? await urgentRequestAPI.getPaymentRequestForm(row.request_id)
        : await itemRequestAPI.getPaymentRequestForm(row.request_id);
      setForm(res.data);
    } catch (error: unknown) {
      alert("Error loading Payment Request Form: " + getErrorMessage(error));
      setOpenRow(null);
    } finally {
      setLoadingForm(false);
    }
  };

  const closeForm = () => {
    setOpenRow(null);
    setForm(null);
  };

  const saveForm = async (fields: FormFields) => {
    if (!openRow) return;
    setSaving(true);
    try {
      const data = { ...fields, total_amount_due: fields.total_amount_due !== "" ? Number(fields.total_amount_due) : undefined };
      const res = openRow.source === "urgent"
        ? await urgentRequestAPI.savePaymentRequestForm(openRow.request_id, data)
        : await itemRequestAPI.savePaymentRequestForm(openRow.request_id, data);
      setForm(res.data);
      void reload();
    } catch (error: unknown) {
      alert("Error saving Payment Request Form: " + getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  // AP Officer sets the payment status (Pending / Received / Cancelled).
  const [statusSavingId, setStatusSavingId] = useState<number | null>(null);
  const changeStatus = async (row: SubmittedPaymentRequest, next: string) => {
    if (next === (row.payment_status ?? "pending")) return;
    const label = PAYMENT_STATUS_LABELS[next as PaymentStatus] ?? next;
    if (!window.confirm(`Change the status of ${row.serial} to "${label}"?`)) return;
    setStatusSavingId(row.request_id);
    try {
      await urgentRequestAPI.setPaymentRequestStatus(row.request_id, next);
      await reload();
    } catch (error: unknown) {
      alert("Error updating status: " + getErrorMessage(error));
    } finally {
      setStatusSavingId(null);
    }
  };

  // Manager-approved payment requests arrive here with the form not yet
  // submitted — AP Officer completes it and submits it from this modal.
  const submitForm = async () => {
    if (!openRow || openRow.source !== "urgent") return;
    setSubmitting(true);
    try {
      const res = await urgentRequestAPI.submitPaymentRequestForm(openRow.request_id);
      setForm(res.data);
      void reload();
    } catch (error: unknown) {
      alert("Error submitting Payment Request Form: " + getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="page-header">
        <h1 className="page-title">Approval Payment Request</h1>
        <p className="page-subtitle">
          {canEdit ? "Payment Request Forms — complete and submit the ones from the Manager; submitted forms are read-only except Received By." : "Every Payment Request Form you've submitted — read only from here on."}
        </p>
      </div>

      <div className="dash-tabs mb-4">
        <button className={`dash-tab ${tab === "approval" ? "active" : ""}`} onClick={() => setTab("approval")}>
          For Approval<span className="dash-tab-badge">{forApprovalCount}</span>
        </button>
        <button className={`dash-tab ${tab === "submitted" ? "active" : ""}`} onClick={() => setTab("submitted")}>
          Submitted<span className="dash-tab-badge">{submittedCount}</span>
        </button>
      </div>

      <ListToolbar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder="Search by Serial, Department, Payee, or Submitted By..."
        onExport={handleExport}
        exportDisabled={filteredRequests.length === 0}
      />
      <div className="mb-4">
        <DateRangeFilter />
      </div>

      <div style={{ border: "1px solid #c4b5fd", borderRadius: "10px", overflow: "hidden" }}>
        {loading ? (
          <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>Loading...</div>
        ) : tabRows.length === 0 ? (
          <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>
            <i className="bi bi-file-earmark-text" style={{ fontSize: "2.5rem", display: "block", marginBottom: "12px" }}></i>
            <p style={{ margin: 0, fontSize: "0.95rem" }}>{tab === "approval" ? "No payment requests waiting for approval." : "No submitted Payment Request Forms yet."}</p>
          </div>
        ) : filteredRequests.length === 0 ? (
          <div style={{ padding: "48px", textAlign: "center", color: "#9ca3af" }}>
            <i className="bi bi-search" style={{ fontSize: "2.5rem", display: "block", marginBottom: "12px" }}></i>
            <p style={{ margin: 0, fontSize: "0.95rem" }}>No requests match your search and filters.</p>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="simple-list-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.88rem" }}>
              <thead>
                <tr style={{ background: "#ede9fe", borderBottom: "2px solid #c4b5fd" }}>
                  <th style={{ width: "36px" }}></th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Type</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Serial</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Department</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Payee</th>
                  <th style={{ padding: "12px 16px", textAlign: "right", color: "#5b21b6", fontWeight: 600 }}>Total Amount</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Submitted By</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Submitted At</th>
                  <th style={{ padding: "12px 16px", textAlign: "left", color: "#5b21b6", fontWeight: 600 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((row, i) => {
                  const expanded = openRow?.source === row.source && openRow?.request_id === row.request_id;
                  return (
                  <Fragment key={`${row.source}-${row.request_id}`}>
                  <tr
                    onClick={() => toggleRow(row)}
                    style={{ borderBottom: expanded ? "none" : "1px solid #ddd6fe", background: expanded ? "#ede9fe" : i % 2 === 0 ? "#faf5ff" : "#fff", cursor: "pointer" }}
                  >
                    <td style={{ padding: "11px 0 11px 14px", color: "#5b21b6" }}>
                      <i className={`bi bi-chevron-${expanded ? "down" : "right"}`}></i>
                    </td>
                    <td data-label="Type" style={{ padding: "11px 16px" }}>
                      <span
                        className="d-inline-flex align-items-center rounded-pill px-3 py-1 fw-semibold"
                        style={{
                          backgroundColor: row.source === "urgent" ? "#dbeafe" : "#fee2e2",
                          color: row.source === "urgent" ? "#1d4ed8" : "#991b1b",
                          fontSize: "0.75rem",
                        }}
                      >
                        {SOURCE_LABELS[row.source]}
                      </span>
                    </td>
                    <td data-label="Serial" style={{ padding: "11px 16px", fontFamily: "monospace", color: "#374151" }}>{row.serial}</td>
                    <td data-label="Department" style={{ padding: "11px 16px" }}>{row.department || "—"}</td>
                    <td data-label="Payee" style={{ padding: "11px 16px" }}>{row.payee || "—"}</td>
                    <td data-label="Total Amount" style={{ padding: "11px 16px", textAlign: "right", fontWeight: 600 }}>
                      ₱{Number(row.total_amount_due || 0).toFixed(2)}
                    </td>
                    <td data-label="Submitted By" style={{ padding: "11px 16px" }}>{row.submitted_by_name || "—"}</td>
                    <td data-label="Submitted At" style={{ padding: "11px 16px", color: "#6b7280", whiteSpace: "nowrap" }}>
                      {row.submitted_at ? (
                        formatMilitaryDateTime(row.submitted_at)
                      ) : (
                        <span className="badge bg-warning text-dark">For AP Officer</span>
                      )}
                    </td>
                    <td
                      data-label="Status"
                      style={{ padding: "11px 16px", whiteSpace: "nowrap" }}
                      onClick={(e) => e.stopPropagation()}
                      title={row.payment_status_changed_at ? `Changed${row.payment_status_changed_by_name ? ` by ${row.payment_status_changed_by_name}` : ""} on ${formatMilitaryDateTime(row.payment_status_changed_at)}` : undefined}
                    >
                      {row.source !== "urgent" ? (
                        "—"
                      ) : isApOfficer ? (
                        // AP Officer only (the server enforces it too); a confirmation precedes every change.
                        <select
                          className={`form-select form-select-sm fw-semibold ${row.payment_status === "received" ? "text-success" : row.payment_status === "cancelled" ? "text-danger" : "text-warning"}`}
                          style={{ minWidth: "130px" }}
                          value={row.payment_status ?? "pending"}
                          disabled={statusSavingId === row.request_id}
                          onChange={(e) => void changeStatus(row, e.target.value)}
                        >
                          {PAYMENT_STATUSES.map((status) => (
                            <option key={status} value={status}>{PAYMENT_STATUS_LABELS[status]}</option>
                          ))}
                        </select>
                      ) : (
                        <PaymentStatusBadge status={row.payment_status} />
                      )}
                    </td>
                  </tr>
                  {expanded && (
                    <tr style={{ borderBottom: "1px solid #ddd6fe", background: "#fff" }}>
                      <td colSpan={9} style={{ padding: "16px 24px" }}>
                        {row.source === "urgent" && (
                          <UrgentAttachmentLink requestId={row.request_id} attachmentName={row.attachment_name} attachmentSize={row.attachment_size} printButton />
                        )}
                        {loadingForm || !form ? (
                          <div className="p-3 text-muted">Loading...</div>
                        ) : (
                          <PaymentRequestFormFields
                            key={`${row.source}-${row.request_id}`}
                            form={form}
                            requestSerial={row.serial}
                            saving={saving}
                            submitting={submitting}
                            canEditReceivedBy={canEdit}
                            detailsReadOnly={isApOfficer}
                            onClose={closeForm}
                            onSave={saveForm}
                            onSubmit={canEdit && row.source === "urgent" ? submitForm : undefined}
                          />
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
    </Layout>
  );
};

export default SubmittedPaymentRequestsPage;
