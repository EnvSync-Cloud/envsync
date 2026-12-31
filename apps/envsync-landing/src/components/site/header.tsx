import { NavigationMenu } from "@base-ui/react/navigation-menu";
import { useEffect, useState } from "react";

import { Arrow, GitHubMark, Icon } from "@/components/ui/icon";
import { Logo } from "@/components/drawings/logo";
import { MenuIcon } from "@/components/site/menu-icon";
import { PhoneMenu } from "@/components/site/phone-menu";
import { SiteLink } from "@/components/ui/site-link";
import { LoginPair } from "@/components/site/login-pair";
import { LINKS } from "@/content/links";
import { type Menu, NAV } from "@/content/navigation";
import { flag } from "@/lib/cx";

function useFolded() {
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    const check = () => {
      const head = document.querySelector("[data-fold-after]");
      setFolded(scrollY > 72 && (head?.getBoundingClientRect().bottom ?? 0) < 72);
    };
    check();
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    return () => {
      removeEventListener("scroll", check);
      removeEventListener("resize", check);
    };
  }, []);
  return folded;
}

const navLink =
  "group/link items-center gap-2 min-h-10 py-0 px-3 border border-transparent rounded-control font-sans font-medium text-[16px]/[1] text-ink whitespace-nowrap cursor-pointer no-underline transition-[background-color,border-color] duration-150 ease-[ease] inline-flex pointer-coarse:min-h-11 hover:bg-frame hover:border-line aria-expanded:border-line aria-expanded:bg-frame aria-[current=page]:text-muted";

