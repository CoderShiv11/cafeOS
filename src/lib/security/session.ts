import { cookies } from "next/headers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  generateSecureToken,
  sha256Hex,
  signSessionToken,
  verifySignedSessionToken,
} from "@/lib/security/tokens";

export const ORDER_SESSION_COOKIE = "cafe_order_session";

export interface VerifiedOrderingSession {
  sessionId: string;
  tableId: string;
  tableNumber: string;
  tableDisplayName: string;
  qrTokenId: string;
  expiresAt: string;
}

export type ClaimTableResult =
  | {
      status: "CLAIMED" | "EXISTING_OWNER";
      session: VerifiedOrderingSession;
      signedCookieValue?: string;
      expiresAt: Date;
    }
  | {
      status: "TABLE_ALREADY_IN_USE" | "INVALID_QR" | "INACTIVE_TABLE";
      message: string;
    };

export async function createOrderingSessionForQr(
  rawQrToken: string
): Promise<ClaimTableResult> {
  const adminDb = createSupabaseAdminClient();
  const tokenHash = sha256Hex(rawQrToken);

  // If the same customer device already holds the active session for this exact QR, keep it
  const existingSession = await getVerifiedOrderingSession();
  if (existingSession) {
    const { data: qrCheck } = await adminDb
      .from("table_qr_tokens")
      .select("id")
      .eq("token_hash", tokenHash)
      .eq("is_active", true)
      .maybeSingle();

    if (qrCheck && qrCheck.id === existingSession.qrTokenId) {
      return {
        status: "EXISTING_OWNER",
        session: existingSession,
        expiresAt: new Date(existingSession.expiresAt),
      };
    }
  }

  const rawSessionToken = generateSecureToken(32);
  const sessionTokenHash = sha256Hex(rawSessionToken);

  const { data, error } = await adminDb.rpc("claim_table_session_atomic", {
    p_token_hash: tokenHash,
    p_session_token_hash: sessionTokenHash,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("TABLE_ALREADY_IN_USE")) {
      return {
        status: "TABLE_ALREADY_IN_USE",
        message:
          "This table is already being used for ordering. Please contact the cafe staff if you need assistance.",
      };
    }
    if (msg.includes("INACTIVE_TABLE")) {
      return {
        status: "INACTIVE_TABLE",
        message: "This table is currently inactive. Please ask staff for assistance.",
      };
    }
    if (msg.includes("INVALID_QR")) {
      return {
        status: "INVALID_QR",
        message:
          "This table QR code is invalid or has been deactivated. Please ask staff for assistance.",
      };
    }
    if (error.code === "23505") {
      return {
        status: "TABLE_ALREADY_IN_USE",
        message:
          "This table is already being used for ordering. Please contact the cafe staff if you need assistance.",
      };
    }
    throw new Error("Failed to claim table session");
  }

  const expiresAt = new Date(data.expiresAt);
  return {
    status: "CLAIMED",
    session: {
      sessionId: data.sessionId,
      tableId: data.tableId,
      tableNumber: data.tableNumber,
      tableDisplayName: data.tableDisplayName,
      qrTokenId: data.qrTokenId,
      expiresAt: data.expiresAt,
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
      "id, table_id, qr_token_id, is_active, expires_at, cafe_tables!inner(table_number, display_name, is_active), table_qr_tokens!inner(is_active)"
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

  void adminDb
    .from("ordering_sessions")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("id", data.id);

  return {
    sessionId: data.id,
    tableId: data.table_id,
    tableNumber: table.table_number,
    tableDisplayName: table.display_name,
    qrTokenId: data.qr_token_id,
    expiresAt: data.expires_at,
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
