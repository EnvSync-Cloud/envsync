/** Lists come in one item at a time. Anything else can ask for it with `data-reveal-each`. */
const SPLITS = "ul, ol, dl, [data-reveal-each]";
const RISE_PX = 24;
const RISE_MS = 700;
const STAGGER_MS = 80;
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)";

function piecesOf(element: Element): Element[] {
  const children = [...element.children];
  const bare = children.length === 1 || getComputedStyle(element).display === "contents";
  return children.length > 0 && (bare || element.matches(SPLITS))
    ? children.flatMap(piecesOf)
    : [element];
}

/**
 * Fades each block of the page in as it is scrolled to. Only what is still below the screen
 * gets hidden, and only from here, so without scripts everything is simply there.
 *
 * It uses paused animations and leaves the elements' attributes alone, because React may not
 * have reached them yet and would report the difference.
 */
export function revealOnScroll(root: ParentNode = document) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const waiting = new Map<Element, Animation>();

  const hide = (element: Element, rises: boolean) => {
    if (element.getBoundingClientRect().top < innerHeight) return;
    const animation = element.animate(
      [{ opacity: 0, ...(rises && { translate: `0 ${RISE_PX}px` }) }, {}],
      { duration: RISE_MS, easing: EASE, fill: "backwards" },
    );
    animation.pause();
    waiting.set(element, animation);
  };

  for (const block of root.querySelectorAll("main section, main > header, main > nav")) {
    if (block.parentElement?.closest("section")) continue;
    // A panel only fades. It holds the id that links jump to, and a moved one would be missed.
    if (getComputedStyle(block).backgroundColor !== "rgba(0, 0, 0, 0)") hide(block, false);
    for (const piece of [...block.children].flatMap(piecesOf)) {
      hide(piece, !(piece instanceof HTMLCanvasElement));
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      let turn = 0;
      for (const { target, isIntersecting, boundingClientRect } of entries) {
        const passed = boundingClientRect.bottom < 0;
        const animation = waiting.get(target);
        if (!animation || (!isIntersecting && !passed)) continue;
        observer.unobserve(target);
        waiting.delete(target);
        if (passed) {
          animation.cancel();
          continue;
        }
        animation.effect?.updateTiming({ delay: Math.min(turn++, 5) * STAGGER_MS });
        animation.play();
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );
  for (const element of waiting.keys()) observer.observe(element);

  const showAll = () => {
    observer.disconnect();
    for (const animation of waiting.values()) animation.cancel();
    waiting.clear();
  };
  // Paper has no scrolling.
  addEventListener("beforeprint", showAll);
  return () => {
    removeEventListener("beforeprint", showAll);
    showAll();
  };
}
