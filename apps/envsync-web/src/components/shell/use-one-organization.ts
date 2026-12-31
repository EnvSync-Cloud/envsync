import { useEffect, useRef } from "react";

import { canLead, joinAddress, splitAddress } from "@/lib/org-address";

type Opened = { id: string; slug: string };

const here = (slug: string) =>
  joinAddress({ slug, path: splitAddress(location.pathname).path }) + location.search + location.hash;

/**
 * A session is in one organization at a time, and every tab shares it. A tab left behind in another
 * organization would save into the wrong one, so it opens its own address again when someone comes
 * back to it. Not sooner: two tabs in two organizations would keep switching each other.
 */
export function useOneOrganization({ id, slug }: Opened) {
  const first = useRef(id);
  useEffect(() => {
    if (id !== first.current) return location.reload();
    // Someone changed the slug, so the address in this tab would no longer open.
    if (canLead(slug) && splitAddress(location.pathname).slug !== slug) return location.replace(here(slug));

    let other: Opened | null = null;
    const tabs = new BroadcastChannel("envsync-organization");
    tabs.onmessage = ({ data }: MessageEvent<Opened>) => {
      other = data.id === id && data.slug === slug ? null : data;
    };
    tabs.postMessage({ id, slug } satisfies Opened);
    const catchUp = () => {
      if (!other || document.visibilityState !== "visible") return;
      if (other.id === id) location.replace(here(other.slug));
      else location.reload();
    };
    window.addEventListener("focus", catchUp);
    document.addEventListener("visibilitychange", catchUp);
    return () => {
      tabs.close();
      window.removeEventListener("focus", catchUp);
      document.removeEventListener("visibilitychange", catchUp);
    };
  }, [id, slug]);
}
