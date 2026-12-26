import crypto from "node:crypto";
import { NextResponse } from "next/server";

export type AppMode = "all" | "storefront" | "admin";

export function getAppMode(): AppMode {
  const mode = process.env.APP_MODE?.trim().toLowerCase();
  if (mode === "storefront" || mode === "admin") return mode;
  return "all";
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Returns true if the request was forwarded from the trusted storefront proxy.
 */
export function isValidInternalProxyRequest(request: Request): boolean {
  const secret = process.env.INTERNAL_PROXY_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("x-internal-proxy-secret")?.trim();
  if (!header) return false;
  return timingSafeEqualStr(header, secret);
}

/**
 * When running in APP_MODE=storefront (without SUPABASE_SERVICE_ROLE_KEY),
 * forwards validated customer write/session API calls to the internal admin/backend
 * service over the private Docker network.
 * Returns null if local execution should proceed (APP_MODE=all or APP_MODE=admin).
 */
export async function forwardToInternalBackendIfStorefront(
  request: Request,
  path: string
): Promise<Response | null> {
  if (getAppMode() !== "storefront") {
    return null;
  }

  const backendUrl = process.env.INTERNAL_BACKEND_URL?.trim();
  const proxySecret = process.env.INTERNAL_PROXY_SECRET?.trim();
  if (!backendUrl || !proxySecret) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: "Storefront backend proxy is not configured",
          code: "PROXY_NOT_CONFIGURED",
        },
      },
      { status: 503 }
    );
  }

  const targetUrl = new URL(path, backendUrl).toString();
  const headers = new Headers();
  headers.set("x-internal-proxy-secret", proxySecret);

  const forwardHeaders = [
    "content-type",
    "cookie",
    "idempotency-key",
    "x-forwarded-for",
    "x-forwarded-host",
    "x-forwarded-proto",
    "cf-connecting-ip",
    "x-nf-client-connection-ip",
    "origin",
    "referer",
    "host",
    "user-agent",
  ];
  for (const key of forwardHeaders) {
    const val = request.headers.get(key);
    if (val) headers.set(key, val);
  }

  const init: RequestInit = {
    method: request.method,
    headers,
    cache: "no-store",
  };

  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.text();
  }

  const upstream = await fetch(targetUrl, init);
  const resHeaders = new Headers();
  const contentType = upstream.headers.get("content-type");
  if (contentType) resHeaders.set("content-type", contentType);

  const setCookies =
    typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : [];
  for (const cookie of setCookies) {
    resHeaders.append("set-cookie", cookie);
  }
  if (setCookies.length === 0) {
    const singleCookie = upstream.headers.get("set-cookie");
    if (singleCookie) resHeaders.set("set-cookie", singleCookie);
  }

  const retryAfter = upstream.headers.get("retry-after");
  if (retryAfter) resHeaders.set("retry-after", retryAfter);

  const body = await upstream.text();
  return new NextResponse(body, {
    status: upstream.status,
    headers: resHeaders,
  });
}
