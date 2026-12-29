import type { SVGProps } from "react";

import { ICON_PATHS, type IconName } from "@/components/ui/icon-paths";
import { INTEGRATIONS } from "@/content/integrations";
import { cx } from "@/lib/cx";

type SvgProps = Omit<SVGProps<SVGSVGElement>, "name">;

export function Icon({ name, className = "size-[1em]", ...rest }: SvgProps & { name: IconName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cx("flex-none", className)}
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
      {...rest}
    />
  );
}

const GITHUB_PATH = INTEGRATIONS.find(({ name }) => name === "GitHub")?.path;

export function GitHubMark({ className = "size-4.5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx("flex-none", className)}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={GITHUB_PATH} />
    </svg>
  );
}

/** Its tail draws in when the link or button around it is hovered. See `drawings.css`. */
export function Arrow() {
  return (
    <svg viewBox="0 0 16 16" className="arrow" aria-hidden="true">
      <path className="arrow-tail" d="M2.5 8H12" pathLength="1" />
      <path className="arrow-head" d="M7.5 3.8L11.7 8L7.5 12.2" />
    </svg>
  );
}
