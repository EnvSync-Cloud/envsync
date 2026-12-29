import type { ComponentProps, ReactNode } from "react";

import { SiteLink } from "@/components/ui/site-link";
import { cx } from "@/lib/cx";

export function Main({ className, ...rest }: ComponentProps<"main">) {
  return (
    <main
      id="main"
      className={cx("mx-auto w-[min(100%-40px,var(--page))] max-md:w-[calc(100%-24px)]", className)}
      {...rest}
    />
  );
}

export function Section({
  panel,
  className,
  ...rest
}: ComponentProps<"section"> & { panel?: boolean }) {
  return (
    <section
      className={cx(
        "mx-auto mt-(--section-gap) w-[min(100%,1120px)] text-[16px]",
        panel && "rounded-panel bg-frame inset-ring inset-ring-line",
        className,
      )}
      {...rest}
    />
  );
}

export function H2({ className, ...rest }: ComponentProps<"h2">) {
  return (
    <h2
      className={cx("text-[clamp(26px,2.5vw,34px)] leading-[1.12] tracking-[-0.026em]", className)}
      {...rest}
    />
  );
}

export function SectionHead({
  title,
  text,
  className,
  children,
}: {
  title: string;
  text: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={className}>
      <h2 className="tracking-[-0.026em] text-[clamp(28px,2.6vw,36px)] leading-[1.12]">{title}</h2>
      <p className="mt-3 text-muted text-[17px]">{text}</p>
      {children}
    </div>
  );
}

/** The top of every page but the homepage. The header folds once this has scrolled past. */
export function PageHead({
  title,
  lead,
  centered,
  back,
  children,
}: {
  title: string;
  lead: ReactNode;
  back?: { href: string; name: string };
  centered?: boolean;
  children?: ReactNode;
}) {
  const h1 = (
    <h1
      tabIndex={-1}
      className="tracking-[-0.034em] text-[clamp(38px,4.5vw,60px)] leading-[1.05] max-md:text-[clamp(34px,10vw,46px)]"
    >
      {title}
    </h1>
  );
  if (centered) {
    return (
      <header
        data-fold-after
        className="w-[min(100%,1120px)] pt-[calc(72px_+_clamp(48px,9vh,104px))] my-0 mx-auto text-center max-md:px-2 max-md:pt-[calc(64px_+_40px)] max-md:pb-0"
      >
        <div className="mx-auto max-w-[860px]">{h1}</div>
        <p className="mt-4 text-[20px] leading-[1.42] text-balance text-muted max-md:text-[18px]">
          {lead}
        </p>
        {children}
      </header>
    );
  }
  return (
    <header
      data-fold-after
      className="w-[min(100%,1120px)] pt-[calc(72px_+_clamp(48px,9vh,104px))] my-0 mx-auto gap-y-4 gap-x-16 grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-end grid max-lg:gap-4 max-lg:grid-cols-1 max-md:px-2 max-md:pt-[calc(64px_+_40px)] max-md:pb-0"
    >
      {back && (
        <SiteLink
          href={back.href}
          className="min-h-8 text-accent-ink col-span-full justify-self-start items-center text-[16px] font-medium decoration-transparent inline-flex"
        >
          {back.name}
        </SiteLink>
      )}
      {h1}
      <div className="max-lg:max-w-160 max-lg:mt-2">
        <p className="text-muted m-0 text-[19px] leading-[1.45]">{lead}</p>
        {children}
      </div>
    </header>
  );
}
