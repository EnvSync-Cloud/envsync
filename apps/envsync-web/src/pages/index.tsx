import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Suspense, lazy, useMemo, type ReactNode } from "react";
import { RouteChangeTracker } from "@/telemetry";
import { getWebRoutes } from "@/modules/load-modules";

import { CookieConsentFooter } from "@/components/consent/CookieConsent";
import { LegacyRedirect } from "@/components/LegacyRedirect";
import { useAuthContext } from "@/contexts/auth";
import { useFeatureFlagSnapshot } from "@/hooks/useFeatureFlag";
import { isGatedRouteAllowed } from "@/lib/feature-flags";
import RootLayout from "@/layout/root";
import type { WebRouteDefinition } from "@/modules/types";

const Showcase = import.meta.env.DEV ? lazy(() => import("./Showcase")) : null;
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
  const flags = useFeatureFlagSnapshot();
  const loader = route.loadComponent;
  const Component = useMemo(
    () => (loader ? lazy(loader) : () => null),
    [loader],
  );
  if (!isGatedRouteAllowed({
    feature: route.requiredFeature,
    flag: route.requiredFlag,
    anyFlags: route.requiredAnyFlags,
    user,
    flags,
  })) {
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

function StandaloneFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen bg-background pb-14">
      {children}
      <div className="fixed inset-x-0 bottom-0 z-40">
        <CookieConsentFooter />
      </div>
    </div>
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

  const element = route.layout === "standalone"
    ? <StandaloneFrame><RouteElement route={route} /></StandaloneFrame>
    : <RouteElement route={route} />;
  return <Route key={route.id} path={route.path} element={element} />;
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
        {Showcase && (
          <Route
            path="/__showcase"
            element={
              <StandaloneFrame>
                <Suspense fallback={<RouteFallback />}>
                  <Showcase />
                </Suspense>
              </StandaloneFrame>
            }
          />
        )}
      </Routes>
    </BrowserRouter>
  );
};

export default AppRoutes;
