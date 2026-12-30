import { createSerializationAdapter } from "@tanstack/react-router";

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

export const messageOf = (error: unknown) =>
  error instanceof AppError ? error.message : "Something went wrong. Try again.";
