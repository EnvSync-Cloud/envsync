export type ProductId = "secrets" | "agent-access" | "organization";

export interface ProductDefinition {
  id: ProductId;
  name: string;
  homeHref: string;
}

export interface ShellContext {
  product: ProductId;
  appId: string | null;
  isProjectRoute: boolean;
}

export const PRODUCTS: ProductDefinition[] = [
  { id: "secrets", name: "Secret Management", homeHref: "/projects" },
  { id: "agent-access", name: "Agent Access", homeHref: "/org/agent-access" },
  { id: "organization", name: "Organization", homeHref: "/org/access" },
];

/** Sidebar order inside Agent Access; first allowed item is the product home. */
export const AGENT_ACCESS_NAV_ITEMS = [
  { id: "agent-vault", href: "/org/agent-access" },
  { id: "mcp-agents", href: "/org/mcp-agents" },
  { id: "byok-agent", href: "/agent" },
  { id: "ai-gateway", href: "/org/ai-providers" },
  { id: "agent-workspace", href: "/org/agent-workspace" },
] as const;

export const AGENT_ACCESS_NAV_IDS: ReadonlySet<string> = new Set(
  AGENT_ACCESS_NAV_ITEMS.map((item) => item.id),
);

export const LAST_PROJECT_STORAGE_PREFIX = "envsync-last-project-id";

export function lastProjectStorageKey(orgId: string) {
  return `${LAST_PROJECT_STORAGE_PREFIX}:${orgId}`;
}

const RESERVED_PROJECT_SEGMENTS = new Set(["create", "pit", "rotation", "dynamic-secrets"]);

export function getAppIdFromPath(pathname: string): string | null {
  const projectMatch = pathname.match(/^\/projects\/([^/]+)/);
  if (projectMatch && !RESERVED_PROJECT_SEGMENTS.has(projectMatch[1])) {
    return projectMatch[1];
  }

  const legacyPitMatch = pathname.match(/^\/applications\/pit\/([^/]+)/);
  if (legacyPitMatch) {
    return legacyPitMatch[1];
  }

  const legacyAppMatch = pathname.match(/^\/applications\/([^/]+)/);
  if (legacyAppMatch && !RESERVED_PROJECT_SEGMENTS.has(legacyAppMatch[1])) {
    return legacyAppMatch[1];
  }

  return null;
}

function pathIs(pathname: string, base: string) {
  return pathname === base || pathname.startsWith(`${base}/`);
}

function isAgentAccessPath(pathname: string) {
  return (
    pathIs(pathname, "/agent")
    || pathIs(pathname, "/org/agent-access")
    || pathIs(pathname, "/org/mcp-agents")
    || pathIs(pathname, "/org/ai-providers")
    || pathIs(pathname, "/org/agent-workspace")
    || pathIs(pathname, "/org/agent-vault")
  );
}

function isOrganizationPath(pathname: string) {
  return (
    pathname === "/org"
    || pathname.startsWith("/org/")
    || pathname === "/organisation"
    || pathname.startsWith("/organisation/")
    || pathname === "/certificates"
    || pathname.startsWith("/certificates/")
    || pathname === "/gpgkeys"
    || pathname.startsWith("/gpgkeys/")
    || pathname === "/users"
    || pathname.startsWith("/users/")
    || pathname === "/teams"
    || pathname.startsWith("/teams/")
    || pathname === "/roles"
    || pathname.startsWith("/roles/")
    || pathname === "/webhooks"
    || pathname.startsWith("/webhooks/")
    || pathname === "/change-requests"
    || pathname.startsWith("/change-requests/")
    || pathname === "/audit"
    || pathname.startsWith("/audit/")
    || pathname === "/apikeys"
    || pathname.startsWith("/apikeys/")
    || pathname === "/settings"
    || pathname.startsWith("/settings/")
  );
}

export function getShellContext(pathname: string): ShellContext {
  const appId = getAppIdFromPath(pathname);

  if (isAgentAccessPath(pathname)) {
    return { product: "agent-access", appId, isProjectRoute: appId !== null };
  }

  if (isOrganizationPath(pathname)) {
    return { product: "organization", appId, isProjectRoute: appId !== null };
  }

  return { product: "secrets", appId, isProjectRoute: appId !== null };
}

export function agentAccessHomeHref(allowedNavIds: readonly string[] = []) {
  const match = AGENT_ACCESS_NAV_ITEMS.find((item) => allowedNavIds.includes(item.id));
  return match?.href ?? "/org/agent-access";
}

export function visibleProducts(
  allowedNavIds: readonly string[],
  _currentProduct?: ProductId,
): ProductDefinition[] {
  // Agent Access appears in the menu only when at least one of its nav items is allowed.
  // The switcher trigger can still show the active product name from PRODUCTS.
  return PRODUCTS.filter((item) => {
    if (item.id !== "agent-access") return true;
    return AGENT_ACCESS_NAV_ITEMS.some((nav) => allowedNavIds.includes(nav.id));
  });
}

export function readLastProjectId(orgId?: string | null): string | null {
  if (!orgId) return null;
  try {
    return localStorage.getItem(lastProjectStorageKey(orgId));
  } catch {
    return null;
  }
}

export function writeLastProjectId(orgId: string | null | undefined, appId: string) {
  if (!orgId) return;
  try {
    localStorage.setItem(lastProjectStorageKey(orgId), appId);
  } catch {
    // ignore quota / private-mode failures
  }
}

export function clearLastProjectId(orgId?: string | null) {
  try {
    if (orgId) {
      localStorage.removeItem(lastProjectStorageKey(orgId));
      return;
    }

    localStorage.removeItem(LAST_PROJECT_STORAGE_PREFIX);
    const stale: string[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (key?.startsWith(`${LAST_PROJECT_STORAGE_PREFIX}:`)) {
        stale.push(key);
      }
    }
    for (const key of stale) {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore quota / private-mode failures
  }
}

export function secretsHomeHref(projectIds: string[] = [], orgId?: string | null) {
  const lastProjectId = readLastProjectId(orgId);
  if (lastProjectId && projectIds.includes(lastProjectId)) {
    return `/projects/${lastProjectId}`;
  }
  return "/projects";
}

export function productHomeHref(
  product: ProductId,
  projectIds: string[] = [],
  orgId?: string | null,
  allowedNavIds: readonly string[] = [],
) {
  if (product === "secrets") return secretsHomeHref(projectIds, orgId);
  if (product === "agent-access") return agentAccessHomeHref(allowedNavIds);
  const match = PRODUCTS.find((item) => item.id === product);
  return match?.homeHref ?? "/projects";
}

export function isProjectPitPath(pathname: string) {
  return /(?:^|\/)pit(?:\/|$)/.test(pathname);
}
