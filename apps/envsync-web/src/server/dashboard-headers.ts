import { dashboardConnectSources, dashboardContentSecurityPolicy } from "./csp.server";

/** Statuses that the Fetch spec rejects when a body is attached. */
const BODYLESS = new Set([101, 204, 205, 304]);

/**
 * Copies headers onto a new list. `Set-Cookie` is copied one cookie at a time
 * so a redirect's session cookie and CSRF cookie both survive.
 */
function cloneHeaders(source: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of source) {
    if (name.toLowerCase() === "set-cookie") continue;
    headers.append(name, value);
  }
  const cookies = typeof source.getSetCookie === "function" ? source.getSetCookie() : [];
  if (cookies.length > 0) {
    for (const cookie of cookies) headers.append("set-cookie", cookie);
  } else {
    const combined = source.get("set-cookie");
    if (combined) headers.append("set-cookie", combined);
  }
  return headers;
}

function copyResponse(response: Response, headers: Headers, body: BodyInit | null): Response {
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Same document policy as the Bun server. Workers freezes headers on
 * `Response.redirect` and other runtime responses, so this never writes the
 * original header list. Non-HTML bodies, including redirects and streams, are
 * forwarded unread.
 */
export async function withDashboardHeaders(response: Response): Promise<Response> {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) {
    if (response.headers.has("Cache-Control")) return response;
    const headers = cloneHeaders(response.headers);
    headers.set("Cache-Control", "no-store");
    const body = BODYLESS.has(response.status) ? null : response.body;
    return copyResponse(response, headers, body);
  }
  const html = await response.text();
  const headers = cloneHeaders(response.headers);
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "no-store");
  headers.set(
    "Content-Security-Policy",
    dashboardContentSecurityPolicy(html, dashboardConnectSources()),
  );
  return copyResponse(response, headers, html);
}
