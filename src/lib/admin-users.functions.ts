import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  appendAuditToNotes,
  formatDeactivationAuditLine,
  formatReactivationAuditLine,
} from "@/lib/deactivation-audit";

const roles = [
  "salesman",
  "ba",
  "distributor",
  "csa",
  "depot",
  "bde",
  "ase",
  "asm",
  "business_manager",
  "manager",
  "hr",
  "office",
  "office_manager",
  "super_admin",
] as const;

const createSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(1),
  phone: z.string().optional().nullable(),
  role: z.enum(roles),
  shopName: z.string().optional().nullable(),
  retailerId: z.string().uuid().optional().nullable(),
  shopCity: z.string().optional().nullable(),
  shopDistributorId: z.string().uuid().optional().nullable(),
  orgName: z.string().optional().nullable(),
  distributorId: z.string().uuid().optional().nullable(),
  csaId: z.string().uuid().optional().nullable(),
  depotId: z.string().uuid().optional().nullable(),
  reportsTo: z.string().uuid().optional().nullable(),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "super_admin" });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Only company admin can manage user accounts");
}

async function setAuthUserBanned(
  supabaseAdmin: any,
  userId: string,
  banned: boolean,
  userMetadataPatch?: Record<string, unknown>,
) {
  let mergedMeta: Record<string, unknown> | undefined;
  if (userMetadataPatch) {
    const { data: uRes } = await supabaseAdmin.auth.admin.getUserById(userId);
    mergedMeta = { ...(uRes?.user?.user_metadata ?? {}), ...userMetadataPatch };
  }
  const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
    ban_duration: banned ? "876000h" : "none",
    ...(mergedMeta ? { user_metadata: mergedMeta } : {}),
  });
  if (error) throw new Error(`Auth access update failed: ${error.message}`);
}

const VALID_ROLE_SET = new Set<string>(roles);

function extractRecoverableRoles(
  authUser: { user_metadata?: Record<string, unknown> | null } | null | undefined,
  existingRoles: string[],
): (typeof roles)[number][] {
  if (existingRoles.length > 0) {
    return existingRoles.filter((r): r is (typeof roles)[number] => VALID_ROLE_SET.has(r));
  }
  const meta = authUser?.user_metadata ?? {};
  const lastRoles = Array.isArray(meta["last_roles"]) ? meta["last_roles"] : [];
  const recovered = lastRoles.filter(
    (r): r is (typeof roles)[number] => typeof r === "string" && VALID_ROLE_SET.has(r),
  );
  if (recovered.length > 0) return Array.from(new Set(recovered));
  const singleRole = meta["role"];
  if (typeof singleRole === "string" && VALID_ROLE_SET.has(singleRole)) {
    return [singleRole as (typeof roles)[number]];
  }
  return [];
}

