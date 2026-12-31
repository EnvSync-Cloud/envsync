import type { SVGProps } from "react";

import { ICONS, type IconName } from "./icon-paths";

export type { IconName };

/**
 * React redraws the inside of an element whenever this object is a new one, even with the same text.
 * A redraw between pressing and letting go of a button makes the browser drop the click.
 */
const SHAPES = Object.fromEntries(Object.entries(ICONS).map(([name, shape]) => [name, { __html: shape }])) as Record<
  IconName,
  { __html: string }
>;

export function Icon({ name, ...rest }: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="icon"
      dangerouslySetInnerHTML={SHAPES[name]}
      {...rest}
    />
  );
}
