import { Github } from "lucide-react";
import { Link } from "react-router-dom";
import { CookieChoicesLink } from "@/components/consent/CookieConsent";
import LogoMark from "@/components/LogoMark";
import { runtimeConfig } from "@/utils/runtime-config";

export const VERSION = `v${__APP_VERSION__}`;

const linkClasses =
  "rounded-sm text-sm text-muted-foreground transition-colors duration-200 " +
  "hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent-outline/35";

const linkGroups = [
  {
    heading: "Product",
    links: [
      { label: "Environments & secrets", href: "/product/secrets", external: false },
      { label: "Certificates", href: "/product/certificates", external: false },
      { label: "Access & SSO", href: "/product/access", external: false },
      { label: "Security & operations", href: "/product/security", external: false },
      { label: "Integrations", href: "/integrations", external: false },
    ],
  },
  {
    heading: "Companies",
    links: [
      { label: "For startups", href: "/companies/startups", external: false },
      { label: "For MSME", href: "/companies/msme", external: false },
      { label: "For Enterprise", href: "/companies/enterprise", external: false },
    ],
  },
  {
    heading: "OSS",
    links: [
      { label: "Open source", href: "/oss", external: false },
      { label: "miniKMS", href: "/oss/minikms", external: false },
      { label: "Encryption", href: "/oss/encryption", external: false },
      { label: "GitHub", href: "https://github.com/EnvSync-Cloud/envsync", external: true },
    ],
  },
  {
    heading: "Company",
    links: [
      { label: "Pricing", href: "/pricing", external: false },
      { label: "About", href: "/about", external: false },
      { label: "Trust", href: "/trust", external: false },
      { label: "Docs", href: runtimeConfig.docsUrl, external: true },
      { label: "API Reference", href: runtimeConfig.apiDocsUrl, external: true },
      { label: "Get Started", href: "/onboarding", external: false },
      { label: "Contact", href: runtimeConfig.contactHref, external: true },
    ],
  },
] as const;

const Footer = ({ inkMark = false }: { inkMark?: boolean }) => {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto max-w-[1480px] px-4 py-16 sm:px-8">
        <div className="grid gap-12 md:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
          {/* Brand column */}
          <div>
            <Link to="/" className="flex items-center gap-2">
              <LogoMark ink={inkMark} />
              <span className="text-base font-medium text-foreground">EnvSync</span>
              <span className="rounded-full border border-border px-2 py-0.5 font-mono text-xs leading-4 text-muted-foreground">
                BETA
              </span>
            </Link>
            <p className="mt-4 max-w-xs text-sm text-muted-foreground">
              Developer-first environment control for teams shipping across staging, CI, and production.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              <span className="block text-foreground">EnvSync Cloud Private Limited</span>
              Hyderabad, India
            </p>
            <div className="mt-6">
              <a
                href="https://github.com/EnvSync-Cloud/envsync"
                className="rounded-sm text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent-outline/35"
                aria-label="GitHub"
              >
                <Github className="h-4 w-4" />
              </a>
            </div>
          </div>

          {/* Link groups */}
          {linkGroups.map((group) => (
            <div key={group.heading}>
              <span className="mb-4 block font-mono text-xs leading-4 tracking-normal text-tertiary">
                {group.heading}
              </span>
              <ul className="space-y-3">
                {group.links.map((link) => (
                  <li key={link.label}>
                    {link.external ? (
                      <a
                        href={link.href}
                        target={link.href.startsWith("mailto:") ? undefined : "_blank"}
                        rel={link.href.startsWith("mailto:") ? undefined : "noopener noreferrer"}
                        className={linkClasses}
                      >
                        {link.label}
                      </a>
                    ) : (
                      <Link
                        to={link.href}
                        className={linkClasses}
                      >
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom bar */}
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-[1480px] flex-col gap-2 px-4 py-6 sm:px-8 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-muted-foreground">
            &copy; {new Date().getFullYear()} EnvSync Cloud Private Limited. All rights reserved.
          </p>
          <div className="flex items-center gap-4">
            <CookieChoicesLink className={linkClasses} />
            <span className="font-mono text-xs leading-4 text-tertiary">{VERSION}</span>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
