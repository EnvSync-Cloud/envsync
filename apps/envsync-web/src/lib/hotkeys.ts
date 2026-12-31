import { useEffect, useLayoutEffect, useRef } from "react";

const TYPING = "input, textarea, select, [contenteditable]";
// A toast is a dialog too, but it never takes the page over.
const OVERLAY = '[role="dialog"]:not(.toast), [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Plain letters are shortcuts only while nobody is typing and nothing is open on top. */
export const pageHasFocus = () =>
  !document.activeElement?.closest(TYPING) && !document.querySelector(OVERLAY);

type Options = { when?: () => boolean };

/** `mod+k`, `?` or `j`. A single key also waits for `when`, which defaults to `pageHasFocus`. */
export function useHotkey(keys: string, run: (event: KeyboardEvent) => void, options: Options = {}) {
  const latest = useRef({ run, options });
  useLayoutEffect(() => {
    latest.current = { run, options };
  });
  useEffect(() => {
    const mod = keys.startsWith("mod+");
    const key = mod ? keys.slice(4) : keys;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      if ((event.metaKey || event.ctrlKey) !== mod) return;
      if (event.key.toLowerCase() !== key) return;
      const { when } = latest.current.options;
      if (!mod && !pageHasFocus()) return;
      if (when && !when()) return;
      event.preventDefault();
      latest.current.run(event);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys]);
}
