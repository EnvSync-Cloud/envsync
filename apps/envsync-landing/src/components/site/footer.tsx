import { CookieChoicesLink } from "@/components/cookies/cookie-consent";
import { Haze } from "@/components/drawings/haze";
import { Logo, Wordmark } from "@/components/drawings/logo";
import { LookToggle } from "@/components/site/look-toggle";
import { SiteLink } from "@/components/ui/site-link";
import { FOOTER } from "@/content/navigation";

export function Footer() {
  const link =
    "whitespace-nowrap items-center min-h-8 font-medium no-underline inline-flex max-md:whitespace-normal max-md:leading-[1.3] pointer-coarse:min-h-11 hover:text-muted";
  return (
    <footer className="mt-(--section-gap) pt-2 relative overflow-hidden">
      <Haze
        look="dusk"
        className="top-auto! h-[min(100%,480px)]! mask-[linear-gradient(#0000,#000_60%)]"
      />
      <div className="relative gap-y-10 gap-x-16 w-[min(100%_-_40px,1120px)] mx-auto mt-0 mb-20 grid-cols-[minmax(0,1fr)_auto] text-[15px] grid max-xl:grid-cols-1 max-md:mb-16">
        <div className="flex-col items-start flex">
          <Logo className="h-6 w-auto" />
          <LookToggle className="mt-3 -ml-[11px]" />
        </div>
        <nav
          aria-label="Footer"
          className="gap-y-8 gap-x-12 flex max-xl:justify-between max-md:gap-y-8 max-md:gap-x-5 max-md:grid-cols-2 max-md:grid"
        >
          {FOOTER.map(({ title, items }) => (
            <div key={title}>
              <h2 className="font-sans font-normal text-[15px]/[24px] tracking-[0] text-muted whitespace-nowrap">
                {title}
              </h2>
              <ul className="mx-0 mt-2 mb-0 p-0 list-none pointer-coarse:mt-1">
                {items.map(({ label, href }) => (
                  <li key={label}>
                    <SiteLink href={href} className={link}>
                      {label}
                    </SiteLink>
                  </li>
                ))}
                {title === "Company" && (
                  <li>
                    <CookieChoicesLink className={link} />
                  </li>
                )}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <Wordmark className="relative w-[min(100%_-_40px,1120px)] text-ink mx-auto block" />
    </footer>
  );
}
