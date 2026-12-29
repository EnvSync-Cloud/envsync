import type { IconName } from "@/components/ui/icon-paths";
import { LINKS, TEAM_EMAIL } from "@/content/links";
import { PRODUCT_IDS, PRODUCTS } from "@/content/products";
import { USE_CASE_IDS, USE_CASES, type UseCaseId } from "@/content/use-cases";

export interface MenuItem {
  href: string;
  icon: IconName | "GitHub";
  label: string;
  text: string;
}

export interface Menu {
  label: string;
  columns: { title?: string; items: MenuItem[] }[];
  all: { href: string; label: string };
  more: { href: string; label: string }[];
}

const USE_CASE_ICONS: Record<UseCaseId, IconName> = {
  "coding-agents": "Agent",
  "background-agents": "Time-boxed",
  "database-access": "Request access",
  "model-spend": "Forward",
  "production-changes": "Approved",
  "leaked-key": "Rotate key",
};

const products: Menu = {
  label: "Products",
  columns: PRODUCT_IDS.map((id) => ({
    items: [
      {
        href: `/products/${id}`,
        icon: PRODUCTS[id].icon,
        label: PRODUCTS[id].name,
        text: PRODUCTS[id].short,
      },
    ],
  })),
  all: { href: "/#products", label: "See how they fit together" },
  more: [{ href: LINKS.trust, label: "Trust" }],
};

const useCases: Menu = {
  label: "Use cases",
  columns: (["Build", "Connect", "Control"] as const).map((title) => ({
    title,
    items: USE_CASE_IDS.filter((id) => USE_CASES[id].group === title).map((id) => ({
      href: `/use-cases/${id}`,
      icon: USE_CASE_ICONS[id],
      label: USE_CASES[id].name,
      text: USE_CASES[id].short,
    })),
  })),
  all: { href: "/#use-cases", label: "See all six" },
  more: [{ href: LINKS.pricing, label: "Pricing" }],
};

const developers: Menu = {
  label: "Developers",
  columns: [
    {
      title: "Start",
      items: [
        { href: LINKS.docs, icon: "Project", label: "Docs", text: "How everything works" },
        {
          href: LINKS.cli,
          icon: "CLI",
          label: "Command line",
          text: "Install it, sign in, run your app",
        },
      ],
    },
    {
      title: "Build",
      items: [
        { href: LINKS.sdks, icon: "Inject", label: "SDKs", text: "For TypeScript and Go" },
        {
          href: LINKS.api,
          icon: "Integration",
          label: "API",
          text: "Sign-in, projects and secrets",
        },
        {
          href: LINKS.builds,
          icon: "Sync",
          label: "CI and CD",
          text: "Secrets in GitHub Actions and GitLab",
        },
      ],
    },
    {
      title: "Run it yourself",
      items: [
        {
          href: LINKS.selfHost,
          icon: "Self-host",
          label: "Self-host",
          text: "What your server needs",
        },
        { href: LINKS.github, icon: "GitHub", label: "Source code", text: "EnvSync on GitHub" },
        {
          href: LINKS.minikms,
          icon: "GitHub",
          label: "miniKMS Repo",
          text: "The encryption, to read or run",
        },
      ],
    },
  ],
  all: { href: LINKS.docs, label: "Read the docs" },
  more: [
    { href: "/#integrations", label: "Integrations" },
    { href: LINKS.webhooks, label: "Webhooks" },
  ],
};

export const NAV: (Menu | { label: string; href: string })[] = [
  products,
  useCases,
  { label: "Pricing", href: LINKS.pricing },
  developers,
];

export const FOOTER: { title: string; items: { label: string; href: string }[] }[] = [
  {
    title: "Products",
    items: PRODUCT_IDS.map((id) => ({ label: PRODUCTS[id].name, href: `/products/${id}` })),
  },
  {
    title: "Use cases",
    items: USE_CASE_IDS.map((id) => ({ label: USE_CASES[id].name, href: `/use-cases/${id}` })),
  },
  {
    title: "Developers",
    items: [
      { label: "Docs", href: LINKS.docs },
      { label: "Command line", href: LINKS.cli },
      { label: "API", href: LINKS.api },
      { label: "SDKs", href: LINKS.sdks },
      { label: "Integrations", href: "/#integrations" },
      { label: "Self-host", href: LINKS.selfHost },
      { label: "GitHub", href: LINKS.github },
    ],
  },
  {
    title: "Company",
    items: [
      { label: "About", href: LINKS.about },
      { label: "Pricing", href: LINKS.pricing },
      { label: "Trust", href: LINKS.trust },
      { label: "Contact", href: `mailto:${TEAM_EMAIL}` },
    ],
  },
];
