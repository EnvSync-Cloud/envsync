/**
 * Addresses from the previous site that people and search engines still hold.
 * The build turns this into Cloudflare's `_redirects`; the not-found page reads
 * it for the dev server, which has no redirect rules of its own.
 */
export const LEGACY_PATHS: Record<string, string> = {
  "/products": "/#products",
  "/integrations": "/#integrations",
  "/product/secrets": "/products/secret-management",
  "/product/certificates": "/products/secret-management",
  "/product/access": "/products/secret-management",
  "/product/security": "/products/secret-management",
  "/oss": "/",
  "/oss/minikms": "/products/minikms",
  "/oss/encryption": "/products/minikms",
  "/companies/startups": "/pricing",
  "/companies/msme": "/pricing",
  "/companies/enterprise": "/pricing",
  "/onboarding": "/auth",
  "/onboard": "/auth",
};

/**
 * Splat (prefix) redirects. The portion after the prefix becomes `:splat` and
 * is substituted into the target. Preserves invite codes from legacy invite
 * links so people with old emails or bookmarks land on the new auth card with
 * their code intact.
 */
export const LEGACY_SPLATS: Array<{ from: string; to: string }> = [
  { from: "/onboarding/accept-org-invite", to: "/auth?invite_code=:splat" },
  { from: "/onboarding/accept-user-invite", to: "/auth?invite_code=:splat" },
];

/** Files from the previous site that other places may still link to. */
const LEGACY_FILES: Record<string, string> = {
  "/EnvSyncBannerBGWDL.png": "/share/home.png",
  "/security.txt": "/.well-known/security.txt",
};

/** Pages whose address holds a code, so no file can be built for them ahead of time. */
export const SHELL_PATHS = [] as const;

export function legacyTarget(pathname: string): string | undefined {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (LEGACY_PATHS[normalized]) return LEGACY_PATHS[normalized];
  for (const { from, to } of LEGACY_SPLATS) {
    if (normalized === from) return to.replace(":splat", "");
    const prefix = `${from}/`;
    if (normalized.startsWith(prefix)) {
      const splat = normalized.slice(prefix.length);
      return to.replace(":splat", encodeURIComponent(splat));
    }
  }
  return undefined;
}

export function redirectsFile(shellPath: string): string {
  const moved = Object.entries({ ...LEGACY_PATHS, ...LEGACY_FILES }).map(
    ([from, to]) => `${from} ${to} 301`,
  );
  const splats = LEGACY_SPLATS.map(({ from, to }) => `${from}/* ${to} 301`);
  const shells = SHELL_PATHS.map((from) => `${from} ${shellPath} 200`);
  return [...moved, ...splats, ...shells, ""].join("\n");
}
