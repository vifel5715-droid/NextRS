"use server";

import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { PaymentRequestForm, SubmittedPaymentRequest } from "@/types";
import { runAction, type ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { requireDepartmentAccess, requirePermission, requireRole } from "@/lib/permissions";
import {
  asRecord,
  assertId,
  moneyString,
  optionalIsoDate,
  optionalString,
  requiredString,
} from "@/lib/validation";
import { getDb } from "@/lib/db";
import { lockSerialSequence, nextSerial } from "@/server/services/serial-numbers";
import { isPaymentStatus } from "@/constants/payment-status";
import { paymentRequestForms, paymentRequestStatusHistory, urgentRequestItems, urgentRequests } from "@/db/schema";
import {
  listSubmittedPaymentRequests,
  readPaymentRequestForm,
  savePaymentRequestForm,
  submitPaymentRequestForm,
} from "@/server/services/payment-request-forms";
import { publishRequestChanged } from "@/lib/realtime";
import { getPhtYear } from "@/lib/utils/timezone";

// A repeat of the exact same submission inside this window is treated as an
// accidental double submit rather than a second request.
const DUPLICATE_WINDOW_MS = 30_000;
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

interface UrgentItemInput {
  item_description: string;
  quantity: number | null;
  uom: string | null;
  amount: string | null;
}

function parseUrgentItems(value: unknown): UrgentItemInput[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Enter at least one item.");
  if (value.length > 100) throw new Error("An urgent request can have at most 100 items.");
  return value.map((entry, index) => {
    const item = asRecord(entry, `item #${index + 1}`);
    const label = `Item #${index + 1}`;
    const description = requiredString(item, "item_description", 1000, `${label} description`);
    // Quantity is optional (e.g. a payment for a service or a lump sum).
    const quantity = item.quantity == null || item.quantity === "" ? null : item.quantity;
    if (quantity !== null && (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999_999)) {
      throw new Error(`${label}: quantity must be a whole number between 1 and 999,999.`);
    }
    const uom = optionalString(item, "uom", 20, `${label} UoM`);
    const amount =
      item.amount == null || item.amount === "" ? null : moneyString(item.amount, `${label} amount`, { allowZero: false });
    return { item_description: description.toUpperCase(), quantity, uom: uom ? uom.toUpperCase() : null, amount };
  });
}

async function loadUrgentRequest(id: number) {
  const [request] = await getDb().select().from(urgentRequests).where(eq(urgentRequests.id, id)).limit(1);
  if (!request) throw new Error("Urgent request not found.");
  return request;
}

/**
 * Creates an Urgent Request and its free-style items in one transaction, so
 * a header can never exist without its items. Serial "PAR-<year>-NNNNNN" (earlier requests keep their "URG-" serials),
 * allocated under an advisory lock (legacy "URG-00-<year>-" serials are
 * still counted so numbering continues from them).
 */
export async function createUrgentRequestAction(value: unknown): Promise<ActionResult<{ id: number; serial: string }>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["create_request"]);
    // A payment request with a supporting PDF arrives as FormData
    // (payload = the JSON fields, attachment = the file).
    let attachment: { name: string; data: Buffer } | null = null;
    let rawInput: unknown = value;
    if (value instanceof FormData) {
      const payload = value.get("payload");
      if (typeof payload !== "string") throw new Error("Invalid request.");
      try {
        rawInput = JSON.parse(payload);
      } catch {
        throw new Error("Invalid request.");
      }
      const entry = value.get("attachment");
      if (entry !== null) {
        if (!(entry instanceof File) || entry.size === 0) throw new Error("The PDF attachment is invalid.");
        if (entry.size > MAX_ATTACHMENT_BYTES) throw new Error("PDF attachments cannot exceed 10 MB.");
        if (entry.type !== "application/pdf" || !entry.name.toLowerCase().endsWith(".pdf")) {
          throw new Error("Only PDF attachments are allowed.");
        }
        const bytes = Buffer.from(await entry.arrayBuffer());
        if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new Error("The attachment is not a valid PDF file.");
        }
        attachment = { name: entry.name.replace(/[\/]/g, "_").slice(0, 255), data: bytes };
      }
    }
    const input = asRecord(rawInput);
    const department = requiredString(input, "department", 100).toUpperCase();
    if (department !== user.department.trim().toUpperCase() && !["admin", "secretary"].includes(user.roleKey)) {
      throw new Error("You can only create requests for your department.");
    }
    const requestedBy = optionalString(input, "requested_by", 200) || user.name;
    const purpose = requiredString(input, "purpose", 2000).toUpperCase();
    const remarks = optionalString(input, "remarks", 5000);
    const dateNeeded = optionalIsoDate(input.date_needed, "Date Needed") ?? null;
    const items = parseUrgentItems(input.items);
    // "Create Payment Request" sends is_payment_request; every item must then be priced.
    const isPaymentRequest = input.is_payment_request === true;
    if (isPaymentRequest && items.some((item) => !item.amount)) {
      throw new Error("Enter an amount for every item of a payment request.");
    }
    // The F-ACC-003 form carries this date, so a payment request must have one.
    if (isPaymentRequest && !dateNeeded) throw new Error("Date Needed is required for a payment request.");

    // F-ACC-003 header fields typed on the Create Payment Request form.
    const payee = isPaymentRequest ? optionalString(input, "payee", 200) : undefined;
    if (isPaymentRequest && !payee) throw new Error("Payee is required for a payment request.");
    const formNote = isPaymentRequest ? optionalString(input, "note", 1000) : undefined;

    const db = getDb();
    const now = new Date();
    const year = getPhtYear(now);
    const created = await db.transaction(async (tx) => {
      await lockSerialSequence(tx, `urgent-request-serial-${year}`);

      const recent = await tx
        .select({ id: urgentRequests.id, serial: urgentRequests.serial, purpose: urgentRequests.purpose })
        .from(urgentRequests)
        .where(
          and(
            eq(urgentRequests.created_by, user.id),
            eq(urgentRequests.purpose, purpose),
            gte(urgentRequests.created_at, new Date(now.getTime() - DUPLICATE_WINDOW_MS).toISOString())
          )
        )
        .orderBy(desc(urgentRequests.created_at))
        .limit(1);
      if (recent[0]) {
        throw new Error(`This urgent request was already submitted as ${recent[0].serial}.`);
      }

      const serials = await tx
        .select({ serial: urgentRequests.serial })
        .from(urgentRequests)
        .where(
          sql`${urgentRequests.serial} LIKE ${`PAR-${year}-%`} OR ${urgentRequests.serial} LIKE ${`URG-${year}-%`} OR ${urgentRequests.serial} LIKE ${`URG-00-${year}-%`}`
        );
      // Earlier URG-<year>- and legacy URG-00-<year>- serials share the
      // numbering, so they are read too and the sequence carries on from them.
      const serial = nextSerial(`PAR-${year}-`, serials.map((row) => row.serial));

      const [request] = await tx
        .insert(urgentRequests)
        .values({
          serial,
          department,
          created_by: user.id,
          requested_by: requestedBy,
          purpose,
          remarks: remarks ? remarks.toUpperCase() : null,
          date_needed: dateNeeded,
          supervisor_status: "pending",
          stockroom_status: "pending",
          is_payment_request: isPaymentRequest,
          attachment_name: attachment?.name ?? null,
          attachment_data: attachment?.data ?? null,
          attachment_size: attachment?.data.length ?? null,
          created_at: now.toISOString(),
        })
        .returning({ id: urgentRequests.id, serial: urgentRequests.serial });
      if (!request) throw new Error("Failed to create the urgent request.");

      await tx.insert(urgentRequestItems).values(
        items.map((item) => ({
          request_id: request.id,
          item_description: item.item_description,
          quantity: item.quantity,
          uom: item.uom,
          // Stockroom classifies Inventoriable during its review.
          is_inventoriable: false,
          // A Payment Request submission prices each item up front, so it
          // arrives already routed instead of waiting on Purchaser's call.
          purchasing_transaction: item.amount ? "payment_request" : null,
          amount: item.amount,
          created_at: now.toISOString(),
        }))
      );
      if (payee || formNote) {
        await tx.insert(paymentRequestForms).values({
          urgent_request_id: request.id,
          payee: payee ? payee.toUpperCase() : null,
          note: formNote ?? null,
          created_by: user.id,
          created_at: now.toISOString(),
          updated_at: now.toISOString(),
        });
      }
      return request;
    });

    await publishRequestChanged({ type: "urgent", action: "created", id: created.id, department });
    return created;
  });
}

