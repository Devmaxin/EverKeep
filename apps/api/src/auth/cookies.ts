export const PROD_SESSION_COOKIE_NAME = "__Host-ek_session";
export const LOCAL_SESSION_COOKIE_NAME = "ek_session";
export const SESSION_TTL_SECONDS = 86_400; // 24 hours

export function getSessionCookieName(environment: string, requestUrl: string): string {
  try {
    const url = new URL(requestUrl);
    if (environment === "local" && url.protocol === "http:") {
      return LOCAL_SESSION_COOKIE_NAME;
    }
  } catch {
    // Default strictly to __Host- cookie on malformed URLs.
  }
  return PROD_SESSION_COOKIE_NAME;
}

export function buildSetSessionCookie(
  environment: string,
  requestUrl: string,
  token: string,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  const name = getSessionCookieName(environment, requestUrl);
  const secure = name === PROD_SESSION_COOKIE_NAME ? "; Secure" : "";
  // __Host- cookie MUST have Secure, Path=/, and NO Domain attribute.
  return `${name}=${token}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function buildClearSessionCookie(environment: string, requestUrl: string): string {
  return buildSetSessionCookie(environment, requestUrl, "", 0);
}

export function parseCookie(cookieHeader: string | null | undefined, targetName: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === targetName) {
      const value = part.slice(eqIdx + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

/**
 * Enforces exact same-origin match on state-changing requests.
 */
export function isOriginAllowed(originHeader: string | null | undefined, requestUrl: string): boolean {
  if (!originHeader) return false;
  try {
    const expectedOrigin = new URL(requestUrl).origin;
    const suppliedOrigin = new URL(originHeader).origin;
    return originHeader === suppliedOrigin && suppliedOrigin === expectedOrigin;
  } catch {
    return false;
  }
}
