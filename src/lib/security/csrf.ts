export function assertSameOrigin(request: Request): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "cross-site") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (!origin) {
    const referer = request.headers.get("referer");
    if (!referer) return true;
    try {
      const refHost = new URL(referer).host;
      return isAllowedHost(request, refHost);
    } catch {
      return false;
    }
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }

  return isAllowedHost(request, originHost);
}

function isAllowedHost(request: Request, candidateHost: string): boolean {
  const allowedHosts = new Set<string>();
  const host = request.headers.get("host");
  if (host) allowedHosts.add(host.split(",")[0].trim());

  if (process.env.TRUST_PROXY_HOPS === "true") {
    const forwardedHost = request.headers.get("x-forwarded-host");
    if (forwardedHost) allowedHosts.add(forwardedHost.split(",")[0].trim());
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    try {
      allowedHosts.add(new URL(appUrl).host);
    } catch {
      // Ignore malformed env URL
    }
  }

  if (allowedHosts.size === 0) return false;
  return allowedHosts.has(candidateHost);
}
