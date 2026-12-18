import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw redirect({ to: "/auth" });

    const [{ data: empDetail }, { data: roles, error: rolesErr }] = await Promise.all([
      supabase.from("employee_details").select("status").eq("user_id", data.user.id).maybeSingle(),
      supabase.from("user_roles").select("role").eq("user_id", data.user.id),
    ]);

    const empStatus = (empDetail?.status ?? "").trim().toLowerCase();
    if (empStatus === "inactive" || (!rolesErr && (roles ?? []).length === 0)) {
      const msg =
        empStatus === "inactive"
          ? "Your account has been deactivated by HR/Admin."
          : "Your account has been deactivated.";
      try {
        window.sessionStorage.setItem("poppik.authNotice", msg);
      } catch {
        /* ignore */
      }
      await supabase.auth.signOut();
      throw redirect({ to: "/auth" });
    }

    return { user: data.user };
  },
  component: () => <Outlet />,
});
