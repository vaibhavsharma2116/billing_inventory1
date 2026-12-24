import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const ALLOWED_CALLER_ROLES = new Set([
  "super_admin",
  "manager",
  "business_manager",
  "asm",
  "ase",
  "bde",
  "hr",
  "office_manager",
]);

const PARTY_ROLES = new Set(["distributor", "csa", "depot"]);

export const getManagerScopeMeta = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: allRoles, error: rolesErr }, { data: allProfiles, error: profErr }, { data: allAssignments, error: asgErr }] =
      await Promise.all([
        supabaseAdmin.from("user_roles").select("user_id, role"),
        supabaseAdmin.from("profiles").select("id, designation, reports_to, distributor_id, csa_id"),
        supabaseAdmin.from("manager_assignments").select("manager_id, distributor_id, csa_id, member_id"),
      ]);

    if (rolesErr) throw new Error(rolesErr.message);
    if (profErr) throw new Error(profErr.message);
    if (asgErr) throw new Error(asgErr.message);

    const rolesList = (allRoles ?? []) as { user_id: string; role: string }[];
    const callerRoles = rolesList.filter((r) => r.user_id === context.userId).map((r) => r.role);
    if (!callerRoles.some((r) => ALLOWED_CALLER_ROLES.has(r))) {
      throw new Error("Unauthorized: Manager role required");
    }

    const isAllIndiaScope =
      callerRoles.includes("super_admin") || callerRoles.includes("business_manager");
    if (isAllIndiaScope) {
      return {
        userRoles: rolesList,
        assignments: allAssignments ?? [],
      };
    }

    const userRolesMap = new Map<string, string[]>();
    for (const r of rolesList) {
      const list = userRolesMap.get(r.user_id) ?? [];
      list.push(r.role);
      userRolesMap.set(r.user_id, list);
    }

    const isPartyUser = (userId: string, designation?: string | null) => {
      const rList = userRolesMap.get(userId) ?? [];
      if (rList.some((r) => PARTY_ROLES.has(r))) return true;
      if (designation && PARTY_ROLES.has(designation.toLowerCase())) return true;
      return false;
    };

    const employeeProfiles = (allProfiles ?? []).filter((p) => !isPartyUser(p.id, p.designation));

    const downline = new Set<string>([context.userId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const p of employeeProfiles) {
        if (p.reports_to && downline.has(p.reports_to) && !downline.has(p.id)) {
          downline.add(p.id);
          grew = true;
        }
      }
    }

    // Include downline user roles plus all party role tags so party accounts are never mistaken for employees
    const scopedRoles = rolesList.filter((r) => downline.has(r.user_id) || PARTY_ROLES.has(r.role));
    const scopedAssignments = (allAssignments ?? []).filter((a) => !!a.manager_id && downline.has(a.manager_id));

    return {
      userRoles: scopedRoles,
      assignments: scopedAssignments,
    };
  });

