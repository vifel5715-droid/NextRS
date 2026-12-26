import React, { useState } from "react";
import { UOM_OPTIONS } from "@/constants/uom";
import { urgentRequestAPI } from "@/lib/api";
import { getErrorMessage } from "@/lib/utils/errorMessage";
import type { PaymentRequestForm } from "@/types";

interface EditableItem {
  item_description: string;
  quantity: string;
  uom: string;
  amount: string;
}

/**
 * Requester's edit form for a payment request the Manager has not reviewed
 * yet: payee, date needed, purpose, particulars and note. The server enforces
 * the same rules (owner / department Secretary-Supervisor-Manager / admin,
 * request still pending Manager review).
 */
const PaymentRequestEditForm: React.FC<{
  requestId: number;
  purpose: string;
  form: PaymentRequestForm;
  onSaved: () => void;
  onCancel: () => void;
}> = ({ requestId, purpose: initialPurpose, form, onSaved, onCancel }) => {
  const [payee, setPayee] = useState(form.payee ?? "");
  const [dateNeeded, setDateNeeded] = useState(form.date_needed ?? "");
  const [purpose, setPurpose] = useState(initialPurpose);
  const [note, setNote] = useState(form.note ?? "");
  const [items, setItems] = useState<EditableItem[]>(
    form.particulars.length > 0
      ? form.particulars.map((line) => ({
          item_description: line.description,
          quantity: line.quantity == null ? "" : String(line.quantity),
          uom: line.uom ?? "",
          amount: line.amount ?? "",
        }))
      : [{ item_description: "", quantity: "", uom: "", amount: "" }]
  );
  const [saving, setSaving] = useState(false);

  const total = items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const update = (index: number, field: keyof EditableItem, value: string) =>
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, [field]: value } : item)));

  const save = async () => {
    if (!payee.trim()) return alert("Payee is required.");
    if (!dateNeeded) return alert("Date Needed is required.");
    if (!purpose.trim()) return alert("Purpose is required.");
    const filled = items.filter((item) => item.item_description.trim());
    if (filled.length === 0) return alert("Enter at least one item.");
    if (filled.some((item) => !(Number(item.amount) > 0))) return alert("Enter an amount greater than zero for every item.");
    setSaving(true);
    try {
      await urgentRequestAPI.updatePaymentRequest(requestId, {
        payee: payee.trim(),
        purpose: purpose.trim(),
        date_needed: dateNeeded,
        note: note.trim() || undefined,
        items: filled.map((item) => ({
          item_description: item.item_description.trim(),
          quantity: item.quantity ? Number(item.quantity) : undefined,
          uom: item.uom || undefined,
          amount: item.amount,
        })),
      });
      onSaved();
    } catch (error: unknown) {
      alert("Error saving payment request: " + getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="alert alert-info py-2 px-3 mb-3" style={{ fontSize: "0.85rem" }}>
        You can edit this request until the Manager reviews it.
      </div>
      <div className="row g-3 mb-3">
        <div className="col-6">
          <label className="form-label">Payee</label>
          <input className="form-control text-uppercase" value={payee} maxLength={200} onChange={(e) => setPayee(e.target.value)} />
        </div>
        <div className="col-6">
          <label className="form-label">Date Needed</label>
          <input type="date" className="form-control" value={dateNeeded} onChange={(e) => setDateNeeded(e.target.value)} />
        </div>
      </div>
      <div className="mb-3">
        <label className="form-label">Purpose</label>
        <textarea className="form-control text-uppercase" rows={2} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
      </div>

      <label className="form-label fw-semibold">Particulars</label>
      <table className="table table-sm table-bordered align-middle mb-2">
        <thead>
          <tr>
            <th>Particulars</th>
            <th style={{ width: "90px" }}>Qty</th>
            <th style={{ width: "130px" }}>UoM</th>
            <th style={{ width: "150px" }} className="text-end">Amount</th>
            <th style={{ width: "44px" }}></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={index}>
              <td>
                <input className="form-control form-control-sm text-uppercase" value={item.item_description} onChange={(e) => update(index, "item_description", e.target.value)} />
              </td>
              <td>
                <input type="number" min={1} className="form-control form-control-sm" value={item.quantity} onChange={(e) => update(index, "quantity", e.target.value)} />
              </td>
              <td>
                <select className="form-select form-select-sm text-uppercase" value={item.uom} onChange={(e) => update(index, "uom", e.target.value)}>
                  <option value=""></option>
                  {UOM_OPTIONS.map((uom) => (
                    <option key={uom} value={uom}>{uom}</option>
                  ))}
                </select>
              </td>
              <td>
                <input type="number" min="0.01" step="0.01" className="form-control form-control-sm text-end" value={item.amount} onChange={(e) => update(index, "amount", e.target.value)} />
              </td>
              <td>
                <button type="button" className="btn btn-sm btn-outline-danger" disabled={items.length === 1} onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}>
                  <i className="bi bi-trash"></i>
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className="text-end fw-bold" colSpan={3}>Total Amount Due:</td>
            <td className="text-end fw-bold">₱{total.toFixed(2)}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
      <button type="button" className="btn btn-sm btn-outline-secondary mb-3" onClick={() => setItems((prev) => [...prev, { item_description: "", quantity: "", uom: "", amount: "" }])}>
        <i className="bi bi-plus-lg me-1"></i>Add Item
      </button>

      <div className="mb-3">
        <label className="form-label">Note</label>
        <textarea className="form-control" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <div className="d-flex justify-content-end gap-2">
        <button className="btn btn-secondary" disabled={saving} onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving..." : "Save Changes"}
        </button>
      </div>
    </div>
  );
};

export default PaymentRequestEditForm;
