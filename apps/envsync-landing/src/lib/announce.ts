const REGION_ID = "announcer";

/** Says something to screen readers that sighted visitors see happen on screen. */
export function announce(message: string) {
  const region = document.getElementById(REGION_ID);
  if (!region) return;
  // Clearing first makes the same sentence count as new when it is said twice.
  region.textContent = "";
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

export const announcerProps = {
  id: REGION_ID,
  className: "sr-only",
  "aria-live": "polite",
} as const;
