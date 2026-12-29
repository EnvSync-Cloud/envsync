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
};

/** Files from the previous site that other places may still link to. */
const LEGACY_FILES: Record<string, string> = {
  "/EnvSyncBannerBGWDL.png": "/share/home.png",
  "/security.txt": "/.well-known/security.txt",
};

/** Pages whose address holds a code, so no file can be built for them ahead of time. */
export const SHELL_PATHS = [
  "/onboarding/accept-org-invite/*",
  "/onboarding/accept-user-invite/*",
] as const;

export function legacyTarget(pathname: string): string | undefined {
  return LEGACY_PATHS[pathname.replace(/\/+$/, "") || "/"];
}

export function redirectsFile(shellPath: string): string {
  const moved = Object.entries({ ...LEGACY_PATHS, ...LEGACY_FILES }).map(
    ([from, to]) => `${from} ${to} 301`,
  );
  const shells = SHELL_PATHS.map((from) => `${from} ${shellPath} 200`);
  return [...moved, ...shells, ""].join("\n");
}
