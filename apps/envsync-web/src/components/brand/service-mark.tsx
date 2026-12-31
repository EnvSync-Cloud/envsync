import { useId } from "react";

import { AGENTS } from "@/components/ui/agent-button";

import { BRAND_MARKS } from "./brand-marks";
import { SERVICE_MARKS } from "./service-marks";

const SAME_LOGO: Record<string, string> = {
  "GitLab CI": "GitLab",
  "Bitbucket Pipelines": "Bitbucket",
  "Azure Pipelines": "Azure DevOps",
  "HCP Terraform": "Terraform Cloud",
};

const letters = (name: string) =>
  name
    .split(/[\s.]+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();

/** A service's logo by its brand id or its name, or its initials when there is none. */
export function ServiceMark({ name, brand }: { name: string; brand?: string | null }) {
  const own = useId().replace(/\W/g, "");
  const logo = (brand && BRAND_MARKS[brand]) || SERVICE_MARKS[SAME_LOGO[name] ?? name];
  if (!logo) {
    return (
      <span className="service-mark" aria-hidden="true">
        {letters(name)}
      </span>
    );
  }
  // Two copies of a logo on one page would otherwise share the ids of its gradients.
  const svg = logo
    .replace(/id="([^"]+)"/g, `id="${own}$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${own}$1)`)
    .replace(/href="#([^"]+)"/g, `href="#${own}$1"`);
  return <span className="service-mark" data-logo aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** The logo of a coding agent, such as Claude Code. */
export function AgentMark({ name }: { name: string }) {
  const gradient = useId();
  const agent = AGENTS.find((one) => one.name === name);
  if (!agent) return <ServiceMark name={name} />;
  const hue = agent.fill === "gradient";
  return (
    <span className="service-mark" data-logo aria-hidden="true">
      <svg viewBox={agent.box}>
        {hue && (
          <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="12" x2="12" y1="3" y2="21">
            <stop stopColor="#B1A7FF" />
            <stop offset="1" stopColor="#3941FF" />
          </linearGradient>
        )}
        <path d={agent.path} fill={hue ? `url(#${gradient})` : agent.fill} fillRule="evenodd" />
      </svg>
    </span>
  );
}