function parseDecision(value: unknown): { decision: "approved" | "rejected"; comment: string | null } {
  const input = asRecord(value);
  if (input.decision !== "approved" && input.decision !== "rejected") throw new Error("Invalid review decision.");
  const comment = optionalString(input, "rejection_comment", 500, "decline reason") ?? "";
  if (input.decision === "rejected" && !comment) throw new Error("A reason is required to decline a request.");
  return { decision: input.decision, comment: input.decision === "rejected" ? comment.toUpperCase() : null };
}

/** Stockroom (Custodian) review — only after Supervisor/Manager approval. */
export async function reviewUrgentAsStockroomAction(id: number, value: unknown): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["department_requests", "urgent_items"]);
    requireRole(user, ["custodian", "admin", "director", "operations_manager"]);
    assertId(id, "request ID");
    const { decision, comment } = parseDecision(value);

    const request = await getDb().transaction(async (tx) => {
      const [existing] = await tx.select().from(urgentRequests).where(eq(urgentRequests.id, id)).for("update");
      if (!existing) throw new Error("Urgent request not found.");
      if (existing.supervisor_status !== "approved") {
        throw new Error("Awaiting Supervisor/Manager approval before Stockroom can review this request.");
      }
      if (existing.stockroom_status !== "pending") throw new Error("This request has already been reviewed.");
      await tx
        .update(urgentRequests)
        .set({
          stockroom_status: decision,
          stockroom_approved_by: user.id,
          stockroom_approved_at: new Date().toISOString(),
          rejection_comment: comment,
        })
        .where(eq(urgentRequests.id, id));
      return existing;
    });
    await publishRequestChanged({ type: "urgent", action: "updated", id, department: request.department });
  });
}

