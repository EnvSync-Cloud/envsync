import { PRODUCT_IDS, type ProductId, PRODUCTS } from "./products";
import { USE_CASE_IDS, USE_CASES, type UseCaseId } from "./use-cases";

interface SearchPage {
  /** The page's name in a search result. Under 65 characters, or it gets cut off. */
  title: string;
  /** What the result says below it. Under 160 characters. */
  description: string;
  /** Its short name in the trail under a result. The homepage has none. */
  crumb?: string;
  /** The large words on its share image. */
  headline: string;
}

const PRODUCT_TITLES: Record<ProductId, string> = {
  "agent-access": "Agent Access: secrets your AI agents never see | EnvSync",
  "secret-management": "Zero trust secret management for teams | EnvSync",
  minikms: "miniKMS: open source post-quantum key management | EnvSync",
};

const USE_CASE_TITLES: Record<UseCaseId, string> = {
  "coding-agents": "API keys for Claude Code, Cursor and Codex | EnvSync",
  "background-agents": "Short-lived access for CI and background agents | EnvSync",
  "database-access": "Temporary database logins for AI agents | EnvSync",
  "model-spend": "Daily spending limits for AI model keys | EnvSync",
  "production-changes": "Approvals for production secrets | EnvSync",
  "leaked-key": "What to do when an API key leaks | EnvSync",
};

/** Every page a search engine should list. Each one also gets a share image drawn from this. */
export const SEARCH_PAGES: Record<string, SearchPage> = {
  "/": {
    title: "EnvSync: the trust layer between your agents and your secrets",
    description:
      "Give agents access to your secrets, not the secrets themselves. Open source secret management, agent access and key management.",
    headline: "The trust layer between your agents and your secrets.",
  },
  "/pricing": {
    title: "Pricing | EnvSync",
    description:
      "Free for three people. Plus+ is $18 a month for the first five. Enterprise has no limits, and the open source version is free to run yourself.",
    crumb: "Pricing",
    headline: "Free for three people. Room for the rest.",
  },
  ...Object.fromEntries(
    PRODUCT_IDS.map((id) => [
      `/products/${id}`,
      {
        title: PRODUCT_TITLES[id],
        description: PRODUCTS[id].lead,
        crumb: PRODUCTS[id].name,
        headline: PRODUCTS[id].title,
      },
    ]),
  ),
  ...Object.fromEntries(
    USE_CASE_IDS.map((id) => [
      `/use-cases/${id}`,
      {
        title: USE_CASE_TITLES[id],
        description: USE_CASES[id].lead,
        crumb: USE_CASES[id].name,
        headline: USE_CASES[id].title,
      },
    ]),
  ),
  "/about": {
    title: "About the team | EnvSync",
    description:
      "Who builds EnvSync, and why the secrets of people, builds and agents need one place to live.",
    crumb: "About",
    headline: "Who builds EnvSync, and why.",
  },
  "/trust": {
    title: "Trust center: security controls and subprocessors | EnvSync",
    description:
      "A self-assessment of the security controls EnvSync runs, the ones still open, and who processes data for us.",
    crumb: "Trust center",
    headline: "The controls we run, and the ones still open.",
  },
  "/onboarding": {
    title: "Start free | EnvSync",
    description:
      "Create your organization on EnvSync. Enter your email and we send a link. Free for up to three people.",
    crumb: "Start free",
    headline: "Start free, with just your email.",
  },
};

/** `/use-cases/leaked-key` is drawn to `/share/use-cases-leaked-key.png`. */
export const shareImage = (path: string) =>
  `/share/${path === "/" ? "home" : path.slice(1).replaceAll("/", "-")}.png`;
