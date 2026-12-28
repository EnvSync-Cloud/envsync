const OAUTH_QUERY_KEYS = ["code", "state", "error", "error_description"] as const;

export function redactOAuthCallbackHref(href: string): string {
  try {
    const url = new URL(href);
    for (const key of OAUTH_QUERY_KEYS) url.searchParams.delete(key);
    return url.toString();
  } catch {
    return href;
  }
}

export function redactOAuthCallbackSearch(search: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const key of OAUTH_QUERY_KEYS) params.delete(key);
  const next = params.toString();
  return next ? `?${next}` : "";
}
