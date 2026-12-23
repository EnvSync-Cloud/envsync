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
import About from "./pages/About";
import Onboarding from "./pages/Onboarding";
import Onboard from "./pages/Onboard";
import Integrations from "./pages/Integrations";
import NotFound from "./pages/NotFound";
import AcceptOrgInvite from "./pages/AcceptOrgInvite";
import AcceptUserInvite from "./pages/AcceptUserInvite";
import Showcase from "./pages/Showcase";
import MarketingDoc from "./pages/MarketingDoc";
import Pricing from "./pages/Pricing";
import Trust from "./pages/Trust";
import { AccessProduct } from "./pages/products/AccessProduct";
import { Catalog } from "./pages/products/Catalog";
import { CertificatesProduct } from "./pages/products/CertificatesProduct";
import { EnterprisePage, MsmePage, StartupsPage } from "./pages/products/Companies";
import { EncryptionProduct } from "./pages/products/EncryptionProduct";
import { MinikmsProduct } from "./pages/products/MinikmsProduct";
import { SecretsProduct } from "./pages/products/SecretsProduct";
import { SecurityProduct } from "./pages/products/SecurityProduct";

const queryClient = new QueryClient();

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
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/about" element={<About />} />
      <Route path="/trust" element={<Trust />} />
      <Route path="/onboarding" element={<Onboarding />} />
      <Route path="/onboard" element={<Onboard />} />
      <Route path="/onboarding/accept-org-invite/:invite_code" element={<AcceptOrgInvite />} />
      <Route path="/onboarding/accept-user-invite/:invite_code" element={<AcceptUserInvite />} />
      <Route path="/integrations" element={<Integrations />} />
      <Route path="/products" element={<Catalog />} />
      <Route path="/companies/startups" element={<StartupsPage />} />
      <Route path="/companies/msme" element={<MsmePage />} />
      <Route path="/companies/enterprise" element={<EnterprisePage />} />
      <Route path="/product/secrets" element={<SecretsProduct />} />
      <Route path="/product/certificates" element={<CertificatesProduct />} />
      <Route path="/product/access" element={<AccessProduct />} />
      <Route path="/product/security" element={<SecurityProduct />} />
      <Route path="/oss" element={<MarketingDoc />} />
      <Route path="/oss/minikms" element={<MinikmsProduct />} />
      <Route path="/oss/encryption" element={<EncryptionProduct />} />
      {import.meta.env.DEV && <Route path="/__showcase" element={<Showcase />} />}
      <Route path="*" element={<NotFound />} />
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