async function loadUrgentItem(requestId: number, itemId: number) {
  const [item] = await getDb()
    .select()
    .from(urgentRequestItems)
    .where(and(eq(urgentRequestItems.id, itemId), eq(urgentRequestItems.request_id, requestId)))
    .limit(1);
  if (!item) throw new Error("Urgent request item not found.");
  return item;
}

/** Purchaser routes one item: Purchase Order, or Payment Request with an amount. */
export async function setUrgentItemTransactionAction(
  requestId: number,
  itemId: number,
  value: unknown
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["purchaser_dashboard"]);
    assertId(requestId, "request ID");
    assertId(itemId, "item ID");
    const input = asRecord(value);
    const transaction = input.purchasing_transaction;
    if (transaction !== "purchase_order" && transaction !== "payment_request") {
      throw new Error("Choose Purchase Order or Payment Request.");
    }
    let amount: string | null = null;
    if (transaction === "payment_request") {
      if (input.amount === undefined || input.amount === null || input.amount === "") {
        throw new Error("Amount is required for a Payment Request item.");
      }
      amount = moneyString(input.amount, "Amount");
    }

    const request = await loadUrgentRequest(requestId);
    if (request.stockroom_status !== "approved" && request.stockroom_status !== "not_required") {
      throw new Error("Only Stockroom-approved requests can be routed by Purchasing.");
    }
    await loadUrgentItem(requestId, itemId);
    await getDb()
      .update(urgentRequestItems)
      .set({ purchasing_transaction: transaction, amount })
      .where(eq(urgentRequestItems.id, itemId));
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department: request.department });
  });
}

