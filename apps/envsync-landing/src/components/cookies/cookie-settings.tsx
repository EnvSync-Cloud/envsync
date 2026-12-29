import { Accordion } from "@base-ui/react/accordion";
import { Checkbox } from "@base-ui/react/checkbox";
import { Dialog } from "@base-ui/react/dialog";
import { type ReactNode, useId } from "react";

import { button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Switch } from "@/components/ui/switch";
import { COOKIE_TEXT } from "@/content/cookies";
import { PolicyLink } from "@/components/cookies/cookie-banner";
import { useCookieConsent } from "@/components/cookies/consent-provider";
import { OPTIONAL_CATEGORIES } from "@/lib/consent";
import { useConsentForm } from "@/components/cookies/use-consent-form";

export default function CookieSettings() {
  const { setSettingsOpen } = useCookieConsent();
  return (
    <Dialog.Root defaultOpen onOpenChangeComplete={(open) => !open && setSettingsOpen(false)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-70 bg-(--window-shade) transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-70 max-h-[calc(100dvh-32px)] w-[min(100%-32px,520px)] -translate-1/2 overflow-y-auto overscroll-contain rounded-stage border border-line bg-frame p-6 text-[15px] text-ink [transition:opacity_0.2s,scale_0.25s_var(--ease-quint)] data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0 max-sm:p-4">
          <SettingsForm />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SettingsForm() {
  const { acceptAll, rejectAll } = useCookieConsent();
  const form = useConsentForm();
  const actions = [
    { label: COOKIE_TEXT.rejectAll, act: rejectAll },
    { label: COOKIE_TEXT.save, act: form.submit },
    { label: COOKIE_TEXT.acceptAll, act: acceptAll },
  ];

  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <Dialog.Title className="font-sans text-[20px] font-medium">
          {COOKIE_TEXT.title}
        </Dialog.Title>
        <Dialog.Close
          aria-label="Close"
          className="-mt-1.5 -mr-2 grid size-10 flex-none cursor-pointer place-items-center rounded-control text-muted hover:text-ink"
        >
          <Icon name="Close" strokeWidth={1.8} className="size-5" />
        </Dialog.Close>
      </div>
      <Dialog.Description className="mt-1 text-muted">{COOKIE_TEXT.description}</Dialog.Description>

      <Accordion.Root
        multiple
        defaultValue={[...OPTIONAL_CATEGORIES]}
        className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-2"
      >
        <Category id="essential" checked locked />
        {form.categories.map(({ category, services, checked, some, toggle }) => (
          <Category key={category} id={category} checked={checked} some={some} onChange={toggle}>
            {services.map((service) => (
              <li key={service.id} className="border-t border-t-line py-3">
                <Switch
                  checked={service.checked}
                  onChange={service.toggle}
                  className="flex! w-full justify-between gap-5!"
                  label={
                    <span>
                      {service.name}
                      <span className="block font-normal text-muted">{service.text}</span>
                    </span>
                  }
                />
              </li>
            ))}
          </Category>
        ))}
      </Accordion.Root>

      <p className="mt-4 text-muted">
        <PolicyLink />
      </p>
      <div className="mt-5 grid grid-cols-3 gap-2 max-sm:grid-cols-1">
        {actions.map(({ label, act }) => (
          <Dialog.Close
            key={label}
            className={button(label === COOKIE_TEXT.save ? "soft" : "main", "md", "px-3")}
            onClick={act}
          >
            {label}
          </Dialog.Close>
        ))}
      </div>
    </>
  );
}

function Category({
  id,
  checked,
  some,
  locked,
  onChange,
  children,
}: {
  id: keyof typeof COOKIE_TEXT.categories;
  checked: boolean;
  some?: boolean;
  locked?: boolean;
  onChange?: (checked: boolean) => void;
  children?: ReactNode;
}) {
  const { name, text } = COOKIE_TEXT.categories[id];
  const label = useId();
  return (
    <Accordion.Item value={id} className="rounded-card bg-surface px-4">
      <div className="flex items-center gap-3 py-3">
        <label
          className={`flex min-w-0 flex-1 items-center gap-3 ${locked ? "" : "cursor-pointer"}`}
        >
          <Checkbox.Root
            checked={checked}
            indeterminate={some}
            disabled={locked}
            aria-labelledby={label}
            onCheckedChange={onChange}
            className="grid size-5.5 flex-none place-items-center rounded-[6px] border border-edge text-on-accent data-checked:border-transparent data-checked:bg-accent data-disabled:opacity-60 data-indeterminate:border-transparent data-indeterminate:bg-accent"
          >
            <Checkbox.Indicator>
              {some ? (
                <span className="block h-0.5 w-2.5 rounded-full bg-on-accent" />
              ) : (
                <Icon name="Check" strokeWidth={3} className="size-3.5" />
              )}
            </Checkbox.Indicator>
          </Checkbox.Root>
          <span>
            <span id={label} className="font-medium">
              {name}
            </span>
            <span className="block text-muted">{text}</span>
          </span>
        </label>
        {locked && <span className="flex-none text-[14px] text-muted">{COOKIE_TEXT.required}</span>}
        {children && (
          <Accordion.Header render={<div />}>
            <Accordion.Trigger
              aria-label={`${name} services`}
              className="group -mr-2 grid size-10 cursor-pointer place-items-center rounded-control text-muted hover:text-ink"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-5 transition-[rotate] duration-200 group-data-panel-open:rotate-180"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 9.5L12 15.5L18 9.5" />
              </svg>
            </Accordion.Trigger>
          </Accordion.Header>
        )}
      </div>
      {children && (
        <Accordion.Panel
          render={<ul />}
          className="h-(--accordion-panel-height) list-none overflow-hidden transition-[height] duration-250 ease-quint data-ending-style:h-0 data-starting-style:h-0"
        >
          {children}
        </Accordion.Panel>
      )}
    </Accordion.Item>
  );
}
