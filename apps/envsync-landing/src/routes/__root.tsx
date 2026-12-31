import {
  createRootRoute,
  HeadContent,
  Outlet,
  Scripts,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { CookieConsent } from "@/components/cookies/cookie-consent";
import { Footer } from "@/components/site/footer";
import { Header } from "@/components/site/header";
import { NotFound } from "@/components/site/not-found";
import { announcerProps } from "@/lib/announce";
import { LOOK_SCRIPT } from "@/lib/look";
import { revealOnScroll } from "@/lib/reveal";
import { STRUCTURED_DATA } from "@/lib/structured-data";
import styles from "@/styles/app.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#0a0a0a" },
      { title: "EnvSync" },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      ...["FunnelDisplay", "FunnelSans"].map((font) => ({
        rel: "preload",
        href: `/fonts/${font}.woff2`,
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous" as const,
      })),
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "icon", type: "image/svg+xml", href: "/app-icon.svg" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),
  shellComponent: Document,
  component: Site,
  notFoundComponent: NotFound,
});

function Document({ children }: { children: ReactNode }) {
  return (
    // The look script changes `<html>` before React starts, so its attributes may differ.
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: LOOK_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
        {/* A plain script so it has run before any module reads the config. */}
        <script src="/runtime-config.js" />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/** After a page change, focus moves to the new heading so a keyboard starts from there. */
function useFocusHeading() {
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onRendered", ({ fromLocation, pathChanged, toLocation }) => {
        if (!fromLocation || !pathChanged || toLocation.hash) return;
        document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
      }),
    [router],
  );
}

/** The address changes before the new page is there, so this waits for the router to say so. */
function useReveal() {
  const router = useRouter();
  useEffect(() => {
    let stop = revealOnScroll();
    const unsubscribe = router.subscribe("onRendered", ({ fromLocation, pathChanged }) => {
      if (!fromLocation || !pathChanged) return;
      stop();
      // The router goes back to the top right after this signal. Measured any sooner, everything
      // would seem to be above the screen already.
      const frame = requestAnimationFrame(() => {
        stop = revealOnScroll();
      });
      stop = () => cancelAnimationFrame(frame);
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [router]);
}

export function showsMarketingChrome(pathname: string) {
  return pathname !== "/auth" && !pathname.startsWith("/auth/");
}

function Site() {
  useFocusHeading();
  useReveal();
  const { pathname } = useLocation();
  const marketing = showsMarketingChrome(pathname);
  return (
    <>
      {marketing && <Header />}
      <div key={pathname} className="contents">
        <Outlet />
      </div>
      {marketing && <Footer />}
      {marketing && <CookieConsent />}
      <div {...announcerProps} />
    </>
  );
}
