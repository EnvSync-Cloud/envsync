import { useId } from "react";

import { serviceLogos } from "./service-logos";

/** The logo of a service from our own list, or its first letters. */
export function ServiceMark({ id, name }: { id?: string; name: string }) {
  const own = useId().replace(/\W/g, "");
  const logo = id && serviceLogos[id];
  if (!logo) {
    const letters = name.split(/[\s.]+/).slice(0, 2);
    return (
      <span className="service-mark" aria-hidden="true">
        {letters.map((word) => word[0]).join("").toUpperCase()}
      </span>
    );
  }
  // The same logo can be on the page twice, and its gradients are found by id.
  const html = logo
    .replace(/id="([^"]+)"/g, `id="${own}$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${own}$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${own}$1"`);
  return (
    <span className="service-mark" data-logo aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
  );
}