export const listAppUsers = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    try {
      await assertAdmin(context.supabase, context.userId);
    } catch (err) {
      console.error("[listAppUsers] assertAdmin failed:", err);
      throw err;
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: authUsers, error } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (error) {
      console.error("[listAppUsers] Error fetching from auth.admin:", error);
      throw new Error(error.message);
    }

    const ids = authUsers.users.map((u) => u.id);
    const [{ data: profiles }, { data: userRoles }, { data: empDetails }] = await Promise.all([
      supabaseAdmin.from("profiles").select("*").in("id", ids),
      supabaseAdmin.from("user_roles").select("user_id, role").in("user_id", ids),
      supabaseAdmin.from("employee_details").select("user_id, status, exit_date, notes").in("user_id", ids),
    ]);

    const nowMs = Date.now();
    return authUsers.users
      .map((u) => {
        const profile = (profiles ?? []).find((p) => p.id === u.id);
        const emp = (empDetails ?? []).find((e) => e.user_id === u.id);
        const activeRoles = (userRoles ?? []).filter((r) => r.user_id === u.id).map((r) => r.role);
        const bannedUntil = (u as { banned_until?: string | null }).banned_until ?? null;
        const isBanned = Boolean(bannedUntil && new Date(bannedUntil).getTime() > nowMs);
        const empStatus = (emp?.status ?? "").trim().toLowerCase();
        const isDeactivated = isBanned || empStatus === "inactive" || activeRoles.length === 0;
        const suggestedRoles = extractRecoverableRoles(u, activeRoles);

        return {
          id: u.id,
          email: u.email ?? "",
          createdAt: u.created_at,
          lastSignInAt: u.last_sign_in_at ?? null,
          fullName: profile?.full_name ?? "",
          phone: profile?.phone ?? "",
          role: activeRoles[0] ?? "—",
          roles: activeRoles,
          suggestedRoles,
          status: emp?.status ?? (isDeactivated ? "inactive" : "active"),
          isDeactivated,
          distributorId: profile?.distributor_id ?? null,
          csaId: profile?.csa_id ?? null,
          depotId: profile?.depot_id ?? null,
          reportsTo: ((profile ?? {}) as { reports_to?: string | null }).reports_to ?? null,
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  });

export const createAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => createSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const handleShopInTrigger = data.role === "ba" && !data.retailerId && !data.shopCity?.trim() && !data.shopDistributorId && !!data.shopName?.trim();

    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email: data.email,
      password: data.password,
      email_confirm: true,
      user_metadata: {
        full_name: data.fullName,
        role: data.role,
        ...(data.phone ? { phone: data.phone } : {}),
        ...(handleShopInTrigger ? { shop_name: data.shopName!.trim() } : {}),
      },
    });
    if (error) throw new Error(error.message);
    const newId = created.user!.id;

    // Create the distributor / CSA org on the fly when admin typed a new name
    let distributorId = data.distributorId ?? null;
    let csaId = data.csaId ?? null;
    const orgName = (data.orgName ?? "").trim();
    if (orgName && data.role === "distributor" && !distributorId) {
      const { data: row, error: e } = await supabaseAdmin
        .from("distributors")
        .insert({ name: orgName, email: data.email, phone: data.phone ?? null } as never)
        .select("id")
        .single();
      if (e) throw new Error(e.message);
      distributorId = (row as { id: string }).id;
    }
    if (orgName && data.role === "csa" && !csaId) {
      const { data: row, error: e } = await supabaseAdmin
        .from("csas")
        .insert({ name: orgName, email: data.email, phone: data.phone ?? null } as never)
        .select("id")
        .single();
      if (e) throw new Error(e.message);
      csaId = (row as { id: string }).id;
    }

    let retailerId = data.role === "ba" ? (data.retailerId ?? null) : null;
    if (data.role === "ba" && !retailerId && !handleShopInTrigger && data.shopName?.trim()) {
      const { data: retRow, error: retErr } = await supabaseAdmin
        .from("retailers")
        .insert({
          name: data.shopName.trim(),
          city: data.shopCity?.trim() || null,
          distributor_id: data.shopDistributorId || null,
          retailer_type: "ba",
          created_by: newId,
        } as never)
        .select("id")
        .single();
      if (retErr) throw new Error(retErr.message);
      retailerId = (retRow as { id: string }).id;
    }

    const patch: {
      distributor_id?: string;
      csa_id?: string;
      depot_id?: string;
      phone?: string;
      reports_to?: string;
      retailer_id?: string;
    } = {};
    if (distributorId) patch.distributor_id = distributorId;
    if (csaId) patch.csa_id = csaId;
    if (data.depotId) patch.depot_id = data.depotId;
    if (data.phone) patch.phone = data.phone;
    if (data.reportsTo) patch.reports_to = data.reportsTo;
    if (data.role === "ba" && retailerId) patch.retailer_id = retailerId;
    if (Object.keys(patch).length) {
      await supabaseAdmin.from("profiles").update(patch as never).eq("id", newId);
    }

    return { id: newId, email: data.email };
  });

export const deleteAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (data.id === context.userId) throw new Error("You cannot delete your own admin account");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    
    // Remember existing roles in auth metadata before clearing so reactivation can restore them seamlessly
    const { data: prevRoleRows } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", data.id);
    const prevRoles = (prevRoleRows ?? []).map((r) => r.role).filter(Boolean);

    // Admin Soft delete: remove user roles to revoke app access, ban auth login, and prevent history loss
    const { error: roleErr } = await supabaseAdmin.from("user_roles").delete().eq("user_id", data.id);
    if (roleErr) throw new Error(roleErr.message);

    await setAuthUserBanned(
      supabaseAdmin,
      data.id,
      true,
      prevRoles.length > 0 ? { last_roles: prevRoles } : undefined,
    );
    
    // Mark as inactive in employee details if they exist
    await supabaseAdmin
      .from("employee_details")
      .update({ status: "inactive", exit_date: new Date().toISOString().slice(0, 10) } as never)
      .eq("user_id", data.id);
      
    return { ok: true };
  });