/** Requesting department self-attests delivery of a Not Inventoriable item. */
export async function setUrgentItemDeliveryStatusAction(
  requestId: number,
  itemId: number,
  value: unknown
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["create_request"]);
    assertId(requestId, "request ID");
    assertId(itemId, "item ID");
    const input = asRecord(value);
    const status = input.delivery_status;
    if (status !== "pending" && status !== "delivered" && status !== "partial_delivered") {
      throw new Error("Invalid delivery status.");
    }
    const quantityDelivered = input.quantity_delivered;
    if (
      status !== "pending" &&
      (typeof quantityDelivered !== "number" || !Number.isSafeInteger(quantityDelivered) || quantityDelivered < 0)
    ) {
      throw new Error("Quantity delivered is required once the item is marked delivered or partially delivered.");
    }

    const request = await loadUrgentRequest(requestId);
    requireDepartmentAccess(user, request.department);
    const item = await loadUrgentItem(requestId, itemId);
    if (item.is_inventoriable) throw new Error("Only Not Inventoriable items track delivery here.");
    if (status !== "pending" && item.quantity !== null && (quantityDelivered as number) > item.quantity) {
      throw new Error("Quantity delivered can't exceed the requested quantity.");
    }

    await getDb()
      .update(urgentRequestItems)
      .set({
        delivery_status: status,
        quantity_delivered: status === "pending" ? null : (quantityDelivered as number),
        delivered_by: status === "pending" ? null : user.id,
        delivered_at: status === "pending" ? null : new Date().toISOString(),
      })
      .where(eq(urgentRequestItems.id, itemId));
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department: request.department });
  });
}

/** Stockroom's Inventoriable classification — only during/after its review. */
export async function setUrgentItemInventoriableAction(
  requestId: number,
  itemId: number,
  value: unknown
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["department_requests", "urgent_items"]);
    requireRole(user, ["custodian", "admin", "director", "operations_manager"]);
    assertId(requestId, "request ID");
    assertId(itemId, "item ID");
    const input = asRecord(value);
    if (typeof input.is_inventoriable !== "boolean") throw new Error("Invalid Inventoriable value.");

    const request = await loadUrgentRequest(requestId);
    if (request.supervisor_status !== "approved") {
      throw new Error("Awaiting Supervisor/Manager approval before Stockroom can classify items.");
    }
    if (request.stockroom_status === "rejected") throw new Error("This request was declined by Stockroom.");
    await loadUrgentItem(requestId, itemId);
    await getDb()
      .update(urgentRequestItems)
      .set({ is_inventoriable: input.is_inventoriable })
      .where(eq(urgentRequestItems.id, itemId));
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department: request.department });
  });
}

/** "New Item List" — the Item Catalog entry an Inventoriable item was registered as. */
export async function setUrgentItemCatalogLinkAction(
  requestId: number,
  itemId: number,
  value: unknown
): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["new_item_list"]);
    assertId(requestId, "request ID");
    assertId(itemId, "item ID");
    const name = optionalString(asRecord(value), "catalog_item_name", 255, "Item Catalog name");

    const request = await loadUrgentRequest(requestId);
    await loadUrgentItem(requestId, itemId);
    await getDb()
      .update(urgentRequestItems)
      .set({ catalog_item_name: name ? name.toUpperCase() : null })
      .where(eq(urgentRequestItems.id, itemId));
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department: request.department });
  });
}

const FORM_VIEW_PERMISSIONS = ["create_request", "urgent_items", "supervisor_dashboard", "purchaser_dashboard", "submitted_payment_requests", "ap_officer_dashboard", "ap_officer_view"];
const FORM_EDIT_PERMISSIONS = ["purchaser_dashboard", "ap_officer_dashboard"];

export async function getUrgentPaymentRequestFormAction(requestId: number): Promise<ActionResult<PaymentRequestForm>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, FORM_VIEW_PERMISSIONS);
    assertId(requestId, "request ID");
    return (await readPaymentRequestForm("urgent", requestId, user)) as PaymentRequestForm;
  });
}

export async function saveUrgentPaymentRequestFormAction(
  requestId: number,
  value: unknown
): Promise<ActionResult<PaymentRequestForm>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, FORM_EDIT_PERMISSIONS);
    assertId(requestId, "request ID");
    const { department } = await savePaymentRequestForm("urgent", requestId, value, user);
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department });
    return (await readPaymentRequestForm("urgent", requestId, user)) as PaymentRequestForm;
  });
}

export async function submitUrgentPaymentRequestFormAction(requestId: number): Promise<ActionResult<PaymentRequestForm>> {
  return runAction(async () => {
    const user = await requireUser();
    // Purchaser submits forms from Stockroom-cleared requests; AP Officer submits
    // the ones that come straight from the Manager (is_payment_request).
    requirePermission(user, ["purchaser_dashboard", "ap_officer_dashboard"]);
    assertId(requestId, "request ID");
    const { department } = await submitPaymentRequestForm("urgent", requestId, user);
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department });
    return (await readPaymentRequestForm("urgent", requestId, user)) as PaymentRequestForm;
  });
}

