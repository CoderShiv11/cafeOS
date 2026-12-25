export function assertSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }

  const allowedHosts = new Set<string>();
  const host = request.headers.get("host");
  if (host) allowedHosts.add(host.split(",")[0].trim());

  const forwardedHost = request.headers.get("x-forwarded-host");
  if (forwardedHost) allowedHosts.add(forwardedHost.split(",")[0].trim());

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      allowedHosts.add(new URL(appUrl).host);
    } catch {
      // Ignore malformed env URL
    }
  }

  if (allowedHosts.size === 0) return false;
  return allowedHosts.has(originHost);
}
