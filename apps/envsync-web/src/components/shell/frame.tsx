import { useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef } from "react";

import { pageHasFocus, useHotkey } from "@/lib/hotkeys";
import { allItems, buildNav } from "@/lib/nav";
import { finder, mobileMenu, shortcuts } from "@/lib/signals";
import { NARROW } from "@/lib/use-narrow";
import { usePreferences } from "@/lib/use-preferences";
import { useProjectOrNull, useShell } from "@/lib/use-shell";
import { extraPages } from "@enterprise-modules";

import { ConfirmIdentity } from "./confirm-identity";
import { Finder } from "./finder";
import { NoticesProvider, NoticesSheet } from "./notices";
import { Shortcuts } from "./shortcuts";
import { Sidebar } from "./sidebar";
import { Tour } from "./tour";

const focusMain = () => document.getElementById("main")?.focus({ preventScroll: true });

export function Frame({ children }: { children: ReactNode }) {
  const shell = useShell();
  const project = useProjectOrNull();
  const nav = useMemo(() => buildNav(shell, project, extraPages), [shell, project]);
  const [{ sidebar }, setPreferences] = usePreferences();
  useFocusOnNewPage();
  useGoTo(allItems(nav));
  useHotkey("mod+k", finder.send);
  useHotkey("mod+b", () =>
    matchMedia(NARROW).matches ? mobileMenu.send() : setPreferences({ sidebar: !sidebar }),
  );
  useHotkey("?", shortcuts.send);
  useHotkey("/", () => document.getElementById("page-search")?.focus());
  return (
    <NoticesProvider>
      <div className="app">
        <a
          className="skip"
          href="#main"
          onClick={(event) => {
            event.preventDefault();
            focusMain();
          }}
        >
          Skip to the page
        </a>
        <Sidebar nav={nav} />
        {children}
        <Finder nav={nav} />
        <Shortcuts />
        <ConfirmIdentity />
        <NoticesSheet />
        <Tour />
      </div>
    </NoticesProvider>
  );
}

/** Tells a screen reader that the page changed, unless something else took focus already. */
function useFocusOnNewPage() {
  const path = useLocation({ select: (location) => location.pathname });
  const last = useRef(path);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    const timer = setTimeout(() => {
      const main = document.getElementById("main");
      if (main?.contains(document.activeElement)) return;
      if (!document.querySelector('[role="dialog"], [role="alertdialog"], .tour')) focusMain();
    }, 240);
    return () => clearTimeout(timer);
  }, [path]);
}

const PAUSE = 1200;

/** `g` and then a page's letter. */
function useGoTo(items: { to: string; go?: string }[]) {
  const navigate = useNavigate();
  const latest = useRef(items);
  latest.current = items;
  useEffect(() => {
    let pressed = 0;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || !pageHasFocus()) return;
      if (Date.now() - pressed > PAUSE) {
        if (event.key === "g") pressed = Date.now();
        return;
      }
      pressed = 0;
      const item = latest.current.find((one) => one.go === event.key);
      if (!item) return;
      // The second letter may be a shortcut of its own, such as `c` for create.
      event.preventDefault();
      event.stopImmediatePropagation();
      void navigate({ to: item.to });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [navigate]);
}
