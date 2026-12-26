/**
 * Read-only access to the AP Officer module for Accounting Supervisors and
 * Managers.
 *
 * It is a derived permission key, never stored on a role: a user gets
 * "ap_officer_view" when they are a Supervisor or Manager of the Accounting
 * department and have no AP Officer grant of their own. It only unlocks the
 * READ side of the AP Officer pages (lists, forms, attachments). Every
 * mutation — status changes, Received By, saving or submitting a form,
 * approving or closing a reimbursement — keeps requiring the existing AP
 * Officer permission/role, so it is not granted by this key.
 */
export const AP_OFFICER_VIEW = "ap_officer_view";

const ACCOUNTING_DEPARTMENTS = ["ACCTG", "ACCOUNTING"];
const VIEWER_ROLES = ["supervisor", "manager"];

export function isAccountingSupervisorOrManager(role: string, department: string): boolean {
  return (
    VIEWER_ROLES.includes(role.trim().toLowerCase()) &&
    ACCOUNTING_DEPARTMENTS.includes(department.trim().toUpperCase())
  );
}

/** The permission keys to add on top of the role's own grants. */
export function derivedPermissions(role: string, department: string, granted: readonly string[]): string[] {
  if (granted.includes("ap_officer_dashboard")) return [];
  return isAccountingSupervisorOrManager(role, department) ? [AP_OFFICER_VIEW] : [];
}
