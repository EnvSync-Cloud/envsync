export const SECURITY_EMAIL = "security@envsync.cloud";

export const HELP_HREF = `mailto:invest@envsync.cloud?subject=${encodeURIComponent("We want to help you with ...")}`;

/** None of these is held today. Change a status only when the certificate exists. */
export const CERTIFICATES = ["SOC 2", "GDPR", "ISO 27001"];

export interface Control {
  label: string;
  pending?: true;
}

export const CONTROLS: { title: string; items: Control[] }[] = [
  {
    title: "Product security",
    items: [
      { label: "Encryption at rest with miniKMS" },
      { label: "Encryption in transit on the API and miniKMS" },
      { label: "Managed member private keys wrapped at rest" },
      { label: "Penetration test", pending: true },
    ],
  },
  {
    title: "Access",
    items: [
      { label: "Product roles checked on every route" },
      { label: "Human login through EnvSync identity" },
      { label: "Hosted human sessions bound with DPoP" },
      { label: "Workforce MFA on admin accounts", pending: true },
      { label: "Quarterly access reviews", pending: true },
    ],
  },
  {
    title: "Change and vulnerability handling",
    items: [
      { label: "Pull request checks and CodeQL" },
      { label: "Dependency scanning" },
      { label: "Change requests on protected environments" },
      { label: "Signed information security policy", pending: true },
    ],
  },
  {
    title: "Continuity and response",
    items: [
      { label: "Hash-chained audit log" },
      { label: "Encrypted production database backup", pending: true },
      { label: "Restore rehearsal", pending: true },
      { label: "Incident response plan and tabletop", pending: true },
    ],
  },
];

export const SUBPROCESSORS = [
  { name: "Cloudflare", role: "DNS, edge, and frontends", logo: "cloudflare" },
  { name: "NetCup", role: "Cloud provider", logo: "netcup" },
  { name: "AWS", role: "Cloud services", logo: "aws" },
  { name: "GitHub", role: "Source control and CI", logo: "github" },
  { name: "PostHog", role: "Product analytics", logo: "posthog", plate: true },
];
