/**
 * Product tour (Driver.js) step catalog and pure helpers.
 *
 * A step runs only when the organization has its feature (see the `steps` list
 * from `GET /api/product_tour`) and when its anchor element is on screen.
 * Steps the org does not have are skipped.
 * Keep the step ids in sync with PRODUCT_TOUR_STEPS in packages/envsync-api.
 */

export type ProductTourStatus =
  | "none"
  | "started"
  | "completed"
  | "skipped"
  | "dismissed";

export type ProductTourEvent = "started" | "completed" | "skipped" | "dismissed";

export interface ProductTourStepInfo {
  id: string;
  available: boolean;
}

export interface ProductTourState {
  enabled: boolean;
  status: ProductTourStatus;
  started_at: string | null;
  completed_at: string | null;
  skipped_at: string | null;
  dismissed_at: string | null;
  updated_at: string | null;
  auto_start: boolean;
  steps: ProductTourStepInfo[];
}

export interface ProductTourStepDefinition {
  id: string;
  title: string;
  body: string;
  /** First selector that resolves to a visible element wins. */
  selectors: readonly string[];
  side: "top" | "right" | "bottom" | "left";
}

export const PRODUCT_TOUR_STEPS: readonly ProductTourStepDefinition[] = [
  {
    id: "projects",
    title: "Projects",
    body: "Every app or service you manage lives in a project. Open a project to see its variables, secrets and environments.",
    selectors: ['[data-tour="tour-projects"]', '[data-testid="shell-nav-applications"]'],
    side: "right",
  },
  {
    id: "environments",
    title: "Environments",
    body: "Each project keeps configuration per environment — development, staging, production. Switch projects here to explore theirs.",
    selectors: [
      '[data-tour="tour-environments"]',
      '[data-testid="shell-nav-project-environments"]',
    ],
    side: "right",
  },
  {
    id: "secrets",
    title: "Secrets and variables",
    body: "Secrets and configuration live together in the secrets workspace. Values stay masked everywhere in the product.",
    selectors: ['[data-tour="tour-secrets"]', '[data-testid="shell-nav-project-secrets"]'],
    side: "right",
  },
  {
    id: "agent-vault",
    title: "Agent Vault",
    body: "The Agent Vault hands AI agents short-lived, scoped access instead of long-lived credentials.",
    selectors: ['[data-tour="tour-agent-vault"]', '[data-testid="shell-nav-agent-workspace"]'],
    side: "right",
  },
  {
    id: "ai-gateway",
    title: "AI Gateway usage",
    body: "AI Gateway usage shows model calls, tokens and spend for your organization — no prompts or responses.",
    selectors: ['[data-tour="tour-ai-gateway"]', '[data-testid="shell-nav-ai-gateway"]'],
    side: "left",
  },
  {
    id: "settings",
    title: "Settings",
    body: "Account, security and organization settings all live under your avatar menu.",
    selectors: [
      '[data-tour="tour-settings"]',
      '[data-testid="shell-nav-settings"]',
      '[data-testid="shell-nav-organisation"]',
    ],
    side: "bottom",
  },
];

export interface ResolvedTourStep {
  step: ProductTourStepDefinition;
  selector: string;
}

/**
 * Steps to run, in order: feature is available for the org and at least one
 * anchor is visible. Everything else is skipped.
 */
export function resolveTourSteps(
  steps: readonly ProductTourStepDefinition[],
  availability: readonly ProductTourStepInfo[],
  isVisible: (selector: string) => boolean,
): ResolvedTourStep[] {
  const resolved: ResolvedTourStep[] = [];
  for (const step of steps) {
    const info = availability.find((item) => item.id === step.id);
    if (info && !info.available) continue;
    const selector = step.selectors.find(isVisible);
    if (!selector) continue;
    resolved.push({ step, selector });
  }
  return resolved;
}

/**
 * Analytics payloads for the tour carry only step names and counts — never a
 * secret, a value or an email.
 */
export function tourAnalyticsPayload(
  stepId: string,
  count: number,
): { name: string; count: number } {
  return { name: stepId, count };
}

/** Auto-start only when the server says so and this session has not run it yet. */
export function shouldAutoStart(options: {
  state: Pick<ProductTourState, "enabled" | "auto_start"> | undefined;
  alreadyRanThisSession: boolean;
}): boolean {
  return Boolean(
    options.state?.enabled &&
      options.state.auto_start &&
      !options.alreadyRanThisSession,
  );
}
