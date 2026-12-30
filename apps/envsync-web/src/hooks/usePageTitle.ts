import { useEffect } from "react";

const PRODUCT = "EnvSync Cloud";

/** Names the browser tab after the page, and gives the name back when the page goes. */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} | ${PRODUCT}`;
    return () => {
      document.title = PRODUCT;
    };
  }, [title]);
}
