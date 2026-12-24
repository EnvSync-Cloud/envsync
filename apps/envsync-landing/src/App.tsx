import type { ComponentType } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { 
  createBrowserRouter,
  createRoutesFromElements,
  Outlet,
  Route,
  RouterProvider,
} from "react-router-dom";
import { CookieConsent } from "@/components/consent/CookieConsent";
import { RouteChangeTracker } from "@/telemetry";
import Index from "./pages/Index";

const queryClient = new QueryClient();

// A tab opened before a deploy can ask for a page file that no longer exists.
// Load the page the visitor asked for from the new build, once per page and build.
function reloadForNewBuild() {
  const pending = router.state.navigation.location;
  const target = new URL(pending ? router.createHref(pending) : window.location.href, window.location.href).href;
  // The entry file name has a content hash, so import.meta.url identifies the build.
  const attempt = `${import.meta.url} ${target}`;
  try {
    if (sessionStorage.getItem("envsync-page-reload") === attempt) return false;
    sessionStorage.setItem("envsync-page-reload", attempt);
  } catch {
    return false;
  }
  if (target === window.location.href) window.location.reload();
  else window.location.assign(target);
  return true;
}

// Home is in the entry bundle. Every other page loads when its route is visited.
const page = (load: () => Promise<ComponentType>) => async () => {
  try {
    return { Component: await load() };
  } catch (error) {
    if (!reloadForNewBuild()) throw error;
    // Keep the current page on screen until the browser leaves it.
    return new Promise<never>(() => {});
  }
};

const TelemetryLayout = () => (
  <>
    <RouteChangeTracker />
    <Outlet />
  </>
);

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<TelemetryLayout />}>
      <Route path="/" element={<Index />} />
      <Route path="/pricing" lazy={page(() => import("./pages/Pricing").then((m) => m.default))} />
      <Route path="/about" lazy={page(() => import("./pages/About").then((m) => m.default))} />
      <Route path="/trust" lazy={page(() => import("./pages/Trust").then((m) => m.default))} />
      <Route path="/onboarding" lazy={page(() => import("./pages/Onboarding").then((m) => m.default))} />
      <Route path="/onboard" lazy={page(() => import("./pages/Onboard").then((m) => m.default))} />
      <Route path="/onboarding/accept-org-invite/:invite_code" lazy={page(() => import("./pages/AcceptOrgInvite").then((m) => m.default))} />
      <Route path="/onboarding/accept-user-invite/:invite_code" lazy={page(() => import("./pages/AcceptUserInvite").then((m) => m.default))} />
      <Route path="/integrations" lazy={page(() => import("./pages/Integrations").then((m) => m.default))} />
      <Route path="/products" lazy={page(() => import("./pages/products/Catalog").then((m) => m.Catalog))} />
      <Route path="/companies/startups" lazy={page(() => import("./pages/products/Companies").then((m) => m.StartupsPage))} />
      <Route path="/companies/msme" lazy={page(() => import("./pages/products/Companies").then((m) => m.MsmePage))} />
      <Route path="/companies/enterprise" lazy={page(() => import("./pages/products/Companies").then((m) => m.EnterprisePage))} />
      <Route path="/product/secrets" lazy={page(() => import("./pages/products/SecretsProduct").then((m) => m.SecretsProduct))} />
      <Route path="/product/certificates" lazy={page(() => import("./pages/products/CertificatesProduct").then((m) => m.CertificatesProduct))} />
      <Route path="/product/access" lazy={page(() => import("./pages/products/AccessProduct").then((m) => m.AccessProduct))} />
      <Route path="/product/security" lazy={page(() => import("./pages/products/SecurityProduct").then((m) => m.SecurityProduct))} />
      <Route path="/oss" lazy={page(() => import("./pages/MarketingDoc").then((m) => m.default))} />
      <Route path="/oss/minikms" lazy={page(() => import("./pages/products/MinikmsProduct").then((m) => m.MinikmsProduct))} />
      <Route path="/oss/encryption" lazy={page(() => import("./pages/products/EncryptionProduct").then((m) => m.EncryptionProduct))} />
      {import.meta.env.DEV && <Route path="/__showcase" lazy={page(() => import("./pages/Showcase").then((m) => m.default))} />}
      <Route path="*" lazy={page(() => import("./pages/NotFound").then((m) => m.default))} />
    </Route>
  )
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <RouterProvider router={router} />
      <CookieConsent />
      <Toaster />
      <Sonner />
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
