export const TEAM_EMAIL = "team@envsync.cloud";

export const mailto = (subject: string) =>
  `mailto:${TEAM_EMAIL}?subject=${encodeURIComponent(subject)}`;

export const LINKS = {
  start: "/onboarding",
  pricing: "/pricing",
  about: "/about",
  trust: "/trust",
  docs: "https://docs.envsync.cloud",
  cli: "https://docs.envsync.cloud/cli",
  api: "https://docs.envsync.cloud/api",
  sdks: "https://docs.envsync.cloud/envsync/integrations/sdks",
  builds: "https://docs.envsync.cloud/envsync/integrations/ci-cd",
  webhooks: "https://docs.envsync.cloud/envsync/integrations/webhooks",
  selfHost: "https://docs.envsync.cloud/envsync/self-hosting/overview",
  github: "https://github.com/EnvSync-Cloud/envsync",
  minikms: "https://github.com/EnvSync-Cloud/minikms",
} as const;
