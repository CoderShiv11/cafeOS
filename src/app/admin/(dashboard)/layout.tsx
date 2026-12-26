import { redirect } from "next/navigation";
import { getAdminAuthResult } from "@/lib/security/admin-auth";
import { AdminNav } from "@/components/admin/AdminNav";

export const dynamic = "force-dynamic";

export default async function AdminDashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { admin, hasAuthUser, requires2fa } = await getAdminAuthResult();
  if (!admin) {
    redirect(hasAuthUser ? "/admin/login?error=unauthorized" : "/admin/login");
  }
  if (requires2fa) {
    redirect("/admin/login?step=2fa");
  }

  return (
    <div className="min-h-screen bg-[#faf7f2]">
      <AdminNav adminName={admin.full_name} />
      <main className="mx-auto max-w-7xl px-4 py-5 pb-24 md:py-6 md:pb-10">
        {children}
      </main>
    </div>
  );
}
