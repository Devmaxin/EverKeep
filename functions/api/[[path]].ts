/// <reference types="@cloudflare/workers-types" />

export interface PagesEnv {
  API: Fetcher;
}

/**
 * Untrusted client-supplied IP/forwarding headers that must be stripped before
 * forwarding to the backend Worker over the Service Binding.
 * Only Cloudflare's trusted `CF-Connecting-IP` is permitted downstream.
 */
export const UNTRUSTED_FORWARDING_HEADERS = [
  "x-forwarded-for",
  "x-real-ip",
  "x-client-ip",
  "true-client-ip",
  "forwarded",
  "cf-connecting-ipv6",
  "x-cluster-client-ip",
] as const;

export function sanitizeProxyHeaders(incoming: Headers): Headers {
  const headers = new Headers(incoming);
  for (const name of UNTRUSTED_FORWARDING_HEADERS) {
    headers.delete(name);
  }
  return headers;
}

export const onRequest: PagesFunction<PagesEnv> = async (context) => {
  const { request, env } = context;
  const headers = sanitizeProxyHeaders(request.headers);

  // Preserve the exact request URL path/query so Worker routing matches /api/v1/*
  // on the same origin via the Service Binding (zero cross-origin exposure).
  const proxiedRequest = new Request(request.url, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
    redirect: "manual",
  });

  return env.API.fetch(proxiedRequest);
};
