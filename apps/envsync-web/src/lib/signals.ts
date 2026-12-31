import { useEffect, useLayoutEffect, useRef } from "react";

/** Opens something that lives once in the shell from anywhere on the page. */
export function createSignal() {
  const target = new EventTarget();
  return {
    send: () => {
      target.dispatchEvent(new Event("open"));
    },
    useSignal(run: () => void) {
      const latest = useRef(run);
      useLayoutEffect(() => {
        latest.current = run;
      });
      useEffect(() => {
        const listener = () => latest.current();
        target.addEventListener("open", listener);
        return () => target.removeEventListener("open", listener);
      }, []);
    },
  };
}

export const finder = createSignal();
export const shortcuts = createSignal();
export const mobileMenu = createSignal();
export const notifications = createSignal();
export const tour = createSignal();
export const confirmIdentity = createSignal();
