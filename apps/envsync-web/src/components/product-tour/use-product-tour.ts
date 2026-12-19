import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { productTourApi, useProductTourState } from "@/api/product-tour.api";
import {
  PRODUCT_TOUR_QUERY_KEY,
  PRODUCT_TOUR_STEPS,
  recordStartAfterModuleLoad,
  resolveTourSteps,
  shouldAutoStart,
  tourAnalyticsPayload,
  type ProductTourEvent,
  type ProductTourState,
} from "@/lib/product-tour";
import { trackAction } from "@/telemetry";

import { loadTourModule, type TourOutcome } from "./tour-runner";

export const PRODUCT_TOUR_REPLAY_EVENT = "envsync:replay-product-tour";

/** The tour runs at most once per session, whatever re-renders happen. */
let tourRanThisSession = false;

function isAnchorVisible(selector: string): boolean {
  const element = document.querySelector(selector);
  if (!element) return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function recordSafely(event: ProductTourEvent): Promise<ProductTourState | null> {
  return productTourApi.recordEvent(event).catch((error) => {
    console.warn("Product tour state could not be saved:", error);
    return null;
  });
}

/**
 * Runs the product tour (auto-start for new admins on the dashboard) and
 * listens for replay requests from the Help menu. Skip, finish and dismiss are
 * stored per user on the server, so another device never shows it again.
 */
export function useProductTour(
  options: { autoStart?: boolean; enabled?: boolean } = {},
) {
  const { autoStart = false, enabled = true } = options;
  const queryClient = useQueryClient();
  const { data: state } = useProductTourState({ enabled });
  const stateRef = useRef<ProductTourState | undefined>(state);
  stateRef.current = state;
  const runningRef = useRef(false);

  const run = useCallback(
    async (mode: "auto" | "replay") => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        const current = stateRef.current;
        if (!current?.enabled) return;

        const steps = resolveTourSteps(PRODUCT_TOUR_STEPS, current.steps, isAnchorVisible);
        if (steps.length === 0) return;

        // `started` is recorded only after the Driver.js module loads. A failed
        // import records nothing, so the status stays `none` and auto-start can
        // try again later.
        const tour = await recordStartAfterModuleLoad(loadTourModule, () =>
          recordSafely("started"),
        );
        if (!tour) return;

        if (mode === "auto") tourRanThisSession = true;
        trackAction("product_tour_started", tourAnalyticsPayload(steps[0].step.id, steps.length));

        await tour.run(steps, {
          onFinished: (outcome: TourOutcome, payload) => {
            const event: ProductTourEvent = outcome;
            void recordSafely(event).then(() => {
              queryClient.invalidateQueries({ queryKey: [PRODUCT_TOUR_QUERY_KEY] });
            });
            // Only three tour events exist: started, completed and skipped.
            trackAction(
              outcome === "completed" ? "product_tour_completed" : "product_tour_skipped",
              payload,
            );
          },
        });
      } finally {
        runningRef.current = false;
      }
    },
    [queryClient],
  );

  useEffect(() => {
    if (!autoStart) return;
    if (!shouldAutoStart({ state, alreadyRanThisSession: tourRanThisSession })) return;
    void run("auto");
  }, [autoStart, state, run]);

  useEffect(() => {
    const onReplay = () => {
      void run("replay");
    };
    window.addEventListener(PRODUCT_TOUR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(PRODUCT_TOUR_REPLAY_EVENT, onReplay);
  }, [run]);

  return { replay: () => window.dispatchEvent(new CustomEvent(PRODUCT_TOUR_REPLAY_EVENT)) };
}

/** Help menu entry: restart the tour on demand, whatever the saved state is. */
export function replayProductTour() {
  window.dispatchEvent(new CustomEvent(PRODUCT_TOUR_REPLAY_EVENT));
}