// HR / admin can remove an employee account (but not their own or an admin's).
export const removeEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        reason: z.string().trim().optional(),
        hrName: z.string().trim().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const [adminRes, hrRes] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "hr" }),
    ]);
    if (!adminRes.data && !hrRes.data) throw new Error("Only admin or HR can remove employees");
    if (data.id === context.userId) throw new Error("You cannot remove your own account");
    const { data: targetAdmin } = await context.supabase.rpc("has_role", {
      _user_id: data.id,
      _role: "super_admin",
    });
    if (targetAdmin) throw new Error("Admin accounts cannot be removed from here");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    
    // Remember existing roles in auth metadata before clearing so reactivation can restore them seamlessly
    const { data: prevRoleRows } = await supabaseAdmin
      .from("user_roles")
      .select("role")
      .eq("user_id", data.id);
    const prevRoles = (prevRoleRows ?? []).map((r) => r.role).filter(Boolean);

    // Soft delete: remove user roles to revoke app access and ban auth login
    const { error: roleErr } = await supabaseAdmin.from("user_roles").delete().eq("user_id", data.id);
    if (roleErr) throw new Error(roleErr.message);

    await setAuthUserBanned(
      supabaseAdmin,
      data.id,
      true,
      prevRoles.length > 0 ? { last_roles: prevRoles } : undefined,
    );

    const { data: existingDetail } = await supabaseAdmin
      .from("employee_details")
      .select("notes, exit_date")
      .eq("user_id", data.id)
      .maybeSingle();

    const auditLine =
      data.reason || data.hrName
        ? formatDeactivationAuditLine({
            reason: data.reason || "Removed by HR/Admin",
            hrName: data.hrName || "HR/Admin",
          })
        : null;
    const mergedNotes = auditLine
      ? appendAuditToNotes(existingDetail?.notes, auditLine)
      : existingDetail?.notes ?? null;

    // Mark as inactive in employee details (upsert so even employees without prior details keep audit)
    const { error: empErr } = await supabaseAdmin
      .from("employee_details")
      .upsert(
        {
          user_id: data.id,
          status: "inactive",
          exit_date: existingDetail?.exit_date ?? new Date().toISOString().slice(0, 10),
          notes: mergedNotes,
        } as never,
        { onConflict: "user_id" },
      );
    if (empErr) console.warn("Failed to update employee details on remove:", empErr);
    
    return { ok: true };
  });

// Sync Auth login ban/unban when HR or Admin sets employee status to active/inactive
export const setEmployeeAccessStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        status: z.enum(["active", "inactive"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const [adminRes, hrRes] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "hr" }),
    ]);
    const isSuperAdmin = Boolean(adminRes.data);
    const isHr = Boolean(hrRes.data);
    if (!isSuperAdmin && !isHr) {
      throw new Error("Only Admin or HR can change employee login status");
    }

    if (data.status === "inactive") {
      if (data.userId === context.userId) {
        throw new Error("You cannot deactivate your own account");
      }
      const { data: targetSuper } = await context.supabase.rpc("has_role", {
        _user_id: data.userId,
        _role: "super_admin",
      });
      if (targetSuper && !isSuperAdmin) {
        throw new Error("Super Admin account ko sirf Super Admin hi deactivate kar sakta hai");
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    if (data.status === "active") {
      // Ensure the reactivated user has at least one active role so they are not bounced back to /auth
      const { data: curRoles } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", data.userId);
      const existing = (curRoles ?? []).map((r) => r.role);
      if (existing.length === 0) {
        const { data: authRes } = await supabaseAdmin.auth.admin.getUserById(data.userId);
        const recovered = extractRecoverableRoles(authRes?.user, []);
        if (recovered.length === 0) {
          throw new Error(
            "Is account ke saare roles remove ho chuke the — pehle Directory se role assign karein ya Activate button se role select karein",
          );
        }
        if (recovered.includes("super_admin") && !isSuperAdmin) {
          throw new Error("Super Admin account ko sirf Super Admin hi activate kar sakta hai");
        }
        const { error: restoreErr } = await supabaseAdmin
          .from("user_roles")
          .upsert(
            recovered.map((role) => ({ user_id: data.userId, role })) as never,
            { onConflict: "user_id,role", ignoreDuplicates: true },
          );
        if (restoreErr) throw new Error(restoreErr.message);
      }
    }

    await setAuthUserBanned(supabaseAdmin, data.userId, data.status === "inactive");
    return { ok: true, status: data.status };
  });

