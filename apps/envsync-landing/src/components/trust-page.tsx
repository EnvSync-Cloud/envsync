import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { H2, Main, PageHead, Section } from "@/components/page";
import { SiteLink } from "@/components/ui/site-link";
import { CERTIFICATES, CONTROLS, HELP_HREF, SECURITY_EMAIL, SUBPROCESSORS } from "@/content/trust";
import { cx } from "@/lib/cx";

const CARD = "rounded-panel bg-frame p-6 inset-ring inset-ring-line max-md:p-5";

const Pending = () => <span className="flex-none text-[15px] text-warn">Pending</span>;

export function TrustPage() {
  return (
    <Main>
      <PageHead
        title="Trust center"
        lead={
          <>
            EnvSync does not hold a <strong className="font-medium text-ink">SOC 2</strong>,{" "}
            <strong className="font-medium text-ink">ISO 27001</strong>, or similar certificate.
            This page is our own assessment of the controls we run, and the ones still open.
          </>
        }
      >
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
          <a href={HELP_HREF} className={button("main", "lg")}>
            Help us get compliant
          </a>
          <a href={`mailto:${SECURITY_EMAIL}`} className="inline-flex min-h-11 items-center">
            {SECURITY_EMAIL}
          </a>
        </div>
      </PageHead>

      <Section>
        <H2 className="max-md:px-2">Compliance</H2>
        <ul className="m-0 mt-6 grid list-none grid-cols-3 gap-3 p-0 max-md:grid-cols-1">
          {CERTIFICATES.map((name) => (
            <li key={name} className={`${CARD} flex items-center justify-between gap-3`}>
              <span className="text-[18px] font-medium">{name}</span>
              <Pending />
            </li>
          ))}
        </ul>
      </Section>

      <Section>
        <H2 className="max-md:px-2">Controls</H2>
        <p className="mt-2 text-[18px] text-muted max-md:px-2">
          A check means it runs in the hosted product today. Pending means it’s on our SOC checklist
          and not done.
        </p>
        <ul className="m-0 mt-6 grid list-none grid-cols-2 gap-3 p-0 max-lg:grid-cols-1">
          {CONTROLS.map(({ title, items }) => (
            <li key={title} className={CARD}>
              <h3 className="text-[19px] tracking-[-0.012em]">{title}</h3>
              <ul className="m-0 mt-4 grid list-none gap-3 p-0 text-[17px]">
                {items.map(({ label, pending }) => (
                  <li key={label} className="flex items-start gap-3">
                    {pending ? (
                      <i
                        aria-hidden="true"
                        className="mt-3 h-0.5 w-4.5 flex-none scale-x-65 rounded-full bg-mark"
                      />
                    ) : (
                      <>
                        <Icon name="Check" className="mt-1 size-4.5 text-accent-ink" />
                        <span className="sr-only">In place:</span>
                      </>
                    )}
                    <span className={cx("flex-1", pending && "text-muted")}>{label}</span>
                    {pending && <Pending />}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </Section>

      <Section>
        <H2 className="max-md:px-2">Who processes data for us</H2>
        <ul className="m-0 mt-6 grid list-none grid-cols-3 gap-3 p-0 max-lg:grid-cols-2 max-md:grid-cols-1">
          {SUBPROCESSORS.map(({ name, role, logo, plate }) => (
            <li key={name} className={`${CARD} flex items-center gap-4`}>
              <span
                className={cx(
                  "grid size-12 flex-none place-items-center overflow-hidden rounded-card",
                  plate && "bg-white",
                )}
              >
                <img
                  src={`/images/vendors/${logo}.svg`}
                  alt=""
                  width={48}
                  height={48}
                  loading="lazy"
                  className={plate ? "w-10" : "size-12"}
                />
              </span>
              <div>
                <h3 className="text-[18px]">{name}</h3>
                <p className="text-[16px] text-muted">{role}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-[17px] text-muted max-md:px-2">
          How change requests and rotation work is on{" "}
          <SiteLink href="/products/secret-management">Zero Trust Secret Management</SiteLink>.
        </p>
      </Section>
    </Main>
  );
}
