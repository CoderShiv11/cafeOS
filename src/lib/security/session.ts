import { cookies } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  generateSecureToken,
  sha256Hex,
  signSessionToken,
  verifySignedSessionToken,
} from "@/lib/security/tokens";

export const ORDER_SESSION_COOKIE = "cafe_order_session";
const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

export interface VerifiedOrderingSession {
  sessionId: string;
  tableId: string;
  tableNumber: string;
  tableDisplayName: string;
  qrTokenId: string;
  expiresAt: string;
  locationVerified: boolean;
  locationVerifiedUntil: string | null;
}

export async function createOrderingSessionForQr(rawQrToken: string): Promise<{
  session: VerifiedOrderingSession;
  signedCookieValue: string;
  expiresAt: Date;
} | null> {
  const adminDb = createSupabaseAdminClient();
  const tokenHash = sha256Hex(rawQrToken);

  const { data: qrRow, error: qrErr } = await adminDb
    .from("table_qr_tokens")
    .select("id, table_id, is_active, cafe_tables!inner(id, table_number, display_name, is_active)")
    .eq("token_hash", tokenHash)
    .eq("is_active", true)
    .maybeSingle();

  if (qrErr || !qrRow) return null;

  const table = Array.isArray(qrRow.cafe_tables)
    ? qrRow.cafe_tables[0]
    : qrRow.cafe_tables;

  if (!table || !table.is_active) return null;

  const rawSessionToken = generateSecureToken(32);
  const sessionTokenHash = sha256Hex(rawSessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const { data: sessionRow, error: sessErr } = await adminDb
    .from("ordering_sessions")
    .insert({
      table_id: table.id,
      qr_token_id: qrRow.id,
      session_token_hash: sessionTokenHash,
      is_active: true,
      expires_at: expiresAt.toISOString(),
    })
    .select("id, expires_at")
    .single();

  if (sessErr || !sessionRow) {
    throw new Error("Failed to create ordering session");
  }

  return {
    session: {
      sessionId: sessionRow.id,
      tableId: table.id,
      tableNumber: table.table_number,
      tableDisplayName: table.display_name,
      qrTokenId: qrRow.id,
      expiresAt: sessionRow.expires_at,
      locationVerified: false,
      locationVerifiedUntil: null,
    },
    signedCookieValue: signSessionToken(rawSessionToken),
    expiresAt,
  };
}

export async function getVerifiedOrderingSession(): Promise<VerifiedOrderingSession | null> {
  const cookieStore = await cookies();
  const cookieVal = cookieStore.get(ORDER_SESSION_COOKIE)?.value;
  if (!cookieVal) return null;

  const rawToken = verifySignedSessionToken(cookieVal);
  if (!rawToken) return null;

  const sessionHash = sha256Hex(rawToken);
  const adminDb = createSupabaseAdminClient();

  const { data, error } = await adminDb
    .from("ordering_sessions")
    .select(
      "id, table_id, qr_token_id, is_active, expires_at, location_verified_until, cafe_tables!inner(table_number, display_name, is_active), table_qr_tokens!inner(is_active)"
    )
    .eq("session_token_hash", sessionHash)
    .eq("is_active", true)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error || !data) return null;

  const table = Array.isArray(data.cafe_tables)
    ? data.cafe_tables[0]
    : data.cafe_tables;
  const qr = Array.isArray(data.table_qr_tokens)
    ? data.table_qr_tokens[0]
    : data.table_qr_tokens;

  if (!table?.is_active || !qr?.is_active) return null;

  // Touch last_seen_at asynchronously (non-blocking)
  void adminDb
    .from("ordering_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", data.id);

  const verifiedUntil = data.location_verified_until
    ? new Date(data.location_verified_until)
    : null;
  const locationVerified = Boolean(
    verifiedUntil && verifiedUntil.getTime() > Date.now()
  );

  return {
    sessionId: data.id,
    tableId: data.table_id,
    tableNumber: table.table_number,
    tableDisplayName: table.display_name,
    qrTokenId: data.qr_token_id,
    expiresAt: data.expires_at,
    locationVerified,
    locationVerifiedUntil: data.location_verified_until ?? null,
  };
}

export function getSessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: expiresAt,
  };
}
