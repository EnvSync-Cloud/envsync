/** Runs once the page has loaded and the browser has nothing better to do. Returns a way to call it off. */
export function whenIdle(run: () => void, atMostMs = 4000) {
  let cancel = () => removeEventListener("load", wait);
  function wait() {
    // Safari has no idle callback.
    if (typeof requestIdleCallback === "undefined") {
      const timer = setTimeout(run, 200);
      cancel = () => clearTimeout(timer);
      return;
    }
    const id = requestIdleCallback(run, { timeout: atMostMs });
    cancel = () => cancelIdleCallback(id);
  }
  if (document.readyState === "complete") wait();
  else addEventListener("load", wait, { once: true });
  return () => cancel();
}
