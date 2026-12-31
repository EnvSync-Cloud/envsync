import "@tanstack/react-start/server-only";
import { AppError } from "@shell/lib/app-error";

/** The answer, or `otherwise` when the API keeps it from this person. The page says so by itself. */
export const ifAllowed = <T>(request: Promise<T>, otherwise: T) =>
  request.catch((error: unknown) => {
    if (error instanceof AppError && error.status === 403) return otherwise;
    throw error;
  });
