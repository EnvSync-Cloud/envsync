/**
 * Every page inside the dashboard has its organization's slug in front: `/acme/projects`. The router
 * takes the slug off before it looks for a page and puts it back on every link, so the rest of the
 * app works with `/projects`.
 */

/** Pages that open without an organization, and the folders the server sends files from. */
const OPEN = new Set([
  "accept-invite",
  "api",
  "assets",
  "auth",
  "fonts",
  "healthz",
  "login",
  "logos",
  "onboard",
  "onboarding",
  "org",
  "setup",
]);
const DASHBOARD = new Set([
  "activity",
  "agents",
  "ai-providers",
  "mcp",
  "projects",
  "requests",
  "settings",
  "threads",
]);

const firstPart = (path: string) => (path.split("/", 2)[1] ?? "").toLowerCase();

/** The same names as `RESERVED_SLUGS` in the API, which stops an organization from taking one. */
export const isReserved = (part: string) => {
  const name = part.toLowerCase();
  return OPEN.has(name) || DASHBOARD.has(name) || name.startsWith("_");
};

/**
 * An organization older than the reserved names can still have one of them. It keeps the addresses
 * without a slug, because the ones with it would open another page.
 */
export const canLead = (slug: string) => !/^\.{0,2}$/.test(slug) && !isReserved(slug);

/** Whether a page outside the dashboard answers at this path. */
export const isOpenPath = (path: string) => OPEN.has(firstPart(path));

function decoded(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export type Address = { slug: string | null; path: string };

/** Takes the slug off the path of a public address. */
export function splitAddress(pathname: string): Address {
  const part = pathname.split("/", 2)[1] ?? "";
  const slug = decoded(part);
  const path = pathname.slice(part.length + 1) || "/";
  if (!canLead(slug) || isOpenPath(path)) return { slug: null, path: pathname };
  return { slug, path };
}

/** Puts the slug in front of a path the router knows. */
export function joinAddress({ slug, path }: Address) {
  if (slug === null || !canLead(slug) || isOpenPath(path)) return path;
  return `/${encodeURIComponent(slug)}${path === "/" ? "" : path}`;
}

/**
 * Where a dashboard address with no organization in front should send the browser.
 * Null when the address already names one, isn't a dashboard page, or the slug can't lead.
 * `search` includes the leading `?` when there is one.
 */
export function organizationTarget(pathname: string, search: string, slug: string | null): string | null {
  if (!slug || !canLead(slug)) return null;
  const address = splitAddress(pathname);
  if (address.slug !== null || !DASHBOARD.has(firstPart(address.path))) return null;
  return joinAddress({ slug, path: address.path }) + search;
}

/** The two halves of the router's `rewrite`. Each router needs its own, since the server runs one per visitor. */
export function addressRewrite() {
  let slug: string | null = null;
  return {
    input: ({ url }: { url: URL }) => {
      const address = splitAddress(url.pathname);
      if (address.slug !== null) slug = address.slug;
      url.pathname = address.path;
      return url;
    },
    output: ({ url }: { url: URL }) => {
      url.pathname = joinAddress({ slug, path: url.pathname });
      return url;
    },
  };
}