/**
 * Edit a payment request's details (payee, date needed, purpose, note and the
 * particulars) — only while the Manager has not reviewed it. Anyone in the
 * request's department with create_request (admin: any department).
 * The item lines are replaced as a whole.
 */
export async function updatePaymentRequestAction(requestId: number, value: unknown): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["create_request"]);
    assertId(requestId, "request ID");
    const input = asRecord(value);
    const payee = optionalString(input, "payee", 200);
    if (!payee) throw new Error("Payee is required for a payment request.");
    const purpose = requiredString(input, "purpose", 2000).toUpperCase();
    const dateNeeded = optionalIsoDate(input.date_needed, "Date Needed") ?? null;
    if (!dateNeeded) throw new Error("Date Needed is required for a payment request.");
    const note = optionalString(input, "note", 1000);
    const items = parseUrgentItems(input.items);
    if (items.some((item) => !item.amount)) throw new Error("Enter an amount for every item of a payment request.");

    const now = new Date().toISOString();
    const department = await getDb().transaction(async (tx) => {
      const [existing] = await tx.select({
        id: urgentRequests.id,
        department: urgentRequests.department,
        created_by: urgentRequests.created_by,
        requested_by: urgentRequests.requested_by,
        is_payment_request: urgentRequests.is_payment_request,
        supervisor_status: urgentRequests.supervisor_status,
      }).from(urgentRequests).where(eq(urgentRequests.id, requestId)).for("update");
      if (!existing || !existing.is_payment_request) throw new Error("Payment request not found.");
      // Anyone in the request's department (create_request) may edit it before Manager review.
      requireDepartmentAccess(user, existing.department);
      if (existing.supervisor_status !== "pending") {
        throw new Error("This request has already been reviewed by the Manager and can no longer be edited.");
      }

      await tx.update(urgentRequests).set({ purpose, date_needed: dateNeeded }).where(eq(urgentRequests.id, requestId));
      await tx.delete(urgentRequestItems).where(eq(urgentRequestItems.request_id, requestId));
      await tx.insert(urgentRequestItems).values(
        items.map((item) => ({
          request_id: requestId,
          item_description: item.item_description,
          quantity: item.quantity,
          uom: item.uom,
          is_inventoriable: false,
          purchasing_transaction: "payment_request",
          amount: item.amount,
          created_at: now,
        }))
      );
      const [form] = await tx.select().from(paymentRequestForms).where(eq(paymentRequestForms.urgent_request_id, requestId)).for("update");
      const formValues = { payee: payee.toUpperCase(), note: note ?? null, date_needed: null, total_amount_due: null, updated_at: now };
      if (form) {
        await tx.update(paymentRequestForms).set(formValues).where(eq(paymentRequestForms.urgent_request_id, requestId));
      } else {
        await tx.insert(paymentRequestForms).values({ urgent_request_id: requestId, ...formValues, created_by: user.id, created_at: now });
      }
      return existing.department;
    });
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department });
  });
}

/**
 * Add or replace the supporting PDF of a payment request — only while the
 * Manager has not approved it yet (a declined or approved request is locked,
 * so the document can't change after the sign-off). Allowed for anyone in the
 * request's department with create_request, and admin. The file
 * is fully validated before the row is touched, so a failed upload keeps the
 * existing document.
 */
