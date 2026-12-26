import { AP_OFFICER_VIEW, derivedPermissions, isAccountingSupervisorOrManager } from "@/lib/ap-officer-access";

describe("AP Officer read-only access", () => {
  it.each([
    ["manager", "ACCTG"],
    ["Supervisor", "acctg"],
    ["manager", "Accounting"],
  ])("%s in %s gets the view permission", (role, department) => {
    expect(isAccountingSupervisorOrManager(role, department)).toBe(true);
    expect(derivedPermissions(role, department, ["overview"])).toEqual([AP_OFFICER_VIEW]);
  });

  it.each([
    ["staff", "ACCTG"],
    ["secretary", "ACCTG"],
    ["manager", "HR"],
    ["supervisor", "OPERATIONS"],
    ["ap_officer", "ACCTG"],
  ])("%s in %s does not", (role, department) => {
    expect(derivedPermissions(role, department, [])).toEqual([]);
  });

  it("is not added when the role already has the AP Officer grant", () => {
    expect(derivedPermissions("manager", "ACCTG", ["ap_officer_dashboard"])).toEqual([]);
  });
});
