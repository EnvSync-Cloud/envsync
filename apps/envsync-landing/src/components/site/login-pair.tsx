import { SiteLink } from "@/components/ui/site-link";
import { LINKS } from "@/content/links";
import { useDashboardLogin } from "@/lib/dashboard-login";

/**
 * "Self-host" and "Log in" in one pill. `nav` is the header's version, which
 * loses its arrow and some padding when the header folds or the screen is narrow.
 */
export function LoginPair({ variant }: { variant: "nav" | "wide" }) {
  const nav = variant === "nav";
  const login = useDashboardLogin();
  const link =
    "flex items-center justify-center rounded-full no-underline focus-visible:-outline-offset-3";
  return (
    <div
      className={`pointer-events-auto flex items-stretch rounded-full border border-line bg-frame p-1 font-medium whitespace-nowrap ${
        nav
          ? "h-12 text-[16px] [transition:height_0.35s_var(--ease-quint),box-shadow_0.25s] max-sm:h-11 max-sm:text-[15px] max-xs:text-[14px] max-[346px]:text-[13px] lg:folded:h-11 lg:folded:shadow-[0_6px_22px_var(--window-shade)]"
          : "h-16 text-[17px]"
      }`}
    >
      <SiteLink
        href={LINKS.selfHost}
        className={`${link} text-ink underline-offset-4 hover:underline hover:decoration-line-strong ${
          nav
            ? "px-4 transition-[padding] duration-350 ease-quint max-sm:px-3 max-xs:px-2 lg:folded:px-3"
            : "flex-1"
        }`}
      >
        Self-host
      </SiteLink>
      <SiteLink
        href={login}
        className={`${link} group/login relative bg-accent text-on-accent after:absolute after:-inset-y-[5px] after:-right-[5px] after:left-0 after:content-[''] hover:bg-accent-press focus-visible:outline-on-accent active:transform-[scale(0.97)] ${
          nav
            ? "gap-2 px-4 [transition:padding_0.35s_var(--ease-quint),gap_0.35s_var(--ease-quint),background-color_0.15s,transform_0.16s_var(--ease-quint)] max-sm:gap-0 max-sm:px-3 lg:folded:gap-0 lg:folded:px-3"
            : "flex-1 gap-2 [transition:background-color_0.15s,transform_0.16s_var(--ease-quint)]"
        }`}
      >
        Log in
        <svg
          viewBox="0 0 16 16"
          aria-hidden="true"
          className={`size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] group-hover/login:transform-[translate(2px,-2px)] ${
            nav
              ? "[transition:width_0.35s_var(--ease-quint),opacity_0.2s,transform_0.19s_var(--ease-settle)] max-sm:hidden lg:folded:w-0 lg:folded:opacity-0"
              : "transition-[transform] duration-190 ease-settle"
          }`}
        >
          <path d="M4 12L11.5 4.5M5.5 4.2H11.8V10.5" />
        </svg>
      </SiteLink>
    </div>
  );
}