function MenuPanel({ menu }: { menu: Menu }) {
  return (
    <NavigationMenu.Content className="px-2 pt-2 pb-0 [transition:transform_0.32s_var(--ease-quint),opacity_0.2s] w-[860px] data-ending-style:absolute data-ending-style:top-0 data-ending-style:left-0 data-ending-style:opacity-0 data-starting-style:opacity-0 data-[activation-direction=left]:data-ending-style:transform-[translate(120px)] data-[activation-direction=left]:data-starting-style:transform-[translate(-120px)] data-[activation-direction=right]:data-ending-style:transform-[translate(-120px)] data-[activation-direction=right]:data-starting-style:transform-[translate(120px)]">
      <div className="border border-line rounded-control bg-ground auto-cols-[minmax(0,1fr)] grid-flow-col grid">
        {menu.columns.map((column) => (
          <div
            key={column.title ?? column.items[0].href}
            className={`px-2 pb-2 not-first:border-l not-first:border-l-line ${column.title ? "pt-4" : "pt-2"}`}
          >
            {column.title && (
              <p className="px-3 pt-0 pb-1 text-muted text-[14px]">{column.title}</p>
            )}
            <ul>
              {column.items.map((item) => (
                <li key={item.href}>
                  <NavigationMenu.Link
                    render={<SiteLink href={item.href} />}
                    closeOnClick
                    className="group/link gap-y-0 gap-x-3 p-3 border border-transparent rounded-control grid-cols-[18px_minmax(0,1fr)] no-underline transition-[background-color,border-color] duration-150 ease-[ease] grid hover:bg-frame hover:border-line"
                  >
                    <MenuIcon
                      name={item.icon}
                      className="w-4.5 h-4.5 mt-0.5 text-mark transition-[color] duration-150 ease-[ease] group-hover/link:text-ink"
                    />
                    <b className="text-[15px] font-medium leading-[1.45]">{item.label}</b>
                    <span className="text-muted col-start-2 text-[14px] leading-[1.4]">
                      {item.text}
                    </span>
                  </NavigationMenu.Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="items-center gap-1 p-1 flex">
        <NavigationMenu.Link
          render={<SiteLink href={menu.all.href} />}
          closeOnClick
          className="items-center gap-2 min-h-10 py-0 px-3 rounded-control text-[14px] no-underline transition-[color] duration-150 ease-[ease] inline-flex pointer-coarse:min-h-11 text-accent-ink mr-auto font-medium hover:text-accent-ink"
        >
          {menu.all.label} <Arrow />
        </NavigationMenu.Link>
        {menu.more.map((link) => (
          <NavigationMenu.Link
            key={link.href}
            render={<SiteLink href={link.href} />}
            closeOnClick
            className="items-center gap-2 min-h-10 py-0 px-3 rounded-control text-muted text-[14px] no-underline transition-[color] duration-150 ease-[ease] inline-flex pointer-coarse:min-h-11 hover:text-ink"
          >
            {link.label}
          </NavigationMenu.Link>
        ))}
      </div>
    </NavigationMenu.Content>
  );
}

const folds =
  "[transition:opacity_0.25s,transform_0.35s_var(--ease-quint)] folded:pointer-events-none folded:transform-[translateY(-6px)] folded:opacity-0";

export function Header() {
  const folded = useFolded();
  // Pointing at the folded logo brings the whole header back without scrolling up.
  const [peek, setPeek] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <header
      id="site-nav"
      data-folded={flag(folded && !peek && !open)}
      onPointerLeave={() => setPeek(false)}
      className="group/nav z-40 h-18 py-0 px-[max(20px,(100%_-_var(--page))_/_2)] bg-ground justify-between items-center transition-[background-color] duration-250 ease-[ease] flex fixed inset-x-0 top-0 max-md:h-16 max-md:py-0 max-md:px-5 max-[346px]:py-0 max-[346px]:px-3 after:content-[''] after:bg-[repeating-linear-gradient(_90deg,var(--color-line)_0_18px,transparent_18px_36px_)] after:h-px after:transition-opacity after:duration-250 after:ease-[ease] after:absolute after:inset-x-0 after:bottom-0 lg:data-folded:not-[:has(:focus-visible)]:pointer-events-none lg:data-folded:not-[:has(:focus-visible)]:bg-transparent lg:data-folded:not-[:has(:focus-visible)]:after:opacity-0"
    >
      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:z-2 focus-visible:rounded-control focus-visible:bg-frame focus-visible:px-4 focus-visible:py-2"
      >
        Skip to content
      </a>
      <SiteLink
        href="/"
        aria-label="EnvSync home"
        className="z-1 rounded-control items-center min-h-11 flex relative pointer-events-auto lg:folded:w-8 lg:folded:overflow-hidden"
        onPointerEnter={(event) => event.pointerType === "mouse" && setPeek(true)}
      >
        <Logo className="h-6 w-auto flex-none max-md:h-5.5 max-xs:h-[19px] max-[346px]:h-[17px]" />
      </SiteLink>

      <NavigationMenu.Root
        aria-label="Main"
        delay={60}
        closeDelay={140}
        value={open}
        onValueChange={(value) => setOpen(value as string | null)}
        className={`absolute left-1/2 -translate-x-1/2 max-lg:hidden ${folds}`}
      >
        <NavigationMenu.List className="flex gap-0.5">
          {NAV.map((entry) =>
            "columns" in entry ? (
              <NavigationMenu.Item key={entry.label} value={entry.label}>
                <NavigationMenu.Trigger className={navLink}>
                  {entry.label}
                  <Icon
                    name="Pick"
                    strokeWidth={1.8}
                    className="w-[17px] h-[17px] -mr-1 text-mark transition-[color] duration-150 ease-[ease] group-hover/link:text-ink group-aria-expanded/link:text-ink"
                  />
                </NavigationMenu.Trigger>
                <MenuPanel menu={entry} />
              </NavigationMenu.Item>
            ) : (
              <NavigationMenu.Item key={entry.label}>
                <NavigationMenu.Link render={<SiteLink href={entry.href} />} className={navLink}>
                  {entry.label}
                </NavigationMenu.Link>
              </NavigationMenu.Item>
            ),
          )}
        </NavigationMenu.List>
        <NavigationMenu.Portal>
          <NavigationMenu.Positioner
            anchor={() => document.getElementById("site-nav")}
            align="center"
            sideOffset={-8}
            className="z-45 h-(--positioner-height) w-(--positioner-width)"
            onPointerEnter={() => setPeek(true)}
          >
            <NavigationMenu.Popup className="h-(--popup-height) w-(--popup-width) origin-top overflow-hidden rounded-panel border border-line bg-frame text-ink shadow-[0_24px_60px_#0000004d] [transition:width_0.32s_var(--ease-quint),height_0.32s_var(--ease-quint),opacity_0.16s,transform_0.22s_var(--ease-quint)] data-ending-style:transform-[translateY(-6px)_scale(0.985)] data-ending-style:opacity-0 data-starting-style:transform-[translateY(-6px)_scale(0.985)] data-starting-style:opacity-0">
              <NavigationMenu.Viewport className="relative h-full w-full overflow-hidden" />
            </NavigationMenu.Popup>
          </NavigationMenu.Positioner>
        </NavigationMenu.Portal>
      </NavigationMenu.Root>

      <div className="flex items-center gap-2 max-sm:gap-0">
        <a
          href={LINKS.github}
          className={`items-center gap-2 min-h-10 py-0 px-3 text-[16px] font-medium no-underline inline-flex max-lg:hidden pointer-coarse:min-h-11 hover:text-muted max-2xl:hidden ${folds}`}
        >
          <GitHubMark />
          Star us
        </a>
        <LoginPair variant="nav" />
        <PhoneMenu />
      </div>
    </header>
  );
}