// Reactivate a deactivated/removed employee or user: restores Auth login, roles, and active status
export const activateEmployee = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        hrName: z.string().trim().min(1),
        roles: z.array(z.enum(roles)).optional(),
        clearExitDate: z.boolean().optional().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const [adminRes, hrRes] = await Promise.all([
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "super_admin" }),
      context.supabase.rpc("has_role", { _user_id: context.userId, _role: "hr" }),
    ]);
    const isSuperAdmin = Boolean(adminRes.data);
    const isHr = Boolean(hrRes.data);
    if (!isSuperAdmin && !isHr) {
      throw new Error("Only Admin or HR can activate accounts");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [{ data: curRoles, error: roleErr }, { data: authRes, error: authFetchErr }, { data: existingDetail }] =
      await Promise.all([
        supabaseAdmin.from("user_roles").select("role").eq("user_id", data.userId),
        supabaseAdmin.auth.admin.getUserById(data.userId),
        supabaseAdmin
          .from("employee_details")
          .select("notes, exit_date")
          .eq("user_id", data.userId)
          .maybeSingle(),
      ]);

    if (roleErr) throw new Error(roleErr.message);
    if (authFetchErr || !authRes?.user) {
      throw new Error(authFetchErr?.message || "User account not found");
    }

    const existingRoleList = (curRoles ?? []).map((r) => r.role);
    const requestedRoles = Array.from(
      new Set((data.roles ?? []).filter((r) => VALID_ROLE_SET.has(r))),
    );
    const rolesToApply =
      requestedRoles.length > 0
        ? requestedRoles
        : existingRoleList.length > 0
          ? existingRoleList
          : extractRecoverableRoles(authRes.user, []);

    if (rolesToApply.length === 0) {
      throw new Error("Is employee ke liye kam se kam ek role select karein");
    }

    if (
      (existingRoleList.includes("super_admin") || rolesToApply.includes("super_admin")) &&
      !isSuperAdmin
    ) {
      throw new Error("Super Admin account ko sirf Super Admin hi activate kar sakta hai");
    }

    const sameRoles =
      existingRoleList.length === rolesToApply.length &&
      [...existingRoleList].sort().join(",") === [...rolesToApply].sort().join(",");

    if (!sameRoles) {
      if (existingRoleList.length > 0) {
        const { error: delRoleErr } = await supabaseAdmin
          .from("user_roles")
          .delete()
          .eq("user_id", data.userId);
        if (delRoleErr) throw new Error(delRoleErr.message);
      }
      const { error: upRoleErr } = await supabaseAdmin
        .from("user_roles")
        .upsert(
          rolesToApply.map((role) => ({ user_id: data.userId, role })) as never,
          { onConflict: "user_id,role", ignoreDuplicates: true },
        );
      if (upRoleErr) throw new Error(upRoleErr.message);
    }

    await setAuthUserBanned(supabaseAdmin, data.userId, false);

    const nextNotes = appendAuditToNotes(
      existingDetail?.notes,
      formatReactivationAuditLine({ hrName: data.hrName }),
    );

    const patch: Record<string, unknown> = {
      user_id: data.userId,
      status: "active",
      notes: nextNotes,
    };
    if (data.clearExitDate) {
      patch["exit_date"] = null;
    }

    const { error: detErr } = await supabaseAdmin
      .from("employee_details")
      .upsert(patch as never, { onConflict: "user_id" });
    if (detErr) throw new Error(detErr.message);

    return { ok: true, restoredRoles: rolesToApply };
  });

export const resetAppUserPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid(), password: z.string().min(6) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.id, { password: data.password });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setUserManager = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reportsTo: z.string().uuid().nullable() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    if (data.id === data.reportsTo) throw new Error("A user cannot report to themselves");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ reports_to: data.reportsTo } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setUserRoles = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), roles: z.array(z.enum(roles)).min(1) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: delErr } = await supabaseAdmin
      .from("user_roles")
      .delete()
      .eq("user_id", data.id)
      .not("role", "in", `(${data.roles.join(",")})`);
    if (delErr) throw new Error(delErr.message);
    const { error } = await supabaseAdmin
      .from("user_roles")
      .upsert(
        data.roles.map((role) => ({ user_id: data.id, role })) as never,
        { onConflict: "user_id,role", ignoreDuplicates: true },
      );
    if (error) throw new Error(error.message);

    // Restoring roles in Admin Directory also restores Auth login & active employee status
    await setAuthUserBanned(supabaseAdmin, data.id, false);
    await supabaseAdmin
      .from("employee_details")
      .update({ status: "active" } as never)
      .eq("user_id", data.id);

    return { ok: true };
  });

export const updateAppUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        email: z.string().email(),
        fullName: z.string().min(1),
        phone: z.string().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: authErr } = await supabaseAdmin.auth.admin.updateUserById(data.id, {
      email: data.email,
      user_metadata: { full_name: data.fullName, ...(data.phone ? { phone: data.phone } : {}) },
    });
    if (authErr) throw new Error(authErr.message);
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ full_name: data.fullName, phone: data.phone } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const setUserMapping = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        distributorId: z.string().uuid().nullable(),
        csaId: z.string().uuid().nullable(),
        depotId: z.string().uuid().nullable(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({
        distributor_id: data.distributorId,
        csa_id: data.csaId,
        depot_id: data.depotId,
      } as never)
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
