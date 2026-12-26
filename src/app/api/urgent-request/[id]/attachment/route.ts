import { eq } from "drizzle-orm";
import { attachmentError, attachmentResponse } from "@/server/services/attachment-response";
import { getCurrentUser } from "@/lib/session";
import { getDb } from "@/lib/db";
import { isUnscopedRole } from "@/lib/permissions";
import { urgentRequests } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Everyone who can see a payment request somewhere in the app.
const VIEW_PERMISSIONS = [
  "create_request",
  "urgent_items",
  "supervisor_dashboard",
  "purchaser_dashboard",
  "submitted_payment_requests",
  "ap_officer_dashboard",
  "ap_officer_view",
];

async function handle(request: Request, params: Promise<{ id: string }>, headOnly: boolean): Promise<Response> {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return attachmentError("Invalid request ID.", 400);

  const user = await getCurrentUser();
  if (!user) return attachmentError("Your session has expired. Please log in again.", 401);
  if (!VIEW_PERMISSIONS.some((permission) => user.permissions.includes(permission))) {
    return attachmentError("Permission denied.", 403);
  }

  const [row] = await getDb()
    .select({
      department: urgentRequests.department,
      attachment_name: urgentRequests.attachment_name,
      attachment_data: urgentRequests.attachment_data,
    })
    .from(urgentRequests)
    .where(eq(urgentRequests.id, id))
    .limit(1);
  if (!row) return attachmentError("This request has no attachment.", 404);

  // Department-scoped roles only open their own department's attachments.
  if (
    !isUnscopedRole(user.role.trim().toLowerCase()) &&
    !user.permissions.includes("ap_officer_view") &&
    row.department.trim().toUpperCase() !== user.department.trim().toUpperCase()
  ) {
    return attachmentError("You do not have access to this request's attachment.", 403);
  }
  if (!row.attachment_data || !row.attachment_name) {
    return attachmentError("This request has no attachment.", 404);
  }
  return attachmentResponse(request, { name: row.attachment_name, data: row.attachment_data }, headOnly);
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, params, false);
}

export async function HEAD(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(request, params, true);
}
