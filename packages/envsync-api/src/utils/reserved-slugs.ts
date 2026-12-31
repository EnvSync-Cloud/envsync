/**
 * The dashboard's addresses start with an organization's slug, next to pages such as `/login`. An
 * organization with one of these slugs could not be opened by its address. Pages the dashboard has
 * today are checked by its `org-address.test.ts`; the rest are kept free for later.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
	"accept-invite",
	"account",
	"activity",
	"admin",
	"agents",
	"ai-providers",
	"api",
	"assets",
	"auth",
	"billing",
	"docs",
	"fonts",
	"healthz",
	"help",
	"home",
	"login",
	"logos",
	"logout",
	"mcp",
	"new",
	"onboard",
	"onboarding",
	"org",
	"organizations",
	"projects",
	"requests",
	"settings",
	"setup",
	"signup",
	"status",
	"support",
	"threads",
]);

export function isReservedSlug(slug: string): boolean {
	const name = slug.trim().toLowerCase();
	return RESERVED_SLUGS.has(name) || name.startsWith("_") || /^\.{1,2}$/.test(name);
}
