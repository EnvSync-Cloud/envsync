import { useSyncExternalStore } from "react";

export type Look = "dark" | "light";

const STORAGE_KEY = "envsync-look";
const GROUND: Record<Look, string> = { dark: "#0a0a0a", light: "#fafaf8" };

/** Runs in `<head>` before the first paint, so a light visitor never sees a dark flash. */
export const LOOK_SCRIPT = `try{if(localStorage.getItem("${STORAGE_KEY}")==="light"){document.documentElement.dataset.look="light";document.querySelector('meta[name="theme-color"]')?.setAttribute("content","${GROUND.light}")}}catch{}`;

const readLook = (): Look => (document.documentElement.dataset.look === "light" ? "light" : "dark");

export function setLook(look: Look) {
  const root = document.documentElement;
  root.setAttribute("data-switching", "");
  root.dataset.look = look;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", GROUND[look]);
  // Reading layout applies the new colors while transitions are still off.
  void root.offsetHeight;
  requestAnimationFrame(() => root.removeAttribute("data-switching"));
  try {
    localStorage.setItem(STORAGE_KEY, look);
  } catch {
    // Storage can be blocked. The look still changes for this visit.
  }
}

/** Canvases read their colors from the page, so they repaint when the look changes. */
export function onLookChange(repaint: () => void) {
  const observer = new MutationObserver(repaint);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-look"] });
  return () => observer.disconnect();
}

export const useLook = () => useSyncExternalStore(onLookChange, readLook, (): Look => "dark");
