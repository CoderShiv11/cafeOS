import { z } from "zod";
import QRCode from "qrcode";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  decryptQrToken,
  encryptQrToken,
  generateSecureToken,
  sha256Hex,
} from "@/lib/security/tokens";
import { assertSameOrigin } from "@/lib/security/csrf";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id: tableId } = await context.params;
  if (!z.string().uuid().safeParse(tableId).success) {
    return jsonError("Invalid table ID", 400, "INVALID_ID");
  }
  const db = createSupabaseAdminClient();

  const { data: table, error: tableErr } = await db
    .from("cafe_tables")
    .select("id, table_number, display_name")
    .eq("id", tableId)
    .maybeSingle();

  if (tableErr || !table) {
    return jsonError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  const { data: qrRow, error: qrErr } = await db
    .from("table_qr_tokens")
    .select("id, encrypted_token, created_at")
    .eq("table_id", tableId)
    .eq("is_active", true)
    .maybeSingle();

  if (qrErr || !qrRow) {
    return jsonError("No active QR found for this table", 404, "NO_ACTIVE_QR");
  }

  if (!qrRow.encrypted_token) {
    return jsonError(
      "This QR was created before view/download support. Click Regenerate once to enable viewing and downloading anytime.",
      422,
      "QR_NEEDS_REGENERATE"
    );
  }

  const rawToken = decryptQrToken(qrRow.encrypted_token);
  if (!rawToken) {
    return jsonError("Could not decrypt QR token", 500, "DECRYPT_ERROR");
  }

  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    new URL(request.url).origin;
  const scanUrl = `${origin}/t/${rawToken}`;
  const qrDataUrl = await QRCode.toDataURL(scanUrl, {
    width: 512,
    margin: 2,
    errorCorrectionLevel: "M",
  });

  return jsonOk({
    qrTokenId: qrRow.id,
    tableNumber: table.table_number,
    tableDisplayName: table.display_name,
    scanUrl,
    qrDataUrl,
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id: tableId } = await context.params;
  if (!z.string().uuid().safeParse(tableId).success) {
    return jsonError("Invalid table ID", 400, "INVALID_ID");
  }
  const db = createSupabaseAdminClient();

  const { data: table, error: tableErr } = await db
    .from("cafe_tables")
    .select("id, table_number, display_name, is_active")
    .eq("id", tableId)
    .maybeSingle();

  if (tableErr || !table) {
    return jsonError("Table not found", 404, "TABLE_NOT_FOUND");
  }

  // Revoke any existing active QR tokens for this table
  await db
    .from("table_qr_tokens")
    .update({ is_active: false, revoked_at: new Date().toISOString() })
    .eq("table_id", tableId)
    .eq("is_active", true);

  // Deactivate existing open ordering sessions for this table
  await db
    .from("ordering_sessions")
    .update({ is_active: false })
    .eq("table_id", tableId)
    .eq("is_active", true);

  const rawToken = generateSecureToken(32);
  const tokenHash = sha256Hex(rawToken);
  const encryptedToken = encryptQrToken(rawToken);

  const { data: qrRow, error: insertErr } = await db
    .from("table_qr_tokens")
    .insert({
      table_id: tableId,
      token_hash: tokenHash,
      encrypted_token: encryptedToken,
      is_active: true,
      created_by: admin.id,
    })
    .select("id, created_at")
    .single();

  if (insertErr || !qrRow) {
    console.error("Generate QR error:", insertErr);
    return jsonError(
      insertErr?.message ? `Failed to generate QR token: ${insertErr.message}` : "Failed to generate QR token",
      500,
      "DB_ERROR"
    );
  }

  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") ||
    new URL(request.url).origin;
  const scanUrl = `${origin}/t/${rawToken}`;
  const qrDataUrl = await QRCode.toDataURL(scanUrl, {
    width: 512,
    margin: 2,
    errorCorrectionLevel: "M",
  });

  await db.from("admin_activity_logs").insert({
    admin_id: admin.id,
    action: "REGENERATE_TABLE_QR",
    entity_type: "cafe_table",
    entity_id: tableId,
    metadata: { table_number: table.table_number, qr_token_id: qrRow.id },
  });

  return jsonOk(
    {
      qrTokenId: qrRow.id,
      tableNumber: table.table_number,
      tableDisplayName: table.display_name,
      scanUrl,
      qrDataUrl,
    },
    201
  );
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id: tableId } = await context.params;
  if (!z.string().uuid().safeParse(tableId).success) {
    return jsonError("Invalid table ID", 400, "INVALID_ID");
  }
  const db = createSupabaseAdminClient();

  const { data: revokedRows, error } = await db
    .from("table_qr_tokens")
    .update({ is_active: false, revoked_at: new Date().toISOString() })
    .eq("table_id", tableId)
    .eq("is_active", true)
    .select("id");

  if (error) {
    return jsonError("Failed to deactivate QR token", 500, "DB_ERROR");
  }

  if (!revokedRows || revokedRows.length === 0) {
    return jsonError("No active QR token to deactivate", 404, "NO_ACTIVE_QR");
  }

  await db
    .from("ordering_sessions")
    .update({ is_active: false })
    .eq("table_id", tableId)
    .eq("is_active", true);

  await db.from("admin_activity_logs").insert({
    admin_id: admin.id,
    action: "DEACTIVATE_TABLE_QR",
    entity_type: "cafe_table",
    entity_id: tableId,
    metadata: { qr_token_id: revokedRows[0].id },
  });

  return jsonOk({ deactivated: true });
}
