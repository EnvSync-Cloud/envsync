import { Check, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/primitives/Button";

const investHref =
  "mailto:invest@envsync.cloud?subject=" +
  encodeURIComponent("We want to help you with ...");

type ItemStatus = "in-place" | "pending";

const compliance = [
  { name: "SOC 2", status: "Pending" },
  { name: "GDPR", status: "Pending" },
  { name: "ISO 27001", status: "Pending" },
] as const;

const controlGroups: { title: string; items: { label: string; status: ItemStatus }[] }[] = [
  {
    title: "Product security",
    items: [
      { label: "Encryption at rest with miniKMS", status: "in-place" },
      { label: "Encryption in transit on the API and miniKMS", status: "in-place" },
      { label: "Managed member private keys wrapped at rest", status: "in-place" },
      { label: "Penetration test", status: "pending" },
    ],
  },
  {
    title: "Access",
    items: [
      { label: "Product roles checked on every route", status: "in-place" },
      { label: "Human login through EnvSync identity", status: "in-place" },
      { label: "Hosted human sessions bound with DPoP", status: "in-place" },
      { label: "Workforce MFA on admin accounts", status: "pending" },
      { label: "Quarterly access reviews", status: "pending" },
    ],
  },
  {
    title: "Change and vulnerability handling",
    items: [
      { label: "Pull request checks and CodeQL", status: "in-place" },
      { label: "Dependency scanning", status: "in-place" },
      { label: "Change requests on protected environments", status: "in-place" },
      { label: "Signed information security policy", status: "pending" },
    ],
  },
  {
    title: "Continuity and response",
    items: [
      { label: "Hash-chained audit log", status: "in-place" },
      { label: "Encrypted production database backup", status: "pending" },
      { label: "Restore rehearsal", status: "pending" },
      { label: "Incident response plan and tabletop", status: "pending" },
    ],
  },
];

const subprocessors: { name: string; role: string; logo: string; plate?: string }[] = [
  { name: "Cloudflare", role: "DNS, edge, and frontends", logo: "/images/integrations/cloudflare.svg" },
  { name: "NetCup", role: "Cloud provider", logo: "/images/integrations/netcup.svg" },
  { name: "AWS", role: "Cloud services", logo: "/images/integrations/aws.svg" },
  { name: "GitHub", role: "Source control and CI", logo: "/images/integrations/github.svg" },
  { name: "PostHog", role: "Product analytics", logo: "/images/integrations/posthog.svg", plate: "bg-white" },
];

function StatusMark({ status }: { status: ItemStatus }) {
  if (status === "in-place") {
    return <Check className="mt-0.5 h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />;
  }
  return <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

export function TrustPage() {
  return (
    <main className="pt-16">
      <section className="border-b border-border bg-background">
        <div className="mx-auto max-w-[1280px] px-4 py-16 text-left sm:px-8 md:py-20">
          <p className="font-mono text-mono-label uppercase text-accent-ink">EnvSync Cloud Private Limited</p>
          <h1 className="mt-4 max-w-3xl text-h1 font-medium text-balance text-foreground">Trust center</h1>
          <p className="mt-6 max-w-2xl text-lead text-muted-foreground">
            EnvSync does not hold a <span className="font-semibold underline">SOC 2</span>, <span className="font-semibold underline">ISO 27001</span>, or similar certificate. This page is a self-assessment of the controls we run, and the ones still open.
          </p>
          <p className="mt-4 text-sm text-muted-foreground">
            <a className="text-foreground underline" href="mailto:security@envsync.cloud">
              security@envsync.cloud
            </a>
          </p>
          <a className={`${buttonVariants({ variant: "primary", size: "lg" })} mt-8`} href={investHref}>
            Help us to be compliant !!
          </a>
        </div>
      </section>

      <section className="border-b border-border">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-8">
          <h2 className="text-h3 font-medium text-foreground">Compliance</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-3">
            {compliance.map((item) => (
              <li key={item.name} className="flex items-center justify-between rounded-lg border border-border px-5 py-6">
                <span className="text-base font-medium text-foreground">{item.name}</span>
                <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                  {item.status}
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-b border-border">
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-8">
          <h2 className="text-h3 font-medium text-foreground">Controls</h2>
          <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
            A check is in place in the hosted product. A loop is still pending from the company SOC checklist.
          </p>
          <ul className="mt-8 grid gap-4 md:grid-cols-2">
            {controlGroups.map((group) => (
              <li key={group.title} className="rounded-lg border border-border p-6">
                <h3 className="text-base font-medium text-foreground">{group.title}</h3>
                <ul className="mt-4 space-y-3">
                  {group.items.map((item) => (
                    <li key={item.label} className="flex items-start gap-3 text-sm text-foreground">
                      <StatusMark status={item.status} />
                      <span>
                        {item.label}
                        {item.status === "pending" ? (
                          <span className="ml-2 text-muted-foreground">Pending</span>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <div className="mx-auto max-w-[1280px] px-4 py-16 sm:px-8">
          <h2 className="text-h3 font-medium text-foreground">Subprocessors</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {subprocessors.map((vendor) => (
              <li key={vendor.name} className="flex items-center gap-4 rounded-lg border border-border px-5 py-5">
                <span className={`grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl ${vendor.plate ?? ""}`}>
                  <img src={vendor.logo} alt="" className={vendor.plate ? "w-10" : "h-12 w-12"} />
                </span>
                <div>
                  <p className="text-base font-medium text-foreground">{vendor.name}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{vendor.role}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-10 text-sm text-muted-foreground">
            Product workflow, including change requests and rotation, is on{" "}
            <Link to="/product/security" className="text-foreground underline">
              Security & operations
            </Link>
            .
          </p>
        </div>
      </section>
    </main>
  );
}
