import { createServerFn } from "@tanstack/react-start";

import { startStepUp } from "@/server/step-up.server";

export const beginStepUp = createServerFn({ method: "POST" })
  .validator((path: string) => path)
  .handler(({ data }) => startStepUp(data));
