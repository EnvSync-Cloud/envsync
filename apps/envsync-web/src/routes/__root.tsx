import { Tooltip } from "@base-ui/react/tooltip";
import { createRootRoute, HeadContent, Outlet, Scripts, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";

import { Toasts } from "@/components/ui/toast";
import { loadPage } from "@/data/session.functions";
import { PreferencesProvider } from "@/lib/use-preferences";
import styles from "@/styles/app.css?url";
import { Telemetry } from "@/telemetry/telemetry";

const font = (name: string) => ({
  rel: "preload",
  href: `/fonts/${name}.woff2`,
  as: "font",
  type: "font/woff2",
  crossOrigin: "anonymous" as const,
});

export const Route = createRootRoute({
  loader: () => loadPage(),
  staleTime: Number.POSITIVE_INFINITY,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "robots", content: "noindex" },
      { name: "theme-color", media: "(prefers-color-scheme: light)", content: "#f1f0ee" },
      { name: "theme-color", media: "(prefers-color-scheme: dark)", content: "#0a0a0a" },
    ],
    links: [
      { rel: "stylesheet", href: styles },
      font("EnvSyncSans-Regular"),
      font("EnvSyncSans-Medium"),
      { rel: "icon", href: "/favicon.ico", sizes: "32x32" },
      { rel: "icon", href: "/app-icon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),
  shellComponent: Document,
  component: Root,
});

function Document({ children }: { children: ReactNode }) {
  const theme = useRouterState({
    select: (state) => {
      const page = state.matches[0]?.loaderData as Awaited<ReturnType<typeof loadPage>> | undefined;
      return page?.preferences.theme;
    },
  });
  return (
    <html
      lang="en"
      data-theme={theme && theme !== "system" ? theme : undefined}
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function Root() {
  const { preferences, config } = Route.useLoaderData();
  // Browser tests wait for this, because a click before React listens does nothing. The page inside
  // wakes up after this effect, so it waits until React has nothing left to do.
  useEffect(() => {
    const ready = () => (document.documentElement.dataset.ready = "");
    if (!("requestIdleCallback" in window)) return void setTimeout(ready, 200);
    requestIdleCallback(() => requestIdleCallback(ready));
  }, []);
  return (
    <PreferencesProvider start={preferences}>
      <Tooltip.Provider delay={500}>
        <Telemetry config={config} />
        <Outlet />
        <Toasts />
      </Tooltip.Provider>
    </PreferencesProvider>
  );
}
