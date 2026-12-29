import type { ProductId } from "@/content/products";
import type { UseCaseId } from "@/content/use-cases";
import { nearby, type NearbyPart, type Preloads } from "@/lib/nearby";

/*
 * Everything here is fetched on its own. Import a part from this file, not from its own file,
 * and add it to the `preloadAll` of the route that shows it.
 */

export const Dashboard = nearby(async () => {
  const [{ Dashboard: Part }, { loadScreens }] = await Promise.all([
    import("@/components/dashboard/dashboard"),
    import("@/components/dashboard/screens"),
  ]);
  await loadScreens();
  return Part;
});
export const IntegrationWall = nearby(() =>
  import("@/components/drawings/integration-wall").then((file) => file.IntegrationWall),
);
export const KeyRings = nearby(() =>
  import("@/components/drawings/key-rings").then((file) => file.KeyRings),
);

export const AgentStory = nearby(() =>
  import("@/components/home/agent-story").then((file) => file.AgentStory),
);
export const RuleCards = nearby(() =>
  import("@/components/home/rule-cards").then((file) => file.RuleCards),
);
export const UseCaseList = nearby(() =>
  import("@/components/home/use-case-list").then((file) => file.UseCaseList),
);
export const Ripple = nearby(() => import("@/components/home/ripple").then((file) => file.Ripple));

export const HOME_PARTS = [AgentStory, RuleCards, KeyRings, IntegrationWall, UseCaseList, Ripple];

export const DEMOS: Record<UseCaseId, NearbyPart<object>> = {
  "coding-agents": nearby(() =>
    import("@/components/use-case/files-demo").then((file) => file.FilesDemo),
  ),
  "background-agents": nearby(() =>
    import("@/components/use-case/night-demo").then((file) => file.NightDemo),
  ),
  "database-access": nearby(() =>
    import("@/components/use-case/logins-demo").then((file) => file.LoginsDemo),
  ),
  "model-spend": nearby(() =>
    import("@/components/use-case/spend-demo").then((file) => file.SpendDemo),
  ),
  "production-changes": nearby(() =>
    import("@/components/use-case/production-demo").then((file) => file.ProductionDemo),
  ),
  "leaked-key": nearby(() =>
    import("@/components/use-case/leak-demo").then((file) => file.LeakDemo),
  ),
};

/** The body of each product page, and the parts inside it that wait for their own turn. */
export const BODIES: Record<ProductId, { Body: NearbyPart<object>; inside: Preloads[] }> = {
  "agent-access": {
    Body: nearby(() =>
      import("@/components/product/agent-access").then((file) => file.AgentAccess),
    ),
    inside: [Dashboard],
  },
  "secret-management": {
    Body: nearby(() =>
      import("@/components/product/secret-management").then((file) => file.SecretManagement),
    ),
    inside: [Dashboard, IntegrationWall],
  },
  minikms: {
    Body: nearby(() => import("@/components/product/minikms").then((file) => file.MiniKms)),
    inside: [KeyRings],
  },
};
