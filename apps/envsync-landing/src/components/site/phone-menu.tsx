import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/icon";
import { Logo } from "@/components/drawings/logo";
import { MenuIcon } from "@/components/site/menu-icon";
import { SiteLink } from "@/components/ui/site-link";
import { StartPair } from "@/components/site/start-pair";
import { LINKS } from "@/content/links";
import { NAV } from "@/content/navigation";

const squareButton =
  "pointer-events-auto -mr-2.5 size-11 cursor-pointer place-items-center rounded-control";

function Chevron({ back }: { back?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={back ? "size-5 flex-none" : "size-[1em] flex-none text-mark"}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={back ? "M14.5 6L8.5 12L14.5 18" : "M9.5 6L15.5 12L9.5 18"} />
    </svg>
  );
}

export function PhoneMenu() {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<string | null>(null);
  const cameFrom = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const show = (next: string | null) => {
    cameFrom.current = section;
    setSection(next);
  };

  // Changing the list removes the focused button, so focus moves to its counterpart.
  useEffect(() => {
    if (!open || (section === null && cameFrom.current === null)) return;
    const target = section
      ? body.current?.querySelector<HTMLElement>("[data-back]")
      : body.current?.querySelector<HTMLElement>(`[data-to="${cameFrom.current}"]`);
    target?.focus({ preventScroll: true });
  }, [section, open]);

  const menu = NAV.find((entry) => entry.label === section);
  const row =
    "border-b border-b-line min-h-16 font-sans font-medium text-[20px]/[1.2] text-left cursor-pointer justify-between items-center no-underline flex last:border-0";

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          cameFrom.current = null;
          setSection(null);
        }
      }}
    >
      <Dialog.Trigger className={`${squareButton} hidden max-lg:grid`} aria-label="Open menu">
        <svg
          viewBox="0 0 24 24"
          className="size-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 7H20M4 12H20M4 17H20" />
        </svg>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Popup className="fixed inset-0 z-60 flex flex-col overflow-y-auto bg-ground text-ink [transition:opacity_0.18s,transform_0.28s_var(--ease-quint)] data-ending-style:transform-[translateY(-10px)] data-ending-style:opacity-0 data-starting-style:transform-[translateY(-10px)] data-starting-style:opacity-0">
          <div className="h-16 py-0 px-5 flex-none justify-between items-center flex">
            <Dialog.Title className="sr-only">Menu</Dialog.Title>
            <Logo className="h-6 w-auto max-md:h-5.5" />
            <Dialog.Close className={`${squareButton} grid bg-frame`} aria-label="Close menu">
              <Icon name="Close" strokeWidth={1.8} className="size-6" />
            </Dialog.Close>
          </div>
          <div className="px-5 pt-2 pb-6 flex-[1_0_auto] overflow-x-clip" ref={body}>
            {menu && "columns" in menu ? (
              <nav
                key={menu.label}
                aria-label={menu.label}
                className="grid animate-[page-in_0.28s_var(--ease-quint)]"
              >
                <button
                  type="button"
                  data-back
                  className="items-center gap-2 min-h-12 font-sans font-medium text-[16px]/[1] text-muted cursor-pointer flex"
                  aria-label={`Back from ${menu.label}`}
                  onClick={() => show(null)}
                >
                  <Chevron back />
                  {menu.label}
                </button>
                {menu.columns
                  .flatMap((column) => column.items)
                  .map((item) => (
                    <SiteLink
                      key={item.href}
                      href={item.href}
                      onClick={() => setOpen(false)}
                      className="gap-y-0 gap-x-3 py-3 px-0 border-t border-t-line grid-cols-[22px_minmax(0,1fr)] no-underline grid"
                    >
                      <MenuIcon name={item.icon} className="mt-0.5 size-5.5 text-mark" />
                      <b className="text-[18px] font-medium">{item.label}</b>
                      <span className="text-muted col-start-2 text-[16px]">{item.text}</span>
                    </SiteLink>
                  ))}
              </nav>
            ) : (
              <nav
                key="all"
                aria-label="Menu"
                className={`grid ${cameFrom.current ? "animate-[page-out_0.28s_var(--ease-quint)]" : ""}`}
              >
                {NAV.map((entry) =>
                  "columns" in entry ? (
                    <button
                      key={entry.label}
                      type="button"
                      className={row}
                      data-to={entry.label}
                      onClick={() => show(entry.label)}
                    >
                      {entry.label}
                      <Chevron />
                    </button>
                  ) : (
                    <SiteLink
                      key={entry.label}
                      href={entry.href}
                      className={row}
                      onClick={() => setOpen(false)}
                    >
                      {entry.label}
                    </SiteLink>
                  ),
                )}
              </nav>
            )}
          </div>
          {/* A link here leaves the page, or the dialog would stay open over the new one. */}
          <div
            className="gap-3 px-5 pt-0 pb-[calc(16px_+_env(safe-area-inset-bottom))] flex-none grid"
            onClick={() => setOpen(false)}
          >
            <a
              href={LINKS.github}
              className="border border-line rounded-card place-items-center min-h-14 text-[17px] font-medium no-underline grid"
            >
              Star us on GitHub
            </a>
            <StartPair variant="wide" />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
