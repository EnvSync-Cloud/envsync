import { CommandPalette } from "@/components/CommandPalette";
import { CookieConsentFooter } from "@/components/consent/CookieConsent";
import { Header } from "@/components/Header";
import { KeyboardShortcutsDialog } from "@/components/KeyboardShortcutsDialog";
import { NotificationCenter } from "@/components/NotificationCenter";
import { Sidebar } from "@/components/Sidebar";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useProductTour } from "@/components/product-tour/use-product-tour";
import { useAuthContext } from "@/contexts/auth";
import { useSidebar } from "@/hooks/useSidebar";
import { redirectToLogin } from "@/api";
import { Outlet, useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";

export const RootLayout = () => {
  const { user, isAuthenticated, isLoading, authError } = useAuthContext();
  const { sidebarExpanded, toggleSidebar } = useSidebar();
  const { pathname } = useLocation();
  const isDashboard = pathname === "/" || pathname.startsWith("/dashboard");
  useProductTour({ autoStart: isAuthenticated && isDashboard, enabled: isAuthenticated });

  const [menuOpen, setMenuOpen] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  // A new page closes the small-screen menu. If the control that had the focus is gone,
  // the focus goes to the page instead of the top of the document.
  useEffect(() => {
    setMenuOpen(false);
    if (document.activeElement === document.body) mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  // Save sidebar state to localStorage whenever it changes
  useEffect(() => {
    try {
      localStorage.setItem(
        "envsync-sidebar-expanded",
        JSON.stringify(sidebarExpanded)
      );
    } catch (error) {
      console.warn("Failed to save sidebar state to localStorage:", error);
    }
  }, [sidebarExpanded]);

  // Keyboard shortcut to toggle sidebar
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "b") {
        event.preventDefault();
        toggleSidebar();
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key === "S"
      ) {
        event.preventDefault();
        toggleSidebar();
      }
    };

    if (isAuthenticated && user) {
      document.addEventListener("keydown", handleKeyDown);
    }

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isAuthenticated, user, toggleSidebar]);

  if (isLoading) {
    return (
      <div className="flex h-screen flex-col bg-background">
        <div className="flex flex-1 flex-col items-center justify-center">
          <div className="flex flex-col items-center space-y-4">
            <div className="relative">
              <img
                src="/EnvSync.svg"
                alt="EnvSync"
                className="size-16 animate-pulse"
              />
            </div>
            <p className="text-muted-foreground text-sm">Loading your organization...</p>
          </div>
        </div>
        <CookieConsentFooter />
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <div className="flex min-h-screen flex-col bg-background">
        <div className="flex flex-1 flex-col items-center justify-center px-4">
          <div className="max-w-md w-full space-y-6 text-center">
            <div className="mx-auto mb-6">
              <img src="/EnvSync.svg" alt="EnvSync" className="w-20 h-20 mx-auto" />
            </div>
            <h2 className="text-2xl font-medium text-foreground">
              Authentication Required
            </h2>
            <p className="text-muted-foreground">
              {authError ?? "You need to be signed in to access EnvSync."}
            </p>
            <div className="pt-4">
              <button
                onClick={() => void redirectToLogin()}
                className="px-6 py-2.5 bg-primary hover:bg-primary-hover text-primary-foreground font-medium rounded-lg transition-colors"
              >
                Sign In
              </button>
            </div>
            <p className="text-sm text-muted-foreground">
              Still can't get in?{" "}
              <button
                type="button"
                onClick={() => {
                  localStorage.clear();
                  window.location.reload();
                }}
                className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
              >
                Reset EnvSync in this browser
              </button>
            </p>
          </div>
        </div>
        <CookieConsentFooter />
      </div>
    );
  }

  return (
    <>
      <div data-testid="app-shell" className="flex h-screen overflow-hidden bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-background"
          onClick={(event) => {
            event.preventDefault();
            mainRef.current?.focus();
          }}
        >
          Skip to the page
        </a>
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetContent side="left" hideCloseButton className="w-64 border-r-0 p-0 md:hidden">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">Pages in this product</SheetDescription>
            <Sidebar expanded closeLabel="Close menu" onToggle={() => setMenuOpen(false)} />
          </SheetContent>
        </Sheet>
        <div
          className={`fixed left-0 top-0 z-30 hidden h-full md:block transition-all duration-300 ease-in-out ${
            sidebarExpanded ? "w-64" : "w-16"
          }`}
        >
          <Sidebar expanded={sidebarExpanded} onToggle={toggleSidebar} />
        </div>
        <div
          className={`flex h-screen min-w-0 flex-1 flex-col overflow-hidden transition-all duration-300 ease-in-out ${
            sidebarExpanded ? "md:ml-64" : "md:ml-16"
          }`}
        >
          <div className="flex-shrink-0">
            <Header onOpenMenu={() => setMenuOpen(true)} />
          </div>
          <main id="main-content" ref={mainRef} tabIndex={-1} className="flex-1 overflow-y-auto focus:outline-none">
            <div className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-6">
              <Outlet />
            </div>
          </main>
          <CookieConsentFooter />
        </div>
      </div>
      <CommandPalette />
      <KeyboardShortcutsDialog />
      <NotificationCenter />
    </>
  );
};

export default RootLayout;
