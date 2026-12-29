import { CatchBoundary, lazyRouteComponent, useHydrated } from "@tanstack/react-router";
import { Hydrate } from "@tanstack/react-start";
import { load, visible } from "@tanstack/react-start/hydration";
import { type ComponentType, type ReactNode, useMemo, useState } from "react";

const AHEAD = visible({ rootMargin: "400px" });
const NOW = load();

function Near({ children }: { children: ReactNode }) {
  // Only a page that arrived as HTML has something to show while it waits.
  // After a click inside the site the code is already here, because the route's loader fetched it.
  const arrivedAsHtml = !useHydrated();
  const [when] = useState(arrivedAsHtml ? AHEAD : NOW);
  // `useHydrated` renders this again right after the page starts. A new element here would make
  // React throw the waiting HTML away and leave a gap, so it has to be the same one.
  return useMemo(
    () => (
      <Hydrate when={when} split={false}>
        {children}
      </Hydrate>
    ),
    [when, children],
  );
}

export type Preloads = { preload: () => Promise<void> };
export type NearbyPart<P> = ComponentType<P> & Preloads;

/**
 * A part of the page whose code loads as it comes close to the screen. Its HTML is there from
 * the start. The route's loader must await `preload`, or the part is missing from that HTML.
 */
export function nearby<P extends object>(importer: () => Promise<ComponentType<P>>): NearbyPart<P> {
  const Part = lazyRouteComponent(async () => ({
    default: (await importer()) as (props: object) => ReactNode,
  }));
  const Nearby = (props: P) => (
    // If its code can't be fetched, only this part goes missing.
    <CatchBoundary getResetKey={() => "part"} errorComponent={() => null}>
      <Near>
        <Part {...props} />
      </Near>
    </CatchBoundary>
  );
  return Object.assign(Nearby, {
    preload: async () => {
      await Part.preload?.();
    },
  });
}

export const preloadAll = async (parts: Preloads[]) => {
  await Promise.all(parts.map((part) => part.preload()));
};
