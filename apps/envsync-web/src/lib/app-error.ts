import { createSerializationAdapter } from "@tanstack/react-router";

import { proofChallenge } from "@/lib/session-end";

/** An answer from the API that wasn't a success, in a shape that survives the trip to the browser. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code = "",
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const appErrorAdapter = createSerializationAdapter({
  key: "app-error",
  test: (value): value is AppError => value instanceof AppError,
  toSerializable: ({ message, status, code }) => ({ message, status, code }),
  fromSerializable: ({ message, status, code }) => new AppError(message, status, code),
});

export const isSignedOut = (error: unknown) =>
  error instanceof AppError && error.code === "AUTH_RELOGIN_REQUIRED";

/** The browser still has to sign this call. A catch must not turn it into empty data. */
export function isDpopChallenge(error: unknown): error is AppError {
  return error instanceof AppError && proofChallenge(error.code);
}

export function rethrowDpopChallenge(error: unknown): void {
  if (isDpopChallenge(error)) throw error;
}

/** A missing answer can fall back. A proof challenge still has to leave the server function. */
export function unlessDpopChallenge<T>(fallback: T) {
  return (error: unknown): T => {
    rethrowDpopChallenge(error);
    return fallback;
  };
}

export const messageOf = (error: unknown) =>
  error instanceof AppError ? error.message : "Something went wrong. Try again.";
