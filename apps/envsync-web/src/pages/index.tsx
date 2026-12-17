import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Suspense, lazy, useMemo } from "react";
import { RouteChangeTracker } from "@/telemetry";
import { getWebRoutes } from "@/modules/load-modules";

import { LegacyRedirect } from "@/components/LegacyRedirect";
import { useAuthContext } from "@/contexts/auth";
import { hasEntitledFeature } from "@/lib/entitlements";
import RootLayout from "@/layout/root";
import type { WebRouteDefinition } from "@/modules/types";

const Showcase = lazy(() => import("./Showcase"));
const NotFoundPage = lazy(() => import("./NotFound"));

const webRoutes = getWebRoutes();

function RouteFallback() {
  return (
    <div className="flex min-h-[240px] items-center justify-center text-sm text-muted-foreground">
      Loading…
    </div>
  );
}

function RouteElement({ route }: { route: WebRouteDefinition }) {
  const { user } = useAuthContext();
  const loader = route.loadComponent;
  const Component = useMemo(
    () => (loader ? lazy(loader) : () => null),
    [loader],
  );
  const required = [route.requiredFeature, route.requiredFlag].filter(
    (feature): feature is string => Boolean(feature),
  );
  if (required.some((feature) => !hasEntitledFeature(user, feature))) {
    return (
      <Suspense fallback={<RouteFallback />}>
        <NotFoundPage />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
      <Component />
    </Suspense>
  );
}

function renderRoute(route: WebRouteDefinition) {
  if (route.redirectTo) {
    return (
      <Route
        key={route.id}
        path={route.path}
        element={<LegacyRedirect to={route.redirectTo} />}
      />
    );
  }

  if (route.index) {
    return <Route key={route.id} index element={<RouteElement route={route} />} />;
  }

  return <Route key={route.id} path={route.path} element={<RouteElement route={route} />} />;
}

export const AppRoutes = () => {
  const rootRoutes = webRoutes.filter((route) => (route.layout ?? "root") === "root");
  const standaloneRoutes = webRoutes.filter((route) => route.layout === "standalone");

  return (
    <BrowserRouter>
      <RouteChangeTracker />
      <Routes>
        <Route path="/" element={<RootLayout />}>
          {rootRoutes.map(renderRoute)}
        </Route>
        {standaloneRoutes.map(renderRoute)}
        {import.meta.env.DEV && (
          <Route
            path="/__showcase"
            element={
              <Suspense fallback={<RouteFallback />}>
                <Showcase />
              </Suspense>
            }
          />
        )}
      </Routes>
    </BrowserRouter>
  );
};

export default AppRoutes;