export async function replaceUrgentAttachmentAction(
  formData: FormData
): Promise<ActionResult<{ attachment_name: string; attachment_size: number }>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["create_request"]);
    const id = assertId(Number(formData.get("id")), "request ID");
    const entry = formData.get("attachment");
    if (!(entry instanceof File) || entry.size === 0) throw new Error("Choose a PDF file to upload.");
    if (entry.size > MAX_ATTACHMENT_BYTES) throw new Error("PDF attachments cannot exceed 10 MB.");
    if (entry.type !== "application/pdf" || !entry.name.toLowerCase().endsWith(".pdf")) {
      throw new Error("Only PDF attachments are allowed.");
    }
    const data = Buffer.from(await entry.arrayBuffer());
    if (data.length < 5 || data.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("The attachment is not a valid PDF file.");
    }
    const name = entry.name.replace(/[\\/\x00-\x1F\x7F]/g, "_").slice(0, 255);

    const department = await getDb().transaction(async (tx) => {
      const [existing] = await tx.select({
        id: urgentRequests.id,
        department: urgentRequests.department,
        created_by: urgentRequests.created_by,
        requested_by: urgentRequests.requested_by,
        is_payment_request: urgentRequests.is_payment_request,
        supervisor_status: urgentRequests.supervisor_status,
      }).from(urgentRequests).where(eq(urgentRequests.id, id)).for("update");
      if (!existing || !existing.is_payment_request) throw new Error("Payment request not found.");
      requireDepartmentAccess(user, existing.department);
      if (existing.supervisor_status !== "pending") {
        throw new Error("This request has already been reviewed — its attachment can no longer be changed.");
      }
      await tx
        .update(urgentRequests)
        .set({ attachment_name: name, attachment_data: data, attachment_size: data.length })
        .where(eq(urgentRequests.id, id));
      return existing.department;
    });
    await publishRequestChanged({ type: "urgent", action: "updated", id, department });
    return { attachment_name: name, attachment_size: data.length };
  });
}

/**
 * AP Officer only: set a payment request's processing status (Pending /
 * Received / Cancelled). Works on payment requests the Manager has approved,
 * records who changed it and when, and keeps a history row. It never touches
 * the approval stages.
 */
export async function setPaymentRequestStatusAction(requestId: number, value: unknown): Promise<ActionResult<void>> {
  return runAction(async () => {
    const user = await requireUser();
    requireRole(user, ["ap_officer"]);
    requirePermission(user, ["ap_officer_dashboard"]);
    assertId(requestId, "request ID");
    const input = asRecord(value);
    if (!isPaymentStatus(input.status)) throw new Error("Invalid payment status.");
    const status = input.status;
    // Cancelling needs a reason; any other status clears it.
    const reason = status === "cancelled" ? (optionalString(input, "reason", 500, "cancellation reason") ?? "").trim() : "";
    if (status === "cancelled" && !reason) throw new Error("A reason is required to cancel a payment request.");

    const department = await getDb().transaction(async (tx) => {
      const [existing] = await tx.select().from(urgentRequests).where(eq(urgentRequests.id, requestId)).for("update");
      if (!existing || !existing.is_payment_request) throw new Error("Payment request not found.");
      if (existing.supervisor_status !== "approved") {
        throw new Error("The Manager must approve this payment request before its status can be changed.");
      }
      // Re-submitting "cancelled" is only allowed to add a reason to a cancellation that has none.
      const addingMissingReason = status === "cancelled" && existing.payment_status === "cancelled" && !existing.payment_status_reason;
      if (existing.payment_status === status && !addingMissingReason) throw new Error("The request already has this status.");
      const now = new Date().toISOString();
      await tx
        .update(urgentRequests)
        .set({
          payment_status: status,
          payment_status_changed_by: user.id,
          payment_status_changed_at: now,
          payment_status_reason: reason ? reason.toUpperCase() : null,
        })
        .where(eq(urgentRequests.id, requestId));
      await tx.insert(paymentRequestStatusHistory).values({
        urgent_request_id: requestId,
        previous_status: existing.payment_status,
        new_status: status,
        reason: reason ? reason.toUpperCase() : null,
        changed_by: user.id,
        changed_at: now,
      });
      return existing.department;
    });
    await publishRequestChanged({ type: "urgent", action: "updated", id: requestId, department });
  });
}

/** Every payment request the user may see, at any stage — Staff/Manager Approval, Pending and Completed pages. */
export async function getPaymentRequestRowsAction(): Promise<ActionResult<SubmittedPaymentRequest[]>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, FORM_VIEW_PERMISSIONS);
    return listSubmittedPaymentRequests("urgent", user, "all");
  });
}

export async function getSubmittedUrgentPaymentRequestsAction(): Promise<ActionResult<SubmittedPaymentRequest[]>> {
  return runAction(async () => {
    const user = await requireUser();
    requirePermission(user, ["submitted_payment_requests", "ap_officer_view"]);
    return listSubmittedPaymentRequests("urgent", user);
  });
}
