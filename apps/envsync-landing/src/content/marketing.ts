export type MarketingDoc = {
  path: string;
  eyebrow: string;
  title: string;
  lead: string;
  ctaLabel: string;
  ctaHref: string;
  illustration: string;
  illustrationAlt: string;
  capabilities: { title: string; body: string }[];
  steps: { title: string; body: string }[];
};

export const marketingDocs: MarketingDoc[] = [
  {
    path: "/oss",
    eyebrow: "Open source",
    title: "Run the same engine we run. On your cluster.",
    lead: "MIT core: one API, dashboard, CLI, SDKs, miniKMS. One organization. Change requests and recovery included. Enterprise modules stay proprietary — we don’t pretend otherwise.",
    ctaLabel: "View on GitHub",
    ctaHref: "https://github.com/EnvSync-Cloud/envsync",
    illustration: "/images/illustrations/oss.png",
    illustrationAlt: "A team around an open toolbox",
    capabilities: [
      { title: "One process", body: "envsync-api serves product routes. No second management API." },
      { title: "Deploy yourself", body: "Public @envsync-cloud/deploy. Postgres, Redis, miniKMS, and EnvSync identity." },
      { title: "Honest editions", body: "OSS is one org. Hosted signup and SSO are not in the MIT graph." },
    ],
    steps: [
      { title: "Clone and compose", body: "bun install, docker compose, cli init." },
      { title: "Create the first org", body: "Bootstrap via the OSS CLI — not the public landing." },
      { title: "Pull secrets", body: "Same CLI and SDKs as Hosted." },
    ],
  },
];

export function docByPath(path: string) {
  return marketingDocs.find((doc) => doc.path === path);
}
