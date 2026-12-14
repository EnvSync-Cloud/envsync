import type { Config, DestroyReason, DriveStep, Driver, PopoverDOM } from "driver.js";

import type { ResolvedTourStep } from "@/lib/product-tour";

export type TourOutcome = "completed" | "skipped" | "dismissed";

export interface TourRunHandlers {
  onFinished: (
    outcome: TourOutcome,
    payload: { name: string; count: number },
  ) => void;
}

const OUTCOME_BY_DESTROY_REASON: Record<DestroyReason, TourOutcome> = {
  done: "completed",
  // The Skip button destroys through the API.
  api: "skipped",
  close: "dismissed",
  escape: "dismissed",
  overlay: "dismissed",
  replaced: "dismissed",
};

function addSkipButton(popover: PopoverDOM, driver: Driver) {
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "envsync-tour-skip";
  skip.textContent = "Skip tour";
  skip.addEventListener("click", (event) => {
    event.stopPropagation();
    driver.destroy();
  });
  popover.footerButtons.prepend(skip);
}

/**
 * Runs the product tour with Driver.js.
 *
 * Driver.js (and its stylesheet) are imported lazily so the tour never lands in
 * the initial bundle. Keyboard control (Tab, Enter, arrows, Esc) is on.
 */
export async function runProductTour(
  steps: ResolvedTourStep[],
  handlers: TourRunHandlers,
): Promise<void> {
  if (steps.length === 0) return;

  const [{ driver }] = await Promise.all([
    import("driver.js"),
    import("driver.js/dist/driver.css"),
    import("./product-tour.css"),
  ]);

  return new Promise<void>((resolve) => {
    const total = steps.length;
    let activeIndex = 0;

    const payload = () => ({
      name: steps[Math.min(activeIndex, total - 1)].step.id,
      count: total,
    });

    const config: Config = {
      animate: true,
      allowClose: true,
      allowKeyboardControl: true,
      smoothScroll: true,
      stagePadding: 8,
      stageRadius: 12,
      popoverClass: "envsync-tour-popover",
      showProgress: true,
      progressText: "{{current}} of {{total}}",
      showButtons: ["previous", "next"],
      nextBtnText: "Next",
      prevBtnText: "Back",
      doneBtnText: "Done",
      // A step whose anchor left the screen must not break the tour.
      skipMissingElement: true,
      onHighlightStarted: (_element, _step, opts) => {
        activeIndex = opts.index ?? activeIndex;
      },
      onPopoverRender: (popover, opts) => addSkipButton(popover, opts.driver),
      onDestroyed: (_element, _step, opts) => {
        const outcome = OUTCOME_BY_DESTROY_REASON[opts.reason ?? "api"] ?? "dismissed";
        handlers.onFinished(outcome, payload());
        resolve();
      },
      steps: steps.map((resolved): DriveStep => ({
        // The selector resolves when the step is shown, so a re-render cannot leave a stale node.
        element: resolved.selector,
        popover: {
          title: resolved.step.title,
          description: resolved.step.body,
          side: resolved.step.side,
          align: "start",
        },
      })),
    };

    const instance: Driver = driver(config);
    instance.drive();
  });
}
