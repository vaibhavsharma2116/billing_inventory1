import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useMe, roleHome } from "@/hooks/useAuth";
import { Shell } from "@/components/sfa/Shell";
import { SkuStockIntelligence } from "@/components/sfa/SkuStockIntelligence";

const ALLOWED = new Set([
  "super_admin",
  "business_manager",
  "manager",
  "asm",
  "ase",
  "bde",
  "office_manager",
]);

export const Route = createFileRoute("/_authenticated/sku-reports")({
  head: () => ({
    meta: [
      { title: "SKU, Category & Stock Reports — POPPiK SFA" },
      {
        name: "description",
        content:
          "Monthly, quarterly and yearly SKU reports, Category MRP sales, % contribution, Opening/Purchase/Sales/Closing stock movement and SaleSKUDateWise Excel export.",
      },
    ],
  }),
  component: SkuReportsPage,
});

function SkuReportsPage() {
  const { data: me, isLoading, sessionLoading } = useMe();
  if (isLoading || sessionLoading || !me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        Loading SKU & Stock Intelligence…
      </div>
    );
  }
  if (!ALLOWED.has(me.role)) {
    return <Navigate to={roleHome[me.role]} replace />;
  }

  const nav =
    me.role === "super_admin"
      ? [
          { to: "/admin", label: "Control Tower" },
          { to: "/manager", label: "Team / BM View" },
          { to: "/reports", label: "Reports" },
          { to: "/sku-reports", label: "SKU & Stock" },
          { to: "/live-map", label: "Live Map" },
          { to: "/hr", label: "HR & Payroll" },
        ]
      : [
          { to: "/manager", label: "Dashboard" },
          { to: "/sku-reports", label: "SKU & Stock" },
        ];

  return (
    <Shell
      title="SKU, Category & Stock Intelligence"
      subtitle="Monthly / Quarterly / Yearly SKU sales, Category MRP share, Opening-Purchase-Sales-Closing stock & SaleSKUDateWise export"
      nav={nav}
    >
      <SkuStockIntelligence />
    </Shell>
  );
}
