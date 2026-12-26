import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AdminUser } from "@/types/database";

export async function getAdminAuthResult(): Promise<{
  admin: AdminUser | null;
  hasAuthUser: boolean;
}> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { admin: null, hasAuthUser: false };
  }

  const adminDb = createSupabaseAdminClient();
  const { data: admin, error: adminErr } = await adminDb
    .from("admins")
    .select("id, email, full_name, role, is_active")
    .eq("id", user.id)
    .eq("is_active", true)
    .maybeSingle();

  if (adminErr || !admin) {
    return { admin: null, hasAuthUser: true };
  }
  return { admin: admin as AdminUser, hasAuthUser: true };
}

export async function requireActiveAdmin(): Promise<AdminUser | null> {
  const { admin } = await getAdminAuthResult();
  return admin;
}
