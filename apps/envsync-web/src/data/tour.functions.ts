import { createServerFn } from "@tanstack/react-start";

import { apiJson } from "@/server/api.server";

export const loadTour = createServerFn().handler(async () => {
  const state = await apiJson<{ enabled?: boolean; auto_start?: boolean }>("/api/product_tour");
  return { autoStart: Boolean(state.enabled && state.auto_start) };
});

export const recordTour = createServerFn({ method: "POST" })
  .validator((event: "started" | "completed" | "skipped") => event)
  .handler(async ({ data }) => {
    await apiJson("/api/product_tour/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: data }),
    });
  });
