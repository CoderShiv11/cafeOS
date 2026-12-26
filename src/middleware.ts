import { NextResponse, type NextRequest } from "next/server";

const INTERNAL_CUSTOMER_API_PREFIXES = [
  "/api/orders",
  "/api/permission-requests",
  "/api/qr/verify",
  "/api/session",
];

function timingSafeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function isInternalCustomerApi(pathname: string): boolean {
  return INTERNAL_CUSTOMER_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function middleware(request: NextRequest) {
  const mode = process.env.APP_MODE?.trim().toLowerCase() ?? "all";
  const { pathname } = request.nextUrl;

  if (mode === "storefront") {
    // Storefront container must NEVER expose admin UI or admin APIs
    if (
      pathname === "/admin" ||
      pathname.startsWith("/admin/") ||
      pathname.startsWith("/api/admin/")
    ) {
      return NextResponse.json(
        { error: { message: "Not found", code: "NOT_FOUND" } },
        { status: 404 }
      );
    }
    return NextResponse.next();
  }

  if (mode === "admin") {
    // Admin/backend container serves /admin/*, /api/admin/*, /api/health,
    // and internal proxy requests for customer write/session APIs.
    if (
      pathname === "/admin" ||
      pathname.startsWith("/admin/") ||
      pathname.startsWith("/api/admin/") ||
      pathname === "/api/health"
    ) {
      return NextResponse.next();
    }

    if (isInternalCustomerApi(pathname)) {
      const secret = process.env.INTERNAL_PROXY_SECRET?.trim();
      const provided = request.headers.get("x-internal-proxy-secret")?.trim();
      if (!secret || !provided || !timingSafeCompare(provided, secret)) {
        return NextResponse.json(
          { error: { message: "Forbidden", code: "FORBIDDEN_DIRECT_ACCESS" } },
          { status: 403 }
        );
      }
      return NextResponse.next();
    }

    // Block public storefront pages on the admin container
    return NextResponse.json(
      { error: { message: "Not found", code: "NOT_FOUND" } },
      { status: 404 }
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
