import crypto from "crypto";
import { NextResponse } from "next/server";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function matchesMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  if (mimeType === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === "image/png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mimeType === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) return jsonError("Invalid origin", 403, "FORBIDDEN_ORIGIN");
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-upload:${admin.id}:${ip}`, {
    limit: 20,
    windowSeconds: 300,
    basePenaltySeconds: 60,
    maxPenaltySeconds: 1800,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { data: null, error: { message: "Too many uploads. Please wait.", code: "RATE_LIMITED" } },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) {
    return jsonError("Missing image file", 400, "MISSING_FILE");
  }

  const ext = ALLOWED_TYPES[file.type];
  if (!ext) {
    return jsonError("Only JPEG, PNG, and WebP images are allowed", 400, "INVALID_FILE_TYPE");
  }

  if (file.size > MAX_FILE_BYTES) {
    return jsonError("Image must be 2 MB or smaller", 400, "FILE_TOO_LARGE");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!matchesMagicBytes(buffer, file.type)) {
    return jsonError("Invalid or corrupted image file content", 400, "INVALID_IMAGE_BYTES");
  }

  const fileName = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${ext}`;

  const db = createSupabaseAdminClient();
  const { error } = await db.storage
    .from("menu-images")
    .upload(fileName, buffer, {
      contentType: file.type,
      cacheControl: "31536000",
      upsert: false,
    });

  if (error) {
    console.error("Storage upload error:", error);
    return jsonError("Failed to upload image", 500, "UPLOAD_ERROR");
  }

  const { data: publicData } = db.storage.from("menu-images").getPublicUrl(fileName);
  await logAdminAction({
    adminId: admin.id,
    action: "MENU_IMAGE_UPLOADED",
    entityType: "storage",
    details: { fileName, mimeType: file.type, sizeBytes: file.size },
    request,
  });
  return jsonOk({ url: publicData.publicUrl }, 201);
}
